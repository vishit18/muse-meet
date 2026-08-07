'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RoomEvent, type Room, type RemoteParticipant } from 'livekit-client'

/**
 * Ephemeral in-meeting signals: raise hand and emoji reactions.
 *
 * Deliberately not persisted. A raised hand is only meaningful while the
 * meeting is happening, and storing every 👍 would add write load and a
 * retention obligation for data nobody will ever read back.
 *
 * Reactions use LOSSY delivery — dropping one under congestion is strictly
 * better than delaying audio. Hand state uses RELIABLE, because a hand that
 * silently fails to lower stays wrong until the meeting ends.
 */

export interface Reaction {
  id: string
  identity: string
  displayName: string
  emoji: string
}

export const REACTION_EMOJIS = ['👍', '👏', '😂', '🎉', '❤️', '😮'] as const

type Signal =
  | { type: 'reaction'; emoji: string }
  | { type: 'hand'; raised: boolean }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const REACTION_TTL_MS = 4000

export function useRoomSignals(room: Room | null) {
  const [reactions, setReactions] = useState<Reaction[]>([])
  const [raisedHands, setRaisedHands] = useState<Set<string>>(new Set())
  const [myHandRaised, setMyHandRaised] = useState(false)
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const pushReaction = useCallback((identity: string, displayName: string, emoji: string) => {
    const id = `r_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    setReactions((prev) => [...prev, { id, identity, displayName, emoji }])
    const t = setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== id))
      timers.current.delete(id)
    }, REACTION_TTL_MS)
    timers.current.set(id, t)
  }, [])

  useEffect(() => {
    if (!room) return

    const onData = (payload: Uint8Array, participant?: RemoteParticipant) => {
      if (!participant) return
      let signal: Signal
      try {
        signal = JSON.parse(decoder.decode(payload))
      } catch {
        return
      }

      if (signal.type === 'reaction') {
        pushReaction(participant.identity, participant.name || 'Guest', signal.emoji)
      } else if (signal.type === 'hand') {
        setRaisedHands((prev) => {
          const next = new Set(prev)
          if (signal.raised) next.add(participant.identity)
          else next.delete(participant.identity)
          return next
        })
      }
    }

    // Clear a participant's hand when they leave, or it lingers forever.
    const onLeft = (participant: RemoteParticipant) => {
      setRaisedHands((prev) => {
        if (!prev.has(participant.identity)) return prev
        const next = new Set(prev)
        next.delete(participant.identity)
        return next
      })
    }

    room.on(RoomEvent.DataReceived, onData)
    room.on(RoomEvent.ParticipantDisconnected, onLeft)
    return () => {
      room.off(RoomEvent.DataReceived, onData)
      room.off(RoomEvent.ParticipantDisconnected, onLeft)
    }
  }, [room, pushReaction])

  // Clear pending timers on unmount.
  useEffect(() => {
    const map = timers.current
    return () => {
      map.forEach((t) => clearTimeout(t))
      map.clear()
    }
  }, [])

  const sendReaction = useCallback(
    async (emoji: string) => {
      if (!room) return
      const payload: Signal = { type: 'reaction', emoji }
      // Lossy: never delay media for an emoji.
      await room.localParticipant.publishData(encoder.encode(JSON.stringify(payload)), {
        reliable: false,
      })
      pushReaction(room.localParticipant.identity, 'You', emoji)
    },
    [room, pushReaction]
  )

  const toggleHand = useCallback(async () => {
    if (!room) return
    const raised = !myHandRaised
    setMyHandRaised(raised)

    setRaisedHands((prev) => {
      const next = new Set(prev)
      if (raised) next.add(room.localParticipant.identity)
      else next.delete(room.localParticipant.identity)
      return next
    })

    const payload: Signal = { type: 'hand', raised }
    // Reliable: a hand that fails to lower stays wrong for the whole meeting.
    await room.localParticipant.publishData(encoder.encode(JSON.stringify(payload)), {
      reliable: true,
    })
  }, [room, myHandRaised])

  return { reactions, raisedHands, myHandRaised, sendReaction, toggleHand }
}
