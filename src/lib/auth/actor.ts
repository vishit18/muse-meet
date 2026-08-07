import 'server-only'

import { auth } from './index'
import { getOrCreateGuest, readGuestId } from './guest'
import { db } from '@/lib/db'

/**
 * Resolves who is making a request — a signed-in user or a guest.
 *
 * Every route asks this instead of reimplementing the fallback, so there is
 * exactly one place where "who are you" is decided. `isGuest` is carried
 * through because a few decisions depend on it (guests cannot host public
 * rooms, and are excluded from contribution scoring).
 */

export interface Actor {
  id: string
  name: string
  isGuest: boolean
}

/** Resolves without creating anything. Returns null for a brand-new visitor. */
export async function getActor(): Promise<Actor | null> {
  const session = await auth()
  if (session?.user?.id) {
    return {
      id: session.user.id,
      name: session.user.name ?? session.user.handle ?? 'User',
      isGuest: false,
    }
  }

  const guestId = await readGuestId()
  if (!guestId) return null

  const guest = await db.user.findFirst({
    where: { id: guestId, isGuest: true },
    select: { id: true, name: true },
  })
  if (!guest) return null

  return { id: guest.id, name: guest.name ?? 'Guest', isGuest: true }
}

/**
 * Resolves, creating a guest if needed. Use on routes that must succeed for
 * a first-time visitor — joining a meeting by link, or starting one.
 *
 * `displayName` is only applied to guests; a signed-in user's name comes
 * from their account.
 */
export async function requireActor(displayName?: string): Promise<Actor> {
  const existing = await getActor()
  if (existing) {
    if (existing.isGuest && displayName?.trim()) {
      return (await getOrCreateGuest(displayName)) as Actor
    }
    return existing
  }
  return (await getOrCreateGuest(displayName ?? 'Guest')) as Actor
}
