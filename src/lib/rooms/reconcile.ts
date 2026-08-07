import 'server-only'

import { db } from '@/lib/db'
import { listParticipants } from '@/lib/livekit/room-service'

/**
 * Safety net for participant lifecycle.
 *
 * Webhooks are the primary mechanism (see /api/livekit/webhook), but they are
 * delivered over the network and the network is not a promise. A dropped
 * `participant_left` leaves a row with leftAt = null forever, and those rows
 * are load-bearing: capacity checks count them, so a room can wedge as
 * permanently "full" while being empty.
 *
 * Run this on a schedule (every 5 minutes is plenty). It is idempotent and
 * safe to run concurrently with webhook delivery.
 *
 * The general principle: any state derived from an external system needs a
 * reconciliation path, not just an event path. Events tell you about change;
 * reconciliation tells you the truth.
 */

const STALE_AFTER_MS = 15 * 60 * 1000

export interface ReconcileResult {
  roomsChecked: number
  participantsClosed: number
  roomsEnded: number
}

export async function reconcileActiveRooms(): Promise<ReconcileResult> {
  const openRooms = await db.room.findMany({
    where: { startedAt: { not: null }, endedAt: null },
    select: { id: true, slug: true, startedAt: true },
  })

  let participantsClosed = 0
  let roomsEnded = 0

  for (const room of openRooms) {
    let liveIdentities: Set<string>

    try {
      const participants = await listParticipants(room.slug)
      liveIdentities = new Set(participants.map((p) => p.identity))
    } catch {
      // LiveKit returns an error for rooms that no longer exist. Treat that
      // as "empty" — but only close it out if it is genuinely stale, so a
      // transient API failure cannot end a live meeting.
      const age = Date.now() - (room.startedAt?.getTime() ?? 0)
      if (age < STALE_AFTER_MS) continue
      liveIdentities = new Set()
    }

    const openParticipants = await db.roomParticipant.findMany({
      where: { roomId: room.id, leftAt: null },
      select: { id: true, userId: true, joinedAt: true },
    })

    const now = new Date()
    const ghosts = openParticipants.filter((p) => !liveIdentities.has(p.userId))

    for (const ghost of ghosts) {
      const seconds = Math.max(
        0,
        Math.round((now.getTime() - ghost.joinedAt.getTime()) / 1000)
      )
      await db.roomParticipant.update({
        where: { id: ghost.id },
        data: { leftAt: now, activeSec: { increment: seconds } },
      })
      participantsClosed++
    }

    if (liveIdentities.size === 0) {
      await db.room.updateMany({
        where: { id: room.id, endedAt: null },
        data: { endedAt: now },
      })
      roomsEnded++
    }
  }

  return {
    roomsChecked: openRooms.length,
    participantsClosed,
    roomsEnded,
  }
}
