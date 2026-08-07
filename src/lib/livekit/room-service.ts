import 'server-only'

import { RoomServiceClient } from 'livekit-server-sdk'
import { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL, isLiveKitConfigured } from './config'

/**
 * Server-side control plane: list participants, mute, remove, and (Phase 1)
 * move participants between breakout rooms.
 */

let client: RoomServiceClient | null = null

export function getRoomService(): RoomServiceClient {
  if (!isLiveKitConfigured) {
    throw new Error('LiveKit is not configured — see .env.example')
  }
  if (!client) {
    // RoomServiceClient speaks HTTP, not WebSocket.
    const httpUrl = LIVEKIT_URL.replace(/^ws/, 'http')
    client = new RoomServiceClient(httpUrl, LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
  }
  return client
}

export async function listParticipants(roomSlug: string) {
  return getRoomService().listParticipants(roomSlug)
}

/** Host moderation. Enforced server-side — the client cannot bypass it. */
export async function removeParticipant(roomSlug: string, identity: string) {
  return getRoomService().removeParticipant(roomSlug, identity)
}

export async function muteParticipantTrack(
  roomSlug: string,
  identity: string,
  trackSid: string,
  muted: boolean
) {
  return getRoomService().mutePublishedTrack(roomSlug, identity, trackSid, muted)
}

/**
 * Revoke publish rights without removing the participant — the correct
 * response to a speaker misbehaving in a public room, since removal alone
 * lets them rejoin.
 */
export async function demoteToListener(roomSlug: string, identity: string) {
  return getRoomService().updateParticipant(roomSlug, identity, undefined, {
    canPublish: false,
    canSubscribe: true,
    canPublishData: true,
  })
}

export async function promoteToSpeaker(roomSlug: string, identity: string) {
  return getRoomService().updateParticipant(roomSlug, identity, undefined, {
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  })
}
