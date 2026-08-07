import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { isDenied, requireHost, requireRoomAccess } from '@/lib/rooms/access'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const VoteSchema = z.object({ optionId: z.string().min(1).max(64) })

/**
 * Cast a vote.
 *
 * ⚠️ The schema's `@@unique([optionId, userId])` is NOT sufficient on its own.
 * It stops one person voting twice for the *same* option, but happily allows
 * them to vote for every option in the poll. Single-choice integrity has to be
 * enforced here: clear this user's existing votes across the whole poll, then
 * insert the new one, both inside a transaction.
 *
 * Doing it in a transaction also makes re-voting atomic — without it a crash
 * between delete and insert would silently drop someone's vote entirely.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; pollId: string }> }
) {
  const { slug, pollId } = await params

  const limited = await rateLimit(`vote:${clientKey(req)}`, { limit: 60, windowSec: 60 })
  if (!limited.ok) return NextResponse.json({ error: 'Slow down' }, { status: 429 })

  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = VoteSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const poll = await db.poll.findFirst({
    where: { id: pollId, roomId: access.room.id },
    include: { options: { select: { id: true } } },
  })
  if (!poll) return NextResponse.json({ error: 'Poll not found' }, { status: 404 })

  if (poll.closesAt && poll.closesAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: 'This poll has closed' }, { status: 409 })
  }

  // The option must belong to THIS poll — otherwise a crafted request could
  // add a vote to a poll in another room.
  const optionIds = poll.options.map((o) => o.id)
  if (!optionIds.includes(parsed.data.optionId)) {
    return NextResponse.json({ error: 'Invalid option' }, { status: 400 })
  }

  await db.$transaction([
    db.pollVote.deleteMany({
      where: { userId: access.actor.id, optionId: { in: optionIds } },
    }),
    db.pollVote.create({
      data: { optionId: parsed.data.optionId, userId: access.actor.id },
    }),
  ])

  return NextResponse.json({ ok: true })
}

const PatchSchema = z.object({ action: z.literal('close') })

/** Close a poll early. Host only. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ slug: string; pollId: string }> }
) {
  const { slug, pollId } = await params

  const access = await requireHost(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!PatchSchema.safeParse(body).success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { count } = await db.poll.updateMany({
    where: { id: pollId, roomId: access.room.id },
    data: { closesAt: new Date() },
  })
  if (count === 0) return NextResponse.json({ error: 'Poll not found' }, { status: 404 })

  return NextResponse.json({ ok: true })
}

/** Delete a poll. Host only. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ slug: string; pollId: string }> }
) {
  const { slug, pollId } = await params

  const access = await requireHost(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  const { count } = await db.poll.deleteMany({
    where: { id: pollId, roomId: access.room.id },
  })
  if (count === 0) return NextResponse.json({ error: 'Poll not found' }, { status: 404 })

  return NextResponse.json({ ok: true })
}
