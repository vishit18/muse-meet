import { createServer } from 'http'
import { Server, Socket } from 'socket.io'

// ====== Types ======
interface Participant {
  socketId: string
  peerId: string       // client-generated uuid, stable across reconnects
  displayName: string
  roomId: string
  isCameraOn: boolean
  isMicOn: boolean
  joinedAt: number
}

interface ChatMessage {
  id: string
  roomId: string
  peerId: string
  displayName: string
  content: string
  timestamp: number
  type: 'user' | 'system'
}

interface MeetingDoc {
  name: string
  content: string
  charCount: number
  uploadedBy: string
  uploadedAt: number
}

interface AIDialogueEntry {
  id: string
  roomId: string
  asker: string
  askerPeerId: string
  type: 'ask' | 'summarize' | 'fact-check' | 'research'
  question: string
  answer: string
  sources?: Array<{ title: string; url: string; host: string }>
  timestamp: number
}

interface ParticipantEvent {
  type: 'join' | 'leave'
  displayName: string
  peerId: string
  timestamp: number
}

interface RoomState {
  participants: Map<string, Participant> // keyed by socketId
  messages: ChatMessage[]
  documents: MeetingDoc[]
  aiHistory: AIDialogueEntry[]
  participantEvents: ParticipantEvent[]
}

// ====== In-memory state ======
const rooms = new Map<string, RoomState>()
const socketToRoom = new Map<string, string>() // socketId -> roomId
const socketToPeer = new Map<string, string>() // socketId -> peerId

const httpServer = createServer()
const io = new Server(httpServer, {
  path: '/',
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 15 * 1024 * 1024, // 15MB to allow TTS audio relay
})

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId)
  if (!room) {
    room = {
      participants: new Map(),
      messages: [],
      documents: [],
      aiHistory: [],
      participantEvents: [],
    }
    rooms.set(roomId, room)
  }
  return room
}

function listParticipants(roomId: string): Participant[] {
  const room = rooms.get(roomId)
  if (!room) return []
  return Array.from(room.participants.values())
}

function broadcastParticipants(socket: Socket, roomId: string) {
  // Send updated participant list to everyone in the room
  io.to(roomId).emit('participants-updated', {
    participants: listParticipants(roomId),
  })
}

function pushSystemMessage(roomId: string, content: string) {
  const room = getOrCreateRoom(roomId)
  const msg: ChatMessage = {
    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    roomId,
    peerId: 'system',
    displayName: 'System',
    content,
    timestamp: Date.now(),
    type: 'system',
  }
  room.messages.push(msg)
  io.to(roomId).emit('chat-message', msg)
}

