import 'server-only'

import { Prisma, type ParticipantRole, type Room } from '@prisma/client'

import { db } from '@/lib/db'
import { generateRoomSlug } from '@/lib/room-utils'

/**
 * Room lifecycle and authorization.
 *
 * This module is the single place that decides what a user may do in a room.
 * The token route asks it; it never asks the client.
 */

export interface CreateRoomInput {
  hostId: string
  title?: string
  visibility?: 'PUBLIC' | 'UNLISTED' | 'PRIVATE'
  kind?: 'MEETING' | 'STAGE'
  categoryId?: string
  language?: string
  region?: string
}

/**
 * Slug collisions are astronomically unlikely (31^10) but not impossible,
 * and a unique-constraint failure at 3am is a worse outcome than a retry
 * loop. P2002 is Prisma's unique violation.
 */
export async function createRoom(input: CreateRoomInput): Promise<Room> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.room.create({
        data: {
          slug: generateRoomSlug(),
          title: input.title?.trim() || 'Meeting',
          hostId: input.hostId,
          visibility: input.visibility ?? 'PRIVATE',
          kind: input.kind ?? 'MEETING',
          categoryId: input.categoryId,
          language: input.language ?? 'en',
          region: input.region ?? process.env.DEFAULT_REGION ?? 'ap-south-1',
        },
      })
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        attempt < 4
      ) {
        continue
      }
      throw err
    }
  }
  throw new Error('Could not allocate a unique room slug')
}

export type JoinDecision =
  | { allowed: true; room: Room; role: ParticipantRole }
  | {
      allowed: false
      reason: 'not-found' | 'private' | 'ended' | 'full' | 'banned' | 'suspended'
    }

/**
 * Decides whether someone may join, and with what role.
 *
 * Role precedence:
 *   1. Room host                          → HOST
 *   2. Existing participant row           → its stored role (survives rejoin)
 *   3. STAGE room, non-host               → LISTENER (cannot publish)
 *   4. MEETING room                       → SPEAKER
 *
 * Rule 3 is what stops an audience member publishing audio to five hundred
 * people. It is enforced by the LiveKit grant server-side, not by hiding a
 * button in the UI.
 *
 * Guests (no account, joined by link) follow the same rules — with one
 * hard limit applied at the end: a guest is never granted HOST or COHOST,
 * even by an existing participant row. Room admin rights let you remove
 * people and start recordings, which should require an account you can
 * actually be held to.
 */
export async function decideJoin(
  slug: string,
  userId: string
): Promise<JoinDecision> {
  const room = await db.room.findUnique({
    where: { slug },
    include: { participants: { where: { userId }, take: 1 } },
  })

  if (!room) return { allowed: false, reason: 'not-found' }
  if (room.endedAt) return { allowed: false, reason: 'ended' }

  const actor = await db.user.findUnique({
    where: { id: userId },
    select: { isGuest: true, suspendedAt: true },
  })
  const isGuest = actor?.isGuest ?? false

  // Moderation is checked before anything else. A suspended or banned person
  // must not get a token — removing them from the room only ends the current
  // connection, and they can rejoin with the same link a second later.
  if (actor?.suspendedAt) return { allowed: false, reason: 'suspended' }

  const ban = await db.roomBan.findUnique({
    where: { roomId_userId: { roomId: room.id, userId } },
    select: { id: true },
  })
  if (ban) return { allowed: false, reason: 'banned' }

  const isHost = room.hostId === userId
  const existing = room.participants[0]

  if (room.visibility === 'PRIVATE' && !isHost && !existing) {
    // Private rooms are invite-only: a participant row must already exist.
    // Knowing the slug is not authorization.
    //
    // UNLISTED is the default for meetings created from the home page —
    // anyone with the link joins, nothing is listed in a directory. That is
    // what "Copy link" implies and what Zoom/Meet do.
    return { allowed: false, reason: 'private' }
  }

  // Count only participants who have not left. Without the leftAt filter this
  // grows forever and rooms become permanently "full" — which is exactly why
  // leftAt must be driven by webhooks rather than the client (see
  // /api/livekit/webhook).
  const activeCount = await db.roomParticipant.count({
    where: { roomId: room.id, leftAt: null },
  })
  if (!isHost && !existing && activeCount >= room.maxParticipants) {
    return { allowed: false, reason: 'full' }
  }

  let role: ParticipantRole
  if (isHost) role = 'HOST'
  else if (existing) role = existing.role
  else if (room.kind === 'STAGE') role = 'LISTENER'
  else role = 'SPEAKER'

  // Hard ceiling for guests, applied last so no earlier branch can bypass it.
  // A guest who created their own room is still its host in the DB, but the
  // grant they receive stops short of room admin.
  if (isGuest && (role === 'HOST' || role === 'COHOST')) {
    role = 'SPEAKER'
  }

  return { allowed: true, room, role }
}

/**
 * Records the join. Upsert, not create — RoomParticipant is unique on
 * (roomId, userId), so a refresh or reconnect would otherwise throw.
 * Clearing leftAt is what makes a rejoin resume rather than duplicate.
 */
export async function recordJoin(
  roomId: string,
  userId: string,
  role: ParticipantRole
) {
  return db.roomParticipant.upsert({
    where: { roomId_userId: { roomId, userId } },
    create: { roomId, userId, role },
    update: { leftAt: null, role },
  })
}

/** Marks the first join as the room's start. */
export async function markRoomStarted(roomId: string) {
  return db.room.updateMany({
    where: { id: roomId, startedAt: null },
    data: { startedAt: new Date() },
  })
}

export async function recordLeave(roomId: string, userId: string) {
  return db.roomParticipant.updateMany({
    where: { roomId, userId, leftAt: null },
    data: { leftAt: new Date() },
  })
}

export async function markRoomEnded(roomId: string) {
  const now = new Date()
  await db.$transaction([
    db.roomParticipant.updateMany({
      where: { roomId, leftAt: null },
      data: { leftAt: now },
    }),
    db.room.updateMany({
      where: { id: roomId, endedAt: null },
      data: { endedAt: now },
    }),
  ])
}

export async function getRoomBySlug(slug: string) {
  return db.room.findUnique({ where: { slug } })
}
