'use client'

import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { ChatMessage } from '@/hooks/use-room-chat'

interface RoomChatProps {
  messages: ChatMessage[]
  onSend: (content: string) => void
  className?: string
}

export function RoomChat({ messages, onSend, className }: RoomChatProps) {
  const [draft, setDraft] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) return
    onSend(draft)
    setDraft('')
  }

  return (
    <div className={cn('flex flex-col h-full', className)}>
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 ? (
          <p className="text-sm text-zinc-500 text-center py-8">
            No messages yet.
          </p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={cn('flex flex-col', m.isLocal && 'items-end')}>
              <span className="text-xs text-zinc-500 mb-1">
                {m.isLocal ? 'You' : m.senderName}
                {' · '}
                {new Date(m.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
              <div
                className={cn(
                  'px-3 py-2 rounded-lg text-sm max-w-[85%] break-words',
                  m.isLocal
                    ? 'bg-emerald-600 text-white rounded-br-sm'
                    : 'bg-zinc-800 text-zinc-100 rounded-bl-sm'
                )}
              >
                {m.content}
              </div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={submit} className="p-3 border-t border-zinc-800 flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Send a message"
          maxLength={2000}
          className="bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-500"
        />
        <Button type="submit" size="icon" disabled={!draft.trim()}>
          <Send className="w-4 h-4" />
        </Button>
      </form>
    </div>
  )
}