// ====== Connection handling ======
io.on('connection', (socket: Socket) => {
  console.log(`[connect] ${socket.id}`)

  // ---- Join room ----
  socket.on(
    'join-room',
    (payload: { roomId: string; peerId: string; displayName: string; isCameraOn: boolean; isMicOn: boolean }) => {
      const { roomId, peerId, displayName, isCameraOn, isMicOn } = payload
      if (!roomId || !peerId || !displayName) {
        socket.emit('error-message', { code: 'invalid-join', message: 'Missing join parameters' })
        return
      }

      const room = getOrCreateRoom(roomId)

      // Enforce MVP capacity (2-3 participants max) — count by UNIQUE peerId, not socketId,
      // so a reconnecting user doesn't get rejected as a "new" participant.
      const uniquePeerIds = new Set(Array.from(room.participants.values()).map((p) => p.peerId))
      if (uniquePeerIds.size >= 4 && !uniquePeerIds.has(peerId)) {
        socket.emit('room-full', { roomId })
        return
      }

      // Leave any prior room
      const prevRoom = socketToRoom.get(socket.id)
      if (prevRoom && prevRoom !== roomId) {
        leaveRoom(socket, prevRoom)
      }

      // If this peerId is already in the room (reconnect / duplicate tab), evict the OLD entry first.
      // This handles page refresh, tab duplicate, etc.
      const existingEntry = Array.from(room.participants.entries()).find(
        ([, p]) => p.peerId === peerId
      )
      if (existingEntry) {
        const [oldSocketId, oldParticipant] = existingEntry
        console.log(
          `[reconnect] peerId=${peerId} rejoining; evicting stale socket ${oldSocketId} (${oldParticipant.displayName})`
        )
        // Notify others that the OLD socket left so they tear down the old peer connection
        io.to(roomId).emit('participant-left', {
          peerId: oldParticipant.peerId,
          socketId: oldSocketId,
        })
        room.participants.delete(oldSocketId)
        // Also force-disconnect the stale socket server-side
        const staleSocket = io.sockets.sockets.get(oldSocketId)
        if (staleSocket) {
          staleSocket.leave(roomId)
          staleSocket.disconnect(true)
        }
      }

      const participant: Participant = {
        socketId: socket.id,
        peerId,
        displayName,
        roomId,
        isCameraOn,
        isMicOn,
        joinedAt: Date.now(),
      }

      room.participants.set(socket.id, participant)
      socketToRoom.set(socket.id, roomId)
      socketToPeer.set(socket.id, peerId)
      socket.join(roomId)
      socket.data.roomId = roomId
      socket.data.peerId = peerId
      socket.data.displayName = displayName

      console.log(`[join] ${displayName} (${peerId}) joined room ${roomId}. Total: ${room.participants.size}`)

      // 1) Tell the new participant who is already in the room (so they can initiate WebRTC offers).
      //    Filter out ourselves (by peerId) just in case.
      const existing = listParticipants(roomId).filter((p) => p.socketId !== socket.id)
      socket.emit('room-state', {
        participants: existing,
        messages: room.messages.slice(-100), // last 100 messages
        documents: room.documents,
        aiHistory: room.aiHistory.slice(-50), // last 50 AI Q&A entries
        participantEvents: room.participantEvents.slice(-100),
        myJoinTimestamp: participant.joinedAt,
      })

      // 2) Tell everyone else that a new participant joined
      socket.to(roomId).emit('participant-joined', participant)

      // 3) Record the join event for the timeline (used by late-joiner summary)
      room.participantEvents.push({
        type: 'join',
        displayName,
        peerId,
        timestamp: participant.joinedAt,
      })
      if (room.participantEvents.length > 200) room.participantEvents.shift()

      // 4) System chat message (only if this peerId wasn't already here — avoid double "joined" spam on reconnect)
      if (!existingEntry) {
        pushSystemMessage(roomId, `${displayName} joined the meeting`)
      }

      // 4) Broadcast updated participant list
      broadcastParticipants(socket, roomId)
    }
  )

  // ---- WebRTC signaling: offer ----
  socket.on('webrtc-offer', (payload: { toSocketId: string; sdp: any }) => {
    const { toSocketId, sdp } = payload
    const sender = getParticipantBySocket(socket.id)
    if (!sender) return
    io.to(toSocketId).emit('webrtc-offer', {
      fromSocketId: socket.id,
      fromPeerId: sender.peerId,
      fromDisplayName: sender.displayName,
      sdp,
    })
  })

  // ---- WebRTC signaling: answer ----
  socket.on('webrtc-answer', (payload: { toSocketId: string; sdp: any }) => {
    io.to(payload.toSocketId).emit('webrtc-answer', {
      fromSocketId: socket.id,
      sdp: payload.sdp,
    })
  })

  // ---- WebRTC signaling: ICE candidate ----
  socket.on('webrtc-ice-candidate', (payload: { toSocketId: string; candidate: any }) => {
    io.to(payload.toSocketId).emit('webrtc-ice-candidate', {
      fromSocketId: socket.id,
      candidate: payload.candidate,
    })
  })

  // ---- Media state updates (camera / mic toggles) ----
  socket.on('media-state-change', (payload: { isCameraOn: boolean; isMicOn: boolean }) => {
    const roomId = socketToRoom.get(socket.id)
    if (!roomId) return
    const room = rooms.get(roomId)
    if (!room) return
    const p = room.participants.get(socket.id)
    if (!p) return
    p.isCameraOn = payload.isCameraOn
    p.isMicOn = payload.isMicOn
    socket.to(roomId).emit('participant-media-state', {
      peerId: p.peerId,
      isCameraOn: p.isCameraOn,
      isMicOn: p.isMicOn,
    })
  })

  // ---- Chat ----
  socket.on('send-chat', (payload: { content: string }) => {
    const roomId = socketToRoom.get(socket.id)
    if (!roomId) return
    const sender = getParticipantBySocket(socket.id)
    if (!sender || !payload.content?.trim()) return

    const msg: ChatMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      roomId,
      peerId: sender.peerId,
      displayName: sender.displayName,
      content: payload.content.trim().slice(0, 2000), // cap at 2000 chars
      timestamp: Date.now(),
      type: 'user',
    }
    const room = rooms.get(roomId)
    if (room) {
      room.messages.push(msg)
      if (room.messages.length > 500) room.messages.shift()
    }
    io.to(roomId).emit('chat-message', msg)
  })

  // ---- Upload documents (called by client AFTER extracting text via /api/ai/upload-docs) ----
  socket.on('upload-docs', (payload: { docs: Array<{ name: string; content: string; charCount: number }> }) => {
    const roomId = socketToRoom.get(socket.id)
    if (!roomId) return
    const sender = getParticipantBySocket(socket.id)
    if (!sender) return
    const room = rooms.get(roomId)
    if (!room) return

    const newDocs: MeetingDoc[] = (payload.docs || []).slice(0, 5).map((d) => ({
      name: d.name.slice(0, 200),
      content: d.content.slice(0, 20000),
      charCount: d.charCount,
      uploadedBy: sender.displayName,
      uploadedAt: Date.now(),
    }))

    // Cap total docs at 5 per room
    const remaining = 5 - room.documents.length
    const toAdd = newDocs.slice(0, Math.max(0, remaining))
    room.documents.push(...toAdd)

    console.log(`[docs] ${sender.displayName} uploaded ${toAdd.length} doc(s) to room ${roomId}`)

    // Broadcast updated docs to everyone in the room
    io.to(roomId).emit('docs-updated', { documents: room.documents })

    if (toAdd.length < newDocs.length) {
      socket.emit('upload-docs-partial', {
        added: toAdd.length,
        rejected: newDocs.length - toAdd.length,
        reason: 'Room document limit (5) reached',
      })
    }
  })

  // ---- Broadcast AI response to all other participants ----
  // (Asker calls /api/ai/* directly, then relays the Q&A to others via this event)
  socket.on('ai-broadcast', (payload: {
    type: 'ask' | 'summarize' | 'fact-check' | 'research'
    question: string
    answer: string
    sources?: Array<{ title: string; url: string; host: string }>
    audioBase64?: string // optional TTS audio so others can hear it too
  }) => {
    const roomId = socketToRoom.get(socket.id)
    if (!roomId) return
    const sender = getParticipantBySocket(socket.id)
    if (!sender) return
    const room = rooms.get(roomId)
    if (!room) return

    const entry: AIDialogueEntry = {
      id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      roomId,
      asker: sender.displayName,
      askerPeerId: sender.peerId,
      type: payload.type,
      question: payload.question.slice(0, 1000),
      answer: payload.answer.slice(0, 5000),
      sources: payload.sources?.slice(0, 8),
      timestamp: Date.now(),
    }

    room.aiHistory.push(entry)
    if (room.aiHistory.length > 200) room.aiHistory.shift()

    // Relay to OTHER participants (asker already has it locally)
    socket.to(roomId).emit('ai-dialogue', entry)
  })

  // ---- Request AI context (docs + aiHistory + participantEvents) ----
  // Used when a client needs to refresh state (e.g. after reconnect)
  socket.on('get-ai-context', () => {
    const roomId = socketToRoom.get(socket.id)
    if (!roomId) return
    const room = rooms.get(roomId)
    if (!room) return
    socket.emit('ai-context', {
      documents: room.documents,
      aiHistory: room.aiHistory.slice(-50),
      participantEvents: room.participantEvents.slice(-100),
    })
  })

  // ---- Disconnect ----
  socket.on('disconnect', () => {
    const roomId = socketToRoom.get(socket.id)
    if (roomId) {
      console.log(`[disconnect] ${socket.id} left room ${roomId}`)
      leaveRoom(socket, roomId)
    }
    socketToRoom.delete(socket.id)
    socketToPeer.delete(socket.id)
  })

  socket.on('error', (err) => {
    console.error(`[socket-error] ${socket.id}:`, err)
  })
})

