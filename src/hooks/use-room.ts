'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ConnectionState,
  DisconnectReason,
  LocalParticipant,
  Participant,
  RemoteParticipant,
  Room,
  RoomEvent,
  Track,
  type RoomOptions,
} from 'livekit-client'

/**
 * useRoom — media layer on the LiveKit SFU.
 *
 * Replaces the v1 full-mesh implementation: no hand-rolled offer/answer, no
 * dropped ICE candidates, managed TURN, and constant uplink regardless of
 * participant count.
 *
 * Two bugs were fixed here after the first live test. Both are easy to
 * reintroduce, so they are called out at their call sites below:
 *
 *   1. Strict Mode double-invokes effects. Joining from an effect without a
 *      guard created two Room objects that connected with the same identity,
 *      and LiveKit disconnected one of them. Symptom: joins "work" but the
 *      controls act on an orphaned room.
 *
 *   2. Creating tracks with createLocalTracks() and publishing them manually,
 *      then calling setCameraEnabled(), leaves the SDK holding a track it does
 *      not consider *the* camera track. Symptom: toggles silently no-op.
 *
 * Audio playback is deliberately not handled here — see ParticipantTile.
 */

export interface RoomParticipantState {
  identity: string
  displayName: string
  isLocal: boolean
  isSpeaking: boolean
  isCameraEnabled: boolean
  isMicEnabled: boolean
  isScreenSharing: boolean
  connectionQuality: string
  participant: Participant
}

export type JoinStatus = 'idle' | 'connecting' | 'connected' | 'error'

export interface UseRoomOptions {
  roomSlug: string
  displayName: string
  initialCameraOn?: boolean
  initialMicOn?: boolean
}

export interface MediaDiagnostics {
  /** Set when camera/mic acquisition fails. v1 degraded silently. */
  mediaError?: string
  /** True when the browser blocked audio playback — needs a user gesture. */
  needsAudioGesture: boolean
}

