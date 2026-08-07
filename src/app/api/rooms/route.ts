import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireActor } from '@/lib/auth/actor'
import { createRoom } from '@/lib/rooms/service'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Creates a meeting. No account required — starting a call should be one
 * click, the way it is on Meet and Jitsi.
 *
 * The abuse surface (someone scripting thousands of rooms to use us as free
 * infrastructure) is handled by the per-IP limit below rather than by an
 * account wall, which would cost far more conversion than it prevents abuse.
 */

const BodySchema = z.object({
  title: z.string().max(120).optional(),
  displayName: z.string().max(48).optional(),
  // UNLISTED: anyone with the link joins, nothing is listed anywhere.
  // PRIVATE is invite-only and needs a participant row to exist first, so it
  // is unusable until an invite flow lands — do not default to it.
  visibility: z.enum(['PUBLIC', 'UNLISTED', 'PRIVATE']).default('UNLISTED'),
  kind: z.enum(['MEETING', 'STAGE']).default('MEETING'),
  language: z.string().max(10).default('en'),
})

export async function POST(req: Request) {
  let body: unknown = {}
  try {
    body = await req.json()
  } catch {
    // Empty body is fine — every field has a default.
  }

  const parsed = BodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const actor = await requireActor(parsed.data.displayName)

  // Guests are limited harder than account holders: they are cheap to mint,
  // so the per-IP ceiling is what actually holds.
  const limit = actor.isGuest ? 10 : 30
  const limited = await rateLimit(`room-create:${clientKey(req)}`, {
    limit,
    windowSec: 3600,
  })
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Too many meetings created recently. Try again later.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec) } }
    )
  }

  // TODO(moderation): public rooms stay blocked until the report → review →
  // action pipeline exists. Under the UK Online Safety Act a public
  // user-to-user service carries duties from the moment it is live, and a
  // guest-created public room is the worst version of that. Spec §8.1.
  if (parsed.data.visibility === 'PUBLIC') {
    return NextResponse.json({ error: 'Public rooms are not enabled yet.' }, { status: 403 })
  }

  // STAGE rooms confer publish control over an audience — that needs an
  // account behind it.
  if (parsed.data.kind === 'STAGE' && actor.isGuest) {
    return NextResponse.json(
      { error: 'Sign in to host a stage room.' },
      { status: 403 }
    )
  }

  try {
    const room = await createRoom({
      hostId: actor.id,
      title: parsed.data.title,
      visibility: parsed.data.visibility,
      kind: parsed.data.kind,
      language: parsed.data.language,
    })

    return NextResponse.json(
      { slug: room.slug, title: room.title, isGuest: actor.isGuest },
      { status: 201 }
    )
  } catch (err) {
    console.error('[rooms] create failed:', err)
    return NextResponse.json({ error: 'Could not create the meeting' }, { status: 500 })
  }
}
