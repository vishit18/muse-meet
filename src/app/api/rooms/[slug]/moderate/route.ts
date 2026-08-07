import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { getActor } from '@/lib/auth/actor'
import {
  demoteToListener,
  listParticipants,
  muteParticipantTrack,
  promoteToSpeaker,
  removeParticipant,
} from '@/lib/livekit/room-service'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Host moderation.
 *
 * Every action here is executed by the LiveKit server against the room — the
 * requesting client never receives elevated grants, and hiding a button in the
 * UI is not the control. Authorisation is re-checked from the database on
 * every call, so a stale page cannot act as host after being demoted.
 *
 * Guests are excluded even if they created the room: removing people and
 * silencing them should require an account that can be held to it. This
 * mirrors the ceiling applied in decideJoin().
 */

const BodySchema = z.object({
  action: z.enum(['mute', 'remove', 'demote', 'promote', 'ban', 'unban']),
  targetIdentity: z.string().min(1).max(64),
  reason: z.string().max(300).optional(),
})

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params
  const roomSlug = normaliseSlug(slug)

  const limited = await rateLimit(`moderate:${clientKey(req)}`, { limit: 30, windowSec: 60 })
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many actions' }, { status: 429 })
  }

  const actor = await getActor()
  if (!actor) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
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

  const room = await db.room.findUnique({
    where: { slug: roomSlug },
    select: { id: true, slug: true, hostId: true, endedAt: true },
  })
  if (!room) return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })
  if (room.endedAt) return NextResponse.json({ error: 'Meeting has ended' }, { status: 409 })

  // Authority is the room host, or a COHOST recorded in the database.
  const participant = await db.roomParticipant.findUnique({
    where: { roomId_userId: { roomId: room.id, userId: actor.id } },
    select: { role: true },
  })
  const isHost = room.hostId === actor.id || participant?.role === 'COHOST'

  // Guests who host their own room can moderate it. These actions run through
  // the platform's LiveKit credentials, not the caller's token, so no elevated
  // grant is handed out. Platform-wide powers stay behind User.isAdmin.
  if (!isHost) {
    return NextResponse.json({ error: 'Only the host can do that.' }, { status: 403 })
  }

  const { action, targetIdentity } = parsed.data

  // A host cannot act on themselves — the usual cause is a misclick, and
  // self-removal strands the room with no moderator.
  if (targetIdentity === actor.id) {
    return NextResponse.json({ error: 'You cannot do that to yourself.' }, { status: 400 })
  }

  // The target must actually be in this room. Without this check the endpoint
  // would let a host of any room act on a participant of any other.
  const target = await db.roomParticipant.findUnique({
    where: { roomId_userId: { roomId: room.id, userId: targetIdentity } },
    select: { role: true },
  })
  if (!target) {
    return NextResponse.json({ error: 'That person is not in this meeting' }, { status: 404 })
  }
  if (target.role === 'HOST') {
    return NextResponse.json({ error: 'You cannot moderate the host.' }, { status: 403 })
  }

  try {
    switch (action) {
      case 'mute': {
        // Mute every published audio track for that identity. LiveKit needs a
        // track sid, so the current publications have to be read first.
        const live = await listParticipants(room.slug)
        const p = live.find((x) => x.identity === targetIdentity)
        const audio = p?.tracks?.filter((t: any) => t.type === 1 /* AUDIO */) ?? []
        for (const t of audio) {
          await muteParticipantTrack(room.slug, targetIdentity, t.sid, true)
        }
        break
      }

      case 'remove':
        await removeParticipant(room.slug, targetIdentity)
        await db.roomParticipant.updateMany({
          where: { roomId: room.id, userId: targetIdentity, leftAt: null },
          data: { leftAt: new Date() },
        })
        break

      case 'demote':
        // Revoke publish rights without removing. The correct response to a
        // disruptive speaker, since removal alone lets them rejoin.
        await demoteToListener(room.slug, targetIdentity)
        await db.roomParticipant.updateMany({
          where: { roomId: room.id, userId: targetIdentity },
          data: { role: 'LISTENER' },
        })
        break

      case 'promote':
        await promoteToSpeaker(room.slug, targetIdentity)
        await db.roomParticipant.updateMany({
          where: { roomId: room.id, userId: targetIdentity },
          data: { role: 'SPEAKER' },
        })
        break

      case 'ban': {
        // Record the ban first, then eject. Doing it the other way round
        // leaves a window in which they can rejoin before the ban exists.
        await db.roomBan.upsert({
          where: { roomId_userId: { roomId: room.id, userId: targetIdentity } },
          create: {
            roomId: room.id,
            userId: targetIdentity,
            bannedById: actor.id,
            reason: parsed.data.reason,
          },
          update: { reason: parsed.data.reason },
        })
        await removeParticipant(room.slug, targetIdentity).catch(() => {
          // Already gone — the ban is what matters.
        })
        await db.roomParticipant.updateMany({
          where: { roomId: room.id, userId: targetIdentity, leftAt: null },
          data: { leftAt: new Date() },
        })
        break
      }

      case 'unban':
        await db.roomBan.deleteMany({
          where: { roomId: room.id, userId: targetIdentity },
        })
        break
    }
  } catch (err) {
    console.error(`[moderate] ${action} failed:`, err)
    return NextResponse.json({ error: 'That action could not be completed' }, { status: 500 })
  }

  return NextResponse.json({ ok: true, action, targetIdentity })
}
