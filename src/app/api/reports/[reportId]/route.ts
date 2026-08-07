import { NextResponse } from 'next/server'
import { z } from 'zod'

import { db } from '@/lib/db'
import { getActor } from '@/lib/auth/actor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PatchSchema = z.object({
  action: z.enum(['dismiss', 'warn', 'suspend', 'unsuspend']),
  note: z.string().max(500).optional(),
})

/**
 * Act on a report. Admins only.
 *
 * Every outcome is recorded against the report rather than just mutating the
 * user — OSA transparency duties require being able to show what was reported
 * and what was done about it, not merely the current state.
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ reportId: string }> }
) {
  const { reportId } = await params

  const actor = await getActor()
  if (!actor) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

  const me = await db.user.findUnique({
    where: { id: actor.id },
    select: { isAdmin: true },
  })
  if (!me?.isAdmin) return NextResponse.json({ error: 'Not authorised' }, { status: 403 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = PatchSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const report = await db.report.findUnique({
    where: { id: reportId },
    select: { id: true, reportedUserId: true, evidence: true },
  })
  if (!report) return NextResponse.json({ error: 'Report not found' }, { status: 404 })

  const { action, note } = parsed.data
  const now = new Date()

  const outcome = {
    ...(typeof report.evidence === 'object' && report.evidence ? report.evidence : {}),
    resolution: { action, note: note ?? null, by: actor.id, at: now.toISOString() },
  }

  if (action === 'suspend') {
    await db.$transaction([
      db.user.update({
        where: { id: report.reportedUserId },
        data: { suspendedAt: now },
      }),
      db.report.update({
        where: { id: reportId },
        data: { status: 'actioned', resolvedAt: now, evidence: outcome },
      }),
    ])
  } else if (action === 'unsuspend') {
    await db.$transaction([
      db.user.update({
        where: { id: report.reportedUserId },
        data: { suspendedAt: null },
      }),
      db.report.update({
        where: { id: reportId },
        data: { status: 'actioned', resolvedAt: now, evidence: outcome },
      }),
    ])
  } else {
    await db.report.update({
      where: { id: reportId },
      data: {
        status: action === 'dismiss' ? 'dismissed' : 'actioned',
        resolvedAt: now,
        evidence: outcome,
      },
    })
  }

  return NextResponse.json({ ok: true, action })
}
