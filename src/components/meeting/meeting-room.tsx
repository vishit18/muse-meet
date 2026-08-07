'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  PhoneOff,
  MessageSquare,
  Copy,
  Check,
  Users,
  Shield,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toast } from 'sonner'
import { VideoTile } from './video-tile'
import { ChatPanel } from './chat-panel'
import { AIAssistantPanel } from './ai-assistant-panel'
import { useMeeting } from '@/hooks/use-meeting'
import { cn } from '@/lib/utils'

interface MeetingRoomProps {
  roomId: string
  displayName: string
  initialCameraOn: boolean
  initialMicOn: boolean
  pendingDocs?: File[]
  onLeave: () => void
}

export function MeetingRoom({
  roomId,
  displayName,
  initialCameraOn,
  initialMicOn,
  pendingDocs,
  onLeave,
}: MeetingRoomProps) {
  const meeting = useMeeting()
  // On mobile (< 640px), default sidebar closed so video is visible first.
  // On desktop, default sidebar open.
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    return window.innerWidth >= 640
  })
  // Which sidebar tab is active: 'chat' or 'ai'
  const [sidebarTab, setSidebarTab] = useState<'chat' | 'ai'>('chat')
  const [copied, setCopied] = useState(false)
  const docsUploadedRef = useRef(false)

  // Determine if this user joined late (after at least one other participant had a chance to discuss)
  // Simple heuristic: if there are existing AI dialogue entries OR chat messages from BEFORE my join timestamp
  const hasJoinedLate = !!(
    meeting.myJoinTimestamp &&
    (meeting.aiDialogue.some((e) => e.timestamp < meeting.myJoinTimestamp!) ||
      meeting.messages.some((m) => m.timestamp < meeting.myJoinTimestamp! && m.type === 'user'))
  )

  // Kick off join exactly once on mount
  useEffect(() => {
    meeting.join({
      roomId,
      displayName,
      initialCameraOn,
      initialMicOn,
    })
  }, [])

  // Upload any pending documents (selected on landing page) once we're connected
  useEffect(() => {
    if (!pendingDocs || pendingDocs.length === 0) return
    if (meeting.status !== 'connected') return
    // Only run once per meeting session
    if (docsUploadedRef.current) return
    docsUploadedRef.current = true
    meeting.uploadDocuments(pendingDocs).then((r) => {
      if (r.error) toast.error(`Doc upload failed: ${r.error}`)
      else if (r.added) toast.success(`AI loaded ${r.added} document${r.added === 1 ? '' : 's'}`)
    })
  }, [meeting.status, pendingDocs, meeting])

  const inviteLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
      : ''

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink)
      setCopied(true)
      toast.success('Invite link copied to clipboard')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Failed to copy. Copy manually: ' + inviteLink)
    }
  }

  const handleLeave = () => {
    meeting.leave()
    onLeave()
  }

  // Build the list of all tiles (me + remote participants)
  const allTiles = [
    {
      key: 'local',
      stream: meeting.localStream,
      displayName: displayName,
      isLocal: true,
      isCameraOn: meeting.isCameraOn,
      isMicOn: meeting.isMicOn,
      connectionState: 'connected' as RTCPeerConnectionState,
    },
    ...meeting.participants.map((p) => ({
      key: p.socketId,
      stream: p.stream,
      displayName: p.displayName,
      isLocal: false,
      isCameraOn: p.isCameraOn,
      isMicOn: p.isMicOn,
      connectionState: p.connectionState,
    })),
  ]

  const tileCount = allTiles.length
  const gridClass =
    tileCount <= 1
      ? 'grid-cols-1 max-w-3xl'
      : tileCount === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-5xl'
        : tileCount <= 4
          ? 'grid-cols-1 md:grid-cols-2 max-w-5xl'
          : 'grid-cols-2 md:grid-cols-3 max-w-6xl'

  return (
    <div className="fixed inset-0 bg-zinc-950 flex flex-col">
      {/* ====== Top bar ====== */}
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-zinc-800 bg-zinc-950 z-10">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-md bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center">
            <span className="text-white font-bold text-sm">M</span>
          </div>
          <span className="font-semibold text-zinc-100">Muse Meet</span>
        </div>

        <div className="h-5 w-px bg-zinc-800 mx-1" />

        <div className="flex items-center gap-2 text-sm">
          <span className="text-zinc-400">Room:</span>
          <code className="px-2 py-0.5 rounded bg-zinc-900 text-zinc-200 text-xs font-mono">
            {roomId}
          </code>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-zinc-400 mr-1">
            <Users className="h-3.5 w-3.5" />
            <span>{allTiles.length} {allTiles.length === 1 ? 'person' : 'people'}</span>
          </div>

          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopyInvite}
                  className="bg-zinc-900 border-zinc-700 text-zinc-100 hover:bg-zinc-800 hover:text-zinc-50"
                >
                  {copied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
                  <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy invite link'}</span>
                  <span className="sm:hidden">Invite</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Anyone with this link can join the meeting</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      </header>

      {/* ====== Body ====== */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Video area */}
        <main className="flex-1 flex flex-col min-w-0">
          {meeting.error && (
            <div className="m-4 p-3 rounded-lg bg-red-950/60 border border-red-800 text-red-200 text-sm flex items-start gap-2">
              <span className="flex-1">{meeting.error}</span>
            </div>
          )}

          {!meeting.localStream && !meeting.error && meeting.status === 'connected' && (
            <div className="m-4 p-3 rounded-lg bg-amber-950/60 border border-amber-800 text-amber-200 text-sm flex items-start gap-2">
              <span className="flex-1">
                Camera & microphone unavailable — you&apos;re in chat-only mode. You can still see and hear others (if they enable their devices) and send messages.
              </span>
            </div>
          )}

          {meeting.status === 'connecting' && !meeting.error && (
            <div className="m-4 p-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 text-sm flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              Connecting to meeting…
            </div>
          )}

          <div className="flex-1 p-4 flex items-center justify-center min-h-0">
            <div className={cn('grid gap-3 w-full h-full', gridClass)}>
              {allTiles.map((tile) => (
                <VideoTile
                  key={tile.key}
                  stream={tile.stream}
                  displayName={tile.displayName}
                  isLocal={tile.isLocal}
                  isCameraOn={tile.isCameraOn}
                  isMicOn={tile.isMicOn}
                  connectionState={tile.connectionState}
                  className="h-full min-h-[200px]"
                />
              ))}
            </div>
          </div>

          {/* Controls */}
          <div className="flex items-center justify-center gap-2 py-3 px-4 border-t border-zinc-800 bg-zinc-950">
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={meeting.toggleMic}
                    className={cn(
                      'h-11 w-11 rounded-full border-zinc-700',
                      meeting.isMicOn
                        ? 'bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
                        : 'bg-red-600 border-red-600 text-white hover:bg-red-500'
                    )}
                  >
                    {meeting.isMicOn ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{meeting.isMicOn ? 'Mute' : 'Unmute'}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={meeting.toggleCamera}
                    className={cn(
                      'h-11 w-11 rounded-full border-zinc-700',
                      meeting.isCameraOn
                        ? 'bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
                        : 'bg-red-600 border-red-600 text-white hover:bg-red-500'
                    )}
                  >
                    {meeting.isCameraOn ? <VideoIcon className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{meeting.isCameraOn ? 'Stop video' : 'Start video'}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={() => {
                      // Toggle: if sidebar is open with the same tab, close it; otherwise open with this tab
                      if (sidebarOpen && sidebarTab === 'chat') {
                        setSidebarOpen(false)
                      } else {
                        setSidebarTab('chat')
                        setSidebarOpen(true)
                      }
                    }}
                    className={cn(
                      'h-11 w-11 rounded-full border-zinc-700 relative',
                      sidebarOpen && sidebarTab === 'chat'
                        ? 'bg-zinc-900 text-emerald-400 hover:bg-zinc-800'
                        : 'bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
                    )}
                  >
                    <MessageSquare className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Show chat</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={() => {
                      if (sidebarOpen && sidebarTab === 'ai') {
                        setSidebarOpen(false)
                      } else {
                        setSidebarTab('ai')
                        setSidebarOpen(true)
                      }
                    }}
                    className={cn(
                      'h-11 w-11 rounded-full border-zinc-700 relative',
                      sidebarOpen && sidebarTab === 'ai'
                        ? 'bg-zinc-900 text-emerald-400 hover:bg-zinc-800'
                        : 'bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
                    )}
                  >
                    <Sparkles className="h-5 w-5" />
                    {hasJoinedLate && !sidebarOpen && (
                      <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-zinc-950" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>AI Assistant</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    onClick={handleLeave}
                    className="h-11 w-11 rounded-full bg-red-600 hover:bg-red-500 text-white ml-2"
                  >
                    <PhoneOff className="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Leave meeting</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </main>

        {/* Sidebar — desktop: side-by-side panel, mobile: slide-in overlay */}
        {sidebarOpen && (
          <>
            {/* Mobile backdrop */}
            <div
              className="sm:hidden absolute inset-0 bg-black/60 z-20"
              onClick={() => setSidebarOpen(false)}
            />
            <aside
              className={cn(
                'flex-shrink-0 h-full z-30 flex flex-col',
                'w-full sm:w-[360px]',
                'absolute sm:relative right-0 top-0'
              )}
            >
              {/* Sidebar tab switcher (visible when both tabs could be useful) */}
              <div className="flex border-b border-zinc-800 bg-zinc-950 shrink-0">
                <button
                  onClick={() => setSidebarTab('chat')}
                  className={cn(
                    'flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium transition-colors',
                    sidebarTab === 'chat'
                      ? 'text-emerald-400 border-b-2 border-emerald-500'
                      : 'text-zinc-500 hover:text-zinc-300 border-b-2 border-transparent'
                  )}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Chat
                  {meeting.messages.length > 0 && (
                    <span className="text-[10px] text-zinc-600">({meeting.messages.length})</span>
                  )}
                </button>
                <button
                  onClick={() => setSidebarTab('ai')}
                  className={cn(
                    'flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium transition-colors relative',
                    sidebarTab === 'ai'
                      ? 'text-emerald-400 border-b-2 border-emerald-500'
                      : 'text-zinc-500 hover:text-zinc-300 border-b-2 border-transparent'
                  )}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  AI Assistant
                  {meeting.aiDialogue.length > 0 && (
                    <span className="text-[10px] text-zinc-600">({meeting.aiDialogue.length})</span>
                  )}
                  {hasJoinedLate && (
                    <span className="absolute top-1 right-2 h-1.5 w-1.5 rounded-full bg-amber-400" />
                  )}
                </button>
              </div>

              {/* Active panel */}
              <div className="flex-1 min-h-0">
                {sidebarTab === 'chat' ? (
                  <ChatPanel
                    messages={meeting.messages}
                    currentDisplayName={displayName}
                    onSend={meeting.sendChat}
                  />
                ) : (
                  <AIAssistantPanel
                    dialogue={meeting.aiDialogue}
                    documents={meeting.documents}
                    loading={meeting.aiLoading}
                    error={meeting.aiError}
                    myJoinTimestamp={meeting.myJoinTimestamp}
                    hasJoinedLate={hasJoinedLate}
                    onAsk={meeting.askAI}
                    onSummarize={meeting.summarizeMeeting}
                    onFactCheck={meeting.factCheck}
                    onResearch={meeting.research}
                    onUploadDocs={meeting.uploadDocuments}
                  />
                )}
              </div>
            </aside>
          </>
        )}
      </div>

      {/* Footer privacy note (small, for research context) */}
      <div className="hidden md:flex items-center justify-center gap-1.5 py-1 px-4 bg-zinc-950 border-t border-zinc-800 text-[10px] text-zinc-600">
        <Shield className="h-3 w-3" />
        P2P WebRTC — audio/video flows directly between participants. Signaling only coordinates the connection.
      </div>
    </div>
  )
}
