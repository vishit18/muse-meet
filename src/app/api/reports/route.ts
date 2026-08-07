import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { getActor } from '@/lib/auth/actor'
import { normaliseSlug } from '@/lib/room-utils'
import { clientKey, rateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * User reports.
 *
 * Required before public rooms can be enabled — under the UK Online Safety
 * Act a user-to-user service must provide a reporting mechanism and act on
 * what it receives. See spec §8.1.
 *
 * Reports capture a transcript-free evidence snapshot (room, time, reporter's
 * note). Once transcription lands, attach the surrounding segments here so a
 * reviewer has context without needing the recording.
 */

const CreateSchema = z.object({
  reportedUserId: z.string().min(1).max(64),
  roomSlug: z.string().min(3).max(64).optional(),
  reason: z.enum(['harassment', 'hate', 'sexual', 'violence', 'spam', 'other']),
  detail: z.string().max(1000).optional(),
})

export async function POST(req: Request) {
  // Reporting must stay cheap for real users and expensive to weaponise —
  // mass-reporting is itself a harassment vector.
  const limited = await rateLimit(`report:${clientKey(req)}`, { limit: 10, windowSec: 3600 })
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many reports. Try again later.' }, { status: 429 })
  }

  const actor = await getActor()
  if (!actor) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = CreateSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid report' }, { status: 400 })

  if (parsed.data.reportedUserId === actor.id) {
    return NextResponse.json({ error: 'You cannot report yourself' }, { status: 400 })
  }

  const target = await db.user.findUnique({
    where: { id: parsed.data.reportedUserId },
    select: { id: true },
  })
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 })

  const room = parsed.data.roomSlug
    ? await db.room.findUnique({
        where: { slug: normaliseSlug(parsed.data.roomSlug) },
        select: { id: true, title: true },
      })
    : null

  await db.report.create({
    data: {
      roomId: room?.id,
      reportedUserId: parsed.data.reportedUserId,
      reporterId: actor.id,
      reason: parsed.data.reason,
      detail: parsed.data.detail,
      evidence: {
        roomTitle: room?.title ?? null,
        reportedAt: new Date().toISOString(),
        reporterIsGuest: actor.isGuest,
      },
    },
  })

  // Deliberately does not confirm whether action was taken — that would leak
  // moderation outcomes to whoever files a report.
  return NextResponse.json({ received: true }, { status: 201 })
}

/** Moderation queue. Admins only. */
export async function GET(req: Request) {
  const actor = await getActor()
  if (!actor) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

  const me = await db.user.findUnique({
    where: { id: actor.id },
    select: { isAdmin: true },
  })
  if (!me?.isAdmin) return NextResponse.json({ error: 'Not authorised' }, { status: 403 })

  const status = new URL(req.url).searchParams.get('status') ?? 'open'

  const reports = await db.report.findMany({
    where: status === 'all' ? {} : { status },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      reason: true,
      detail: true,
      status: true,
      createdAt: true,
      roomId: true,
      evidence: true,
      reportedUser: { select: { id: true, name: true, handle: true, suspendedAt: true } },
      reporter: { select: { id: true, name: true, handle: true } },
    },
  })

  return NextResponse.json({
    reports: reports.map((r) => ({
      id: r.id,
      reason: r.reason,
      detail: r.detail,
      status: r.status,
      createdAt: r.createdAt.getTime(),
      roomId: r.roomId,
      evidence: r.evidence,
      reported: r.reportedUser,
      reporter: r.reporter,
    })),
  })
}
