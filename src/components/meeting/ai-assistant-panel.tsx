'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import {
  Sparkles,
  Send,
  Volume2,
  VolumeX,
  Loader2,
  FileText,
  Upload,
  X,
  Search,
  CheckCircle2,
  BookOpen,
  ListChecks,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  AlertCircle,
  Mic,
  MicOff,
  Radio,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import type { AIDialogueEntry, MeetingDoc } from '@/hooks/use-meeting'
import { useWakeWord } from '@/hooks/use-wake-word'

interface AIAssistantPanelProps {
  dialogue: AIDialogueEntry[]
  documents: MeetingDoc[]
  loading: boolean
  error?: string
  myJoinTimestamp?: number
  hasJoinedLate: boolean // true if user joined after the meeting started
  onAsk: (question: string, enableTTS: boolean) => Promise<{ answer?: string; error?: string }>
  onSummarize: (mode: 'full' | 'since', enableTTS: boolean) => Promise<{ summary?: string; error?: string }>
  onFactCheck: (claim: string, enableTTS: boolean) => Promise<{ verdict?: string; sources?: any[]; error?: string }>
  onResearch: (topic: string, enableTTS: boolean) => Promise<{ synthesis?: string; sources?: any[]; error?: string }>
  onUploadDocs: (files: File[]) => Promise<{ added?: number; error?: string }>
}

type QuickAction = 'ask' | 'fact-check' | 'research'