export function useRoom() {
  const [room, setRoom] = useState<Room | null>(null)
  const [status, setStatus] = useState<JoinStatus>('idle')
  const [error, setError] = useState<string | undefined>()
  const [participants, setParticipants] = useState<RoomParticipantState[]>([])
  const [isCameraOn, setIsCameraOn] = useState(false)
  const [isMicOn, setIsMicOn] = useState(false)
  const [isScreenSharing, setIsScreenSharing] = useState(false)
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    ConnectionState.Disconnected
  )
  /**
   * The role the server issued with our token. Used only to decide which
   * controls to render — every privileged action is re-authorised server-side,
   * so tampering with this changes the UI and nothing else.
   */
  const [myRole, setMyRole] = useState<string | null>(null)
  const [diagnostics, setDiagnostics] = useState<MediaDiagnostics>({
    needsAudioGesture: false,
  })

  const roomRef = useRef<Room | null>(null)
  const joinLockRef = useRef(false)

  // ── Participant snapshot ────────────────────────────────────
  const syncParticipants = useCallback((r: Room) => {
    const toState = (p: Participant, isLocal: boolean): RoomParticipantState => ({
      identity: p.identity,
      displayName: p.name || p.identity,
      isLocal,
      isSpeaking: p.isSpeaking,
      isCameraEnabled: p.isCameraEnabled,
      isMicEnabled: p.isMicrophoneEnabled,
      isScreenSharing: p.isScreenShareEnabled,
      connectionQuality: p.connectionQuality,
      participant: p,
    })

    const remotes = Array.from(r.remoteParticipants.values()).map((p) =>
      toState(p as RemoteParticipant, false)
    )
    setParticipants([toState(r.localParticipant as LocalParticipant, true), ...remotes])
  }, [])

  // ── Join ────────────────────────────────────────────────────
  const join = useCallback(
    async (opts: UseRoomOptions) => {
      const { roomSlug, displayName, initialCameraOn = true, initialMicOn = true } = opts

      /**
       * Idempotency guard. React Strict Mode runs effects twice in
       * development, so without this we build two Room objects and connect
       * both with the same identity — LiveKit resolves that by disconnecting
       * one, and the surviving UI ends up wired to the wrong object.
       *
       * Do not remove this, and do not rely on the effect's dependency array
       * to prevent it.
       */
      if (joinLockRef.current || roomRef.current) return
      joinLockRef.current = true

      if (!roomSlug || !displayName.trim()) {
        setError('Room and display name are required')
        setStatus('error')
        joinLockRef.current = false
        return
      }

      setError(undefined)
      setStatus('connecting')
      setDiagnostics({ needsAudioGesture: false })

      // 1. Token. No account needed — the server creates a guest from the
      //    display name. Role is decided server-side; the client cannot
      //    request one.
      let token: string
      let url: string
      try {
        const res = await fetch('/api/livekit/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomSlug, displayName: displayName.trim() }),
        })
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}))
          throw new Error(payload.error ?? `Could not join (${res.status})`)
        }
        const data = await res.json()
        token = data.token
        url = data.url
        setMyRole(data.role ?? null)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not reach the server')
        setStatus('error')
        joinLockRef.current = false
        return
      }

      if (!url) {
        setError('LiveKit URL is not configured. See .env.example.')
        setStatus('error')
        joinLockRef.current = false
        return
      }

      // 2. Room options. Simulcast lets the SFU drop a struggling participant
      //    to a lower layer instead of degrading the call for everyone —
      //    essential on Indian mobile uplink.
      const roomOptions: RoomOptions = {
        adaptiveStream: true,
        dynacast: true,
        publishDefaults: { simulcast: true },
        videoCaptureDefaults: {
          resolution: { width: 1280, height: 720, frameRate: 30 },
          facingMode: 'user',
        },
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }

      const r = new Room(roomOptions)
      roomRef.current = r

      // 3. Events wired before connecting so nothing is missed.
      r.on(RoomEvent.ParticipantConnected, () => syncParticipants(r))
        .on(RoomEvent.ParticipantDisconnected, () => syncParticipants(r))
        .on(RoomEvent.TrackSubscribed, () => syncParticipants(r))
        .on(RoomEvent.TrackUnsubscribed, () => syncParticipants(r))
        .on(RoomEvent.TrackMuted, () => syncParticipants(r))
        .on(RoomEvent.TrackUnmuted, () => syncParticipants(r))
        .on(RoomEvent.LocalTrackPublished, () => {
          setIsCameraOn(r.localParticipant.isCameraEnabled)
          setIsMicOn(r.localParticipant.isMicrophoneEnabled)
          setIsScreenSharing(r.localParticipant.isScreenShareEnabled)
          syncParticipants(r)
        })
        .on(RoomEvent.LocalTrackUnpublished, () => {
          setIsCameraOn(r.localParticipant.isCameraEnabled)
          setIsMicOn(r.localParticipant.isMicrophoneEnabled)
          setIsScreenSharing(r.localParticipant.isScreenShareEnabled)
          syncParticipants(r)
        })
        .on(RoomEvent.ActiveSpeakersChanged, () => syncParticipants(r))
        .on(RoomEvent.ConnectionQualityChanged, () => syncParticipants(r))
        .on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) => {
          setConnectionState(state)
          if (state === ConnectionState.Connected) setStatus('connected')
        })
        .on(RoomEvent.MediaDevicesError, (e: Error) => {
          setDiagnostics((d) => ({ ...d, mediaError: describeMediaError(e) }))
        })
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          setDiagnostics((d) => ({ ...d, needsAudioGesture: !r.canPlaybackAudio }))
        })
        .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          setStatus('idle')
          setParticipants([])
          roomRef.current = null
          joinLockRef.current = false
          if (reason !== undefined && reason !== DisconnectReason.CLIENT_INITIATED) {
            setError(describeDisconnect(reason))
          }
        })

      // 4. Connect, then enable devices.
      try {
        await r.connect(url, token)

        /**
         * Let LiveKit own the track lifecycle.
         *
         * The previous version called createLocalTracks() and publishTrack()
         * by hand and then called setCameraEnabled(). The SDK did not treat
         * those manually-published tracks as its camera/microphone tracks, so
         * every later toggle silently did nothing. Use these two methods and
         * nothing else — they handle getUserMedia, publishing, and muting.
         *
         * Each is wrapped separately so a blocked camera does not also cost
         * you your microphone.
         */
        try {
          await r.localParticipant.setMicrophoneEnabled(initialMicOn)
        } catch (err) {
          setDiagnostics((d) => ({ ...d, mediaError: describeMediaError(err) }))
        }
        try {
          await r.localParticipant.setCameraEnabled(initialCameraOn)
        } catch (err) {
          setDiagnostics((d) => ({ ...d, mediaError: describeMediaError(err) }))
        }

        /**
         * Remote audio needs user activation. Clicking "Join" in the lobby
         * grants sticky activation for the document, so this normally
         * succeeds — but Safari and some mobile browsers are stricter, so we
         * check the result and surface a tap-to-enable banner if it failed.
         */
        try {
          await r.startAudio()
        } catch {
          /* handled by the canPlaybackAudio check below */
        }

        setRoom(r)
        setIsCameraOn(r.localParticipant.isCameraEnabled)
        setIsMicOn(r.localParticipant.isMicrophoneEnabled)
        setStatus('connected')
        setDiagnostics((d) => ({ ...d, needsAudioGesture: !r.canPlaybackAudio }))
        syncParticipants(r)
      } catch (err) {
        console.error('[useRoom] connect failed:', err)
        setError(err instanceof Error ? err.message : 'Could not connect to the room')
        setStatus('error')
        roomRef.current = null
        joinLockRef.current = false
      }
    },
    [syncParticipants]
  )

  // ── Controls ────────────────────────────────────────────────
  const toggleCamera = useCallback(async () => {
    const r = roomRef.current
    if (!r) return
    const next = !r.localParticipant.isCameraEnabled
    try {
      // Unlike v1 (which set track.enabled = false and kept uploading black
      // frames), this stops the encoder and frees uplink.
      await r.localParticipant.setCameraEnabled(next)
      setIsCameraOn(r.localParticipant.isCameraEnabled)
      syncParticipants(r)
    } catch (err) {
      setDiagnostics((d) => ({ ...d, mediaError: describeMediaError(err) }))
    }
  }, [syncParticipants])

  const toggleMic = useCallback(async () => {
    const r = roomRef.current
    if (!r) return
    const next = !r.localParticipant.isMicrophoneEnabled
    try {
      await r.localParticipant.setMicrophoneEnabled(next)
      setIsMicOn(r.localParticipant.isMicrophoneEnabled)
      syncParticipants(r)
    } catch (err) {
      setDiagnostics((d) => ({ ...d, mediaError: describeMediaError(err) }))
    }
  }, [syncParticipants])

  const toggleScreenShare = useCallback(async () => {
    const r = roomRef.current
    if (!r) return
    const next = !r.localParticipant.isScreenShareEnabled
    try {
      await r.localParticipant.setScreenShareEnabled(next, { audio: true })
      setIsScreenSharing(r.localParticipant.isScreenShareEnabled)
      syncParticipants(r)
    } catch (err) {
      // User cancelled the picker — not worth surfacing.
      if (err instanceof Error && err.name !== 'NotAllowedError') {
        console.error('[useRoom] screen share failed:', err)
      }
    }
  }, [syncParticipants])

  /** Call from a click handler to satisfy the browser's autoplay policy. */
  const enableAudioPlayback = useCallback(async () => {
    const r = roomRef.current
    if (!r) return
    try {
      await r.startAudio()
    } finally {
      setDiagnostics((d) => ({ ...d, needsAudioGesture: !r.canPlaybackAudio }))
    }
  }, [])

  const leave = useCallback(async () => {
    const r = roomRef.current
    if (!r) return
    await r.disconnect()
    roomRef.current = null
    joinLockRef.current = false
    setRoom(null)
    setParticipants([])
    setStatus('idle')
  }, [])

  // Disconnect on unmount, or the participant lingers server-side as a ghost.
  useEffect(() => {
    return () => {
      roomRef.current?.disconnect()
      roomRef.current = null
      joinLockRef.current = false
    }
  }, [])

  const localParticipant = useMemo(() => participants.find((p) => p.isLocal), [participants])
  const remoteParticipants = useMemo(() => participants.filter((p) => !p.isLocal), [participants])
  const screenShareParticipant = useMemo(
    () => participants.find((p) => p.isScreenSharing),
    [participants]
  )

  return {
    room,
    status,
    error,
    diagnostics,
    connectionState,
    participants,
    localParticipant,
    remoteParticipants,
    screenShareParticipant,
    isCameraOn,
    isMicOn,
    isScreenSharing,
    myRole,
    join,
    leave,
    toggleCamera,
    toggleMic,
    toggleScreenShare,
    enableAudioPlayback,
  }
}

