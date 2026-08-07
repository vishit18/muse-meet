import { NextRequest, NextResponse } from 'next/server'
import { chat, webSearch, generateTTS, bufferToBase64, truncate } from '@/lib/ai/zai'

export const runtime = 'nodejs'
export const maxDuration = 45

interface ResearchRequest {
  topic: string
  askerName: string
  enableTTS?: boolean
}

export async function POST(req: NextRequest) {
  try {
    const body: ResearchRequest = await req.json()
    const { topic, askerName, enableTTS } = body

    if (!topic?.trim()) {
      return NextResponse.json({ error: 'Topic is required' }, { status: 400 })
    }

    // Step 1: web search for sources
    const searchResults = await webSearch(topic, 8)
    const sourcesText = searchResults
      .slice(0, 8)
      .map((r, i) => `${i + 1}. ${r.name}\n   ${r.snippet}\n   Source: ${r.host_name}`)
      .join('\n\n')

    // Step 2: LLM synthesis
    const systemPrompt = `You are an AI research assistant in a voice-enabled meeting. ${askerName} has asked you to research a topic and brief the meeting on it. Your reply will be spoken aloud.

Style rules:
- Start with ONE sentence of overview.
- Then 3 SHORT bullet points (one line each, max ~12 words) of key findings.
- End with ONE sentence of takeaway.
- Total under ~120 words.
- Cite sources inline as [1], [2], etc. matching the numbered list below.
- Don't speculate beyond what the sources say.

--- Web search results for "${topic}" ---
${sourcesText || '(no results found)'}
`

    const answer = await chat(systemPrompt, `Research this topic and brief the meeting: "${topic}"`)

    const sources = searchResults.slice(0, 8).map((r) => ({
      title: r.name,
      url: r.url,
      host: r.host_name,
    }))

    let audioBase64: string | undefined
    if (enableTTS && answer) {
      try {
        const audioBuf = await generateTTS(truncate(answer, 1024), 'tongtong')
        audioBase64 = bufferToBase64(audioBuf)
      } catch (err) {
        console.error('[ai/research] TTS failed (non-fatal):', err)
      }
    }

    return NextResponse.json({
      synthesis: answer,
      sources,
      audioBase64,
      timestamp: Date.now(),
    })
  } catch (err: any) {
    console.error('[ai/research] error:', err)
    return NextResponse.json(
      { error: err?.message || 'AI research failed' },
      { status: 500 }
    )
  }
}
