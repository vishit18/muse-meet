'use client'

import { useState, FormEvent, useRef } from 'react'
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  ArrowRight,
  Plus,
  LogIn,
  Sparkles,
  Users,
  Shield,
  Zap,
  Github,
  FileText,
  Upload,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { toast } from 'sonner'
import { generateRoomId } from '@/lib/meeting-utils'
import { cn } from '@/lib/utils'

interface PendingDoc {
  file: File
  name: string
  sizeKb: number
}

interface LandingPageProps {
  onEnterMeeting: (params: {
    roomId: string
    displayName: string
    cameraOn: boolean
    micOn: boolean
    pendingDocs?: File[]
  }) => void
  initialRoomId?: string
}

export function LandingPage({ onEnterMeeting, initialRoomId }: LandingPageProps) {
  const [displayName, setDisplayName] = useState<string>('')
  const [joinRoomId, setJoinRoomId] = useState<string>(initialRoomId || '')
  const [cameraOn, setCameraOn] = useState(true)
  const [micOn, setMicOn] = useState(true)
  const [pendingDocs, setPendingDocs] = useState<PendingDoc[]>([])
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const persistName = (name: string) => {
    setDisplayName(name)
    try {
      if (name.trim()) window.localStorage.setItem('muse_display_name', name.trim())
    } catch {
      // ignore
    }
  }

  const handleCreate = (e: FormEvent) => {
    e.preventDefault()
    if (!displayName.trim()) {
      toast.error('Please enter your name')
      return
    }
    const roomId = generateRoomId()
    onEnterMeeting({
      roomId,
      displayName: displayName.trim(),
      cameraOn,
      micOn,
      pendingDocs: pendingDocs.map((d) => d.file),
    })
  }

  const handleJoin = (e: FormEvent) => {
    e.preventDefault()
    if (!displayName.trim()) {
      toast.error('Please enter your name')
      return
    }
    if (!joinRoomId.trim()) {
      toast.error('Please enter a room ID')
      return
    }
    onEnterMeeting({
      roomId: joinRoomId.trim().toUpperCase(),
      displayName: displayName.trim(),
      cameraOn,
      micOn,
      pendingDocs: pendingDocs.map((d) => d.file),
    })
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    if (pendingDocs.length + files.length > 5) {
      toast.error('Max 5 documents per meeting')
      return
    }
    const newDocs: PendingDoc[] = files.map((f) => ({
      file: f,
      name: f.name,
      sizeKb: Math.round(f.size / 1024),
    }))
    setPendingDocs((prev) => [...prev, ...newDocs].slice(0, 5))
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeDoc = (idx: number) => {
    setPendingDocs((prev) => prev.filter((_, i) => i !== idx))
  }

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="px-4 sm:px-8 py-4 flex items-center justify-between border-b border-zinc-800/60">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center shadow-lg shadow-emerald-900/40">
            <span className="text-white font-bold text-lg">M</span>
          </div>
          <div>
            <h1 className="font-semibold text-zinc-100 leading-none">Muse Meet</h1>
            <p className="text-[11px] text-zinc-500 mt-0.5">Research MVP · P2P video calls</p>
          </div>
        </div>
        <a
          href="https://webrtc.org"
          target="_blank"
          rel="noreferrer"
          className="hidden sm:inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
        >
          <Github className="h-3.5 w-3.5" />
          Powered by WebRTC
        </a>
      </header>

      {/* Main */}
      <main className="flex-1 grid lg:grid-cols-2 gap-6 lg:gap-10 px-4 sm:px-8 py-8 lg:py-14 max-w-7xl w-full mx-auto">
        {/* LEFT: Hero / value prop */}
        <section className="flex flex-col justify-center space-y-6">
          <div className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 rounded-full">
            <Sparkles className="h-3.5 w-3.5" />
            MVP for research use
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-tight">
            Video meetings,
            <br />
            <span className="bg-gradient-to-r from-emerald-400 to-teal-300 bg-clip-text text-transparent">
              as simple as sharing a link.
            </span>
          </h2>

          <p className="text-zinc-400 text-base sm:text-lg max-w-md leading-relaxed">
            Start a room in one click, share the invite link, and up to 4 people can join for
            face-to-face video and real-time chat — no installs, no signups.
          </p>

          <div className="grid grid-cols-3 gap-3 max-w-md pt-2">
            <FeatureBadge icon={<Users className="h-4 w-4" />} title="Up to 4" sub="participants" />
            <FeatureBadge icon={<Shield className="h-4 w-4" />} title="P2P" sub="direct stream" />
            <FeatureBadge icon={<Zap className="h-4 w-4" />} title="Low-latency" sub="WebRTC" />
          </div>
        </section>

        {/* RIGHT: Action cards */}
        <section className="flex flex-col gap-4">
          {/* Identity + media preview */}
          <Card className="bg-zinc-900/70 border-zinc-800 backdrop-blur-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-zinc-100">Before you join</CardTitle>
              <CardDescription className="text-zinc-500">
                Tell people who you are and pick your default devices.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="displayName" className="text-xs text-zinc-400">
                  Your name
                </Label>
                <Input
                  id="displayName"
                  value={displayName}
                  onChange={(e) => persistName(e.target.value)}
                  placeholder="e.g. Ada Lovelace"
                  className="bg-zinc-950 border-zinc-700 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-emerald-500/30"
                  maxLength={40}
                />
              </div>

              <div className="flex items-center gap-3 pt-1">
                <MediaToggle
                  icon={cameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                  label="Camera"
                  on={cameraOn}
                  onToggle={() => setCameraOn((v) => !v)}
                />
                <MediaToggle
                  icon={micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                  label="Microphone"
                  on={micOn}
                  onToggle={() => setMicOn((v) => !v)}
                />
              </div>
            </CardContent>
          </Card>

          {/* Create new meeting */}
          <Card className="bg-zinc-900/70 border-zinc-800 backdrop-blur-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-zinc-100 flex items-center gap-2">
                <Plus className="h-4 w-4 text-emerald-400" />
                Start a new meeting
              </CardTitle>
              <CardDescription className="text-zinc-500">
                Generate a fresh room and share the link with up to 3 others.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                onClick={handleCreate}
                disabled={!displayName.trim()}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-medium h-11"
              >
                Create meeting
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </CardContent>
          </Card>

          {/* Join existing meeting */}
          <Card className="bg-zinc-900/70 border-zinc-800 backdrop-blur-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-zinc-100 flex items-center gap-2">
                <LogIn className="h-4 w-4 text-emerald-400" />
                Join with a room code
              </CardTitle>
              <CardDescription className="text-zinc-500">
                Got a code from someone? Enter it below.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleJoin} className="flex gap-2">
                <Input
                  value={joinRoomId}
                  onChange={(e) => setJoinRoomId(e.target.value.toUpperCase())}
                  placeholder="ABC-1234-XYZ"
                  className="bg-zinc-950 border-zinc-700 text-zinc-100 placeholder:text-zinc-600 focus-visible:ring-emerald-500/30 font-mono tracking-wider"
                  maxLength={20}
                />
                <Button
                  type="submit"
                  disabled={!displayName.trim() || !joinRoomId.trim()}
                  variant="outline"
                  className="bg-zinc-900 border-zinc-700 text-zinc-100 hover:bg-zinc-800 hover:text-zinc-50 h-11 px-5"
                >
                  Join
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Context documents (optional) */}
          <Card className="bg-zinc-900/70 border-zinc-800 backdrop-blur-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base text-zinc-100 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                Context for AI (optional)
              </CardTitle>
              <CardDescription className="text-zinc-500">
                Upload up to 5 documents (PDF, DOCX, TXT, MD). The in-meeting AI will use them as background context.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.md,.markdown,.text,.csv,.json,.log,.pdf,.docx"
                onChange={handleFileSelect}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={pendingDocs.length >= 5 || uploading}
                className="w-full bg-zinc-900 border-zinc-700 text-zinc-200 hover:bg-zinc-800 text-xs h-9"
              >
                <Upload className="h-3.5 w-3.5 mr-1.5" />
                {pendingDocs.length >= 5 ? 'Max 5 docs reached' : 'Select documents'}
              </Button>
              {pendingDocs.length > 0 && (
                <div className="space-y-1 pt-1">
                  {pendingDocs.map((doc, i) => (
                    <div
                      key={`${doc.name}-${i}`}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-zinc-900/60 border border-zinc-800"
                    >
                      <FileText className="h-3 w-3 text-emerald-400 shrink-0" />
                      <span className="text-[11px] text-zinc-300 truncate flex-1" title={doc.name}>
                        {doc.name}
                      </span>
                      <span className="text-[10px] text-zinc-500 shrink-0">{doc.sizeKb}k</span>
                      <button
                        type="button"
                        onClick={() => removeDoc(i)}
                        className="text-zinc-500 hover:text-red-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-800/60 py-4 px-4 sm:px-8 text-center text-xs text-zinc-600">
        Muse Meet · Research prototype · Browser-based WebRTC · No data stored server-side
      </footer>
    </div>
  )
}

function FeatureBadge({
  icon,
  title,
  sub,
}: {
  icon: React.ReactNode
  title: string
  sub: string
}) {
  return (
    <div className="rounded-lg bg-zinc-900/60 border border-zinc-800 px-3 py-2.5 flex flex-col gap-1">
      <div className="flex items-center gap-1.5 text-emerald-400">{icon}</div>
      <div className="text-sm font-semibold text-zinc-100 leading-none">{title}</div>
      <div className="text-[11px] text-zinc-500 leading-none">{sub}</div>
    </div>
  )
}

function MediaToggle({
  icon,
  label,
  on,
  onToggle,
}: {
  icon: React.ReactNode
  label: string
  on: boolean
  onToggle: () => void
}) {
  return (
    <div
      className={cn(
        'flex-1 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors',
        on
          ? 'border-zinc-700 bg-zinc-950 text-zinc-100'
          : 'border-zinc-800 bg-zinc-950 text-zinc-500'
      )}
      onClick={onToggle}
    >
      <div className="flex items-center gap-2">
        <span className={on ? 'text-emerald-400' : 'text-red-400'}>{icon}</span>
        <span className="text-xs font-medium">{label}</span>
      </div>
      <Switch checked={on} onCheckedChange={onToggle} />
    </div>
  )
}
