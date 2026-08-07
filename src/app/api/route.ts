import { NextResponse } from 'next/server'

/** Liveness probe. Replaces the scaffold's "Hello, world!" handler. */
export async function GET() {
  return NextResponse.json({ status: 'ok', service: 'muse-meet' })
}
