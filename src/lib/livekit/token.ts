import 'server-only'

import { AccessToken, type VideoGrant } from 'livekit-server-sdk'
import { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, TOKEN_TTL } from './config'

export type Role = 'HOST' | 'COHOST' | 'SPEAKER' | 'LISTENER'

export interface TokenRequest {
  roomSlug: string
  identity: string
  displayName: string
  role: Role
  /** Serialised onto the token so every peer sees it without an extra fetch. */
  metadata?: Record<string, unknown>
}

/**
 * Role → LiveKit grants.
 *
 * The important line is LISTENER.canPublish = false. In a STAGE room this is
 * what stops an audience of 500 from publishing audio, and it is enforced
 * server-side by LiveKit — never trust the client to hide a button.
 */
function grantsForRole(roomSlug: string, role: Role): VideoGrant {
  const base: VideoGrant = {
    room: roomSlug,
    roomJoin: true,
    canSubscribe: true,
    canPublishData: true, // chat, reactions, polls, whiteboard sync
  }

  switch (role) {
    case 'HOST':
      return {
        ...base,
        canPublish: true,
        roomAdmin: true, // mute others, remove participants, move to breakouts
        roomRecord: true,
      }
    case 'COHOST':
      return { ...base, canPublish: true, roomAdmin: true }
    case 'SPEAKER':
      return { ...base, canPublish: true }
    case 'LISTENER':
      return { ...base, canPublish: false }
  }
}

export async function createAccessToken({
  roomSlug,
  identity,
  displayName,
  role,
  metadata,
}: TokenRequest): Promise<string> {
  const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name: displayName,
    ttl: TOKEN_TTL,
    metadata: metadata ? JSON.stringify(metadata) : undefined,
  })

  token.addGrant(grantsForRole(roomSlug, role))
  return token.toJwt()
}
