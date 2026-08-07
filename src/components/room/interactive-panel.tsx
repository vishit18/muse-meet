'use client'

import { useState } from 'react'
import { Plus, X, ChevronUp, Check, BarChart3, MessageCircleQuestion, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { Poll, Question } from '@/hooks/use-room-interactive'

interface InteractivePanelProps {
  polls: Poll[]
  questions: Question[]
  loading: boolean
  canModerate: boolean
  onCreatePoll: (q: string, options: string[], opts?: { isAnonymous?: boolean; durationSec?: number }) => Promise<void>
  onVote: (pollId: string, optionId: string) => Promise<void>
  onClosePoll: (pollId: string) => Promise<void>
  onAsk: (content: string) => Promise<void>
  onToggleUpvote: (questionId: string) => Promise<void>
  onSetAnswered: (questionId: string, answered: boolean) => Promise<void>
  className?: string
}

export function InteractivePanel(props: InteractivePanelProps) {
  const [tab, setTab] = useState<'polls' | 'qa'>('qa')

  return (
    <div className={cn('flex flex-col h-full', props.className)}>
      <div className="flex border-b border-zinc-800">
        <TabButton active={tab === 'qa'} onClick={() => setTab('qa')} icon={<MessageCircleQuestion className="w-4 h-4" />}>
          Q&amp;A
          {props.questions.filter((q) => !q.answered).length > 0 && (
            <Badge>{props.questions.filter((q) => !q.answered).length}</Badge>
          )}
        </TabButton>
        <TabButton active={tab === 'polls'} onClick={() => setTab('polls')} icon={<BarChart3 className="w-4 h-4" />}>
          Polls
          {props.polls.filter((p) => !p.isClosed).length > 0 && (
            <Badge>{props.polls.filter((p) => !p.isClosed).length}</Badge>
          )}
        </TabButton>
      </div>

      {props.loading ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-zinc-600" />
        </div>
      ) : tab === 'qa' ? (
        <QaTab {...props} />
      ) : (
        <PollsTab {...props} />
      )}
    </div>
  )
}

// ── Q&A ───────────────────────────────────────────────────────

