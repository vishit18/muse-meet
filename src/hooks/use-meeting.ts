'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { io, Socket } from 'socket.io-client'
import { generateMessageId, getOrCreatePeerId } from '@/lib/meeting-utils'

// ====== Public types ======
export interface RemoteParticipant {
  socketId: string
  peerId: string
  displayName: string
  isCameraOn: boolean
  isMicOn: boolean
  stream?: MediaStream // populated once the peer connection is established
  connectionState: RTCPeerConnectionState
}

export interface ChatMessage {
  id: string
  peerId: string
  displayName: string
  content: string
  timestamp: number
  type: 'user' | 'system'
}

export interface MeetingDoc {
  name: string
  content: string
  charCount: number
  uploadedBy: string
  uploadedAt: number
}

export type AIDialogueType = 'ask' | 'summarize' | 'fact-check' | 'research'

export interface AISource {
  title: string
  url: string
  host: string
}

export interface AIDialogueEntry {
  id: string
  asker: string
  askerPeerId: string
  type: AIDialogueType
  question: string
  answer: string
  sources?: AISource[]
  audioBase64?: string // optional TTS audio (base64 WAV)
  timestamp: number
  mine?: boolean
}

export interface ParticipantEvent {
  type: 'join' | 'leave'
  displayName: string
  peerId: string
  timestamp: number
}

export interface MeetingState {
  status: 'idle' | 'connecting' | 'connected' | 'failed' | 'ended'
  participants: RemoteParticipant[]
  messages: ChatMessage[]
  error?: string
}

// ====== Internal helpers ======
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
]

interface PeerEntry {
  pc: RTCPeerConnection
  remoteStream: MediaStream
  socketId: string
  peerId: string
  displayName: string
  renegotiationPending: boolean
}

interface JoinOptions {
  roomId: string
  displayName: string
  initialCameraOn: boolean
  initialMicOn: boolean
}

/**
 * useMeeting — full WebRTC + chat orchestrator.
 *
 * Responsibilities:
 *   - Manage local camera/mic stream
 *   - Establish RTCPeerConnection with every existing & newly-joined participant (full mesh)
 *   - Negotiate offer/answer + ICE through the signaling server
 *   - Forward chat messages
 *   - Track participant media state + connection state
 */
