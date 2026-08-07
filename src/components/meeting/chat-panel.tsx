'use client'

import { useEffect, useRef, useState } from 'react'
import { Send, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { ChatMessage } from '@/hooks/use-meeting'

interface ChatPanelProps {
  messages: ChatMessage[]
  currentDisplayName: string
  onSend: (content: string) => void
}

export function ChatPanel({ messages, currentDisplayName, onSend }: ChatPanelProps) {
  const [draft, setDraft] = useState('')
  // Auto-scroll ref attached to the SCROLLABLE container itself (not a wrapper)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Track whether the user has manually scrolled up (so we don't yank them down
  // while they're reading older messages)
  const stickToBottomRef = useRef<boolean>(true)

  // Auto-scroll to newest message whenever messages change (if user is at bottom)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (stickToBottomRef.current) {
      // Use requestAnimationFrame so DOM updates flush first
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight
      })
    }
  }, [messages])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    // Consider "at bottom" if within 40px of the bottom edge
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    stickToBottomRef.current = atBottom
  }

  const handleSend = () => {
    if (!draft.trim()) return
    onSend(draft)
    setDraft('')
    // After sending, force stick-to-bottom back on
    stickToBottomRef.current = true
  }

  return (
    <div className="flex flex-col h-full bg-zinc-950 border-l border-zinc-800 min-h-0">
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 shrink-0">
        <MessageSquare className="h-4 w-4 text-zinc-400" />
        <h3 className="text-sm font-semibold text-zinc-100">In-call messages</h3>
        <span className="ml-auto text-xs text-zinc-500">{messages.length}</span>
      </div>

      {/* Scrollable message list — native overflow so the ref actually scrolls */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
        style={{ scrollbarWidth: 'thin', scrollbarColor: '#3f3f46 transparent' }}
      >
        <div className="p-3 space-y-3">
          {messages.length === 0 ? (
            <div className="text-center text-zinc-500 text-sm py-12">
              <MessageSquare className="h-8 w-8 text-zinc-700 mx-auto mb-3" />
              No messages yet.
              <br />
              Say hello to start the conversation.
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.type === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="text-center text-[11px] text-zinc-500 italic py-1.5 px-3"
                  >
                    <span className="inline-block bg-zinc-900/60 rounded-full px-3 py-1">
                      {msg.content}
                    </span>
                  </div>
                )
              }
              const isMine = msg.displayName === currentDisplayName
              return (
                <div
                  key={msg.id}
                  className={cn('flex flex-col gap-1', isMine ? 'items-end' : 'items-start')}
                >
                  <div className="flex items-baseline gap-2 px-1">
                    <span className="text-[11px] font-semibold text-zinc-300">
                      {isMine ? 'You' : msg.displayName}
                    </span>
                    <span className="text-[10px] text-zinc-600">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div
                    className={cn(
                      'max-w-[88%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap',
                      isMine
                        ? 'bg-emerald-600 text-white rounded-br-sm'
                        : 'bg-zinc-800 text-zinc-100 rounded-bl-sm'
                    )}
                  >
                    {msg.content}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      <div className="p-3 border-t border-zinc-800 shrink-0">
        <div className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSend()
              }
            }}
            placeholder="Type a message…"
            className="bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-emerald-500/30"
          />
          <Button
            size="icon"
            onClick={handleSend}
            disabled={!draft.trim()}
            className="bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
