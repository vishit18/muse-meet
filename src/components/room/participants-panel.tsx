'use client'

import { useState } from 'react'
import { Mic, MicOff, Video, VideoOff, MoreVertical, UserMinus, Hand, VolumeX, Volume2, Ban, Flag } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { RoomParticipantState } from '@/hooks/use-room'

/**
 * Participant list with host controls.
 *
 * The buttons are hidden from non-hosts for tidiness only — the actual
 * authorisation happens in /api/rooms/[slug]/moderate, which re-checks the
 * database on every call. A user who forges a request gets a 403.
 */

interface ParticipantsPanelProps {
  participants: RoomParticipantState[]
  raisedHands: Set<string>
  roomSlug: string
  /** True when the local user may moderate. Cosmetic; the server decides. */
  canModerate: boolean
  onReport: (identity: string, displayName: string) => void
  className?: string
}

export function ParticipantsPanel({
  participants,
  raisedHands,
  roomSlug,
  canModerate,
  onReport,
  className,
}: ParticipantsPanelProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)

  const moderate = async (action: string, targetIdentity: string, label: string) => {
    setBusy(targetIdentity)
    setMenuFor(null)
    try {
      const res = await fetch(`/api/rooms/${roomSlug}/moderate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, targetIdentity }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Action failed')
      toast.success(label)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setBusy(null)
    }
  }

  // Hands first, then speakers, then everyone else — the order a host needs.
  const ordered = [...participants].sort((a, b) => {
    const handDiff = Number(raisedHands.has(b.identity)) - Number(raisedHands.has(a.identity))
    if (handDiff) return handDiff
    return Number(b.isSpeaking) - Number(a.isSpeaking)
  })

  return (
    <div className={cn('flex flex-col h-full', className)}>
      <div className="px-3 py-2 border-b border-zinc-800 text-sm text-zinc-400">
        {participants.length} in this meeting
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {ordered.map((p) => (
          <div
            key={p.identity}
            className={cn(
              'flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-zinc-800/60 relative',
              raisedHands.has(p.identity) && 'bg-amber-500/10'
            )}
          >
            <div className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center text-xs font-medium text-zinc-300 shrink-0">
              {p.displayName.slice(0, 2).toUpperCase()}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-sm text-zinc-200 truncate">
                {p.displayName}
                {p.isLocal && <span className="text-zinc-500"> (you)</span>}
              </p>
            </div>

            {raisedHands.has(p.identity) && (
              <Hand className="w-4 h-4 text-amber-400 shrink-0" aria-label="Hand raised" />
            )}
            {p.isMicEnabled ? (
              <Mic className={cn('w-4 h-4 shrink-0', p.isSpeaking ? 'text-emerald-400' : 'text-zinc-500')} />
            ) : (
              <MicOff className="w-4 h-4 text-zinc-600 shrink-0" />
            )}
            {p.isCameraEnabled ? (
              <Video className="w-4 h-4 text-zinc-500 shrink-0" />
            ) : (
              <VideoOff className="w-4 h-4 text-zinc-600 shrink-0" />
            )}

            {/* Reporting is available to everyone, not just hosts — the host
                may be the problem. Required for OSA compliance. */}
            {!p.isLocal && (
              <button
                onClick={() => onReport(p.identity, p.displayName)}
                aria-label={`Report ${p.displayName}`}
                title="Report"
                className="shrink-0 rounded-md p-1.5 text-zinc-600 hover:text-red-400 hover:bg-zinc-800"
              >
                <Flag className="w-3.5 h-3.5" />
              </button>
            )}

            {canModerate && !p.isLocal && (
              <div className="relative shrink-0">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy === p.identity}
                  onClick={() => setMenuFor(menuFor === p.identity ? null : p.identity)}
                  aria-label={`Manage ${p.displayName}`}
                  className="h-7 w-7 p-0 text-zinc-400"
                >
                  <MoreVertical className="w-4 h-4" />
                </Button>

                {menuFor === p.identity && (
                  <div className="absolute right-0 top-8 z-50 w-44 rounded-lg bg-zinc-900 ring-1 ring-zinc-700 shadow-xl py-1">
                    <MenuItem
                      icon={<VolumeX className="w-4 h-4" />}
                      label="Mute"
                      onClick={() => moderate('mute', p.identity, `${p.displayName} muted`)}
                    />
                    <MenuItem
                      icon={<MicOff className="w-4 h-4" />}
                      label="Stop them publishing"
                      onClick={() => moderate('demote', p.identity, `${p.displayName} can no longer publish`)}
                    />
                    <MenuItem
                      icon={<Volume2 className="w-4 h-4" />}
                      label="Allow publishing"
                      onClick={() => moderate('promote', p.identity, `${p.displayName} can publish`)}
                    />
                    <MenuItem
                      icon={<UserMinus className="w-4 h-4" />}
                      label="Remove"
                      destructive
                      onClick={() => moderate('remove', p.identity, `${p.displayName} removed`)}
                    />
                    {/* Removal only ends the current connection — they can
                        rejoin with the same link. Ban is what keeps them out. */}
                    <MenuItem
                      icon={<Ban className="w-4 h-4" />}
                      label="Remove and block"
                      destructive
                      onClick={() => moderate('ban', p.identity, `${p.displayName} blocked`)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function MenuItem({
  icon,
  label,
  onClick,
  destructive,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  destructive?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-zinc-800',
        destructive ? 'text-red-400' : 'text-zinc-300'
      )}
    >
      {icon}
      {label}
    </button>
  )
}
