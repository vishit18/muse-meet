'use client'

import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Video, VideoOff, AlertTriangle } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { getStoredDisplayName, storeDisplayName } from '@/lib/room-utils'

/**
 * Pre-join device check.
 *
 * v1 went straight from a name field into the call, so a blocked permission
 * or a camera held by another app only became visible once you were already
 * in the meeting — and then only as silence. Catching it here turns the most
 * common support complaint into a self-service fix.
 */

interface RoomLobbyProps {
  roomSlug: string
  onJoin: (opts: { displayName: string; cameraOn: boolean; micOn: boolean }) => void
}

export function RoomLobby({ roomSlug, onJoin }: RoomLobbyProps) {
  const [displayName, setDisplayName] = useState('')
  const [cameraOn, setCameraOn] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [permissionError, setPermissionError] = useState<string | undefined>()
  const [checking, setChecking] = useState(true)

  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  useEffect(() => {
    setDisplayName(getStoredDisplayName())
  }, [])

  // Preview stream. Released before joining so the room acquires its own.
  useEffect(() => {
    let cancelled = false

    async function start() {
      setChecking(true)
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
        setPermissionError(undefined)
      } catch (err) {
        if (cancelled) return
        const name = err instanceof Error ? err.name : ''
        setPermissionError(
          name === 'NotAllowedError'
            ? 'Camera and microphone are blocked. Allow access in your browser address bar, then reload.'
            : name === 'NotFoundError'
              ? 'No camera or microphone found. You can still join to listen and chat.'
              : name === 'NotReadableError'
                ? 'Another app is using your camera. Close it and reload.'
                : 'Could not access your camera or microphone.'
        )
        setCameraOn(false)
      } finally {
        if (!cancelled) setChecking(false)
      }
    }

    void start()
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [])

  useEffect(() => {
    streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = cameraOn))
  }, [cameraOn])

  useEffect(() => {
    streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = micOn))
  }, [micOn])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const name = displayName.trim()
    if (!name) return
    storeDisplayName(name)
    // Release the preview so the room's own capture is not fighting it.
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    onJoin({ displayName: name, cameraOn, micOn })
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-zinc-950">
      <div className="w-full max-w-4xl grid md:grid-cols-2 gap-8 items-center">
        {/* Preview */}
        <div className="space-y-3">
          <div className="relative aspect-video rounded-xl overflow-hidden bg-zinc-900 ring-1 ring-zinc-800">
            {cameraOn && !permissionError ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
                style={{ transform: 'scaleX(-1)' }}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <VideoOff className="w-10 h-10 text-zinc-600" />
              </div>
            )}

            {checking && (
              <div className="absolute inset-0 flex items-center justify-center bg-zinc-900/80">
                <div className="w-6 h-6 border-2 border-zinc-700 border-t-emerald-500 rounded-full animate-spin" />
              </div>
            )}
          </div>

          <div className="flex justify-center gap-3">
            <Button
              type="button"
              onClick={() => setMicOn((v) => !v)}
              aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
              className={cn(
                'rounded-full w-12 h-12 p-0 text-white',
                micOn ? 'bg-zinc-800 hover:bg-zinc-700' : 'bg-red-600 hover:bg-red-500'
              )}
            >
              {micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </Button>
            <Button
              type="button"
              onClick={() => setCameraOn((v) => !v)}
              disabled={Boolean(permissionError)}
              aria-label={cameraOn ? 'Turn off camera' : 'Turn on camera'}
              className={cn(
                'rounded-full w-12 h-12 p-0 text-white',
                cameraOn ? 'bg-zinc-800 hover:bg-zinc-700' : 'bg-red-600 hover:bg-red-500'
              )}
            >
              {cameraOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </Button>
          </div>

          {permissionError && (
            <div className="flex items-start gap-2 text-sm text-amber-400 bg-amber-950/40 rounded-lg p-3 ring-1 ring-amber-900/50">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{permissionError}</span>
            </div>
          )}
        </div>

        {/* Join form */}
        <form onSubmit={submit} className="space-y-5">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-100">Ready to join?</h1>
            <p className="text-sm text-zinc-400 mt-1">
              Room <span className="font-mono text-zinc-300">{roomSlug}</span>
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="displayName" className="text-zinc-300">
              Your name
            </Label>
            <Input
              id="displayName"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Priya"
              maxLength={48}
              autoFocus
              className="bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500"
            />
          </div>

          <Button
            type="submit"
            disabled={!displayName.trim()}
            className="w-full bg-emerald-600 hover:bg-emerald-500 text-white h-11"
          >
            Join meeting
          </Button>
        </form>
      </div>
    </div>
  )
}
