import { NextRequest, NextResponse } from 'next/server'
import { generateTTS, truncate } from '@/lib/ai/zai'

export const runtime = 'nodejs'
export const maxDuration = 20

interface TTSRequest {
  text: string
  voice?: string
}

export async function POST(req: NextRequest) {
  try {
    const body: TTSRequest = await req.json()
    const { text, voice } = body

    if (!text?.trim()) {
      return NextResponse.json({ error: 'Text is required' }, { status: 400 })
    }

    const audioBuf = await generateTTS(truncate(text, 1024), voice || 'tongtong')

    return new NextResponse(audioBuf, {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Content-Length': audioBuf.length.toString(),
        'Cache-Control': 'no-cache',
      },
    })
  } catch (err: any) {
    console.error('[ai/tts] error:', err)
    return NextResponse.json(
      { error: err?.message || 'TTS failed' },
      { status: 500 }
    )
  }
}
