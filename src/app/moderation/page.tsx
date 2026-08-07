'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Moderation queue.
 *
 * Admin-gated at the API, not here — this page just renders whatever
 * /api/reports returns, and that route checks User.isAdmin. Grant access with:
 *
 *   UPDATE "User" SET "isAdmin" = true WHERE email = 'you@example.com';
 *
 * A real OSA-compliant setup also needs a named responsible person and a
 * documented review SLA. This is the tooling, not the policy.
 */

interface Report {
  id: string
  reason: string
  detail: string | null
  status: string
  createdAt: number
  reported: { id: string; name: string | null; handle: string; suspendedAt: string | null }
  reporter: { id: string; name: string | null; handle: string }
  evidence: Record<string, unknown> | null
}

export default function ModerationPage() {
  const [reports, setReports] = useState<Report[]>([])
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/reports?status=${filter}`)
      if (res.status === 401 || res.status === 403) {
        setDenied(true)
        return
      }
      const data = await res.json()
      setReports(data.reports ?? [])
      setDenied(false)
    } catch {
      toast.error('Could not load reports')
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (id: string, action: string) => {
    setBusy(id)
    try {
      const res = await fetch(`/api/reports/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed')
      toast.success(`Marked ${action}`)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setBusy(null)
    }
  }

  if (denied) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center gap-3 bg-zinc-950 p-6">
        <ShieldAlert className="w-8 h-8 text-zinc-700" />
        <p className="text-sm text-zinc-400">You do not have access to the moderation queue.</p>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-zinc-950 p-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-zinc-100">Moderation queue</h1>
          <div className="flex gap-1">
            {(['open', 'all'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm',
                  filter === f ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                )}
              >
                {f === 'open' ? 'Open' : 'All'}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-5 h-5 animate-spin text-zinc-600" />
          </div>
        ) : reports.length === 0 ? (
          <p className="text-sm text-zinc-500 py-12 text-center">Nothing to review.</p>
        ) : (
          reports.map((r) => (
            <div key={r.id} className="rounded-xl bg-zinc-900 ring-1 ring-zinc-800 p-4 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-zinc-100">
                    <span className="font-medium">{r.reported.name ?? r.reported.handle}</span>
                    <span className="text-zinc-500"> reported for </span>
                    <span className="text-amber-400">{r.reason}</span>
                  </p>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    by {r.reporter.name ?? r.reporter.handle} ·{' '}
                    {new Date(r.createdAt).toLocaleString()}
                  </p>
                </div>
                <span
                  className={cn(
                    'text-[10px] uppercase tracking-wide px-2 py-0.5 rounded shrink-0',
                    r.status === 'open'
                      ? 'bg-amber-500/15 text-amber-400'
                      : 'bg-zinc-800 text-zinc-500'
                  )}
                >
                  {r.status}
                </span>
              </div>

              {r.detail && (
                <p className="text-sm text-zinc-300 bg-zinc-950 rounded-md p-2 break-words">
                  {r.detail}
                </p>
              )}

              {r.reported.suspendedAt && (
                <p className="text-xs text-red-400">This account is currently suspended.</p>
              )}

              {r.status === 'open' && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === r.id}
                    onClick={() => act(r.id, 'dismiss')}
                    className="text-zinc-400"
                  >
                    Dismiss
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === r.id}
                    onClick={() => act(r.id, 'warn')}
                    className="text-amber-400"
                  >
                    Warn
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy === r.id}
                    onClick={() => act(r.id, 'suspend')}
                    className="bg-red-600 hover:bg-red-500"
                  >
                    Suspend account
                  </Button>
                  {r.reported.suspendedAt && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === r.id}
                      onClick={() => act(r.id, 'unsuspend')}
                      className="text-emerald-400"
                    >
                      Unsuspend
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </main>
  )
}
