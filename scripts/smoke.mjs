#!/usr/bin/env node
/**
 * Boundary smoke test.
 *
 *   npm run dev
 *   npm run smoke                              # http://localhost:3000
 *   BASE_URL=https://staging.example.com npm run smoke
 *
 * The product is deliberately open: joining and starting a meeting need no
 * account. So these assertions are not "everything requires auth" — they are
 * the narrower and more interesting set of things that must stay closed even
 * to an anonymous caller:
 *
 *   • a client cannot choose its own role (the Phase 0 escalation hole)
 *   • public and stage rooms cannot be created without an account
 *   • webhooks reject forged signatures
 *   • cron requires its secret
 *   • rate limits actually engage
 */

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'

let passed = 0
let failed = 0

function record(ok, name, detail) {
  if (ok) {
    passed++
    console.log(`  \x1b[32m✓\x1b[0m ${name}`)
  } else {
    failed++
    console.log(`  \x1b[31m✗\x1b[0m ${name}`)
    if (detail) console.log(`      ${detail}`)
  }
}

async function call(path, init) {
  const res = await fetch(`${BASE}${path}`, init)
  let body = null
  try {
    body = await res.json()
  } catch {
    /* non-JSON is fine */
  }
  return { res, body }
}

const post = (path, payload, headers = {}) =>
  call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload ?? {}),
  })

async function main() {
  console.log(`\nBoundary smoke test → ${BASE}\n`)

  try {
    const { res } = await call('/api')
    record(res.ok, 'server is reachable')
    if (!res.ok) process.exit(1)
  } catch (err) {
    console.log(`  \x1b[31m✗\x1b[0m cannot reach ${BASE} — is \`npm run dev\` running?`)
    console.log(`      ${err.message}\n`)
    process.exit(1)
  }

  // ── The open paths should genuinely be open ─────────────────
  console.log('\n  Guest access (should succeed without an account)')
  let slug = null
  let cookie = ''
  {
    const res = await fetch(`${BASE}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Smoke Guest' }),
    })
    const body = await res.json().catch(() => ({}))
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? ''
    slug = body?.slug ?? null
    record(res.status === 201 && Boolean(slug), 'a guest can create a meeting', `got ${res.status}`)
    record(Boolean(cookie), 'a signed guest cookie is issued')
  }

  if (slug) {
    const { res, body } = await post(
      '/api/livekit/token',
      { roomSlug: slug, displayName: 'Smoke Guest' },
      cookie ? { Cookie: cookie } : {}
    )
    // 503 means LiveKit is not configured — the auth path still passed.
    const okStatus = res.status === 200 || res.status === 503
    record(okStatus, 'a guest can get a token for that meeting', `got ${res.status}`)
    if (res.status === 200) {
      record(body?.role !== 'HOST', 'a guest is not granted HOST', `got role ${body?.role}`)
      record(body?.isGuest === true, 'the token reports the caller as a guest')
    }
  }

  // ── The closed paths must stay closed ───────────────────────
  console.log('\n  Role escalation')
  {
    const { res, body } = await post('/api/livekit/token', {
      roomSlug: slug ?? 'abc-1234-xyz',
      displayName: 'Attacker',
      role: 'HOST',
      identity: 'attacker',
    })
    // The extra fields must be ignored, not honoured.
    const escalated = res.status === 200 && (body?.role === 'HOST' || body?.identity === 'attacker')
    record(!escalated, 'client-supplied role and identity are ignored', `role=${body?.role} identity=${body?.identity}`)
  }

  console.log('\n  Room creation limits')
  {
    const { res } = await post('/api/rooms', { visibility: 'PUBLIC' })
    record(res.status === 403, 'public rooms are blocked (OSA moderation gate)', `got ${res.status}, want 403`)
  }
  {
    const { res } = await post('/api/rooms', { kind: 'STAGE' })
    record(res.status === 403, 'guests cannot create stage rooms', `got ${res.status}, want 403`)
  }

  console.log('\n  Non-existent rooms')
  {
    const { res } = await post('/api/livekit/token', {
      roomSlug: 'zzz-9999-zzz',
      displayName: 'Nobody',
    })
    record(res.status === 404 || res.status === 503, 'joining an unknown room 404s', `got ${res.status}`)
  }

  console.log('\n  LiveKit webhook')
  {
    const { res } = await post('/api/livekit/webhook', { event: 'room_finished' })
    record(res.status === 401, 'webhook without Authorization is rejected', `got ${res.status}, want 401`)
  }
  {
    const { res } = await post('/api/livekit/webhook', { event: 'room_finished' }, { Authorization: 'Bearer forged' })
    record(res.status === 401, 'webhook with a forged signature is rejected', `got ${res.status}, want 401`)
  }

  console.log('\n  Cron')
  {
    const { res } = await call('/api/cron/reconcile')
    const guarded = res.status === 401
    const openInDev = res.status === 200 && !process.env.CRON_SECRET
    record(guarded || openInDev, guarded ? 'cron requires the shared secret' : 'cron is open (CRON_SECRET unset — dev only)', `got ${res.status}`)
    if (openInDev) console.log('      \x1b[33m!\x1b[0m set CRON_SECRET before deploying')
  }

  console.log('\n  Rate limiting')
  {
    let throttled = false
    for (let i = 0; i < 45; i++) {
      const { res } = await post('/api/livekit/token', { roomSlug: 'zzz-0000-zzz', displayName: 'Flood' })
      if (res.status === 429) { throttled = true; break }
    }
    record(throttled, 'token endpoint throttles a flood', 'no 429 after 45 requests')
  }

  console.log(`\n  ${passed} passed, ${failed} failed\n`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('\nSmoke test crashed:', err)
  process.exit(1)
})
