'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  MessageSquare,
  PhoneOff,
  Copy,
  Check,
  Volume2,
  AlertTriangle,
  Activity,
  Users,
  Hand,
  Smile,
  BarChart3,
  Split,
} from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useRoom } from '@/hooks/use-room'
import { useRoomChat } from '@/hooks/use-room-chat'
import { useRoomSignals, REACTION_EMOJIS } from '@/hooks/use-room-signals'
import { ParticipantTile, ParticipantAudioSink } from './participant-tile'
import { RoomChat } from './room-chat'
import { DiagnosticsPanel } from './diagnostics-panel'
import { ParticipantsPanel } from './participants-panel'
import { InteractivePanel } from './interactive-panel'
import { BreakoutsPanel } from './breakouts-panel'
import { ReportDialog } from './report-dialog'
import { useRoomInteractive } from '@/hooks/use-room-interactive'
import { useRoomBreakouts } from '@/hooks/use-room-breakouts'

interface RoomViewProps {
  roomSlug: string
  displayName: string
  initialCameraOn: boolean
  initialMicOn: boolean
  onLeave: () => void
  /** Navigate to another room, e.g. a breakout. Supplied by the route. */
  onNavigateToRoom?: (slug: string) => void
}

export function RoomView({
  roomSlug,
  displayName,
  initialCameraOn,
  initialMicOn,
  onLeave,
  onNavigateToRoom,
}: RoomViewProps) {
  const {
    room,
    status,
    error,
    diagnostics,
    connectionState,
    participants,
    remoteParticipants,
    screenShareParticipant,
    isCameraOn,
    isMicOn,
    isScreenSharing,
    myRole,
    join,
    leave,
    toggleCamera,
    toggleMic,
    toggleScreenShare,
    enableAudioPlayback,
  } = useRoom()

  const { messages, sendMessage, unreadCount, markRead } = useRoomChat(room, roomSlug)
  const { reactions, raisedHands, myHandRaised, sendReaction, toggleHand } = useRoomSignals(room)

  const interactive = useRoomInteractive(room, roomSlug)

  /**
   * Move to another room (breakout, or back to the parent).
   *
   * The disconnect is awaited before navigating. Letting the router tear the
   * page down instead would close the socket without a clean `disconnect()`,
   * and the participant would linger server-side for ~30 seconds — everyone
   * left behind sees a ghost.
   */
  const moveToRoom = useCallback(
    async (targetSlug: string) => {
      if (!targetSlug || targetSlug === roomSlug) return
      try {
        await leave()
      } finally {
        if (onNavigateToRoom) onNavigateToRoom(targetSlug)
        else window.location.assign(`/r/${targetSlug}`)
      }
    },
    [leave, onNavigateToRoom, roomSlug]
  )

  const breakouts = useRoomBreakouts(room, roomSlug, (slug) => void moveToRoom(slug))

  const [sidebar, setSidebar] = useState<
    'none' | 'chat' | 'people' | 'interactive' | 'breakouts'
  >('none')
  const [copied, setCopied] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [reportTarget, setReportTarget] = useState<{
    identity: string
    displayName: string
  } | null>(null)

  const chatOpen = sidebar === 'chat'

  /**
   * Host controls are shown based on the role the server issued with our
   * token. This is presentation only — /api/rooms/[slug]/moderate re-checks
   * the database on every call, so a tampered client gets a 403.
   */
  const canModerate = myRole === 'HOST' || myRole === 'COHOST'

  // Join once on mount.
  useEffect(() => {
    void join({ roomSlug, displayName, initialCameraOn, initialMicOn })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (chatOpen) markRead()
  }, [chatOpen, messages.length, markRead])

  useEffect(() => {
    if (diagnostics.mediaError) toast.warning(diagnostics.mediaError)
  }, [diagnostics.mediaError])

  const handleLeave = async () => {
    await leave()
    onLeave()
  }

  const copyLink = async () => {
    const url = `${window.location.origin}/r/${roomSlug}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast.success('Meeting link copied')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not copy — select the link manually')
    }
  }

  // Grid sizing. Screen share takes the stage and demotes everyone to a strip.
  const gridCols = useMemo(() => {
    const n = participants.length
    if (screenShareParticipant) return 'grid-cols-1'
    if (n <= 1) return 'grid-cols-1'
    if (n <= 4) return 'grid-cols-1 sm:grid-cols-2'
    if (n <= 9) return 'grid-cols-2 lg:grid-cols-3'
    return 'grid-cols-2 lg:grid-cols-4'
  }, [participants.length, screenShareParticipant])

  // A mid-call disconnect (duplicate identity, removed by host, server
  // restart) sets status back to 'idle' with an error. Without this check the
  // view falls through to the "Connecting…" spinner and hangs there, hiding
  // the reason from the user.
  if (status === 'error' || (status === 'idle' && error)) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-zinc-950">
        <div className="max-w-md text-center space-y-4">
          <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-lg font-semibold text-zinc-100">Could not join</h2>
          <p className="text-sm text-zinc-400">{error}</p>
          <Button onClick={onLeave} variant="outline">
            Back to lobby
          </Button>
        </div>
      </div>
    )
  }

  if (status !== 'connected') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-950">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-zinc-700 border-t-emerald-500 rounded-full animate-spin mx-auto" />
          <p className="text-sm text-zinc-400">Connecting…</p>
        </div>
      </div>
    )
  }

  return (
    <div className="relative min-h-screen flex flex-col bg-zinc-950">
      {/* Autoplay gate. v1 swallowed this rejection and remote audio silently
          never started — the user had no way to know or fix it. */}
      {diagnostics.needsAudioGesture && (
        <button
          onClick={enableAudioPlayback}
          className="w-full bg-amber-500 text-amber-950 text-sm font-medium py-2 px-4 flex items-center justify-center gap-2 hover:bg-amber-400 transition-colors"
        >
          <Volume2 className="w-4 h-4" />
          Your browser blocked audio. Tap to enable sound.
        </button>
      )}

      {/* Host announcement broadcast into every breakout */}
      {breakouts.announcement && (
        <div className="w-full bg-sky-600 text-white text-sm py-2 px-4 text-center">
          {breakouts.announcement}
        </div>
      )}

      {breakouts.isBreakout && (
        <div className="w-full bg-zinc-800 text-zinc-300 text-xs py-1.5 px-4 text-center">
          You are in a breakout room
        </div>
      )}

      <header className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-medium text-zinc-100 truncate">{roomSlug}</span>
          <span className="text-xs text-zinc-500 shrink-0">
            {participants.length} {participants.length === 1 ? 'person' : 'people'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDiagOpen((v) => !v)}
            aria-label="Connection diagnostics"
            title="Connection diagnostics"
            className={cn('text-zinc-400', diagOpen && 'text-emerald-400')}
          >
            <Activity className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={copyLink} className="text-zinc-300 gap-2">
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span className="hidden sm:inline">Copy link</span>
          </Button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <main className="flex-1 p-3 overflow-y-auto">
          {screenShareParticipant ? (
            <div className="h-full flex flex-col gap-3">
              <ParticipantTile
                state={screenShareParticipant}
                showScreenShare
                className="flex-1 aspect-auto"
              />
              <div className="flex gap-3 overflow-x-auto pb-1">
                {participants.map((p) => (
                  <ParticipantTile
                    key={p.identity}
                    state={p}
                    className="w-40 shrink-0"
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className={cn('grid gap-3 auto-rows-fr', gridCols)}>
              {participants.map((p) => (
                <ParticipantTile key={p.identity} state={p} />
              ))}
            </div>
          )}

          {remoteParticipants.length === 0 && (
            <p className="text-center text-sm text-zinc-500 mt-6">
              You are the only one here. Share the link to invite others.
            </p>
          )}
        </main>

        {sidebar !== 'none' && (
          <aside className="w-full max-w-sm border-l border-zinc-800 hidden md:flex flex-col">
            {sidebar === 'chat' ? (
              <RoomChat messages={messages} onSend={sendMessage} />
            ) : sidebar === 'people' ? (
              <ParticipantsPanel
                participants={participants}
                raisedHands={raisedHands}
                roomSlug={roomSlug}
                canModerate={canModerate}
                onReport={(identity, displayName) => setReportTarget({ identity, displayName })}
              />
            ) : sidebar === 'interactive' ? (
              <InteractivePanel
                polls={interactive.polls}
                questions={interactive.questions}
                loading={interactive.loading}
                canModerate={canModerate}
                onCreatePoll={interactive.createPoll}
                onVote={interactive.vote}
                onClosePoll={interactive.closePoll}
                onAsk={interactive.askQuestion}
                onToggleUpvote={interactive.toggleUpvote}
                onSetAnswered={interactive.setAnswered}
              />
            ) : (
              <BreakoutsPanel
                breakouts={breakouts.breakouts}
                isBreakout={breakouts.isBreakout}
                parentSlug={breakouts.parentSlug}
                canModerate={canModerate}
                participantCount={participants.length}
                onCreate={breakouts.createBreakouts}
                onClose={breakouts.closeBreakouts}
                onAnnounce={breakouts.announce}
                onVisit={breakouts.visitBreakout}
              />
            )}
          </aside>
        )}
      </div>

      {/* Floating reactions */}
      {reactions.length > 0 && (
        <div className="pointer-events-none absolute bottom-28 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1">
          {reactions.slice(-6).map((r) => (
            <div
              key={r.id}
              className="flex items-center gap-2 rounded-full bg-zinc-900/90 px-3 py-1.5 ring-1 ring-zinc-700 animate-in fade-in slide-in-from-bottom-4"
            >
              <span className="text-lg leading-none">{r.emoji}</span>
              <span className="text-xs text-zinc-300">{r.displayName}</span>
            </div>
          ))}
        </div>
      )}

      {/* Mobile sidebar overlay */}
      {sidebar !== 'none' && (
        <div className="md:hidden fixed inset-0 z-50 bg-zinc-950 flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
            <span className="text-sm font-medium text-zinc-100">
              {sidebar === 'chat'
                ? 'Chat'
                : sidebar === 'people'
                  ? 'People'
                  : sidebar === 'interactive'
                    ? 'Polls & Q&A'
                    : 'Breakout rooms'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setSidebar('none')}>
              Close
            </Button>
          </div>
          {sidebar === 'chat' ? (
            <RoomChat messages={messages} onSend={sendMessage} className="flex-1" />
          ) : sidebar === 'people' ? (
            <ParticipantsPanel
              participants={participants}
              raisedHands={raisedHands}
              roomSlug={roomSlug}
              canModerate={canModerate}
              onReport={(identity, displayName) => setReportTarget({ identity, displayName })}
              className="flex-1"
            />
          ) : sidebar === 'interactive' ? (
            <InteractivePanel
              polls={interactive.polls}
              questions={interactive.questions}
              loading={interactive.loading}
              canModerate={canModerate}
              onCreatePoll={interactive.createPoll}
              onVote={interactive.vote}
              onClosePoll={interactive.closePoll}
              onAsk={interactive.askQuestion}
              onToggleUpvote={interactive.toggleUpvote}
              onSetAnswered={interactive.setAnswered}
              className="flex-1"
            />
          ) : (
            <BreakoutsPanel
              breakouts={breakouts.breakouts}
              isBreakout={breakouts.isBreakout}
              parentSlug={breakouts.parentSlug}
              canModerate={canModerate}
              participantCount={participants.length}
              onCreate={breakouts.createBreakouts}
              onClose={breakouts.closeBreakouts}
              onAnnounce={breakouts.announce}
              onVisit={breakouts.visitBreakout}
              className="flex-1"
            />
          )}
        </div>
      )}

      {reportTarget && (
        <ReportDialog
          target={reportTarget}
          roomSlug={roomSlug}
          onClose={() => setReportTarget(null)}
        />
      )}

      {diagOpen && (
        <DiagnosticsPanel
          room={room}
          participants={participants}
          connectionState={connectionState}
          onClose={() => setDiagOpen(false)}
        />
      )}

      <footer className="relative flex items-center justify-center gap-2 px-4 py-4 border-t border-zinc-800">
        <ControlButton
          active={isMicOn}
          onClick={toggleMic}
          label={isMicOn ? 'Mute' : 'Unmute'}
          icon={isMicOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
        />
        <ControlButton
          active={isCameraOn}
          onClick={toggleCamera}
          label={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
          icon={isCameraOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
        />
        <ControlButton
          active={isScreenSharing}
          activeClass="bg-sky-600 hover:bg-sky-500"
          inactiveClass="bg-zinc-800 hover:bg-zinc-700"
          onClick={toggleScreenShare}
          label="Share screen"
          icon={<MonitorUp className="w-5 h-5" />}
          className="hidden sm:inline-flex"
        />
        <ControlButton
          active={myHandRaised}
          activeClass="bg-amber-500 hover:bg-amber-400 text-amber-950"
          inactiveClass="bg-zinc-800 hover:bg-zinc-700"
          onClick={toggleHand}
          label={myHandRaised ? 'Lower hand' : 'Raise hand'}
          icon={<Hand className="w-5 h-5" />}
        />

        <div className="relative">
          <ControlButton
            active={emojiOpen}
            activeClass="bg-zinc-700 hover:bg-zinc-600"
            inactiveClass="bg-zinc-800 hover:bg-zinc-700"
            onClick={() => setEmojiOpen((v) => !v)}
            label="Send a reaction"
            icon={<Smile className="w-5 h-5" />}
          />
          {emojiOpen && (
            <div className="absolute bottom-14 left-1/2 -translate-x-1/2 flex gap-1 rounded-full bg-zinc-900 px-2 py-1.5 ring-1 ring-zinc-700 shadow-xl">
              {REACTION_EMOJIS.map((e) => (
                <button
                  key={e}
                  onClick={() => {
                    void sendReaction(e)
                    setEmojiOpen(false)
                  }}
                  aria-label={`React with ${e}`}
                  className="text-xl leading-none px-1.5 py-1 rounded hover:bg-zinc-800"
                >
                  {e}
                </button>
              ))}
            </div>
          )}
        </div>

        <ControlButton
          active={sidebar === 'people'}
          activeClass="bg-zinc-700 hover:bg-zinc-600"
          inactiveClass="bg-zinc-800 hover:bg-zinc-700"
          onClick={() => setSidebar((s) => (s === 'people' ? 'none' : 'people'))}
          label="People"
          icon={
            <span className="relative">
              <Users className="w-5 h-5" />
              {raisedHands.size > 0 && sidebar !== 'people' && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-500 text-[10px] font-semibold text-amber-950 flex items-center justify-center">
                  {raisedHands.size}
                </span>
              )}
            </span>
          }
        />

        <ControlButton
          active={sidebar === 'breakouts'}
          activeClass="bg-zinc-700 hover:bg-zinc-600"
          inactiveClass="bg-zinc-800 hover:bg-zinc-700"
          onClick={() => setSidebar((s) => (s === 'breakouts' ? 'none' : 'breakouts'))}
          label="Breakout rooms"
          icon={
            <span className="relative">
              <Split className="w-5 h-5" />
              {breakouts.breakouts.length > 0 && sidebar !== 'breakouts' && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-sky-500 text-[10px] font-semibold text-white flex items-center justify-center">
                  {breakouts.breakouts.length}
                </span>
              )}
            </span>
          }
          className="hidden sm:inline-flex"
        />

        <ControlButton
          active={sidebar === 'interactive'}
          activeClass="bg-zinc-700 hover:bg-zinc-600"
          inactiveClass="bg-zinc-800 hover:bg-zinc-700"
          onClick={() => setSidebar((s) => (s === 'interactive' ? 'none' : 'interactive'))}
          label="Polls and Q&A"
          icon={
            <span className="relative">
              <BarChart3 className="w-5 h-5" />
              {interactive.openPollCount + interactive.unansweredCount > 0 &&
                sidebar !== 'interactive' && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 text-[10px] font-semibold text-white flex items-center justify-center">
                    {Math.min(9, interactive.openPollCount + interactive.unansweredCount)}
                  </span>
                )}
            </span>
          }
        />

        <ControlButton
          active={chatOpen}
          activeClass="bg-zinc-700 hover:bg-zinc-600"
          inactiveClass="bg-zinc-800 hover:bg-zinc-700"
          onClick={() => setSidebar((s) => (s === 'chat' ? 'none' : 'chat'))}
          label="Chat"
          icon={
            <span className="relative">
              <MessageSquare className="w-5 h-5" />
              {unreadCount > 0 && !chatOpen && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 text-[10px] font-semibold text-white flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </span>
          }
        />
        <Button
          onClick={handleLeave}
          className="rounded-full h-12 px-6 bg-red-600 hover:bg-red-500 text-white ml-2"
        >
          <PhoneOff className="w-5 h-5" />
          <span className="hidden sm:inline ml-2">Leave</span>
        </Button>

        {/*
          Audio sinks for anyone not rendered above. Currently redundant with
          the grid, but required the moment the grid paginates or virtualises —
          off-screen participants must stay audible.
        */}
        <div className="sr-only" aria-hidden>
          {remoteParticipants.map((p) => (
            <ParticipantAudioSink key={`sink-${p.identity}`} participant={p.participant} />
          ))}
        </div>
      </footer>
    </div>
  )
}

function ControlButton({
  active,
  onClick,
  icon,
  label,
  className,
  activeClass = 'bg-zinc-800 hover:bg-zinc-700',
  // Red-when-off is correct for mic and camera (it signals "you are muted"),
  // but wrong for chat and screen share — those are just toggles.
  inactiveClass = 'bg-red-600 hover:bg-red-500',
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  label: string
  className?: string
  activeClass?: string
  inactiveClass?: string
}) {
  return (
    <Button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        'rounded-full w-12 h-12 p-0 text-white transition-colors',
        active ? activeClass : inactiveClass,
        className
      )}
    >
      {icon}
    </Button>
  )
}
