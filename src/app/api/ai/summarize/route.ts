import { NextRequest, NextResponse } from 'next/server'
import { chat, buildDocContext, buildChatContext, buildAIContext, generateTTS, bufferToBase64, truncate } from '@/lib/ai/zai'

export const runtime = 'nodejs'
export const maxDuration = 30

interface SummarizeRequest {
  mode: 'full' | 'since' // 'full' = whole meeting, 'since' = since a timestamp
  sinceTimestamp?: number // for late-joiner catch-up
  askerName: string
  docs?: Array<{ name: string; content: string }>
  chatMessages?: Array<{ displayName: string; content: string; timestamp: number; type: string }>
  aiHistory?: Array<{ question: string; answer: string; asker: string; timestamp: number; type: string }>
  participantEvents?: Array<{ type: 'join' | 'leave'; displayName: string; timestamp: number }>
  enableTTS?: boolean
}

export async function POST(req: NextRequest) {
  try {
    const body: SummarizeRequest = await req.json()
    const { mode, sinceTimestamp, askerName, docs, chatMessages, aiHistory, participantEvents, enableTTS } = body

    const docContext = buildDocContext(docs || [])
    const chatContext = buildChatContext(chatMessages || [], mode === 'since' ? sinceTimestamp : undefined)
    const aiContext = buildAIContext(aiHistory || [], mode === 'since' ? sinceTimestamp : undefined)

    const events = (participantEvents || [])
      .filter((e) => mode !== 'since' || (sinceTimestamp && e.timestamp >= sinceTimestamp))
      .map((e) => {
        const time = new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        return `[${time}] ${e.displayName} ${e.type === 'join' ? 'joined' : 'left'}`
      })
      .join('\n')

    const intent =
      mode === 'since'
        ? `${askerName} joined the meeting late and wants to know what they missed since they joined (timestamp: ${new Date(sinceTimestamp || 0).toLocaleTimeString()}). Provide a concise catch-up summary of the discussion that happened while they were away.`
        : `${askerName} wants a summary of the meeting so far.`

    const systemPrompt = `You are an AI assistant in a voice-enabled video meeting. Generate a meeting summary that will be both read on-screen AND spoken aloud.

Style rules:
- Use SHORT bullet points (one line each, max ~12 words per bullet).
- 3–5 bullet points for key topics. Then 1 short line for action items / open questions (if any).
- Avoid markdown bold/headers — they don't read aloud well.
- If there's been no substantive discussion, say so in one sentence instead of padding.
- Address ${askerName} naturally at the start.

${intent}

MEETING CONTEXT:

--- Uploaded Documents (for background) ---
${docContext || '(no documents provided)'}

--- Participant join/leave events ---
${events || '(no events)'}

--- Meeting chat (since ${mode === 'since' ? 'you joined' : 'start of meeting'}) ---
${chatContext}

--- AI Q&A (since ${mode === 'since' ? 'you joined' : 'start of meeting'}) ---
${aiContext}
`

    const userMessage =
      mode === 'since'
        ? `Please summarize what I missed while I was away from the meeting.`
        : `Please summarize the meeting so far.`

    const answer = await chat(systemPrompt, userMessage)

    let audioBase64: string | undefined
    if (enableTTS && answer) {
      try {
        const audioBuf = await generateTTS(truncate(answer, 1024), 'tongtong')
        audioBase64 = bufferToBase64(audioBuf)
      } catch (err) {
        console.error('[ai/summarize] TTS failed (non-fatal):', err)
      }
    }

    return NextResponse.json({
      summary: answer,
      audioBase64,
      timestamp: Date.now(),
      coveredSince: mode === 'since' ? sinceTimestamp : undefined,
    })
  } catch (err: any) {
    console.error('[ai/summarize] error:', err)
    return NextResponse.json(
      { error: err?.message || 'AI summarize failed' },
      { status: 500 }
    )
  }
}
