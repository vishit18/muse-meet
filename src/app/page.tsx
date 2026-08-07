'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Video, ArrowRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isValidSlug, normaliseSlug } from '@/lib/room-utils'

/**
 * Home — create or join a room.
 *
 * The v1 single-page `?room=XXX` flow now lives at /legacy. It still runs the
 * old mesh implementation and the v1 AI panel, kept only so the AI work is not
 * lost while Phase 2 rebuilds it on live transcription. Do not develop against
 * it — see PHASE-0-SETUP.md.
 */

export default function Home() {
  const router = useRouter()
  const [joinCode, setJoinCode] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | undefined>()

  // The slug is allocated by the server so the Room row exists before anyone
  // tries to join it. Generating it client-side would mean the first joiner
  // hits a room that is not in the database.
  const createRoom = async () => {
    setCreating(true)
    setError(undefined)
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // UNLISTED, not PRIVATE: anyone holding the link can join, but the
        // room appears in no directory. That is the Zoom/Meet model and what
        // "copy link and share it" implies.
        //
        // PRIVATE means invite-only — decideJoin() requires a pre-existing
        // RoomParticipant row, so a link alone is not enough. Do not use it
        // here until there is an invite flow, or every guest gets a 403.
        body: JSON.stringify({ visibility: 'UNLISTED', kind: 'MEETING' }),
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not start the meeting')
      router.push(`/r/${data.slug}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      setCreating(false)
    }
  }

  const joinRoom = (e: React.FormEvent) => {
    e.preventDefault()
    const slug = normaliseSlug(joinCode)
    if (!isValidSlug(slug)) return
    router.push(`/r/${slug}`)
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-zinc-950">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-emerald-600 flex items-center justify-center mx-auto">
            <Video className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-3xl font-semibold text-zinc-100">Muse Meet</h1>
          <p className="text-zinc-400">Start a meeting or join with a code.</p>
        </div>

        <div className="space-y-4">
          <Button
            onClick={createRoom}
            disabled={creating}
            className="w-full h-12 bg-emerald-600 hover:bg-emerald-500 text-white text-base"
          >
            {creating ? 'Starting…' : 'New meeting'}
          </Button>

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-zinc-800" />
            <span className="text-xs text-zinc-500">or</span>
            <div className="h-px flex-1 bg-zinc-800" />
          </div>

          <form onSubmit={joinRoom} className="flex gap-2">
            <Input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="Enter a meeting code"
              className="h-12 bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500"
            />
            <Button
              type="submit"
              disabled={!isValidSlug(joinCode)}
              variant="secondary"
              className="h-12 px-4"
              aria-label="Join meeting"
            >
              <ArrowRight className="w-5 h-5" />
            </Button>
          </form>

          {error && (
            <p className="text-sm text-red-400 text-center" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </main>
  )
}