// ── Error messaging ───────────────────────────────────────────
// Users cannot act on "NotAllowedError". They can act on "your browser
// blocked camera access".

function describeMediaError(err: unknown): string {
  const name = err instanceof Error ? err.name : ''
  switch (name) {
    case 'NotAllowedError':
      return 'Camera and microphone access was blocked. Allow access in your browser settings, then rejoin.'
    case 'NotFoundError':
      return 'No camera or microphone was found on this device.'
    case 'NotReadableError':
      return 'Your camera or microphone is being used by another app. Close it and try again.'
    case 'OverconstrainedError':
      return 'Your camera does not support the requested quality.'
    case 'SecurityError':
      return 'Media access requires a secure connection. Use https or localhost.'
    default:
      return err instanceof Error ? err.message : 'Could not access camera or microphone.'
  }
}

function describeDisconnect(reason: DisconnectReason): string {
  switch (reason) {
    case DisconnectReason.ROOM_DELETED:
      return 'The host ended this meeting.'
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'You were removed from this meeting.'
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'You joined this meeting in another tab or window. Use a private window for a second participant.'
    case DisconnectReason.SERVER_SHUTDOWN:
      return 'The server restarted. Rejoin to continue.'
    case DisconnectReason.JOIN_FAILURE:
      return 'Could not join the room. Check your connection and try again.'
    default:
      return 'You were disconnected from the meeting.'
  }
}

export { Track }
