import 'server-only'

import { NextResponse } from 'next/server'
import type { Room } from '@prisma/client'

import { db } from '@/lib/db'
import { getActor, type Actor } from '@/lib/auth/actor'
import { decideJoin } from './service'

/**
 * One gate for every in-room resource.
 *
 * Chat, polls and Q&A are all meeting content, so they use the same rule as
 * media: if decideJoin() would not let you into the room, you cannot read or
 * write its contents. Keeping that in one function means a new endpoint
 * cannot accidentally ship a weaker check.
 */

export interface RoomAccess {
  actor: Actor
  room: Room
  /** May run host actions: create polls, close them, mark questions answered. */
  canModerate: boolean
}

type AccessResult = RoomAccess | { error: NextResponse }

export function isDenied(result: AccessResult): result is { error: NextResponse } {
  return 'error' in result
}

/** Anyone who may be in the room. */
export async function requireRoomAccess(slug: string): Promise<AccessResult> {
  const actor = await getActor()
  if (!actor) {
    return { error: NextResponse.json({ error: 'Not in this meeting' }, { status: 403 }) }
  }

  const decision = await decideJoin(slug, actor.id)
  if (!decision.allowed) {
    const status = decision.reason === 'not-found' ? 404 : 403
    return { error: NextResponse.json({ error: 'Not in this meeting' }, { status }) }
  }

  const participant = await db.roomParticipant.findUnique({
    where: { roomId_userId: { roomId: decision.room.id, userId: actor.id } },
    select: { role: true },
  })

  /**
   * Room-level moderation follows the room, not the account type.
   *
   * An earlier version excluded guests here, which meant someone who started a
   * meeting without signing in could not remove a troll from their own room —
   * unusable for a product whose whole point is joining without an account.
   *
   * It is also unnecessary: these actions execute server-side through the
   * platform's own LiveKit credentials, so the caller's grant is irrelevant.
   * The guest ceiling in decideJoin() still applies to the LiveKit token
   * itself, and platform-wide powers (suspension, the report queue) remain
   * behind User.isAdmin.
   */
  const canModerate =
    decision.room.hostId === actor.id || participant?.role === 'COHOST'

  return { actor, room: decision.room, canModerate }
}

/** Host-only actions. */
export async function requireHost(slug: string): Promise<AccessResult> {
  const result = await requireRoomAccess(slug)
  if (isDenied(result)) return result

  if (!result.canModerate) {
    return {
      error: NextResponse.json({ error: 'Only the host can do that.' }, { status: 403 }),
    }
  }
  return result
}
