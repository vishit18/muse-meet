'use client'

import { useEffect, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { LandingPage } from '@/components/meeting/landing-page'
import { MeetingRoom } from '@/components/meeting/meeting-room'

/**
 * ⚠️ DEPRECATED — v1 mesh implementation.
 *
 * Preserved only so the v1 AI panel (ask / summarize / fact-check / research /
 * TTS / doc upload) remains runnable while Phase 2 rebuilds those features on
 * live transcription. It still carries every defect documented in spec
 * section 1: STUN-only signalling, dropped ICE candidates, and audio attached
 * to a conditionally-rendered video element.
 *
 * Do not build on this. Delete once the AI layer has been ported.
 */

interface MeetingConfig {
  roomId: string
  displayName: string
  cameraOn: boolean
  micOn: boolean
  pendingDocs?: File[]
}

function LegacyContent() {
  const searchParams = useSearchParams()
  const roomFromUrl = searchParams.get('room')
  const [activeMeeting, setActiveMeeting] = useState<MeetingConfig | null>(null)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [activeMeeting])

  const handleEnterMeeting = (cfg: MeetingConfig) => {
    setActiveMeeting(cfg)
    const newUrl = `${window.location.pathname}?room=${encodeURIComponent(cfg.roomId)}`
    window.history.replaceState({}, '', newUrl)
  }

  const handleLeaveMeeting = () => {
    setActiveMeeting(null)
    window.history.replaceState({}, '', window.location.pathname)
  }

  if (activeMeeting) {
    return (
      <MeetingRoom
        roomId={activeMeeting.roomId}
        displayName={activeMeeting.displayName}
        initialCameraOn={activeMeeting.cameraOn}
        initialMicOn={activeMeeting.micOn}
        pendingDocs={activeMeeting.pendingDocs}
        onLeave={handleLeaveMeeting}
      />
    )
  }

  return (
    <LandingPage onEnterMeeting={handleEnterMeeting} initialRoomId={roomFromUrl || undefined} />
  )
}

export default function LegacyPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-zinc-950" />}>
      <LegacyContent />
    </Suspense>
  )
}
