import ZAI from 'z-ai-web-dev-sdk'

/**
 * Shared ZAI singleton — instantiated lazily on first use.
 * All AI API routes use this to avoid re-creating the SDK per request.
 */
let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

export async function getZAI() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

/**
 * Run a chat completion with a system + user message.
 * Returns the assistant's text response.
 */
export async function chat(systemPrompt: string, userMessage: string): Promise<string> {
  const zai = await getZAI()
  const completion = await zai.chat.completions.create({
    messages: [
      { role: 'assistant', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    thinking: { type: 'disabled' },
  })
  return completion.choices[0]?.message?.content || ''
}

/**
 * Search the web using ZAI's web_search function.
 */
export async function webSearch(query: string, num = 6) {
  const zai = await getZAI()
  const results = await zai.functions.invoke('web_search', { query, num })
  return results as Array<{
    url: string
    name: string
    snippet: string
    host_name: string
    date?: string
  }>
}

/**
 * Generate TTS audio for a given text. Returns a Buffer (WAV format).
 * Text is truncated to 1024 chars per the TTS API limit.
 */
export async function generateTTS(text: string, voice = 'tongtong'): Promise<Buffer> {
  const zai = await getZAI()
  const truncated = text.slice(0, 1024)
  const response = await zai.audio.tts.create({
    input: truncated,
    voice,
    speed: 1.0,
    response_format: 'wav',
    stream: false,
  })
  const arrayBuffer = await response.arrayBuffer()
  return Buffer.from(new Uint8Array(arrayBuffer))
}

/**
 * Convert a Buffer to a base64 string (for JSON transport).
 */
export function bufferToBase64(buf: Buffer): string {
  return buf.toString('base64')
}

/**
 * Truncate a string to a maximum length, adding an ellipsis if cut.
 */
export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return text.slice(0, maxLen - 1) + '…'
}

/**
 * Build a context string from uploaded meeting documents.
 * Each doc is labeled and separated; total length is capped.
 */
export function buildDocContext(docs: Array<{ name: string; content: string }>): string {
  if (!docs || docs.length === 0) return ''
  const MAX_TOTAL = 8000 // ~2000 tokens
  let total = 0
  const parts: string[] = []
  for (const doc of docs) {
    const remaining = MAX_TOTAL - total
    if (remaining <= 100) break
    const content = truncate(doc.content, remaining)
    parts.push(`=== Document: ${doc.name} ===\n${content}`)
    total += content.length
  }
  return parts.join('\n\n')
}

/**
 * Build a context string from chat messages (for meeting summary / Q&A context).
 */
export function buildChatContext(
  messages: Array<{ displayName: string; content: string; timestamp: number; type: string }>,
  sinceTimestamp?: number
): string {
  const filtered = sinceTimestamp
    ? messages.filter((m) => m.timestamp >= sinceTimestamp)
    : messages
  if (filtered.length === 0) return '(no messages yet)'
  return filtered
    .map((m) => {
      const time = new Date(m.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
      if (m.type === 'system') return `[${time}] ${m.content}`
      return `[${time}] ${m.displayName}: ${m.content}`
    })
    .join('\n')
}

/**
 * Build a context string from AI Q&A history.
 */
export function buildAIContext(
  history: Array<{ question: string; answer: string; asker: string; timestamp: number; type: string }>,
  sinceTimestamp?: number
): string {
  const filtered = sinceTimestamp
    ? history.filter((m) => m.timestamp >= sinceTimestamp)
    : history
  if (filtered.length === 0) return '(no AI Q&A yet)'
  return filtered
    .map((m) => {
      const time = new Date(m.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
      return `[${time}] ${m.asker} asked (AI ${m.type}): ${m.question}\nAI answered: ${m.answer}`
    })
    .join('\n\n')
}
