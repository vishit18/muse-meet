import 'server-only'

import { cookies } from 'next/headers'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'

import { db } from '@/lib/db'

/**
 * Guest sessions — join a meeting with a name, no account.
 *
 * This is the Zoom/Google Meet model, and it is the default path:
 *
 *   Joining an unlisted room by link  → guest, name only
 *   Creating a room                   → guest is fine too (rate limited)
 *   Signing in                        → optional; gets you meeting history,
 *                                       ownership across devices, and later
 *                                       the paid and creator features
 *
 * A guest is a real User row with `isGuest = true`, rather than a special
 * case threaded through the codebase. That keeps one foreign key on
 * RoomParticipant, so participant tracking, webhooks, and reconciliation all
 * work unchanged — and it means contribution scoring can simply exclude
 * guests instead of handling a null user everywhere.
 *
 * The cookie is HMAC-signed so a guest id cannot be forged or swapped for
 * someone else's. It carries no privileges by itself: role is still decided
 * server-side in decideJoin(), and guests are capped below HOST there.
 */

const COOKIE = 'muse_guest'
const MAX_AGE_SEC = 30 * 24 * 60 * 60

function secret(): string {
  const s = process.env.AUTH_SECRET
  if (!s) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('AUTH_SECRET is required to sign guest cookies')
    }
    return 'dev-only-insecure-secret'
  }
  return s
}

function sign(id: string): string {
  return createHmac('sha256', secret()).update(id).digest('base64url')
}

function verify(value: string): string | null {
  const [id, mac] = value.split('.')
  if (!id || !mac) return null

  const expected = Buffer.from(sign(id))
  const actual = Buffer.from(mac)
  if (expected.length !== actual.length) return null
  if (!timingSafeEqual(expected, actual)) return null

  return id
}

/** Reads an existing guest id from the request cookies, if valid. */
export async function readGuestId(): Promise<string | null> {
  const store = await cookies()
  const raw = store.get(COOKIE)?.value
  return raw ? verify(raw) : null
}

export interface GuestUser {
  id: string
  name: string
  isGuest: true
}

/**
 * Returns the current guest, creating one on first use.
 *
 * Pinning to a cookie matters: without it a refresh mid-call would mint a new
 * identity, leaving the old RoomParticipant row open forever and showing a
 * ghost in the room.
 */
export async function getOrCreateGuest(displayName: string): Promise<GuestUser> {
  const name = displayName.trim().slice(0, 48) || 'Guest'
  const store = await cookies()
  const existingId = await readGuestId()

  if (existingId) {
    const found = await db.user.findFirst({
      where: { id: existingId, isGuest: true },
      select: { id: true, name: true },
    })
    if (found) {
      // Let a returning guest change the name they join under.
      if (found.name !== name) {
        await db.user.update({ where: { id: found.id }, data: { name } })
      }
      return { id: found.id, name, isGuest: true }
    }
    // Cookie was valid but the row is gone (pruned, or a reset database).
    // Fall through and mint a fresh one.
  }

  const handle = `guest_${randomUUID().slice(0, 12)}`
  const user = await db.user.create({
    data: { name, handle, isGuest: true, country: process.env.DEFAULT_COUNTRY ?? 'IN' },
    select: { id: true },
  })

  store.set(COOKIE, `${user.id}.${sign(user.id)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE_SEC,
  })

  return { id: user.id, name, isGuest: true }
}

/**
 * Housekeeping: guest rows accumulate. Remove ones that never joined
 * anything and are older than a week. Run from the reconcile cron.
 */
export async function purgeStaleGuests(): Promise<number> {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const { count } = await db.user.deleteMany({
    where: {
      isGuest: true,
      createdAt: { lt: cutoff },
      participations: { none: {} },
      hostedRooms: { none: {} },
    },
  })
  return count
}