export function useMeeting() {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [participants, setParticipants] = useState<RemoteParticipant[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [documents, setDocuments] = useState<MeetingDoc[]>([])
  const [aiDialogue, setAiDialogue] = useState<AIDialogueEntry[]>([])
  const [participantEvents, setParticipantEvents] = useState<ParticipantEvent[]>([])
  const [myJoinTimestamp, setMyJoinTimestamp] = useState<number | undefined>()
  const [aiLoading, setAiLoading] = useState<boolean>(false)
  const [aiError, setAiError] = useState<string | undefined>()
  const [status, setStatus] = useState<MeetingState['status']>('idle')
  const [error, setError] = useState<string | undefined>()
  const [isCameraOn, setIsCameraOn] = useState(true)
  const [isMicOn, setIsMicOn] = useState(true)
  const [roomId, setRoomId] = useState<string>('')
  const [displayName, setDisplayName] = useState<string>('')

  const socketRef = useRef<Socket | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const peersRef = useRef<Map<string, PeerEntry>>(new Map()) // keyed by remote socketId
  const peerIdRef = useRef<string>('')
  const messagesRef = useRef<ChatMessage[]>([])
  const documentsRef = useRef<MeetingDoc[]>([])
  const aiDialogueRef = useRef<AIDialogueEntry[]>([])
  const participantEventsRef = useRef<ParticipantEvent[]>([])
  const myJoinTimestampRef = useRef<number | undefined>()
  const displayNameRef = useRef<string>('')

  // Keep refs in sync with state (for use inside async callbacks)
  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => { documentsRef.current = documents }, [documents])
  useEffect(() => { aiDialogueRef.current = aiDialogue }, [aiDialogue])
  useEffect(() => { participantEventsRef.current = participantEvents }, [participantEvents])
  useEffect(() => { myJoinTimestampRef.current = myJoinTimestamp }, [myJoinTimestamp])
  useEffect(() => { displayNameRef.current = displayName }, [displayName])

  // Helper: update a single participant record in state
  const patchParticipant = useCallback(
    (socketId: string, patch: Partial<RemoteParticipant>) => {
      setParticipants((prev) => {
        const idx = prev.findIndex((p) => p.socketId === socketId)
        if (idx === -1) return prev
        const next = [...prev]
        next[idx] = { ...next[idx], ...patch }
        return next
      })
    },
    []
  )

  // ====== Local media ======
  const ensureLocalStream = useCallback(async (cameraOn: boolean, micOn: boolean) => {
    if (localStreamRef.current) {
      // Reuse existing stream but update track enabled states
      localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = cameraOn))
      localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = micOn))
      return localStreamRef.current
    }
    // Try video + audio first
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      stream.getVideoTracks().forEach((t) => (t.enabled = cameraOn))
      stream.getAudioTracks().forEach((t) => (t.enabled = micOn))
      localStreamRef.current = stream
      setLocalStream(stream)
      return stream
    } catch (err: any) {
      console.warn('getUserMedia video+audio failed, trying audio-only:', err?.name)
    }
    // Fall back to audio-only
    try {
      const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioOnly.getAudioTracks().forEach((t) => (t.enabled = micOn))
      localStreamRef.current = audioOnly
      setLocalStream(audioOnly)
      setIsCameraOn(false)
      return audioOnly
    } catch (err: any) {
      console.warn('getUserMedia audio-only failed, joining as chat-only:', err?.name)
    }
    // Final fallback: chat-only mode (no camera, no mic) — the user can still see/hear others and chat
    setIsCameraOn(false)
    setIsMicOn(false)
    return null
  }, [])

  const toggleCamera = useCallback(async () => {
    const next = !isCameraOn
    setIsCameraOn(next)
    const stream = localStreamRef.current
    if (stream) {
      stream.getVideoTracks().forEach((t) => (t.enabled = next))
    }
    socketRef.current?.emit('media-state-change', { isCameraOn: next, isMicOn })
  }, [isCameraOn, isMicOn])

  const toggleMic = useCallback(() => {
    const next = !isMicOn
    setIsMicOn(next)
    const stream = localStreamRef.current
    if (stream) {
      stream.getAudioTracks().forEach((t) => (t.enabled = next))
    }
    socketRef.current?.emit('media-state-change', { isCameraOn, isMicOn: next })
  }, [isCameraOn, isMicOn])

  // ====== Peer connection management ======
  const createPeerConnection = useCallback(
    (remoteSocketId: string, remotePeerId: string, remoteDisplayName: string): RTCPeerConnection => {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })

      // Add local tracks
      const stream = localStreamRef.current
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream)
        })
      }

      const remoteStream = new MediaStream()
      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((t) => {
          if (!remoteStream.getTracks().find((x) => x.id === t.id)) {
            remoteStream.addTrack(t)
          }
        })
        patchParticipant(remoteSocketId, { stream: remoteStream })
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socketRef.current?.emit('webrtc-ice-candidate', {
            toSocketId: remoteSocketId,
            candidate: event.candidate,
          })
        }
      }

      pc.onconnectionstatechange = () => {
        patchParticipant(remoteSocketId, { connectionState: pc.connectionState })
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          console.warn(`[webrtc] peer ${remotePeerId} state=${pc.connectionState}`)
        }
      }

      // Store entry
      const entry: PeerEntry = {
        pc,
        remoteStream,
        socketId: remoteSocketId,
        peerId: remotePeerId,
        displayName: remoteDisplayName,
        renegotiationPending: false,
      }
      peersRef.current.set(remoteSocketId, entry)

      // Add to participants state
      setParticipants((prev) => {
        if (prev.find((p) => p.socketId === remoteSocketId)) return prev
        return [
          ...prev,
          {
            socketId: remoteSocketId,
            peerId: remotePeerId,
            displayName: remoteDisplayName,
            isCameraOn: true,
            isMicOn: true,
            stream: undefined,
            connectionState: pc.connectionState,
          },
        ]
      })

      return pc
    },
    [patchParticipant]
  )

  // Initiate an offer to a newly-discovered peer (we call this for existing participants when we join)
  const initiateOffer = useCallback(
    async (remoteSocketId: string, remotePeerId: string, remoteDisplayName: string) => {
      const pc = createPeerConnection(remoteSocketId, remotePeerId, remoteDisplayName)
      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        })
        await pc.setLocalDescription(offer)
        socketRef.current?.emit('webrtc-offer', { toSocketId: remoteSocketId, sdp: offer })
      } catch (err) {
        console.error('Failed to create offer:', err)
      }
    },
    [createPeerConnection]
  )

  // ====== Join meeting ======
  const join = useCallback(
    async (opts: JoinOptions) => {
      if (!opts.roomId || !opts.displayName.trim()) {
        setError('Room ID and display name are required')
        return
      }

      setError(undefined)
      setStatus('connecting')
      setRoomId(opts.roomId)
      setDisplayName(opts.displayName.trim())
      setIsCameraOn(opts.initialCameraOn)
      setIsMicOn(opts.initialMicOn)

      // Try to acquire local media — gracefully degrade to chat-only on failure
      try {
        await ensureLocalStream(opts.initialCameraOn, opts.initialMicOn)
      } catch (err: any) {
        // Should not happen anymore (ensureLocalStream catches internally), but guard anyway
        console.warn('ensureLocalStream threw unexpectedly:', err)
      }

      peerIdRef.current = getOrCreatePeerId()

      // Connect socket (path '/' + XTransformPort=3003 per Caddy gateway)
      const socket = io('/?XTransformPort=3003', {
        transports: ['websocket', 'polling'],
        forceNew: true,
        reconnection: true,
        reconnectionAttempts: 8,
        reconnectionDelay: 1000,
        timeout: 15000,
      })
      socketRef.current = socket

      socket.on('connect', () => {
        socket.emit('join-room', {
          roomId: opts.roomId,
          peerId: peerIdRef.current,
          displayName: opts.displayName.trim(),
          isCameraOn: opts.initialCameraOn,
          isMicOn: opts.initialMicOn,
        })
      })

      socket.on('connect_error', (err: any) => {
        console.error('socket connect_error:', err)
        setError('Cannot reach meeting server. Retrying...')
      })

      // Existing participants — initiate offers to each
      socket.on('room-state', (data: {
        participants: any[]
        messages: ChatMessage[]
        documents?: MeetingDoc[]
        aiHistory?: AIDialogueEntry[]
        participantEvents?: ParticipantEvent[]
        myJoinTimestamp?: number
      }) => {
        setStatus('connected')
        if (Array.isArray(data.messages)) {
          setMessages(data.messages)
        }
        if (Array.isArray(data.documents)) {
          setDocuments(data.documents)
        }
        if (Array.isArray(data.aiHistory)) {
          // Mark entries as not mine by default (server doesn't know who's asking)
          setAiDialogue(data.aiHistory.map((e) => ({ ...e, mine: e.askerPeerId === peerIdRef.current })))
        }
        if (Array.isArray(data.participantEvents)) {
          setParticipantEvents(data.participantEvents)
        }
        if (typeof data.myJoinTimestamp === 'number') {
          setMyJoinTimestamp(data.myJoinTimestamp)
        }
        data.participants.forEach((p) => {
          // Safety: never connect to a participant with our own peerId (could happen on stale server state)
          if (p.peerId === peerIdRef.current) {
            console.warn('[webrtc] skipping self-connection to peerId', p.peerId)
            return
          }
          // I (the newcomer) initiate the offer to each existing participant
          initiateOffer(p.socketId, p.peerId, p.displayName)
        })
      })

      // A new participant joined AFTER me — they will send the offer; I just register them in state
      socket.on('participant-joined', (p: any) => {
        // Safety: ignore if this is somehow us
        if (p.peerId === peerIdRef.current) {
          console.warn('[webrtc] ignoring participant-joined for self peerId', p.peerId)
          return
        }
        setParticipants((prev) => {
          if (prev.find((x) => x.socketId === p.socketId)) return prev
          return [
            ...prev,
            {
              socketId: p.socketId,
              peerId: p.peerId,
              displayName: p.displayName,
              isCameraOn: p.isCameraOn,
              isMicOn: p.isMicOn,
              stream: undefined,
              connectionState: 'new',
            },
          ]
        })
      })

      // Full participant list refresh (used for media-state sync etc.)
      // Server sends this to EVERYONE in the room, so we must filter out ourselves.
      socket.on('participants-updated', (data: { participants: any[] }) => {
        setParticipants((prev) => {
          // Filter out ourselves (by socketId AND peerId, just to be safe)
          const mySocketId = socket.id
          const myPeerId = peerIdRef.current
          const others = data.participants.filter(
            (p) => p.socketId !== mySocketId && p.peerId !== myPeerId
          )
          // Merge: keep existing streams/connectionState, update other fields
          const map = new Map(prev.map((p) => [p.socketId, p]))
          const next: RemoteParticipant[] = []
          for (const p of others) {
            const existing = map.get(p.socketId)
            next.push({
              socketId: p.socketId,
              peerId: p.peerId,
              displayName: p.displayName,
              isCameraOn: p.isCameraOn,
              isMicOn: p.isMicOn,
              stream: existing?.stream,
              connectionState: existing?.connectionState ?? 'new',
            })
          }
          return next
        })
      })

      // Receive offer from a newcomer — create answer
      socket.on('webrtc-offer', async (payload: { fromSocketId: string; fromPeerId: string; fromDisplayName: string; sdp: any }) => {
        let entry = peersRef.current.get(payload.fromSocketId)
        if (!entry) {
          // Create PC but DON'T send an offer back (the initiator already did)
          const pc = createPeerConnection(payload.fromSocketId, payload.fromPeerId, payload.fromDisplayName)
          entry = peersRef.current.get(payload.fromSocketId)!
        }
        try {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp))
          const answer = await entry.pc.createAnswer()
          await entry.pc.setLocalDescription(answer)
          socket.emit('webrtc-answer', { toSocketId: payload.fromSocketId, sdp: answer })
        } catch (err) {
          console.error('Failed to handle offer:', err)
        }
      })

      // Receive answer
      socket.on('webrtc-answer', async (payload: { fromSocketId: string; sdp: any }) => {
        const entry = peersRef.current.get(payload.fromSocketId)
        if (!entry) return
        try {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp))
        } catch (err) {
          console.error('Failed to handle answer:', err)
        }
      })

      // Receive ICE candidate
      socket.on('webrtc-ice-candidate', async (payload: { fromSocketId: string; candidate: any }) => {
        const entry = peersRef.current.get(payload.fromSocketId)
        if (!entry) return
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate))
        } catch (err) {
          console.error('Failed to add ICE candidate:', err)
        }
      })

      // Peer media state changes
      socket.on('participant-media-state', (payload: { peerId: string; isCameraOn: boolean; isMicOn: boolean }) => {
        setParticipants((prev) =>
          prev.map((p) =>
            p.peerId === payload.peerId
              ? { ...p, isCameraOn: payload.isCameraOn, isMicOn: payload.isMicOn }
              : p
          )
        )
      })

      // Participant left
      socket.on('participant-left', (payload: { peerId: string; socketId: string }) => {
        const entry = peersRef.current.get(payload.socketId)
        if (entry) {
          entry.pc.close()
          peersRef.current.delete(payload.socketId)
        }
        setParticipants((prev) => prev.filter((p) => p.socketId !== payload.socketId))
      })

      // Chat
      socket.on('chat-message', (msg: ChatMessage) => {
        setMessages((prev) => {
          // Dedupe: the server broadcasts to everyone including the sender.
          // If we already added an optimistic local copy with the same content+author within 5s, skip.
          const recent = prev[prev.length - 1]
          const isDuplicate =
            recent &&
            recent.peerId === msg.peerId &&
            recent.content === msg.content &&
            recent.type === 'user' &&
            Math.abs(recent.timestamp - msg.timestamp) < 5000
          if (isDuplicate) {
            // Replace the optimistic entry with the server's authoritative version
            return [...prev.slice(0, -1), msg]
          }
          return [...prev, msg]
        })
      })

      // Documents updated (someone uploaded new docs)
      socket.on('docs-updated', (data: { documents: MeetingDoc[] }) => {
        if (Array.isArray(data.documents)) {
          setDocuments(data.documents)
        }
      })

      // AI dialogue from another participant (they asked AI and the response is being relayed)
      socket.on('ai-dialogue', (entry: AIDialogueEntry) => {
        setAiDialogue((prev) => [...prev, { ...entry, mine: false }])
      })

      socket.on('upload-docs-partial', (data: { added: number; rejected: number; reason: string }) => {
        setAiError(`${data.reason}. Only ${data.added} doc(s) were added.`)
      })

      socket.on('room-full', () => {
        setError('This meeting is full (max 4 participants for this MVP).')
        setStatus('failed')
      })

      socket.on('error-message', (data: { code: string; message: string }) => {
        setError(data.message)
        setStatus('failed')
      })
    },
    [ensureLocalStream, createPeerConnection, initiateOffer]
  )

  // ====== Chat send ======
  const sendChat = useCallback(
    (content: string) => {
      if (!content.trim() || !socketRef.current) return
      // Optimistic local message
      const optimistic: ChatMessage = {
        id: generateMessageId(),
        peerId: peerIdRef.current,
        displayName,
        content: content.trim(),
        timestamp: Date.now(),
        type: 'user',
      }
      setMessages((prev) => [...prev, optimistic])
      socketRef.current.emit('send-chat', { content: content.trim() })
    },
    [displayName]
  )

  // ====== AI actions ======

  // Internal: build the context payload sent to AI API routes
  const buildAIContextPayload = useCallback(() => {
    return {
      askerName: displayNameRef.current || 'Participant',
      docs: documentsRef.current.map((d) => ({ name: d.name, content: d.content })),
      chatMessages: messagesRef.current.map((m) => ({
        displayName: m.displayName,
        content: m.content,
        timestamp: m.timestamp,
        type: m.type,
      })),
      aiHistory: aiDialogueRef.current.map((e) => ({
        question: e.question,
        answer: e.answer,
        asker: e.asker,
        timestamp: e.timestamp,
        type: e.type,
      })),
      participantEvents: participantEventsRef.current.map((e) => ({
        type: e.type,
        displayName: e.displayName,
        timestamp: e.timestamp,
      })),
    }
  }, [])

  // Internal: broadcast an AI dialogue entry to all other participants
  const broadcastAI = useCallback(
    (entry: {
      type: AIDialogueType
      question: string
      answer: string
      sources?: AISource[]
      audioBase64?: string
    }) => {
      socketRef.current?.emit('ai-broadcast', entry)
    },
    []
  )

  // Ask AI a question
  const askAI = useCallback(
    async (question: string, enableTTS: boolean): Promise<{ answer?: string; error?: string }> => {
      if (!question.trim()) return { error: 'Question is required' }
      setAiLoading(true)
      setAiError(undefined)
      try {
        const ctx = buildAIContextPayload()
        const res = await fetch('/api/ai/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...ctx, question, enableTTS }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || `AI request failed (${res.status})`)
        }
        const data = await res.json()
        const entry: AIDialogueEntry = {
          id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          asker: displayNameRef.current || 'Participant',
          askerPeerId: peerIdRef.current,
          type: 'ask',
          question,
          answer: data.answer,
          audioBase64: data.audioBase64,
          timestamp: data.timestamp || Date.now(),
          mine: true,
        }
        setAiDialogue((prev) => [...prev, entry])
        // Broadcast to other participants
        broadcastAI({
          type: 'ask',
          question,
          answer: data.answer,
          sources: data.sources,
          audioBase64: data.audioBase64,
        })
        return { answer: data.answer }
      } catch (err: any) {
        const msg = err?.message || 'AI request failed'
        setAiError(msg)
        return { error: msg }
      } finally {
        setAiLoading(false)
      }
    },
    [buildAIContextPayload, broadcastAI]
  )

  // Summarize meeting (full or since user's join time)
  const summarizeMeeting = useCallback(
    async (mode: 'full' | 'since', enableTTS: boolean): Promise<{ summary?: string; error?: string }> => {
      setAiLoading(true)
      setAiError(undefined)
      try {
        const ctx = buildAIContextPayload()
        const sinceTimestamp = mode === 'since' ? myJoinTimestampRef.current : undefined
        const res = await fetch('/api/ai/summarize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...ctx, mode, sinceTimestamp, enableTTS }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || `AI summarize failed (${res.status})`)
        }
        const data = await res.json()
        const question = mode === 'since' ? 'What did I miss while I was away?' : 'Summarize the meeting so far.'
        const entry: AIDialogueEntry = {
          id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          asker: displayNameRef.current || 'Participant',
          askerPeerId: peerIdRef.current,
          type: 'summarize',
          question,
          answer: data.summary,
          audioBase64: data.audioBase64,
          timestamp: data.timestamp || Date.now(),
          mine: true,
        }
        setAiDialogue((prev) => [...prev, entry])
        broadcastAI({
          type: 'summarize',
          question,
          answer: data.summary,
          audioBase64: data.audioBase64,
        })
        return { summary: data.summary }
      } catch (err: any) {
        const msg = err?.message || 'AI summarize failed'
        setAiError(msg)
        return { error: msg }
      } finally {
        setAiLoading(false)
      }
    },
    [buildAIContextPayload, broadcastAI]
  )

  // Fact-check a claim
  const factCheck = useCallback(
    async (claim: string, enableTTS: boolean): Promise<{ verdict?: string; sources?: AISource[]; error?: string }> => {
      if (!claim.trim()) return { error: 'Claim is required' }
      setAiLoading(true)
      setAiError(undefined)
      try {
        const ctx = buildAIContextPayload()
        const res = await fetch('/api/ai/fact-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...ctx, claim, enableTTS }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || `Fact-check failed (${res.status})`)
        }
        const data = await res.json()
        const entry: AIDialogueEntry = {
          id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          asker: displayNameRef.current || 'Participant',
          askerPeerId: peerIdRef.current,
          type: 'fact-check',
          question: claim,
          answer: data.verdict,
          sources: data.sources,
          audioBase64: data.audioBase64,
          timestamp: data.timestamp || Date.now(),
          mine: true,
        }
        setAiDialogue((prev) => [...prev, entry])
        broadcastAI({
          type: 'fact-check',
          question: claim,
          answer: data.verdict,
          sources: data.sources,
          audioBase64: data.audioBase64,
        })
        return { verdict: data.verdict, sources: data.sources }
      } catch (err: any) {
        const msg = err?.message || 'Fact-check failed'
        setAiError(msg)
        return { error: msg }
      } finally {
        setAiLoading(false)
      }
    },
    [buildAIContextPayload, broadcastAI]
  )

  // Research a topic
  const research = useCallback(
    async (topic: string, enableTTS: boolean): Promise<{ synthesis?: string; sources?: AISource[]; error?: string }> => {
      if (!topic.trim()) return { error: 'Topic is required' }
      setAiLoading(true)
      setAiError(undefined)
      try {
        const ctx = buildAIContextPayload()
        const res = await fetch('/api/ai/research', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...ctx, topic, enableTTS }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || `Research failed (${res.status})`)
        }
        const data = await res.json()
        const entry: AIDialogueEntry = {
          id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          asker: displayNameRef.current || 'Participant',
          askerPeerId: peerIdRef.current,
          type: 'research',
          question: topic,
          answer: data.synthesis,
          sources: data.sources,
          audioBase64: data.audioBase64,
          timestamp: data.timestamp || Date.now(),
          mine: true,
        }
        setAiDialogue((prev) => [...prev, entry])
        broadcastAI({
          type: 'research',
          question: topic,
          answer: data.synthesis,
          sources: data.sources,
          audioBase64: data.audioBase64,
        })
        return { synthesis: data.synthesis, sources: data.sources }
      } catch (err: any) {
        const msg = err?.message || 'Research failed'
        setAiError(msg)
        return { error: msg }
      } finally {
        setAiLoading(false)
      }
    },
    [buildAIContextPayload, broadcastAI]
  )

  // Upload documents (extracts text client-side via API, then notifies server)
  const uploadDocuments = useCallback(
    async (files: File[]): Promise<{ added?: number; error?: string }> => {
      if (!files || files.length === 0) return { error: 'No files provided' }
      setAiLoading(true)
      setAiError(undefined)
      try {
        const formData = new FormData()
        for (const f of files) formData.append('files', f)
        const res = await fetch('/api/ai/upload-docs', {
          method: 'POST',
          body: formData,
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err.error || `Upload failed (${res.status})`)
        }
        const data = await res.json()
        if (!data.docs || data.docs.length === 0) {
          throw new Error(data.errors?.[0]?.error || 'No documents could be extracted')
        }
        // Send to server, which broadcasts to all participants
        socketRef.current?.emit('upload-docs', {
          docs: data.docs.map((d: any) => ({
            name: d.name,
            content: d.content,
            charCount: d.charCount,
          })),
        })
        return { added: data.docs.length }
      } catch (err: any) {
        const msg = err?.message || 'Upload failed'
        setAiError(msg)
        return { error: msg }
      } finally {
        setAiLoading(false)
      }
    },
    []
  )

  // ====== Leave ======
  const leave = useCallback(() => {
    peersRef.current.forEach((entry) => {
      try {
        entry.pc.close()
      } catch {}
    })
    peersRef.current.clear()
    localStreamRef.current?.getTracks().forEach((t) => t.stop())
    localStreamRef.current = null
    setLocalStream(null)
    setParticipants([])
    setMessages([])
    setDocuments([])
    setAiDialogue([])
    setParticipantEvents([])
    setMyJoinTimestamp(undefined)
    setAiLoading(false)
    setAiError(undefined)
    setStatus('ended')
    if (socketRef.current) {
      socketRef.current.disconnect()
      socketRef.current = null
    }
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      peersRef.current.forEach((entry) => {
        try {
          entry.pc.close()
        } catch {}
      })
      peersRef.current.clear()
      localStreamRef.current?.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
      socketRef.current?.disconnect()
      socketRef.current = null
    }
  }, [])

  return {
    // state
    status,
    error,
    roomId,
    displayName,
    localStream,
    participants,
    messages,
    isCameraOn,
    isMicOn,
    // AI state
    documents,
    aiDialogue,
    aiLoading,
    aiError,
    myJoinTimestamp,
    // actions
    join,
    leave,
    toggleCamera,
    toggleMic,
    sendChat,
    // AI actions
    askAI,
    summarizeMeeting,
    factCheck,
    research,
    uploadDocuments,
  }
}
