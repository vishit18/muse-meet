import 'server-only'

/**
 * LiveKit server configuration.
 *
 * Fails fast at import time in production rather than at the first join —
 * a missing secret should break the deploy, not the user's call.
 */

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`Missing required environment variable: ${name}`)
    }
    console.warn(`[livekit] ${name} is not set — joins will fail. See .env.example`)
    return ''
  }
  return value
}

export const LIVEKIT_API_KEY = required('LIVEKIT_API_KEY')
export const LIVEKIT_API_SECRET = required('LIVEKIT_API_SECRET')
export const LIVEKIT_URL = required('LIVEKIT_URL')

export const isLiveKitConfigured = Boolean(
  LIVEKIT_API_KEY && LIVEKIT_API_SECRET && LIVEKIT_URL
)

/**
 * Token lifetime. Deliberately short — tokens grant media publish rights,
 * and the client reconnects transparently. Do not raise this to "fix"
 * reconnection issues; fix the reconnection instead.
 */
export const TOKEN_TTL = '2h'
