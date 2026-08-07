import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { isDenied, requireHost, requireRoomAccess } from '@/lib/rooms/access'
import {
  assignToBreakout,
  closeBreakouts,
  createBreakouts,
  getParentRoom,
  listBreakouts,
} from '@/lib/rooms/breakouts'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Breakout rooms.
 *
 * All routes are scoped to the parent room's slug. Everyone in the meeting can
 * read the list — participants need to know which group they are in — but only
 * the host can create, assign, or close.
 */

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  // Called from inside a breakout too, so resolve upward to find siblings.
  const parent = await getParentRoom(access.room)
  const parentId = parent?.id ?? access.room.id

  const breakouts = await listBreakouts(parentId)

  return NextResponse.json({
    breakouts,
    canModerate: access.canModerate,
    isBreakout: Boolean(access.room.parentRoomId),
    parentSlug: parent?.slug ?? null,
    /** Where this user has been assigned, so the client can offer to move. */
    myBreakoutSlug:
      breakouts.find((b) => b.participants.some((p) => p.userId === access.actor.id))?.slug ?? null,
  })
}

const CreateSchema = z.object({
  count: z.number().int().min(1).max(20),
  /** Distribute everyone currently in the room. */
  autoAssign: z.boolean().default(true),
  durationSec: z.number().int().min(60).max(7200).optional(),
})

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const roomSlug = normaliseSlug(slug)

  const limited = await rateLimit(`breakout:${clientKey(req)}`, { limit: 20, windowSec: 600 })
  if (!limited.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })

  const access = await requireHost(roomSlug)
  if (isDenied(access)) return access.error

  if (access.room.parentRoomId) {
    return NextResponse.json(
      { error: 'You are already in a breakout room.' },
      { status: 400 }
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = CreateSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const existing = await listBreakouts(access.room.id)
  if (existing.length > 0) {
    return NextResponse.json(
      { error: 'Breakout rooms are already open. Close them first.' },
      { status: 409 }
    )
  }

  const present = parsed.data.autoAssign
    ? await db.roomParticipant.findMany({
        where: { roomId: access.room.id, leftAt: null },
        select: { userId: true },
      })
    : []

  try {
    const breakouts = await createBreakouts({
      parentRoomId: access.room.id,
      hostId: access.actor.id,
      count: parsed.data.count,
      participantIds: present.map((p) => p.userId),
      region: access.room.region,
      language: access.room.language,
      durationSec: parsed.data.durationSec,
    })
    return NextResponse.json({ breakouts }, { status: 201 })
  } catch (err) {
    console.error('[breakouts] create failed:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not create breakout rooms' },
      { status: 400 }
    )
  }
}

const AssignSchema = z.object({
  breakoutId: z.string().min(1).max(64),
  userId: z.string().min(1).max(64),
})

/** Move one person between groups. */
export async function PATCH(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const access = await requireHost(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = AssignSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  try {
    await assignToBreakout(access.room.id, parsed.data.breakoutId, parsed.data.userId)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not assign' },
      { status: 400 }
    )
  }

  return NextResponse.json({ ok: true })
}

/** Close every breakout and send people back. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const access = await requireHost(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  // Callable from inside a breakout as well as from the parent.
  const parent = await getParentRoom(access.room)
  const parentId = parent?.id ?? access.room.id

  const { parentSlug } = await closeBreakouts(parentId)
  return NextResponse.json({ ok: true, parentSlug })
}
