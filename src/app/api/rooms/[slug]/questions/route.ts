import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { isDenied, requireRoomAccess } from '@/lib/rooms/access'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LIMIT = 200

/**
 * Q&A.
 *
 * Sorted unanswered-first, then by upvotes — the order a host works through.
 * Answered questions stay visible rather than disappearing, so latecomers can
 * see what was already covered instead of asking it again.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  const questions = await db.question.findMany({
    where: { roomId: access.room.id },
    orderBy: [{ answeredAt: 'asc' }, { upvotes: 'desc' }, { createdAt: 'asc' }],
    take: LIMIT,
    select: {
      id: true,
      content: true,
      upvotes: true,
      answeredAt: true,
      createdAt: true,
      userId: true,
      user: { select: { name: true } },
      votes: { where: { userId: access.actor.id }, select: { userId: true } },
    },
  })

  return NextResponse.json({
    canModerate: access.canModerate,
    questions: questions.map((q) => ({
      id: q.id,
      content: q.content,
      upvotes: q.upvotes,
      answered: Boolean(q.answeredAt),
      createdAt: q.createdAt.getTime(),
      askedBy: q.user?.name ?? 'Guest',
      isMine: q.userId === access.actor.id,
      hasUpvoted: q.votes.length > 0,
    })),
  })
}

const AskSchema = z.object({ content: z.string().min(2).max(500).trim() })

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params

  const limited = await rateLimit(`ask:${clientKey(req)}`, { limit: 20, windowSec: 300 })
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many questions. Give others a turn.' }, { status: 429 })
  }

  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = AskSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid question' }, { status: 400 })

  const question = await db.question.create({
    data: {
      roomId: access.room.id,
      userId: access.actor.id,
      content: parsed.data.content,
    },
    select: { id: true },
  })

  return NextResponse.json({ id: question.id }, { status: 201 })
}
