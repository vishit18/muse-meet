'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RoomEvent, type Room, type RemoteParticipant } from 'livekit-client'

/**
 * Chat over LiveKit data channels, with a durable copy in Postgres.
 *
 * v1 ran a second realtime transport (socket.io on port 3003) purely for chat.
 * LiveKit data messages cover chat, reactions and raise-hand over the
 * connection that already exists — one transport, no extra service.
 *
 * Delivery and persistence are deliberately decoupled: the data channel makes
 * the message appear instantly for everyone in the room, and the POST is a
 * best-effort durable write. If the write fails the message is still
 * delivered, so a database hiccup never looks like a failed send.
 */

export interface ChatMessage {
  id: string
  senderIdentity: string
  senderName: string
  content: string
  timestamp: number
  isLocal: boolean
}

type WirePayload =
  | { type: 'chat'; id: string; content: string; timestamp: number }
  | { type: 'reaction'; emoji: string; timestamp: number }
  | { type: 'hand'; raised: boolean }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function useRoomChat(room: Room | null, roomSlug: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [historyLoaded, setHistoryLoaded] = useState(false)
  const seenIds = useRef<Set<string>>(new Set())

  /** Merge helper — history, live messages and the local echo can overlap. */
  const addMessage = useCallback((msg: ChatMessage, countUnread: boolean) => {
    if (seenIds.current.has(msg.id)) return
    seenIds.current.add(msg.id)
    setMessages((prev) => [...prev, msg].sort((a, b) => a.timestamp - b.timestamp))
    if (countUnread) setUnreadCount((n) => n + 1)
  }, [])

  // ── History ─────────────────────────────────────────────────
  useEffect(() => {
    if (!room || !roomSlug || historyLoaded) return
    let cancelled = false

    const load = async () => {
      try {
        const res = await fetch(`/api/rooms/${roomSlug}/messages`)
        if (!res.ok) return
        const data = await res.json()
        if (cancelled) return

        const localIdentity = room.localParticipant.identity
        for (const m of data.messages ?? []) {
          addMessage(
            {
              id: m.id,
              senderIdentity: m.senderIdentity,
              senderName: m.senderName,
              content: m.content,
              timestamp: m.timestamp,
              isLocal: m.senderIdentity === localIdentity,
            },
            false
          )
        }
      } catch {
        // History is a nice-to-have; live chat still works without it.
      } finally {
        if (!cancelled) setHistoryLoaded(true)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [room, roomSlug, historyLoaded, addMessage])

  // ── Live ────────────────────────────────────────────────────
  useEffect(() => {
    if (!room) return

    const onData = (payload: Uint8Array, participant?: RemoteParticipant) => {
      if (!participant) return
      let parsed: WirePayload
      try {
        parsed = JSON.parse(decoder.decode(payload))
      } catch {
        return
      }
      if (parsed.type !== 'chat') return

      addMessage(
        {
          id: parsed.id,
          senderIdentity: participant.identity,
          senderName: participant.name || 'Guest',
          content: parsed.content,
          timestamp: parsed.timestamp,
          isLocal: false,
        },
        true
      )
    }

    room.on(RoomEvent.DataReceived, onData)
    return () => {
      room.off(RoomEvent.DataReceived, onData)
    }
  }, [room, addMessage])

  const sendMessage = useCallback(
    async (content: string) => {
      const trimmed = content.trim()
      if (!room || !trimmed) return

      const id = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const timestamp = Date.now()
      const message: WirePayload = { type: 'chat', id, content: trimmed, timestamp }

      // Optimistic local echo — data messages are not looped back to sender.
      addMessage(
        {
          id,
          senderIdentity: room.localParticipant.identity,
          senderName: room.localParticipant.name || 'You',
          content: trimmed,
          timestamp,
          isLocal: true,
        },
        false
      )

      // RELIABLE, not LOSSY — chat must survive congestion.
      await room.localParticipant.publishData(encoder.encode(JSON.stringify(message)), {
        reliable: true,
      })

      // Durable copy. Failure here is intentionally silent: everyone already
      // has the message.
      void fetch(`/api/rooms/${roomSlug}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, content: trimmed }),
      }).catch(() => {})
    },
    [room, roomSlug, addMessage]
  )

  const markRead = useCallback(() => setUnreadCount(0), [])

  return { messages, sendMessage, unreadCount, markRead, historyLoaded }
}
