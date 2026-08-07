import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'

import { reconcileActiveRooms } from '@/lib/rooms/reconcile'
import { purgeStaleGuests } from '@/lib/auth/guest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Scheduled housekeeping. Point a cron at this every 5 minutes.
 *
 *   Vercel      → vercel.json crons
 *   Self-hosted → systemd timer or k8s CronJob calling this URL
 *
 * Protected by a shared secret because it is a public URL that mutates data.
 */

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return process.env.NODE_ENV !== 'production'

  const provided = req.headers.get('authorization')?.replace('Bearer ', '') ?? ''
  const a = Buffer.from(provided)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(req: Request) {
  if (!authorised(req)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  }

  try {
    const rooms = await reconcileActiveRooms()
    // Guest rows are cheap to create and accumulate quickly. Only ones that
    // never joined or hosted anything are removed.
    const guestsPurged = await purgeStaleGuests()
    return NextResponse.json({ ok: true, ...rooms, guestsPurged })
  } catch (err) {
    console.error('[cron/reconcile] failed:', err)
    return NextResponse.json({ error: 'Reconciliation failed' }, { status: 500 })
  }
}
