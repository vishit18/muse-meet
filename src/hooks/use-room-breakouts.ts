'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RoomEvent, type Room, type RemoteParticipant } from 'livekit-client'

/**
 * Breakout rooms, client side.
 *
 * LiveKit has no "move participant" primitive — rooms are independent. A move
 * is: the server grants access, the host broadcasts a signal, and each client
 * disconnects and navigates to the new slug.
 *
 * ⚠️ The disconnect must complete BEFORE navigating. Next's client router does
 * not unmount fast enough to guarantee the room's cleanup effect runs first,
 * and a socket that closes by page-teardown rather than by `disconnect()`
 * leaves the participant lingering server-side for ~30 seconds. Everyone else
 * sees a ghost in the room they just left.
 */

export interface Breakout {
  id: string
  slug: string
  title: string
  closesAt: number | null
  participants: { userId: string; name: string }[]
}

interface BreakoutState {
  breakouts: Breakout[]
  isBreakout: boolean
  parentSlug: string | null
  myBreakoutSlug: string | null
}

type Signal =
  | { type: 'breakout-move'; targetSlug: string; forUserId?: string }
  | { type: 'breakout-closed'; parentSlug: string }
  | { type: 'breakout-announce'; message: string }
  | { type: 'refresh'; what: 'breakouts' }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function useRoomBreakouts(
  room: Room | null,
  roomSlug: string,
  /** Disconnects cleanly, then navigates. Supplied by RoomView. */
  onMoveToRoom: (slug: string) => void
) {
  const [state, setState] = useState<BreakoutState>({
    breakouts: [],
    isBreakout: false,
    parentSlug: null,
    myBreakoutSlug: null,
  })
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [pendingMove, setPendingMove] = useState<string | null>(null)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/rooms/${roomSlug}/breakouts`)
      if (!res.ok) return
      const data = await res.json()
      setState({
        breakouts: data.breakouts ?? [],
        isBreakout: Boolean(data.isBreakout),
        parentSlug: data.parentSlug ?? null,
        myBreakoutSlug: data.myBreakoutSlug ?? null,
      })
    } catch {
      /* transient */
    }
  }, [roomSlug])

  useEffect(() => {
    if (!room) return
    void refresh()
  }, [room, refresh])

  const nudge = useCallback(
    async (signal: Signal) => {
      if (!room) return
      await room.localParticipant.publishData(encoder.encode(JSON.stringify(signal)), {
        reliable: true,
      })
    },
    [room]
  )

  // ── Incoming signals ────────────────────────────────────────
  useEffect(() => {
    if (!room) return

    const onData = (payload: Uint8Array, _p?: RemoteParticipant) => {
      let signal: Signal
      try {
        signal = JSON.parse(decoder.decode(payload))
      } catch {
        return
      }

      const me = room.localParticipant.identity

      switch (signal.type) {
        case 'breakout-move':
          // A move can target one person or everyone.
          if (!signal.forUserId || signal.forUserId === me) {
            setPendingMove(signal.targetSlug)
          }
          break

        case 'breakout-closed':
          setPendingMove(signal.parentSlug)
          break

        case 'breakout-announce':
          setAnnouncement(signal.message)
          setTimeout(() => setAnnouncement(null), 10000)
          break

        case 'refresh':
          if (signal.what !== 'breakouts') return
          if (debounce.current) clearTimeout(debounce.current)
          debounce.current = setTimeout(() => void refresh(), 250)
          break
      }
    }

    room.on(RoomEvent.DataReceived, onData)
    return () => {
      room.off(RoomEvent.DataReceived, onData)
      if (debounce.current) clearTimeout(debounce.current)
    }
  }, [room, refresh])

  /**
   * Act on a pending move. Kept as state rather than navigating straight from
   * the data handler so the disconnect is awaited — see the warning above.
   */
  useEffect(() => {
    if (!pendingMove) return
    const target = pendingMove
    setPendingMove(null)
    onMoveToRoom(target)
  }, [pendingMove, onMoveToRoom])

  // ── Host actions ────────────────────────────────────────────
  const createBreakouts = useCallback(
    async (count: number, durationSec?: number) => {
      const res = await fetch(`/api/rooms/${roomSlug}/breakouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count, autoAssign: true, durationSec }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Could not create breakout rooms')

      await refresh()
      void nudge({ type: 'refresh', what: 'breakouts' })

      // Tell each assigned participant where to go. The host stays put.
      for (const b of data.breakouts ?? []) {
        for (const p of b.participants ?? []) {
          void nudge({ type: 'breakout-move', targetSlug: b.slug, forUserId: p.userId })
        }
      }
      return data.breakouts as Breakout[]
    },
    [roomSlug, refresh, nudge]
  )

  const closeBreakouts = useCallback(async () => {
    const res = await fetch(`/api/rooms/${roomSlug}/breakouts`, { method: 'DELETE' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error ?? 'Could not close breakout rooms')

    // Everyone in a child room is listening for this.
    void nudge({ type: 'breakout-closed', parentSlug: data.parentSlug })
    await refresh()
    return data.parentSlug as string
  }, [roomSlug, nudge, refresh])

  const announce = useCallback(
    async (message: string) => {
      const trimmed = message.trim().slice(0, 300)
      if (!trimmed) return
      void nudge({ type: 'breakout-announce', message: trimmed })
      setAnnouncement(trimmed)
      setTimeout(() => setAnnouncement(null), 10000)
    },
    [nudge]
  )

  /** Host visiting a group. Same clean-disconnect path as an assigned move. */
  const visitBreakout = useCallback(
    (slug: string) => {
      onMoveToRoom(slug)
    },
    [onMoveToRoom]
  )

  return {
    ...state,
    announcement,
    refresh,
    createBreakouts,
    closeBreakouts,
    announce,
    visitBreakout,
  }
}
