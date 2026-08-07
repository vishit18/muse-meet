import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { isDenied, requireHost, requireRoomAccess } from '@/lib/rooms/access'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Polls.
 *
 * Anyone in the room can read and vote; only the host can create or close.
 *
 * Anonymous polls hide *who* voted from the response — but the PollVote row
 * still records the user, because one-vote-per-person cannot be enforced
 * without it. Anonymity here means "not shown to participants", not "not
 * recorded". That distinction matters if you ever state it in a privacy
 * policy, so do not describe these as untraceable.
 */

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  const polls = await db.poll.findMany({
    where: { roomId: access.room.id },
    orderBy: { createdAt: 'desc' },
    include: {
      options: {
        orderBy: { order: 'asc' },
        include: { votes: { select: { userId: true } } },
      },
    },
  })

  const now = Date.now()

  return NextResponse.json({
    polls: polls.map((p) => {
      const total = p.options.reduce((n, o) => n + o.votes.length, 0)
      const myOptionId =
        p.options.find((o) => o.votes.some((v) => v.userId === access.actor.id))?.id ?? null

      return {
        id: p.id,
        question: p.question,
        isAnonymous: p.isAnonymous,
        closesAt: p.closesAt?.getTime() ?? null,
        isClosed: p.closesAt ? p.closesAt.getTime() <= now : false,
        createdAt: p.createdAt.getTime(),
        totalVotes: total,
        myOptionId,
        options: p.options.map((o) => ({
          id: o.id,
          label: o.label,
          votes: o.votes.length,
          // Never leak voter identities for an anonymous poll.
          voters: p.isAnonymous ? [] : o.votes.map((v) => v.userId),
        })),
      }
    }),
  })
}

const CreateSchema = z.object({
  question: z.string().min(1).max(300).trim(),
  options: z.array(z.string().min(1).max(120).trim()).min(2).max(8),
  isAnonymous: z.boolean().default(false),
  durationSec: z.number().int().min(15).max(3600).optional(),
})

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const roomSlug = normaliseSlug(slug)

  const limited = await rateLimit(`poll-create:${clientKey(req)}`, { limit: 20, windowSec: 600 })
  if (!limited.ok) return NextResponse.json({ error: 'Too many polls' }, { status: 429 })

  const access = await requireHost(roomSlug)
  if (isDenied(access)) return access.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = CreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'A question and at least two options are required' }, { status: 400 })
  }

  // Duplicate labels make results ambiguous and are always a mistake.
  const unique = new Set(parsed.data.options.map((o) => o.toLowerCase()))
  if (unique.size !== parsed.data.options.length) {
    return NextResponse.json({ error: 'Options must be different from each other' }, { status: 400 })
  }

  const poll = await db.poll.create({
    data: {
      roomId: access.room.id,
      question: parsed.data.question,
      isAnonymous: parsed.data.isAnonymous,
      closesAt: parsed.data.durationSec
        ? new Date(Date.now() + parsed.data.durationSec * 1000)
        : null,
      options: {
        create: parsed.data.options.map((label, order) => ({ label, order })),
      },
    },
    select: { id: true },
  })

  return NextResponse.json({ id: poll.id }, { status: 201 })
}