function getParticipantBySocket(socketId: string): Participant | undefined {
  const roomId = socketToRoom.get(socketId)
  if (!roomId) return undefined
  return rooms.get(roomId)?.participants.get(socketId)
}

function leaveRoom(socket: Socket, roomId: string) {
  const room = rooms.get(roomId)
  if (!room) return
  const p = room.participants.get(socket.id)
  room.participants.delete(socket.id)
  socket.leave(roomId)

  if (p) {
    // Notify others so they can tear down the peer connection
    socket.to(roomId).emit('participant-left', { peerId: p.peerId, socketId: socket.id })
    pushSystemMessage(roomId, `${p.displayName} left the meeting`)

    // Record the leave event for the timeline
    room.participantEvents.push({
      type: 'leave',
      displayName: p.displayName,
      peerId: p.peerId,
      timestamp: Date.now(),
    })
    if (room.participantEvents.length > 200) room.participantEvents.shift()

    broadcastParticipants(socket, roomId)
  }

  // Clean up empty rooms (after a short delay so reconnecting users don't lose state)
  if (room.participants.size === 0) {
    rooms.delete(roomId)
    console.log(`[cleanup] room ${roomId} removed (empty)`)
  }
}

const PORT = 3003
httpServer.listen(PORT, () => {
  console.log(`Meeting signaling server running on port ${PORT}`)
})

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down...')
  httpServer.close(() => process.exit(0))
})
process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down...')
  httpServer.close(() => process.exit(0))
})