export function AIAssistantPanel({
  dialogue,
  documents,
  loading,
  error,
  myJoinTimestamp,
  hasJoinedLate,
  onAsk,
  onSummarize,
  onFactCheck,
  onResearch,
  onUploadDocs,
}: AIAssistantPanelProps) {
  const [draft, setDraft] = useState('')
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [voiceListening, setVoiceListening] = useState(false) // wake word enabled?
  const [activeAction, setActiveAction] = useState<QuickAction>('ask')
  const [docsOpen, setDocsOpen] = useState(false)
  // Auto-scroll: ref attached directly to the scrollable container
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef<boolean>(true)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [currentlyPlayingId, setCurrentlyPlayingId] = useState<string | null>(null)

  // ====== Wake word / voice activation ======
  // When wake fires, auto-submit the spoken query to the active action
  const handleWakeQuery = useCallback(
    async (transcript: string) => {
      const cleaned = transcript.trim().replace(/[.!?]+$/, '')
      if (!cleaned || loading) return
      toast.info(`🎤 Asking AI: "${cleaned}"`, { duration: 2500 })
      stickToBottomRef.current = true

      if (activeAction === 'ask') {
        const r = await onAsk(cleaned, voiceEnabled)
        if (r.error) toast.error(r.error)
      } else if (activeAction === 'fact-check') {
        const r = await onFactCheck(cleaned, voiceEnabled)
        if (r.error) toast.error(r.error)
        else toast.success('Fact-check complete')
      } else if (activeAction === 'research') {
        const r = await onResearch(cleaned, voiceEnabled)
        if (r.error) toast.error(r.error)
        else toast.success('Research complete')
      }
    },
    [activeAction, voiceEnabled, loading, onAsk, onFactCheck, onResearch]
  )

  const wake = useWakeWord({
    onQuery: handleWakeQuery,
    enabled: false, // start disabled; user toggles via mic button
    awakeTimeoutMs: 8000,
  })

  // ====== Auto-scroll to bottom on new dialogue or loading state change ======
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (stickToBottomRef.current) {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight
      })
    }
  }, [dialogue, loading])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    stickToBottomRef.current = atBottom
  }

  // ====== TTS playback ======
  const playAudio = useCallback((base64: string, entryId?: string) => {
    try {
      const byteChars = atob(base64)
      const bytes = new Uint8Array(byteChars.length)
      for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i)
      const blob = new Blob([bytes], { type: 'audio/wav' })
      const url = URL.createObjectURL(blob)
      if (audioRef.current) {
        audioRef.current.src = url
        if (entryId) setCurrentlyPlayingId(entryId)
        audioRef.current.play().catch(() => {
          // Autoplay can be blocked if user hasn't interacted with the page yet
          console.warn('[ai] autoplay blocked')
        })
        audioRef.current.onended = () => {
          URL.revokeObjectURL(url)
          if (entryId) setCurrentlyPlayingId(null)
        }
      }
    } catch (err) {
      console.warn('[ai] audio playback failed:', err)
    }
  }, [])

  // Auto-play the most recent entry's audio when voice is enabled
  useEffect(() => {
    if (!voiceEnabled) return
    const last = dialogue[dialogue.length - 1]
    if (!last || !last.audioBase64) return
    // Slight delay so React finishes rendering before we play
    const t = setTimeout(() => playAudio(last.audioBase64!, last.id), 50)
    return () => clearTimeout(t)
  }, [dialogue, voiceEnabled, playAudio])

  // ====== Submit a query to the active action ======
  // Inline the dispatch logic — keep it simple to satisfy the react-hooks/immutability rule.
  const handleSubmit = async () => {
    const query = draft.trim()
    if (!query || loading) return
    setDraft('')
    stickToBottomRef.current = true

    if (activeAction === 'ask') {
      const r = await onAsk(query, voiceEnabled)
      if (r.error) toast.error(r.error)
    } else if (activeAction === 'fact-check') {
      const r = await onFactCheck(query, voiceEnabled)
      if (r.error) toast.error(r.error)
      else toast.success('Fact-check complete')
    } else if (activeAction === 'research') {
      const r = await onResearch(query, voiceEnabled)
      if (r.error) toast.error(r.error)
      else toast.success('Research complete')
    }
  }

  const handleSummarize = async (mode: 'full' | 'since') => {
    stickToBottomRef.current = true
    const r = await onSummarize(mode, voiceEnabled)
    if (r.error) toast.error(r.error)
    else toast.success(mode === 'since' ? 'Catch-up summary ready' : 'Meeting summary ready')
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    const r = await onUploadDocs(files)
    if (r.error) toast.error(r.error)
    else toast.success(`Added ${r.added} document${r.added === 1 ? '' : 's'}`)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const toggleVoiceListening = () => {
    if (!wake.isSupported) {
      toast.error('Voice recognition not supported. Try Chrome or Edge.')
      return
    }
    if (voiceListening) {
      wake.stop()
      setVoiceListening(false)
    } else {
      wake.start()
      setVoiceListening(true)
      toast.success('🎤 Voice activation on — say "Hey AI" then your question', { duration: 4000 })
    }
  }

  const actionConfig: Record<QuickAction, { label: string; placeholder: string; icon: React.ReactNode; activeColor: string }> = {
    ask: {
      label: 'Ask',
      placeholder: 'Ask the AI anything about this meeting…',
      icon: <Sparkles className="h-3.5 w-3.5" />,
      activeColor: 'bg-emerald-600/20 text-emerald-300 border-emerald-700/50',
    },
    'fact-check': {
      label: 'Fact-check',
      placeholder: 'Paste a claim to verify against web sources…',
      icon: <CheckCircle2 className="h-3.5 w-3.5" />,
      activeColor: 'bg-amber-600/20 text-amber-300 border-amber-700/50',
    },
    research: {
      label: 'Research',
      placeholder: 'Topic to research and brief the meeting on…',
      icon: <Search className="h-3.5 w-3.5" />,
      activeColor: 'bg-sky-600/20 text-sky-300 border-sky-700/50',
    },
  }

  // Wake state for the mic button visual
  const wakeState = wake.state
  const isAwake = wakeState === 'awake'
  const isListening = wakeState === 'listening'

  return (
    <div className="flex flex-col h-full bg-zinc-950 border-l border-zinc-800 min-h-0">
      {/* ====== Header ====== */}
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 shrink-0">
        <Sparkles className="h-4 w-4 text-emerald-400" />
        <h3 className="text-sm font-semibold text-zinc-100">AI Assistant</h3>
        <TooltipProvider delayDuration={200}>
          {/* Voice-output (TTS) toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={() => setVoiceEnabled((v) => !v)}
                className={cn(
                  'ml-auto p-1.5 rounded-md transition-colors',
                  voiceEnabled
                    ? 'text-emerald-400 hover:bg-zinc-800'
                    : 'text-zinc-500 hover:bg-zinc-800'
                )}
                aria-label={voiceEnabled ? 'Mute AI voice output' : 'Enable AI voice output'}
              >
                {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
            </TooltipTrigger>
            <TooltipContent>{voiceEnabled ? 'AI voice on' : 'AI voice muted'}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      {/* ====== Wake-word status bar (visible whenever voice listening is enabled, including errors) ====== */}
      {voiceListening && (
        <div
          className={cn(
            'px-4 py-2 border-b text-xs flex items-center gap-2 transition-colors',
            isAwake
              ? 'bg-emerald-950/50 border-emerald-900/60 text-emerald-200'
              : wakeState === 'error'
                ? 'bg-red-950/40 border-red-900/60 text-red-200'
                : 'bg-zinc-900/60 border-zinc-800 text-zinc-300'
          )}
        >
          {isAwake ? (
            <>
              <Radio className="h-3.5 w-3.5 animate-pulse text-emerald-400" />
              <span className="font-medium">Listening for your question…</span>
              {wake.partialTranscript && (
                <span className="text-emerald-300/80 truncate flex-1">"{wake.partialTranscript}"</span>
              )}
              <button
                onClick={() => wake.cancelCapture()}
                className="ml-auto text-emerald-300 hover:text-emerald-100 underline"
              >
                Cancel
              </button>
            </>
          ) : wakeState === 'error' ? (
            <>
              <AlertCircle className="h-3.5 w-3.5 text-red-400" />
              <span className="flex-1 truncate">{wake.error || 'Voice recognition error'}</span>
              <button
                onClick={() => {
                  wake.stop()
                  setVoiceListening(false)
                }}
                className="text-red-300 hover:text-red-100 underline"
              >
                Dismiss
              </button>
            </>
          ) : (
            <>
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
              </span>
              <span className="font-medium">Listening for "Hey AI"…</span>
              <span className="ml-auto text-zinc-500 hidden sm:inline">Say the wake phrase, then your question</span>
            </>
          )}
        </div>
      )}

      {/* ====== Documents section ====== */}
      <div className="border-b border-zinc-800 shrink-0">
        <button
          onClick={() => setDocsOpen((v) => !v)}
          className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-zinc-900/50 transition-colors"
        >
          {docsOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
          )}
          <FileText className="h-3.5 w-3.5 text-zinc-400" />
          <span className="text-xs font-medium text-zinc-300">Context documents</span>
          {documents.length > 0 && (
            <Badge variant="secondary" className="ml-auto text-[10px] h-4 px-1.5 bg-zinc-800 text-zinc-300">
              {documents.length}
            </Badge>
          )}
        </button>
        {docsOpen && (
          <div className="px-4 pb-3 space-y-2">
            {documents.length === 0 ? (
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                No documents yet. Upload PDFs, DOCX, or text files to give the AI context for this meeting.
              </p>
            ) : (
              <div className="space-y-1">
                {documents.map((doc, i) => (
                  <div
                    key={`${doc.name}-${i}`}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-zinc-900/60 border border-zinc-800"
                  >
                    <FileText className="h-3 w-3 text-emerald-400 shrink-0" />
                    <span className="text-[11px] text-zinc-300 truncate flex-1" title={doc.name}>
                      {doc.name}
                    </span>
                    <span className="text-[10px] text-zinc-500 shrink-0">
                      {(doc.charCount / 1000).toFixed(1)}k
                    </span>
                  </div>
                ))}
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".txt,.md,.markdown,.text,.csv,.json,.log,.pdf,.docx"
              onChange={handleFileSelect}
              className="hidden"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading || documents.length >= 5}
              className="w-full bg-zinc-900 border-zinc-700 text-zinc-200 hover:bg-zinc-800 text-xs h-8"
            >
              <Upload className="h-3 w-3 mr-1.5" />
              {documents.length >= 5 ? 'Max 5 docs reached' : 'Upload documents'}
            </Button>
          </div>
        )}
      </div>

      {/* ====== Quick actions ====== */}
      <div className="px-3 py-2 border-b border-zinc-800 space-y-1.5 shrink-0">
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => handleSummarize('full')}
            disabled={loading}
            className="bg-zinc-900 border-zinc-700 text-zinc-200 hover:bg-zinc-800 text-[11px] h-7"
          >
            <ListChecks className="h-3 w-3 mr-1" />
            Summarize meeting
          </Button>
          {hasJoinedLate && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleSummarize('since')}
              disabled={loading}
              className="bg-amber-950/40 border-amber-800/60 text-amber-200 hover:bg-amber-900/40 text-[11px] h-7"
            >
              <BookOpen className="h-3 w-3 mr-1" />
              What did I miss?
            </Button>
          )}
        </div>
      </div>

      {/* ====== Dialogue list — native overflow-y-auto for reliable scrolling ====== */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
        style={{ scrollbarWidth: 'thin', scrollbarColor: '#3f3f46 transparent' }}
      >
        <div className="p-3 space-y-4 min-h-full">
          {dialogue.length === 0 && !loading && (
            <div className="text-center py-12 px-3">
              <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-emerald-700/20 border border-emerald-800/40 flex items-center justify-center mx-auto mb-4">
                <Sparkles className="h-7 w-7 text-emerald-400" />
              </div>
              <p className="text-sm text-zinc-200 font-medium mb-1.5">Ask the AI anything</p>
              <p className="text-xs text-zinc-500 leading-relaxed max-w-[260px] mx-auto">
                The AI has context from{' '}
                {documents.length > 0
                  ? `${documents.length} document${documents.length === 1 ? '' : 's'} and `
                  : ''}
                all meeting chat. Try &ldquo;Summarize meeting&rdquo; above, type a question below, or
                tap the mic and say <span className="text-emerald-400 font-medium">&ldquo;Hey AI&hellip;&rdquo;</span>
              </p>
            </div>
          )}

          {/* Dialogue bubbles */}
          {dialogue.map((entry) => (
            <DialogueGroup
              key={entry.id}
              entry={entry}
              voiceEnabled={voiceEnabled}
              currentlyPlayingId={currentlyPlayingId}
              onPlayAudio={playAudio}
            />
          ))}

          {/* Loading skeleton (when AI is thinking) */}
          {loading && <ThinkingSkeleton action={activeAction} />}

          {/* Error banner */}
          {error && (
            <div className="flex items-start gap-2 text-xs text-red-300 bg-red-950/40 border border-red-800/50 rounded-lg px-3 py-2.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span className="flex-1">{error}</span>
            </div>
          )}
        </div>
      </div>

      {/* ====== Input area ====== */}
      <div className="border-t border-zinc-800 shrink-0">
        {/* Action tabs */}
        <div className="flex gap-1 px-3 pt-3">
          {(['ask', 'fact-check', 'research'] as QuickAction[]).map((a) => {
            const cfg = actionConfig[a]
            const isActive = activeAction === a
            return (
              <button
                key={a}
                onClick={() => setActiveAction(a)}
                className={cn(
                  'flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-medium border transition-colors',
                  isActive
                    ? cfg.activeColor
                    : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-300 hover:border-zinc-700'
                )}
              >
                {cfg.icon}
                {cfg.label}
              </button>
            )
          })}
        </div>

        {/* Text input + mic + send */}
        <div className="flex gap-1.5 p-3">
          {/* Mic button (voice activation toggle) */}
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={toggleVoiceListening}
                  disabled={!wake.isSupported}
                  className={cn(
                    'h-10 w-10 rounded-lg border shrink-0 flex items-center justify-center transition-all',
                    !wake.isSupported
                      ? 'bg-zinc-900 border-zinc-800 text-zinc-700 cursor-not-allowed'
                      : voiceListening
                        ? isAwake
                          ? 'bg-emerald-600 border-emerald-500 text-white animate-pulse'
                          : 'bg-emerald-600/20 border-emerald-600/60 text-emerald-300'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:bg-zinc-800 hover:text-emerald-400'
                  )}
                  aria-label={voiceListening ? 'Stop voice activation' : 'Start voice activation'}
                >
                  {voiceListening ? (
                    isAwake ? (
                      <Radio className="h-4 w-4" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )
                  ) : (
                    <MicOff className="h-4 w-4" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {wake.isSupported
                  ? voiceListening
                    ? 'Stop voice activation'
                    : 'Start voice activation — say "Hey AI"'
                  : 'Voice recognition not supported in this browser'}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>

          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSubmit()
              }
            }}
            placeholder={actionConfig[activeAction].placeholder}
            disabled={loading}
            className="bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-emerald-500/30 text-sm h-10"
          />
          <Button
            size="icon"
            onClick={handleSubmit}
            disabled={!draft.trim() || loading}
            className="bg-emerald-600 hover:bg-emerald-500 text-white shrink-0 h-10 w-10"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {/* Hidden audio element for TTS playback */}
      <audio ref={audioRef} className="hidden" />
    </div>
  )
}

