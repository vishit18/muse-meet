import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { isDenied, requireHost, requireRoomAccess } from '@/lib/rooms/access'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Toggle an upvote.
 *
 * The QuestionUpvote row is the source of truth; Question.upvotes is a
 * denormalised counter kept in step inside the same transaction. Both are
 * written together so the counter cannot drift from the rows it summarises —
 * a drifted counter is worse than no counter, because the ordering silently
 * lies and nobody notices.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; questionId: string }> }
) {
  const { slug, questionId } = await params

  const limited = await rateLimit(`upvote:${clientKey(req)}`, { limit: 120, windowSec: 60 })
  if (!limited.ok) return NextResponse.json({ error: 'Slow down' }, { status: 429 })

  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  // Scope to this room — otherwise a crafted id could upvote a question in
  // someone else's meeting.
  const question = await db.question.findFirst({
    where: { id: questionId, roomId: access.room.id },
    select: { id: true },
  })
  if (!question) return NextResponse.json({ error: 'Question not found' }, { status: 404 })

  const existing = await db.questionUpvote.findUnique({
    where: { questionId_userId: { questionId, userId: access.actor.id } },
    select: { questionId: true },
  })

  if (existing) {
    await db.$transaction([
      db.questionUpvote.delete({
        where: { questionId_userId: { questionId, userId: access.actor.id } },
      }),
      db.question.update({
        where: { id: questionId },
        data: { upvotes: { decrement: 1 } },
      }),
    ])
    return NextResponse.json({ upvoted: false })
  }

  await db.$transaction([
    db.questionUpvote.create({ data: { questionId, userId: access.actor.id } }),
    db.question.update({ where: { id: questionId }, data: { upvotes: { increment: 1 } } }),
  ])
  return NextResponse.json({ upvoted: true })
}

const PatchSchema = z.object({ answered: z.boolean() })

/** Mark answered / unanswered. Host only. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ slug: string; questionId: string }> }
) {
  const { slug, questionId } = await params

  const access = await requireHost(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = PatchSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const { count } = await db.question.updateMany({
    where: { id: questionId, roomId: access.room.id },
    data: { answeredAt: parsed.data.answered ? new Date() : null },
  })
  if (count === 0) return NextResponse.json({ error: 'Question not found' }, { status: 404 })

  return NextResponse.json({ ok: true })
}

/** Delete a question. Host, or the person who asked it. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ slug: string; questionId: string }> }
) {
  const { slug, questionId } = await params

  const access = await requireRoomAccess(normaliseSlug(slug))
  if (isDenied(access)) return access.error

  const question = await db.question.findFirst({
    where: { id: questionId, roomId: access.room.id },
    select: { userId: true },
  })
  if (!question) return NextResponse.json({ error: 'Question not found' }, { status: 404 })

  if (question.userId !== access.actor.id && !access.canModerate) {
    return NextResponse.json({ error: 'You cannot delete that' }, { status: 403 })
  }

  await db.question.delete({ where: { id: questionId } })
  return NextResponse.json({ ok: true })
}