function QaTab({ questions, canModerate, onAsk, onToggleUpvote, onSetAnswered }: InteractivePanelProps) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const content = draft.trim()
    if (content.length < 2) return
    setBusy(true)
    try {
      await onAsk(content)
      setDraft('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not post')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {questions.length === 0 && (
          <p className="text-sm text-zinc-500 text-center py-8">
            No questions yet. Ask the first one.
          </p>
        )}

        {questions.map((q) => (
          <div
            key={q.id}
            className={cn(
              'flex gap-2 rounded-lg p-2.5 ring-1',
              q.answered ? 'bg-zinc-900/40 ring-zinc-800 opacity-60' : 'bg-zinc-900 ring-zinc-800'
            )}
          >
            <button
              onClick={() => void onToggleUpvote(q.id)}
              aria-label={q.hasUpvoted ? 'Remove upvote' : 'Upvote'}
              className={cn(
                'flex flex-col items-center justify-center rounded-md px-1.5 py-1 shrink-0 transition-colors',
                q.hasUpvoted ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
              )}
            >
              <ChevronUp className="w-4 h-4" />
              <span className="text-xs font-medium">{q.upvotes}</span>
            </button>

            <div className="min-w-0 flex-1">
              <p className={cn('text-sm text-zinc-200 break-words', q.answered && 'line-through')}>
                {q.content}
              </p>
              <p className="text-xs text-zinc-500 mt-0.5">
                {q.isMine ? 'You' : q.askedBy}
                {q.answered && ' · answered'}
              </p>
            </div>

            {canModerate && (
              <button
                onClick={() => void onSetAnswered(q.id, !q.answered)}
                aria-label={q.answered ? 'Mark unanswered' : 'Mark answered'}
                title={q.answered ? 'Mark unanswered' : 'Mark answered'}
                className={cn(
                  'shrink-0 self-start rounded-md p-1.5 transition-colors',
                  q.answered ? 'text-emerald-400 hover:bg-zinc-800' : 'text-zinc-500 hover:bg-zinc-800'
                )}
              >
                <Check className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      <form onSubmit={submit} className="p-3 border-t border-zinc-800 flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask a question"
          maxLength={500}
          className="bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500"
        />
        <Button type="submit" disabled={busy || draft.trim().length < 2}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Ask'}
        </Button>
      </form>
    </>
  )
}

// ── Polls ─────────────────────────────────────────────────────

function PollsTab({ polls, canModerate, onCreatePoll, onVote, onClosePoll }: InteractivePanelProps) {
  const [composing, setComposing] = useState(false)

  return (
    <>
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {composing && canModerate && (
          <PollComposer
            onCancel={() => setComposing(false)}
            onCreate={async (q, opts, extra) => {
              await onCreatePoll(q, opts, extra)
              setComposing(false)
            }}
          />
        )}

        {polls.length === 0 && !composing && (
          <p className="text-sm text-zinc-500 text-center py-8">
            {canModerate ? 'No polls yet. Create one below.' : 'No polls yet.'}
          </p>
        )}

        {polls.map((p) => (
          <PollCard
            key={p.id}
            poll={p}
            canModerate={canModerate}
            onVote={(optionId) => onVote(p.id, optionId)}
            onClose={() => onClosePoll(p.id)}
          />
        ))}
      </div>

      {canModerate && !composing && (
        <div className="p-3 border-t border-zinc-800">
          <Button onClick={() => setComposing(true)} className="w-full gap-2 bg-zinc-800 hover:bg-zinc-700">
            <Plus className="w-4 h-4" />
            New poll
          </Button>
        </div>
      )}
    </>
  )
}

function PollCard({
  poll,
  canModerate,
  onVote,
  onClose,
}: {
  poll: Poll
  canModerate: boolean
  onVote: (optionId: string) => Promise<void>
  onClose: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  // Results are hidden until you vote, so early answers do not anchor later
  // ones. The host and closed polls always show them.
  const showResults = poll.myOptionId !== null || poll.isClosed || canModerate

  const vote = async (optionId: string) => {
    if (poll.isClosed) return
    setBusy(true)
    try {
      await onVote(optionId)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not vote')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg bg-zinc-900 ring-1 ring-zinc-800 p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-zinc-100">{poll.question}</p>
        {poll.isClosed && (
          <span className="text-[10px] uppercase tracking-wide text-zinc-500 shrink-0 mt-0.5">Closed</span>
        )}
      </div>

      <div className="space-y-1.5">
        {poll.options.map((o) => {
          const pct = poll.totalVotes > 0 ? Math.round((o.votes / poll.totalVotes) * 100) : 0
          const mine = poll.myOptionId === o.id
          return (
            <button
              key={o.id}
              disabled={busy || poll.isClosed}
              onClick={() => void vote(o.id)}
              className={cn(
                'relative w-full rounded-md px-2.5 py-2 text-left text-sm overflow-hidden transition-colors',
                'bg-zinc-800 hover:bg-zinc-750 disabled:cursor-default',
                mine && 'ring-1 ring-emerald-500'
              )}
            >
              {showResults && (
                <span
                  className="absolute inset-y-0 left-0 bg-emerald-600/25"
                  style={{ width: `${pct}%` }}
                  aria-hidden
                />
              )}
              <span className="relative flex items-center justify-between gap-2">
                <span className="text-zinc-100 truncate">{o.label}</span>
                {showResults && (
                  <span className="text-xs text-zinc-400 shrink-0">
                    {pct}% · {o.votes}
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-500">
          {poll.totalVotes} {poll.totalVotes === 1 ? 'vote' : 'votes'}
          {poll.isAnonymous && ' · anonymous'}
        </span>
        {canModerate && !poll.isClosed && (
          <button onClick={() => void onClose()} className="text-xs text-zinc-400 hover:text-zinc-200">
            Close poll
          </button>
        )}
      </div>
    </div>
  )
}

function PollComposer({
  onCreate,
  onCancel,
}: {
  onCreate: (q: string, options: string[], extra?: { isAnonymous?: boolean; durationSec?: number }) => Promise<void>
  onCancel: () => void
}) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [anonymous, setAnonymous] = useState(false)
  const [busy, setBusy] = useState(false)

  const valid = question.trim().length > 0 && options.filter((o) => o.trim()).length >= 2

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid) return
    setBusy(true)
    try {
      await onCreate(
        question.trim(),
        options.map((o) => o.trim()).filter(Boolean),
        { isAnonymous: anonymous }
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create poll')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg bg-zinc-900 ring-1 ring-zinc-700 p-3 space-y-2">
      <Input
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="Poll question"
        maxLength={300}
        autoFocus
        className="bg-zinc-950 border-zinc-700 text-zinc-100"
      />

      {options.map((o, i) => (
        <div key={i} className="flex gap-2">
          <Input
            value={o}
            onChange={(e) => setOptions((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
            placeholder={`Option ${i + 1}`}
            maxLength={120}
            className="bg-zinc-950 border-zinc-700 text-zinc-100"
          />
          {options.length > 2 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove option ${i + 1}`}
              onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
              className="px-2 text-zinc-500"
            >
              <X className="w-4 h-4" />
            </Button>
          )}
        </div>
      ))}

      {options.length < 8 && (
        <button
          type="button"
          onClick={() => setOptions((prev) => [...prev, ''])}
          className="text-xs text-zinc-400 hover:text-zinc-200"
        >
          + Add option
        </button>
      )}

      <label className="flex items-center gap-2 text-xs text-zinc-400 pt-1">
        <input
          type="checkbox"
          checked={anonymous}
          onChange={(e) => setAnonymous(e.target.checked)}
          className="accent-emerald-600"
        />
        Hide who voted
      </label>

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={!valid || busy} className="flex-1 bg-emerald-600 hover:bg-emerald-500">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Start poll'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} className="text-zinc-400">
          Cancel
        </Button>
      </div>
    </form>
  )
}

// ── Bits ──────────────────────────────────────────────────────

function TabButton({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm transition-colors',
        active ? 'text-zinc-100 border-b-2 border-emerald-500' : 'text-zinc-500 hover:text-zinc-300'
      )}
    >
      {icon}
      {children}
    </button>
  )
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-1 rounded-full bg-emerald-600 px-1.5 text-[10px] font-semibold text-white">
      {children}
    </span>
  )
}
