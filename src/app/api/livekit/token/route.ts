import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireActor } from '@/lib/auth/actor'
import { createAccessToken } from '@/lib/livekit/token'
import { isLiveKitConfigured, LIVEKIT_URL } from '@/lib/livekit/config'
import { decideJoin, markRoomStarted, recordJoin } from '@/lib/rooms/service'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Mints a LiveKit access token.
 *
 * No account required — a first-time visitor with a link becomes a guest and
 * joins. What the client cannot do is choose its own role: `displayName` is
 * the only thing it supplies that we act on, and even that is only used for
 * guests. Role comes from decideJoin() against the database, and guests are
 * capped below HOST there.
 *
 * A LiveKit grant is a capability. Once issued it is valid until it expires
 * and cannot be recalled, so it must be correct at issue time.
 */

const BodySchema = z.object({
  roomSlug: z.string().min(3).max(64),
  displayName: z.string().max(48).optional(),
})

export async function POST(req: Request) {
  if (!isLiveKitConfigured) {
    return NextResponse.json(
      { error: 'LiveKit is not configured on the server. See .env.example.' },
      { status: 503 }
    )
  }

  const limited = await rateLimit(`token:${clientKey(req)}`, { limit: 40, windowSec: 60 })
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Too many join attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec) } }
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = BodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const roomSlug = normaliseSlug(parsed.data.roomSlug)
  const actor = await requireActor(parsed.data.displayName)
  const decision = await decideJoin(roomSlug, actor.id)

  if (!decision.allowed) {
    const status = decision.reason === 'not-found' ? 404 : decision.reason === 'full' ? 409 : 403
    const message = {
      'not-found': 'That meeting does not exist. Check the link or code.',
      private: 'This meeting is invite-only. Ask the host to add you.',
      ended: 'This meeting has ended.',
      full: 'This meeting is full.',
      banned: 'You have been removed from this meeting by the host.',
      suspended: 'Your account is suspended.',
    }[decision.reason]
    return NextResponse.json({ error: message }, { status })
  }

  const { room, role } = decision

  try {
    await recordJoin(room.id, actor.id, role)
    await markRoomStarted(room.id)

    const token = await createAccessToken({
      roomSlug: room.slug,
      // Identity is the user id — guest or account — so participant records,
      // durations and moderation actions are all attributable.
      identity: actor.id,
      displayName: actor.name,
      role,
      metadata: { isGuest: actor.isGuest, role },
    })

    return NextResponse.json({
      token,
      url: process.env.NEXT_PUBLIC_LIVEKIT_URL ?? LIVEKIT_URL,
      roomSlug: room.slug,
      identity: actor.id,
      role,
      isGuest: actor.isGuest,
      room: { title: room.title, kind: room.kind, visibility: room.visibility },
    })
  } catch (err) {
    console.error('[livekit/token] failed to mint token:', err)
    return NextResponse.json({ error: 'Could not create access token' }, { status: 500 })
  }
}
