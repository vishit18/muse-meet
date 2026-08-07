'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RoomEvent, type Room, type RemoteParticipant } from 'livekit-client'

/**
 * Polls and Q&A state.
 *
 * Rather than syncing deltas over the data channel, a change broadcasts a
 * one-byte "refresh" nudge and every client refetches. Deltas would be more
 * efficient and considerably more fragile: a dropped packet leaves a client
 * showing wrong vote counts with no way to notice. Refetching is always
 * correct, and these payloads are small and infrequent.
 *
 * The nudge is debounced so a burst of votes causes one refetch, not twenty.
 */

export interface PollOption {
  id: string
  label: string
  votes: number
}

export interface Poll {
  id: string
  question: string
  isAnonymous: boolean
  closesAt: number | null
  isClosed: boolean
  createdAt: number
  totalVotes: number
  myOptionId: string | null
  options: PollOption[]
}

export interface Question {
  id: string
  content: string
  upvotes: number
  answered: boolean
  createdAt: number
  askedBy: string
  isMine: boolean
  hasUpvoted: boolean
}

type Nudge = { type: 'refresh'; what: 'polls' | 'questions' }

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function useRoomInteractive(room: Room | null, roomSlug: string) {
  const [polls, setPolls] = useState<Poll[]>([])
  const [questions, setQuestions] = useState<Question[]>([])
  const [loading, setLoading] = useState(true)
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fetchPolls = useCallback(async () => {
    try {
      const res = await fetch(`/api/rooms/${roomSlug}/polls`)
      if (!res.ok) return
      const data = await res.json()
      setPolls(data.polls ?? [])
    } catch {
      /* transient — the next nudge or poll tick will retry */
    }
  }, [roomSlug])

  const fetchQuestions = useCallback(async () => {
    try {
      const res = await fetch(`/api/rooms/${roomSlug}/questions`)
      if (!res.ok) return
      const data = await res.json()
      setQuestions(data.questions ?? [])
    } catch {
      /* as above */
    }
  }, [roomSlug])

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchPolls(), fetchQuestions()])
    setLoading(false)
  }, [fetchPolls, fetchQuestions])

  useEffect(() => {
    if (!room) return
    void refreshAll()
  }, [room, refreshAll])

  /**
   * Closing times are server-side, but the countdown is client-side — so a
   * poll that expires while nobody interacts still needs to flip to closed.
   * One tick a second is cheap and keeps the UI honest.
   */
  useEffect(() => {
    if (polls.length === 0) return
    const hasPending = polls.some((p) => !p.isClosed && p.closesAt)
    if (!hasPending) return

    const id = setInterval(() => {
      const now = Date.now()
      setPolls((prev) =>
        prev.map((p) => (!p.isClosed && p.closesAt && p.closesAt <= now ? { ...p, isClosed: true } : p))
      )
    }, 1000)
    return () => clearInterval(id)
  }, [polls])

  // ── Refresh nudges ──────────────────────────────────────────
  useEffect(() => {
    if (!room) return

    const onData = (payload: Uint8Array, _p?: RemoteParticipant) => {
      let nudge: Nudge
      try {
        nudge = JSON.parse(decoder.decode(payload))
      } catch {
        return
      }
      if (nudge.type !== 'refresh') return

      if (debounce.current) clearTimeout(debounce.current)
      debounce.current = setTimeout(() => {
        if (nudge.what === 'polls') void fetchPolls()
        else void fetchQuestions()
      }, 250)
    }

    room.on(RoomEvent.DataReceived, onData)
    return () => {
      room.off(RoomEvent.DataReceived, onData)
      if (debounce.current) clearTimeout(debounce.current)
    }
  }, [room, fetchPolls, fetchQuestions])

  const nudge = useCallback(
    async (what: 'polls' | 'questions') => {
      if (!room) return
      const payload: Nudge = { type: 'refresh', what }
      await room.localParticipant.publishData(encoder.encode(JSON.stringify(payload)), {
        reliable: true,
      })
    },
    [room]
  )

  // ── Actions. Each refetches locally then nudges everyone else. ──
  const createPoll = useCallback(
    async (question: string, options: string[], opts?: { isAnonymous?: boolean; durationSec?: number }) => {
      const res = await fetch(`/api/rooms/${roomSlug}/polls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, options, ...opts }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not create poll')
      await fetchPolls()
      void nudge('polls')
    },
    [roomSlug, fetchPolls, nudge]
  )

  const vote = useCallback(
    async (pollId: string, optionId: string) => {
      const res = await fetch(`/api/rooms/${roomSlug}/polls/${pollId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ optionId }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not vote')
      await fetchPolls()
      void nudge('polls')
    },
    [roomSlug, fetchPolls, nudge]
  )

  const closePoll = useCallback(
    async (pollId: string) => {
      await fetch(`/api/rooms/${roomSlug}/polls/${pollId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close' }),
      })
      await fetchPolls()
      void nudge('polls')
    },
    [roomSlug, fetchPolls, nudge]
  )

  const askQuestion = useCallback(
    async (content: string) => {
      const res = await fetch(`/api/rooms/${roomSlug}/questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not post question')
      await fetchQuestions()
      void nudge('questions')
    },
    [roomSlug, fetchQuestions, nudge]
  )

  const toggleUpvote = useCallback(
    async (questionId: string) => {
      // Optimistic — upvoting should feel instant; the refetch corrects it.
      setQuestions((prev) =>
        prev.map((q) =>
          q.id === questionId
            ? { ...q, hasUpvoted: !q.hasUpvoted, upvotes: q.upvotes + (q.hasUpvoted ? -1 : 1) }
            : q
        )
      )
      await fetch(`/api/rooms/${roomSlug}/questions/${questionId}`, { method: 'POST' })
      await fetchQuestions()
      void nudge('questions')
    },
    [roomSlug, fetchQuestions, nudge]
  )

  const setAnswered = useCallback(
    async (questionId: string, answered: boolean) => {
      await fetch(`/api/rooms/${roomSlug}/questions/${questionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answered }),
      })
      await fetchQuestions()
      void nudge('questions')
    },
    [roomSlug, fetchQuestions, nudge]
  )

  const openPollCount = polls.filter((p) => !p.isClosed).length
  const unansweredCount = questions.filter((q) => !q.answered).length

  return {
    polls,
    questions,
    loading,
    openPollCount,
    unansweredCount,
    createPoll,
    vote,
    closePoll,
    askQuestion,
    toggleUpvote,
    setAnswered,
  }
}
