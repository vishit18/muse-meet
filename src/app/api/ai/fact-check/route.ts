import { NextRequest, NextResponse } from 'next/server'
import { chat, webSearch, generateTTS, bufferToBase64, truncate } from '@/lib/ai/zai'

export const runtime = 'nodejs'
export const maxDuration = 45

interface FactCheckRequest {
  claim: string
  askerName: string
  enableTTS?: boolean
}

export async function POST(req: NextRequest) {
  try {
    const body: FactCheckRequest = await req.json()
    const { claim, askerName, enableTTS } = body

    if (!claim?.trim()) {
      return NextResponse.json({ error: 'Claim is required' }, { status: 400 })
    }

    // Step 1: web search for evidence
    const searchResults = await webSearch(claim, 6)
    const evidenceText = searchResults
      .slice(0, 6)
      .map((r, i) => `${i + 1}. ${r.name}\n   ${r.snippet}\n   Source: ${r.host_name} (${r.url})`)
      .join('\n\n')

    // Step 2: LLM verdict
    const systemPrompt = `You are a fact-checker in a voice-enabled meeting. ${askerName} wants you to verify a claim using web search results. Your reply will be spoken aloud, so keep it tight.

Style rules:
- First line: "Verdict: [VERDICT]" where VERDICT is one of TRUE / MOSTLY TRUE / PARTLY TRUE / UNVERIFIED / MOSTLY FALSE / FALSE.
- Second line: 1–2 sentences of reasoning (no markdown, no bullets).
- Third line: "Sources: [numbers]" (e.g. "Sources: 1, 3, 5").
- Total response under ~80 words.
- Be honest about uncertainty. If sources conflict, say so briefly.

--- Web search results for "${claim}" ---
${evidenceText || '(no results found)'}
`

    const answer = await chat(systemPrompt, `Fact-check this claim: "${claim}"`)

    const sources = searchResults.slice(0, 6).map((r) => ({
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
        console.error('[ai/fact-check] TTS failed (non-fatal):', err)
      }
    }

    return NextResponse.json({
      verdict: answer,
      sources,
      audioBase64,
      timestamp: Date.now(),
    })
  } catch (err: any) {
    console.error('[ai/fact-check] error:', err)
    return NextResponse.json(
      { error: err?.message || 'AI fact-check failed' },
      { status: 500 }
    )
  }
}
