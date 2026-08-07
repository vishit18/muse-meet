import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { getActor } from '@/lib/auth/actor'
import { decideJoin } from '@/lib/rooms/service'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const HISTORY_LIMIT = 100

/**
 * Chat history.
 *
 * Messages travel over LiveKit data channels for instant delivery; this route
 * is the durable copy. Without it chat vanishes on reload, and a late joiner
 * sees an empty room with no idea what was discussed — which also starves the
 * AI layer of the only text context it currently has.
 *
 * Read access is gated by decideJoin(), the same function that gates media.
 * Chat is meeting content: anyone who cannot join the meeting cannot read it.
 */

async function authorise(slug: string) {
  const actor = await getActor()
  if (!actor) return { error: NextResponse.json({ error: 'Not in this meeting' }, { status: 403 }) }

  const decision = await decideJoin(slug, actor.id)
  if (!decision.allowed) {
    return { error: NextResponse.json({ error: 'Not in this meeting' }, { status: 403 }) }
  }
  return { actor, room: decision.room }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params
  const auth = await authorise(normaliseSlug(slug))
  if ('error' in auth) return auth.error

  const messages = await db.message.findMany({
    where: { roomId: auth.room.id },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_LIMIT,
    select: {
      id: true,
      content: true,
      createdAt: true,
      userId: true,
      user: { select: { name: true } },
    },
  })

  return NextResponse.json({
    messages: messages.reverse().map((m) => ({
      id: m.id,
      content: m.content,
      timestamp: m.createdAt.getTime(),
      senderIdentity: m.userId,
      senderName: m.user?.name ?? 'Guest',
    })),
  })
}

const PostSchema = z.object({
  id: z.string().min(1).max(64),
  content: z.string().min(1).max(2000),
})

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params
  const roomSlug = normaliseSlug(slug)

  const limited = await rateLimit(`chat:${clientKey(req)}`, { limit: 60, windowSec: 60 })
  if (!limited.ok) {
    return NextResponse.json({ error: 'Slow down' }, { status: 429 })
  }

  const auth = await authorise(roomSlug)
  if ('error' in auth) return auth.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = PostSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid message' }, { status: 400 })
  }

  try {
    // The client generates the id so its optimistic echo and the data-channel
    // copy dedupe against this row. Retries are therefore idempotent.
    await db.message.upsert({
      where: { id: parsed.data.id },
      create: {
        id: parsed.data.id,
        roomId: auth.room.id,
        userId: auth.actor.id,
        content: parsed.data.content,
      },
      update: {},
    })
  } catch (err) {
    console.error('[messages] persist failed:', err)
    // Deliberately not fatal: the message already reached everyone over the
    // data channel. Losing the durable copy should not surface as a failed
    // send.
    return NextResponse.json({ persisted: false }, { status: 200 })
  }

  return NextResponse.json({ persisted: true })
}
