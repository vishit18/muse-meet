'use client'

import { useEffect, useRef } from 'react'
import { Mic, MicOff, User, Wifi, WifiOff, MonitorUp } from 'lucide-react'
import { Track, type Participant } from 'livekit-client'

import { cn } from '@/lib/utils'
import type { RoomParticipantState } from '@/hooks/use-room'

/**
 * ParticipantTile — video surface plus a persistent audio sink.
 *
 * ┌─ The v1 bug this exists to fix ─────────────────────────────┐
 * │ video-tile.tsx did:                                          │
 * │     const showVideo = stream && isCameraOn                   │
 * │     {showVideo ? <video ... /> : <Avatar />}                  │
 * │                                                              │
 * │ The remote participant's audio track was attached to that    │
 * │ same <video> element. So when someone turned their camera    │
 * │ off, the element unmounted, srcObject went null, and their   │
 * │ audio had nowhere to play — they became inaudible. Camera    │
 * │ state silently controlled audio delivery.                    │
 * │                                                              │
 * │ Here the <audio> element is mounted for the lifetime of the  │
 * │ participant and is never conditional on camera state. Video   │
 * │ stays conditional; audio never does.                         │
 * └──────────────────────────────────────────────────────────────┘
 */

interface ParticipantTileProps {
  state: RoomParticipantState
  /** Render the screen-share track instead of the camera track. */
  showScreenShare?: boolean
  className?: string
}

export function ParticipantTile({
  state,
  showScreenShare = false,
  className,
}: ParticipantTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)

  const { participant, isLocal, displayName, isCameraEnabled, isMicEnabled, isSpeaking } = state

  const videoSource = showScreenShare ? Track.Source.ScreenShare : Track.Source.Camera
  const hasVideo = showScreenShare ? state.isScreenSharing : isCameraEnabled

  // ── Video attachment ────────────────────────────────────────
  useEffect(() => {
    const el = videoRef.current
    if (!el) return

    const publication = participant.getTrackPublication(videoSource)
    const track = publication?.track
    if (!track) return

    track.attach(el)
    return () => {
      track.detach(el)
    }
  }, [participant, videoSource, hasVideo])

  // ── Audio attachment — unconditional, and never for the local
  //    participant (attaching your own mic causes feedback). ───
  useEffect(() => {
    if (isLocal) return
    const el = audioRef.current
    if (!el) return

    const attachAudio = () => {
      const publication = participant.getTrackPublication(Track.Source.Microphone)
      const track = publication?.track
      if (track) track.attach(el)
    }

    attachAudio()

    // Re-attach when the track is (re)published — e.g. after a reconnect or
    // an unmute. Without this, audio can be permanently lost mid-call.
    const onTrackSubscribed = () => attachAudio()
    participant.on('trackSubscribed', onTrackSubscribed)
    participant.on('trackUnmuted', onTrackSubscribed)

    return () => {
      participant.off('trackSubscribed', onTrackSubscribed)
      participant.off('trackUnmuted', onTrackSubscribed)
      const publication = participant.getTrackPublication(Track.Source.Microphone)
      publication?.track?.detach(el)
    }
  }, [participant, isLocal])

  // Screen-share audio rides on its own track.
  useEffect(() => {
    if (isLocal || !showScreenShare) return
    const el = audioRef.current
    if (!el) return
    const publication = participant.getTrackPublication(Track.Source.ScreenShareAudio)
    const track = publication?.track
    if (track) {
      track.attach(el)
      return () => {
        track.detach(el)
      }
    }
  }, [participant, isLocal, showScreenShare])

  const poorConnection =
    state.connectionQuality === 'poor' || state.connectionQuality === 'lost'

  return (
    <div
      className={cn(
        'relative bg-zinc-900 rounded-xl overflow-hidden ring-1 transition-all aspect-video group',
        isSpeaking && !showScreenShare
          ? 'ring-2 ring-emerald-500'
          : 'ring-zinc-800',
        className
      )}
    >
      {/*
        Always mounted, never conditional. This is the whole point of the
        component — do not move it inside the hasVideo branch.
      */}
      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}

      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          // Only the local preview is muted, to avoid hearing yourself.
          muted={isLocal}
          className={cn(
            'w-full h-full',
            showScreenShare ? 'object-contain bg-black' : 'object-cover'
          )}
          style={{
            transform: isLocal && !showScreenShare ? 'scaleX(-1)' : undefined,
          }}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-zinc-900">
          <div className="w-20 h-20 rounded-full bg-zinc-800 flex items-center justify-center ring-1 ring-zinc-700">
            <User className="w-9 h-9 text-zinc-500" />
          </div>
        </div>
      )}

      {/* Overlay */}
      <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/70 to-transparent">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-white truncate">
            {displayName}
            {isLocal && <span className="text-zinc-400 font-normal"> (you)</span>}
          </span>

          {showScreenShare && (
            <MonitorUp className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          )}

          {isMicEnabled ? (
            <Mic
              className={cn(
                'w-3.5 h-3.5 shrink-0',
                isSpeaking ? 'text-emerald-400' : 'text-zinc-400'
              )}
            />
          ) : (
            <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
          )}

          {poorConnection && (
            <span title="Poor connection" className="shrink-0">
              {state.connectionQuality === 'lost' ? (
                <WifiOff className="w-3.5 h-3.5 text-red-400" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-amber-400" />
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Audio-only sink for participants who are not rendered as a tile — for
 * example listeners in a STAGE room, or anyone scrolled out of view in a
 * large grid.
 *
 * Without this, virtualising or paginating the participant grid would mute
 * whoever is off-screen. Any future grid pagination MUST keep this mounted
 * for every participant.
 */
export function ParticipantAudioSink({ participant }: { participant: Participant }) {
  const audioRef = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return

    const attach = () => {
      const publication = participant.getTrackPublication(Track.Source.Microphone)
      publication?.track?.attach(el)
    }
    attach()

    participant.on('trackSubscribed', attach)
    participant.on('trackUnmuted', attach)
    return () => {
      participant.off('trackSubscribed', attach)
      participant.off('trackUnmuted', attach)
      participant.getTrackPublication(Track.Source.Microphone)?.track?.detach(el)
    }
  }, [participant])

  return <audio ref={audioRef} autoPlay playsInline />
}
