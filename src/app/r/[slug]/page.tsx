'use client'

import { use, useState } from 'react'
import { useRouter } from 'next/navigation'

import { RoomLobby } from '@/components/room/room-lobby'
import { RoomView } from '@/components/room/room-view'
import { normaliseSlug } from '@/lib/room-utils'

/**
 * /r/[slug] — the room route.
 *
 * Replaces v1's single-page `?room=XXX` approach, which could not support
 * server rendering, per-room metadata, public room discovery, or breakout
 * navigation.
 */

interface JoinConfig {
  displayName: string
  cameraOn: boolean
  micOn: boolean
}

export default function RoomPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  const roomSlug = normaliseSlug(slug)
  const router = useRouter()

  const [config, setConfig] = useState<JoinConfig | null>(null)

  if (!config) {
    return <RoomLobby roomSlug={roomSlug} onJoin={setConfig} />
  }

  return (
    <RoomView
      // Remounts the whole view when the slug changes, which is what a
      // breakout move is. Without the key, React reuses the component and the
      // join effect — guarded to run once — never fires for the new room.
      key={roomSlug}
      roomSlug={roomSlug}
      displayName={config.displayName}
      initialCameraOn={config.cameraOn}
      initialMicOn={config.micOn}
      onLeave={() => {
        setConfig(null)
        router.push('/')
      }}
      /**
       * Breakout moves keep the display name and device choices, so we route
       * without dropping back to the lobby. RoomView has already disconnected
       * cleanly by this point.
       */
      onNavigateToRoom={(target) => router.push(`/r/${target}`)}
    />
  )
}
