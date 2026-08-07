import 'server-only'

import type { Room } from '@prisma/client'

import { db } from '@/lib/db'
import { generateRoomSlug } from '@/lib/room-utils'

/**
 * Breakout rooms.
 *
 * ┌─ There is no "move participant between rooms" ───────────────┐
 * │ LiveKit rooms are independent. Moving someone means: grant   │
 * │ them access to the child room, tell their client to leave    │
 * │ this one and join that one. The client does the work.        │
 * │                                                              │
 * │ Consequence: the client MUST disconnect cleanly before       │
 * │ navigating, or it lingers server-side and the parent room    │
 * │ shows a ghost for ~30 seconds. See use-room-breakouts.ts.    │
 * └──────────────────────────────────────────────────────────────┘
 *
 * Access is granted by creating the RoomParticipant row up front. Child rooms
 * are PRIVATE, and decideJoin() requires an existing participant row for a
 * private room — so assignment *is* the authorisation, and someone who
 * guesses a breakout slug still cannot get in.
 */

export interface BreakoutPlan {
  parentRoomId: string
  hostId: string
  /** Number of rooms to create. */
  count: number
  /** Identities to distribute, in order. Empty means create rooms unassigned. */
  participantIds: string[]
  region: string
  language: string
  /** Auto-close after this many seconds. */
  durationSec?: number
}

export interface BreakoutSummary {
  id: string
  slug: string
  title: string
  participants: { userId: string; name: string }[]
  closesAt: number | null
}

/**
 * Creates the child rooms and assigns people round-robin.
 *
 * The host is deliberately not assigned to any breakout — they stay in the
 * parent and hop in manually. Auto-dropping the host into room 1 is a
 * surprising default when you have eight groups to supervise.
 */
export async function createBreakouts(plan: BreakoutPlan): Promise<BreakoutSummary[]> {
  const count = Math.max(1, Math.min(20, plan.count))
  const closesAt = plan.durationSec ? new Date(Date.now() + plan.durationSec * 1000) : null

  // Refuse to nest. A breakout of a breakout has no sensible "return" target
  // and the UI has nowhere to put it.
  const parent = await db.room.findUnique({
    where: { id: plan.parentRoomId },
    select: { parentRoomId: true },
  })
  if (parent?.parentRoomId) {
    throw new Error('Cannot create breakouts inside a breakout room')
  }

  const created: BreakoutSummary[] = []

  for (let i = 0; i < count; i++) {
    const room = await db.room.create({
      data: {
        slug: generateRoomSlug(),
        title: `Group ${i + 1}`,
        kind: 'BREAKOUT',
        // PRIVATE means decideJoin() demands a participant row — assignment
        // is the only way in, even for someone holding the link.
        visibility: 'PRIVATE',
        hostId: plan.hostId,
        parentRoomId: plan.parentRoomId,
        region: plan.region,
        language: plan.language,
        scheduledAt: closesAt,
      },
      select: { id: true, slug: true, title: true },
    })
    created.push({ ...room, participants: [], closesAt: closesAt?.getTime() ?? null })
  }

  // Round-robin so group sizes differ by at most one.
  const assignable = plan.participantIds.filter((id) => id !== plan.hostId)
  for (let i = 0; i < assignable.length; i++) {
    const target = created[i % created.length]
    await db.roomParticipant.upsert({
      where: { roomId_userId: { roomId: target.id, userId: assignable[i] } },
      create: { roomId: target.id, userId: assignable[i], role: 'SPEAKER' },
      update: { role: 'SPEAKER', leftAt: null },
    })
  }

  return listBreakouts(plan.parentRoomId)
}

export async function listBreakouts(parentRoomId: string): Promise<BreakoutSummary[]> {
  const rooms = await db.room.findMany({
    where: { parentRoomId, endedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      slug: true,
      title: true,
      scheduledAt: true,
      participants: {
        where: { leftAt: null },
        select: { userId: true, user: { select: { name: true } } },
      },
    },
  })

  return rooms.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    closesAt: r.scheduledAt?.getTime() ?? null,
    participants: r.participants.map((p) => ({
      userId: p.userId,
      name: p.user?.name ?? 'Guest',
    })),
  }))
}

/** Assign one person to one breakout, removing them from any sibling. */
export async function assignToBreakout(
  parentRoomId: string,
  breakoutId: string,
  userId: string
): Promise<void> {
  const siblings = await db.room.findMany({
    where: { parentRoomId, endedAt: null },
    select: { id: true },
  })
  const siblingIds = siblings.map((s) => s.id)
  if (!siblingIds.includes(breakoutId)) {
    throw new Error('That breakout does not belong to this meeting')
  }

  await db.$transaction([
    // Leaving the others first keeps a person in exactly one group; without
    // this they accumulate memberships and the counts drift.
    db.roomParticipant.updateMany({
      where: { roomId: { in: siblingIds }, userId, leftAt: null },
      data: { leftAt: new Date() },
    }),
    db.roomParticipant.upsert({
      where: { roomId_userId: { roomId: breakoutId, userId } },
      create: { roomId: breakoutId, userId, role: 'SPEAKER' },
      update: { role: 'SPEAKER', leftAt: null },
    }),
  ])
}

/**
 * Ends every breakout. Returns the parent slug so the caller can tell clients
 * where to go.
 */
export async function closeBreakouts(parentRoomId: string): Promise<{ parentSlug: string }> {
  const now = new Date()
  const parent = await db.room.findUniqueOrThrow({
    where: { id: parentRoomId },
    select: { slug: true },
  })

  const children = await db.room.findMany({
    where: { parentRoomId, endedAt: null },
    select: { id: true },
  })
  const ids = children.map((c) => c.id)
  if (ids.length === 0) return { parentSlug: parent.slug }

  await db.$transaction([
    db.roomParticipant.updateMany({
      where: { roomId: { in: ids }, leftAt: null },
      data: { leftAt: now },
    }),
    db.room.updateMany({ where: { id: { in: ids } }, data: { endedAt: now } }),
  ])

  return { parentSlug: parent.slug }
}

/** The parent of a breakout, or null if this room is not one. */
export async function getParentRoom(room: Pick<Room, 'parentRoomId'>) {
  if (!room.parentRoomId) return null
  return db.room.findUnique({
    where: { id: room.parentRoomId },
    select: { id: true, slug: true, title: true },
  })
}
