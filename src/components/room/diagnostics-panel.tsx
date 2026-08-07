'use client'

import { useEffect, useState } from 'react'
import { ConnectionState, Track, type Room } from 'livekit-client'
import { Activity, X } from 'lucide-react'

import { cn } from '@/lib/utils'
import type { RoomParticipantState } from '@/hooks/use-room'

/**
 * In-call diagnostics.
 *
 * The v1 failure was invisible: people joined, saw each other's names, and
 * heard nothing, with no way to tell whether the problem was ICE, tracks, or
 * playback. This makes each of those observable.
 *
 * The row that matters most is "ICE": `relay` means media is going through
 * TURN, which is what should happen on mobile data or behind corporate NAT.
 * If ICE never reaches a connected pair, that is the classic STUN-only
 * failure — the exact bug that broke v1.
 */

interface DiagnosticsPanelProps {
  room: Room | null
  participants: RoomParticipantState[]
  connectionState: ConnectionState
  onClose: () => void
}

interface Stats {
  iceCandidateType?: string
  currentRoundTripTime?: number
  availableOutgoingBitrate?: number
  packetsLost?: number
  jitter?: number
}

export function DiagnosticsPanel({
  room,
  participants,
  connectionState,
  onClose,
}: DiagnosticsPanelProps) {
  const [stats, setStats] = useState<Stats>({})

  useEffect(() => {
    if (!room) return

    const tick = async () => {
      try {
        /**
         * Read stats through a published track rather than reaching into
         * room.engine. The peer connection is private in livekit-client, and
         * poking at internals here would break on any SDK upgrade —
         * getRTCStatsReport() is the supported surface and returns the same
         * report, including the candidate-pair we care about.
         */
        const local = room.localParticipant
        const pub =
          local.getTrackPublication(Track.Source.Microphone) ??
          local.getTrackPublication(Track.Source.Camera)
        const track = pub?.track
        if (!track || typeof track.getRTCStatsReport !== 'function') return

        const report = await track.getRTCStatsReport()
        if (!report) return
        const next: Stats = {}

        report.forEach((s: any) => {
          if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated) {
            next.currentRoundTripTime = s.currentRoundTripTime
            next.availableOutgoingBitrate = s.availableOutgoingBitrate
            const local = report.get(s.localCandidateId)
            if (local) next.iceCandidateType = local.candidateType
          }
          if (s.type === 'outbound-rtp' && s.kind === 'audio') {
            next.jitter = s.jitter
          }
          if (s.type === 'remote-inbound-rtp' && s.kind === 'audio') {
            next.packetsLost = s.packetsLost
          }
        })

        setStats(next)
      } catch {
        /* stats are best-effort */
      }
    }

    void tick()
    const id = setInterval(tick, 2000)
    return () => clearInterval(id)
  }, [room])

  const iceLabel = stats.iceCandidateType
  const iceIsRelay = iceLabel === 'relay'

  return (
    <div className="absolute bottom-24 right-4 z-40 w-80 rounded-xl bg-zinc-900 ring-1 ring-zinc-700 shadow-xl text-sm">
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800">
        <span className="flex items-center gap-2 font-medium text-zinc-200">
          <Activity className="w-4 h-4" />
          Diagnostics
        </span>
        <button onClick={onClose} aria-label="Close diagnostics" className="text-zinc-500 hover:text-zinc-300">
          <X className="w-4 h-4" />
        </button>
      </div>

      <dl className="p-3 space-y-1.5">
        <Row label="Connection" value={connectionState} good={connectionState === ConnectionState.Connected} />
        <Row
          label="ICE"
          value={iceLabel ?? 'negotiating…'}
          good={Boolean(iceLabel)}
          hint={iceIsRelay ? 'via TURN relay' : iceLabel === 'host' ? 'direct, same network' : undefined}
        />
        <Row
          label="Round trip"
          value={stats.currentRoundTripTime !== undefined ? `${Math.round(stats.currentRoundTripTime * 1000)} ms` : '—'}
          good={stats.currentRoundTripTime !== undefined && stats.currentRoundTripTime < 0.3}
        />
        <Row
          label="Uplink"
          value={
            stats.availableOutgoingBitrate
              ? `${Math.round(stats.availableOutgoingBitrate / 1000)} kbps`
              : '—'
          }
        />
        <Row label="Packets lost" value={stats.packetsLost ?? '—'} good={(stats.packetsLost ?? 0) < 50} />
        <Row label="Audio playback" value={room?.canPlaybackAudio ? 'allowed' : 'blocked'} good={Boolean(room?.canPlaybackAudio)} />
      </dl>

      <div className="border-t border-zinc-800 p-3 space-y-2">
        <p className="text-xs uppercase tracking-wide text-zinc-500">Participants</p>
        {participants.map((p) => {
          const mic = p.participant.getTrackPublication(Track.Source.Microphone)
          const cam = p.participant.getTrackPublication(Track.Source.Camera)
          return (
            <div key={p.identity} className="text-xs text-zinc-400">
              <span className="text-zinc-200">{p.displayName}</span>
              {p.isLocal && <span className="text-zinc-600"> (you)</span>}
              <div className="pl-2 text-[11px] text-zinc-500">
                mic: {trackLabel(mic, p.isLocal)} · cam: {trackLabel(cam, p.isLocal)} · {p.connectionQuality}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function trackLabel(pub: unknown, isLocal: boolean): string {
  const p = pub as { isMuted?: boolean; isSubscribed?: boolean; track?: unknown } | undefined
  if (!p) return 'none'
  if (p.isMuted) return 'muted'
  if (!isLocal && !p.isSubscribed) return 'not subscribed'
  if (!p.track) return 'no track'
  return 'ok'
}

function Row({
  label,
  value,
  good,
  hint,
}: {
  label: string
  value: string | number
  good?: boolean
  hint?: string
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="text-right">
        <span className={cn('font-mono text-xs', good === undefined ? 'text-zinc-300' : good ? 'text-emerald-400' : 'text-amber-400')}>
          {value}
        </span>
        {hint && <span className="block text-[10px] text-zinc-600">{hint}</span>}
      </dd>
    </div>
  )
}
