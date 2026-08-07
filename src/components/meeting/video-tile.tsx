'use client'

import { useEffect, useRef } from 'react'
import { Mic, MicOff, Video, VideoOff, User } from 'lucide-react'
import { cn } from '@/lib/utils'

interface VideoTileProps {
  stream?: MediaStream | null
  displayName: string
  isLocal?: boolean
  isCameraOn: boolean
  isMicOn: boolean
  connectionState?: RTCPeerConnectionState
  className?: string
}

const ACTIVE_STATES: RTCPeerConnectionState[] = ['connected', 'completed']

export function VideoTile({
  stream,
  displayName,
  isLocal = false,
  isCameraOn,
  isMicOn,
  connectionState,
  className,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    if (stream && isCameraOn) {
      el.srcObject = stream
      el.play().catch(() => {})
    } else {
      el.srcObject = null
    }
  }, [stream, isCameraOn])

  const showVideo = stream && isCameraOn
  const isRemoteConnecting = !isLocal && !ACTIVE_STATES.includes(connectionState as any) && !stream

  return (
    <div
      className={cn(
        'relative bg-zinc-900 rounded-xl overflow-hidden ring-1 ring-zinc-800 aspect-video group',
        className
      )}
    >
      {showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className="w-full h-full object-cover"
          style={{ transform: isLocal ? 'scaleX(-1)' : undefined }}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="h-20 w-20 rounded-full bg-gradient-to-br from-zinc-700 to-zinc-800 flex items-center justify-center ring-2 ring-zinc-700">
            <User className="h-10 w-10 text-zinc-300" />
          </div>
        </div>
      )}

      {/* Top-right: connecting indicator */}
      {isRemoteConnecting && (
        <div className="absolute top-2 right-2 bg-black/60 backdrop-blur-sm text-white text-xs px-2 py-1 rounded-md flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
          Connecting…
        </div>
      )}

      {/* Top-left: camera-off indicator for remote */}
      {!isLocal && !isCameraOn && stream && (
        <div className="absolute top-2 left-2 bg-black/60 backdrop-blur-sm text-white text-xs px-2 py-1 rounded-md flex items-center gap-1.5">
          <VideoOff className="h-3 w-3" />
          Camera off
        </div>
      )}

      {/* Bottom bar: name + mic status */}
      <div className="absolute bottom-0 left-0 right-0 p-2 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent">
        <span className="text-white text-sm font-medium truncate flex items-center gap-1.5">
          {isLocal && <span className="text-emerald-400 text-xs">(You)</span>}
          <span className="truncate">{displayName}</span>
        </span>
        <div className="flex items-center gap-1">
          {!isMicOn && (
            <div className="bg-red-500/90 rounded-md p-1">
              <MicOff className="h-3.5 w-3.5 text-white" />
            </div>
          )}
          {isMicOn && (
            <div className="bg-black/40 rounded-md p-1">
              <Mic className="h-3.5 w-3.5 text-white" />
            </div>
          )}
          {!isCameraOn && (
            <div className="bg-red-500/90 rounded-md p-1">
              <VideoOff className="h-3.5 w-3.5 text-white" />
            </div>
          )}
          {isCameraOn && (
            <div className="bg-black/40 rounded-md p-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <Video className="h-3.5 w-3.5 text-white" />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
