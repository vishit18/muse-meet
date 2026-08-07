'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

const REASONS = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Something else' },
] as const

interface ReportDialogProps {
  target: { identity: string; displayName: string }
  roomSlug: string
  onClose: () => void
}

export function ReportDialog({ target, roomSlug, onClose }: ReportDialogProps) {
  const [reason, setReason] = useState<string>('harassment')
  const [detail, setDetail] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportedUserId: target.identity,
          roomSlug,
          reason,
          detail: detail.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not send report')
      // Never confirms what will happen — that would leak moderation outcomes.
      toast.success('Report sent. Our team will review it.')
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send report')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl bg-zinc-900 ring-1 ring-zinc-700 p-4 space-y-3"
      >
        <div>
          <h2 className="text-base font-medium text-zinc-100">Report {target.displayName}</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            They will not be told who reported them.
          </p>
        </div>

        <div className="space-y-1.5">
          {REASONS.map((r) => (
            <label
              key={r.value}
              className="flex items-center gap-2 text-sm text-zinc-300 cursor-pointer"
            >
              <input
                type="radio"
                name="reason"
                value={r.value}
                checked={reason === r.value}
                onChange={() => setReason(r.value)}
                className="accent-emerald-600"
              />
              {r.label}
            </label>
          ))}
        </div>

        <textarea
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder="What happened? (optional)"
          maxLength={1000}
          rows={3}
          className="w-full rounded-md bg-zinc-950 border border-zinc-700 text-sm text-zinc-100 placeholder:text-zinc-600 p-2"
        />

        <div className="flex gap-2">
          <Button type="submit" disabled={busy} className="flex-1 bg-red-600 hover:bg-red-500">
            {busy ? 'Sending…' : 'Send report'}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose} className="text-zinc-400">
            Cancel
          </Button>
        </div>
      </form>
    </div>
  )
}
