import { NextResponse } from 'next/server'
import { WebhookReceiver } from 'livekit-server-sdk'

import { db } from '@/lib/db'
import { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, isLiveKitConfigured } from '@/lib/livekit/config'
import { markRoomEnded, recordLeave } from '@/lib/rooms/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * LiveKit webhooks — the authoritative source for participant lifecycle.
 *
 * ┌─ Why this exists rather than a client "I'm leaving" call ────┐
 * │ Clients do not reliably tell you they left. They crash, lose  │
 * │ signal in a lift, get force-quit, or run out of battery. A    │
 * │ browser `beforeunload` fires often enough to look like it     │
 * │ works in testing and rarely enough to corrupt your data in    │
 * │ production.                                                   │
 * │                                                               │
 * │ Left unhandled, every abandoned session leaves a row with     │
 * │ leftAt = null. Three consequences, in increasing severity:    │
 * │   • Rooms report phantom participants                         │
 * │   • Capacity checks count ghosts, so rooms wedge as "full"    │
 * │   • Duration and speaking time are unbounded, which makes     │
 * │     contribution scoring meaningless and billing wrong        │
 * │                                                               │
 * │ The SFU always knows the truth — it holds the connection.     │
 * │ Take lifecycle from it, not from the client.                  │
 * └───────────────────────────────────────────────────────────────┘
 *
 * Configure in the LiveKit dashboard (or config.yaml):
 *   webhook URL → https://your-domain/api/livekit/webhook
 *
 * Delivery is at-least-once, so every handler below must be idempotent.
 */

let receiver: WebhookReceiver | null = null

function getReceiver(): WebhookReceiver {
  if (!receiver) {
    receiver = new WebhookReceiver(LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
  }
  return receiver
}

export async function POST(req: Request) {
  if (!isLiveKitConfigured) {
    return NextResponse.json({ error: 'LiveKit not configured' }, { status: 503 })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return NextResponse.json({ error: 'Missing Authorization header' }, { status: 401 })
  }

  // Signature verification needs the raw body — parsing it first would
  // change the bytes and invalidate the hash. This endpoint is publicly
  // reachable; without verification anyone could end your meetings.
  const raw = await req.text()

  let event
  try {
    event = await getReceiver().receive(raw, authHeader)
  } catch (err) {
    console.warn('[livekit/webhook] signature verification failed:', err)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  try {
    switch (event.event) {
      case 'participant_left': {
        const slug = event.room?.name
        const identity = event.participant?.identity
        if (!slug || !identity) break

        const room = await db.room.findUnique({ where: { slug }, select: { id: true } })
        if (!room) break

        await recordLeave(room.id, identity)

        // Accumulate connected duration. `joinedAt` comes from LiveKit in
        // seconds; guard against clock skew producing negative values.
        const participant = await db.roomParticipant.findUnique({
          where: { roomId_userId: { roomId: room.id, userId: identity } },
          select: { id: true, joinedAt: true },
        })
        if (participant) {
          const seconds = Math.max(
            0,
            Math.round((Date.now() - participant.joinedAt.getTime()) / 1000)
          )
          await db.roomParticipant.update({
            where: { id: participant.id },
            // activeSec is connected time for now. Phase 2 replaces this with
            // VAD-confirmed speaking time so contribution scoring cannot be
            // farmed by idling — see spec section 5.8.
            data: { activeSec: { increment: seconds } },
          })
        }
        break
      }

      case 'room_finished': {
        const slug = event.room?.name
        if (!slug) break
        const room = await db.room.findUnique({ where: { slug }, select: { id: true } })
        if (room) await markRoomEnded(room.id)
        break
      }

      case 'egress_ended': {
        const egress = event.egressInfo
        if (!egress) break
        await db.recording.updateMany({
          where: { storageKey: egress.egressId },
          data: {
            status: egress.status === 3 /* EGRESS_COMPLETE */ ? 'ready' : 'failed',
            durationSec: Number(egress.endedAt ?? 0) - Number(egress.startedAt ?? 0) || 0,
          },
        })
        break
      }

      default:
        // room_started, participant_joined, track_published and friends are
        // already covered by the token route. Ignored deliberately.
        break
    }
  } catch (err) {
    // Return 200 anyway: a 500 makes LiveKit retry, and a handler that fails
    // deterministically would then retry forever. Log and move on.
    console.error(`[livekit/webhook] handler failed for ${event.event}:`, err)
  }

  return NextResponse.json({ received: true })
}