// ====== Sub-components ======

function DialogueGroup({
  entry,
  voiceEnabled,
  currentlyPlayingId,
  onPlayAudio,
}: {
  entry: AIDialogueEntry
  voiceEnabled: boolean
  currentlyPlayingId: string | null
  onPlayAudio: (base64: string, entryId?: string) => void
}) {
  const [showSources, setShowSources] = useState(false)

  const typeMeta: Record<string, { label: string; color: string; bg: string; icon: React.ReactNode }> = {
    ask: {
      label: 'Question',
      color: 'text-emerald-300',
      bg: 'bg-emerald-500/10 border-emerald-700/40',
      icon: <Sparkles className="h-3 w-3" />,
    },
    summarize: {
      label: 'Summary',
      color: 'text-zinc-300',
      bg: 'bg-zinc-800/60 border-zinc-700/60',
      icon: <ListChecks className="h-3 w-3" />,
    },
    'fact-check': {
      label: 'Fact-check',
      color: 'text-amber-300',
      bg: 'bg-amber-500/10 border-amber-700/40',
      icon: <CheckCircle2 className="h-3 w-3" />,
    },
    research: {
      label: 'Research',
      color: 'text-sky-300',
      bg: 'bg-sky-500/10 border-sky-700/40',
      icon: <Search className="h-3 w-3" />,
    },
  }
  const meta = typeMeta[entry.type] || typeMeta.ask
  const isPlaying = currentlyPlayingId === entry.id

  return (
    <div className="space-y-1.5">
      {/* User query bubble (right-aligned, like a chat) */}
      <div className="flex justify-end">
        <div className="max-w-[88%] bg-emerald-600 text-white rounded-2xl rounded-br-md px-3.5 py-2 text-sm leading-relaxed break-words">
          <div className="flex items-center gap-1.5 mb-0.5 text-[10px] text-emerald-100/80 font-medium">
            {meta.icon}
            <span>{meta.label}</span>
            <span>·</span>
            <span>{entry.mine ? 'You' : entry.asker}</span>
          </div>
          <div className="whitespace-pre-wrap">{entry.question}</div>
        </div>
      </div>

      {/* AI response bubble (left-aligned, distinct style) */}
      <div className="flex justify-start">
        <div className={cn('max-w-[92%] rounded-2xl rounded-bl-md border px-3.5 py-2.5 text-sm leading-relaxed', meta.bg)}>
          {/* AI header */}
          <div className="flex items-center gap-1.5 mb-1.5 text-[10px] font-medium">
            <div className="h-4 w-4 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center">
              <Sparkles className="h-2.5 w-2.5 text-white" />
            </div>
            <span className="text-zinc-300">AI Assistant</span>
            <span className="text-zinc-600">·</span>
            <span className="text-zinc-500">
              {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
            {/* Replay audio button */}
            {entry.audioBase64 && voiceEnabled && (
              <button
                onClick={() => onPlayAudio(entry.audioBase64!, entry.id)}
                className={cn(
                  'ml-auto p-1 rounded transition-colors',
                  isPlaying ? 'text-emerald-400 bg-emerald-500/10' : 'text-zinc-500 hover:text-emerald-300'
                )}
                aria-label={isPlaying ? 'Playing audio' : 'Replay audio'}
              >
                {isPlaying ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Volume2 className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
          {/* AI answer */}
          <div className="text-zinc-100 whitespace-pre-wrap break-words">{entry.answer}</div>

          {/* Sources */}
          {entry.sources && entry.sources.length > 0 && (
            <div className="mt-2.5 pt-2 border-t border-zinc-700/40">
              <button
                onClick={() => setShowSources((v) => !v)}
                className="flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-200"
              >
                {showSources ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                Sources ({entry.sources.length})
              </button>
              {showSources && (
                <div className="mt-1.5 space-y-1">
                  {entry.sources.map((s, i) => (
                    <a
                      key={i}
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-start gap-1.5 text-[10px] text-sky-400 hover:text-sky-300 break-all leading-relaxed"
                    >
                      <span className="text-zinc-600 shrink-0">{i + 1}.</span>
                      <span className="flex-1">{s.title || s.host}</span>
                      <ExternalLink className="h-2.5 w-2.5 shrink-0 mt-0.5" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function ThinkingSkeleton({ action }: { action: QuickAction }) {
  // Animated "AI is thinking" skeleton with three shimmering lines
  const label =
    action === 'fact-check'
      ? 'Searching the web and verifying…'
      : action === 'research'
        ? 'Researching and synthesizing…'
        : 'AI is thinking…'

  return (
    <div className="space-y-1.5">
      {/* Simulated user bubble (placeholder) */}
      <div className="flex justify-end">
        <div className="max-w-[60%] bg-emerald-600/40 text-transparent rounded-2xl rounded-br-md px-3.5 py-2 text-sm">
          <div className="h-3 w-32 bg-emerald-400/30 rounded animate-pulse" />
        </div>
      </div>
      {/* AI response skeleton */}
      <div className="flex justify-start">
        <div className="max-w-[92%] rounded-2xl rounded-bl-md border border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5 w-[88%]">
          <div className="flex items-center gap-1.5 mb-2">
            <div className="h-4 w-4 rounded-full bg-gradient-to-br from-emerald-500/60 to-emerald-700/60 flex items-center justify-center">
              <Sparkles className="h-2.5 w-2.5 text-white/70" />
            </div>
            <span className="text-[10px] text-zinc-400 font-medium flex items-center gap-1">
              <Loader2 className="h-2.5 w-2.5 animate-spin text-emerald-400" />
              {label}
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="h-2.5 w-full bg-zinc-800 rounded animate-pulse" />
            <div className="h-2.5 w-[90%] bg-zinc-800 rounded animate-pulse" />
            <div className="h-2.5 w-[75%] bg-zinc-800 rounded animate-pulse" />
          </div>
        </div>
      </div>
    </div>
  )
}
