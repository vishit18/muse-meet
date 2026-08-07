'use client'

import { useEffect, useState } from 'react'
import { Loader2, LogIn, Megaphone, Split, Undo2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { Breakout } from '@/hooks/use-room-breakouts'

interface BreakoutsPanelProps {
  breakouts: Breakout[]
  isBreakout: boolean
  parentSlug: string | null
  canModerate: boolean
  participantCount: number
  onCreate: (count: number, durationSec?: number) => Promise<Breakout[]>
  onClose: () => Promise<string>
  onAnnounce: (message: string) => Promise<void>
  onVisit: (slug: string) => void
  className?: string
}

export function BreakoutsPanel({
  breakouts,
  isBreakout,
  parentSlug,
  canModerate,
  participantCount,
  onCreate,
  onClose,
  onAnnounce,
  onVisit,
  className,
}: BreakoutsPanelProps) {
  const [count, setCount] = useState(2)
  const [minutes, setMinutes] = useState(10)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const open = breakouts.length > 0

  const create = async () => {
    setBusy(true)
    try {
      await onCreate(count, minutes > 0 ? minutes * 60 : undefined)
      toast.success(`${count} breakout rooms opened`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create breakout rooms')
    } finally {
      setBusy(false)
    }
  }

  const close = async () => {
    setBusy(true)
    try {
      await onClose()
      toast.success('Everyone is being brought back')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not close breakout rooms')
    } finally {
      setBusy(false)
    }
  }

  // Inside a breakout, participants only need a way back.
  if (isBreakout) {
    return (
      <div className={cn('flex flex-col h-full p-4 gap-3', className)}>
        <div className="rounded-lg bg-zinc-900 ring-1 ring-zinc-800 p-3">
          <p className="text-sm text-zinc-200">You are in a breakout room.</p>
          <p className="text-xs text-zinc-500 mt-1">
            The host will bring everyone back when time is up.
          </p>
        </div>

        {parentSlug && (
          <Button onClick={() => onVisit(parentSlug)} variant="secondary" className="gap-2">
            <Undo2 className="w-4 h-4" />
            Return to main room
          </Button>
        )}

        {canModerate && open && (
          <Button onClick={close} disabled={busy} className="gap-2 bg-emerald-600 hover:bg-emerald-500">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />}
            Bring everyone back
          </Button>
        )}
      </div>
    )
  }

  if (!canModerate) {
    return (
      <div className={cn('flex flex-col h-full items-center justify-center p-6 text-center', className)}>
        <Split className="w-8 h-8 text-zinc-700 mb-2" />
        <p className="text-sm text-zinc-500">
          {open
            ? 'Breakout rooms are open. The host will move you shortly.'
            : 'Only the host can start breakout rooms.'}
        </p>
      </div>
    )
  }

  return (
    <div className={cn('flex flex-col h-full', className)}>
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!open ? (
          <div className="rounded-lg bg-zinc-900 ring-1 ring-zinc-800 p-3 space-y-3">
            <p className="text-sm text-zinc-300">
              Split {participantCount} {participantCount === 1 ? 'person' : 'people'} into groups.
            </p>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-500">Number of rooms</span>
              <Input
                type="number"
                min={1}
                max={20}
                value={count}
                onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                className="bg-zinc-950 border-zinc-700 text-zinc-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-500">Auto-close after (minutes, 0 for none)</span>
              <Input
                type="number"
                min={0}
                max={120}
                value={minutes}
                onChange={(e) => setMinutes(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                className="bg-zinc-950 border-zinc-700 text-zinc-100"
              />
            </label>

            <p className="text-xs text-zinc-600">
              You stay in the main room and can drop into any group.
            </p>

            <Button
              onClick={create}
              disabled={busy}
              className="w-full gap-2 bg-emerald-600 hover:bg-emerald-500"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Split className="w-4 h-4" />}
              Open breakout rooms
            </Button>
          </div>
        ) : (
          <>
            {breakouts.map((b) => (
              <div key={b.id} className="rounded-lg bg-zinc-900 ring-1 ring-zinc-800 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-100">{b.title}</p>
                    <p className="text-xs text-zinc-500">
                      {b.participants.length === 0
                        ? 'empty'
                        : b.participants.map((p) => p.name).join(', ')}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onVisit(b.slug)}
                    className="text-zinc-400 gap-1 shrink-0"
                  >
                    <LogIn className="w-4 h-4" />
                    Join
                  </Button>
                </div>
                {b.closesAt && <Countdown closesAt={b.closesAt} />}
              </div>
            ))}

            <div className="rounded-lg bg-zinc-900 ring-1 ring-zinc-800 p-3 space-y-2">
              <p className="text-xs text-zinc-500">Message every group</p>
              <div className="flex gap-2">
                <Input
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="e.g. Two minutes left"
                  maxLength={300}
                  className="bg-zinc-950 border-zinc-700 text-zinc-100"
                />
                <Button
                  onClick={async () => {
                    await onAnnounce(message)
                    setMessage('')
                    toast.success('Message sent')
                  }}
                  disabled={!message.trim()}
                  size="sm"
                  className="shrink-0"
                >
                  <Megaphone className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      {open && (
        <div className="p-3 border-t border-zinc-800">
          <Button onClick={close} disabled={busy} className="w-full gap-2 bg-emerald-600 hover:bg-emerald-500">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />}
            Bring everyone back
          </Button>
        </div>
      )}
    </div>
  )
}

function Countdown({ closesAt }: { closesAt: number }) {
  const [now, setNow] = useState(Date.now())

  // useState with a function argument is a lazy initialiser, not an effect —
  // the returned cleanup is discarded and the interval leaks on every unmount.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const left = Math.max(0, Math.round((closesAt - now) / 1000))
  const mm = String(Math.floor(left / 60)).padStart(2, '0')
  const ss = String(left % 60).padStart(2, '0')

  return (
    <p className={cn('text-xs mt-1 font-mono', left < 60 ? 'text-amber-400' : 'text-zinc-500')}>
      {left > 0 ? `${mm}:${ss} left` : 'time up'}
    </p>
  )
}
