import { NextRequest, NextResponse } from 'next/server'
import { truncate } from '@/lib/ai/zai'

export const runtime = 'nodejs'
export const maxDuration = 30

interface ExtractedDoc {
  name: string
  content: string
  charCount: number
  truncated: boolean
}

const MAX_DOC_CHARS = 20000 // ~5000 tokens per doc; plenty for context

/**
 * Extract text content from an uploaded file.
 * Supports: .txt, .md, .markdown, .pdf, .docx
 */
async function extractText(file: File): Promise<ExtractedDoc> {
  const name = file.name
  const lower = name.toLowerCase()
  let rawText = ''

  if (lower.endsWith('.pdf')) {
    // Dynamic import to keep startup fast for non-PDF uploads
    const pdfParse = (await import('pdf-parse')).default
    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(new Uint8Array(arrayBuffer))
    const data = await pdfParse(buffer)
    rawText = data.text || ''
  } else if (lower.endsWith('.docx')) {
    const mammoth = await import('mammoth')
    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(new Uint8Array(arrayBuffer))
    const result = await mammoth.extractRawText({ buffer })
    rawText = result.value || ''
  } else if (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.text') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.json') ||
    lower.endsWith('.log')
  ) {
    rawText = await file.text()
  } else {
    // Last-ditch: try reading as text
    try {
      rawText = await file.text()
    } catch {
      throw new Error(`Unsupported file type: ${name}`)
    }
  }

  // Normalize whitespace
  rawText = rawText.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim()

  const truncated = rawText.length > MAX_DOC_CHARS
  const content = truncate(rawText, MAX_DOC_CHARS)

  return {
    name,
    content,
    charCount: content.length,
    truncated,
  }
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData()
    const files = formData.getAll('files') as File[]

    if (!files || files.length === 0) {
      return NextResponse.json({ error: 'No files uploaded' }, { status: 400 })
    }

    if (files.length > 5) {
      return NextResponse.json(
        { error: 'Max 5 documents per meeting' },
        { status: 400 }
      )
    }

    const docs: ExtractedDoc[] = []
    const errors: Array<{ file: string; error: string }> = []

    for (const file of files) {
      // 5 MB per file limit
      if (file.size > 5 * 1024 * 1024) {
        errors.push({ file: file.name, error: 'File too large (max 5 MB)' })
        continue
      }
      try {
        const doc = await extractText(file)
        docs.push(doc)
      } catch (err: any) {
        errors.push({ file: file.name, error: err?.message || 'Extraction failed' })
      }
    }

    return NextResponse.json({
      docs,
      errors,
      totalChars: docs.reduce((sum, d) => sum + d.charCount, 0),
    })
  } catch (err: any) {
    console.error('[ai/upload-docs] error:', err)
    return NextResponse.json(
      { error: err?.message || 'Upload failed' },
      { status: 500 }
    )
  }
}
