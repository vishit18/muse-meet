import { NextRequest, NextResponse } from 'next/server'
import { chat, buildDocContext, buildChatContext, buildAIContext, generateTTS, bufferToBase64, truncate } from '@/lib/ai/zai'

export const runtime = 'nodejs'
export const maxDuration = 30

interface AskRequest {
  question: string
  askerName: string
  docs?: Array<{ name: string; content: string }>
  chatMessages?: Array<{ displayName: string; content: string; timestamp: number; type: string }>
  aiHistory?: Array<{ question: string; answer: string; asker: string; timestamp: number; type: string }>
  enableTTS?: boolean
}

export async function POST(req: NextRequest) {
  try {
    const body: AskRequest = await req.json()
    const { question, askerName, docs, chatMessages, aiHistory, enableTTS } = body

    if (!question?.trim()) {
      return NextResponse.json({ error: 'Question is required' }, { status: 400 })
    }

    // Build system prompt with meeting context
    const docContext = buildDocContext(docs || [])
    const chatContext = buildChatContext(chatMessages || [])
    const aiContext = buildAIContext(aiHistory || [])

    const systemPrompt = `You are an AI assistant in a voice-enabled video meeting. People will often speak to you, and your answer will be converted to speech — so your reply must SOUND GOOD when read aloud.

Style rules (very important):
- Be CONCISE and CONVERSATIONAL. Aim for 1–3 sentences (under ~60 words) unless the user explicitly asks for detail.
- Never use markdown formatting (no bullet lists, no bold, no headers) — it doesn't read aloud well.
- Reference documents by paraphrasing, not by quoting them at length.
- If a question needs more than 3 sentences to answer, give the short version first and offer to elaborate.
- Address the asker (${askerName}) naturally, like a colleague on the call.
- If you don't know or the answer isn't in the context, say so in one short sentence.

When asked a question, answer based on the meeting context (uploaded docs, chat history, prior AI Q&A) and your general knowledge.

MEETING CONTEXT:

--- Uploaded Documents ---
${docContext || '(no documents provided)'}

--- Meeting Chat So Far ---
${chatContext}

--- Prior AI Q&A in this meeting ---
${aiContext}
`

    const answer = await chat(systemPrompt, question)

    // Optionally generate TTS audio
    let audioBase64: string | undefined
    if (enableTTS && answer) {
      try {
        // TTS API limit: 1024 chars. Truncate intelligently at sentence boundary.
        const ttsText = truncate(answer, 1024)
        const audioBuf = await generateTTS(ttsText, 'tongtong')
        audioBase64 = bufferToBase64(audioBuf)
      } catch (err) {
        console.error('[ai/ask] TTS failed (non-fatal):', err)
        // Continue without audio
      }
    }

    return NextResponse.json({
      answer,
      audioBase64,
      timestamp: Date.now(),
    })
  } catch (err: any) {
    console.error('[ai/ask] error:', err)
    return NextResponse.json(
      { error: err?.message || 'AI request failed' },
      { status: 500 }
    )
  }
}
