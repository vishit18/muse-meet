#!/usr/bin/env node
/**
 * Pre-flight check. Run before `npm run dev`:
 *   npm run doctor
 *
 * Tells you exactly what is missing, instead of letting the app fail at the
 * first join with a stack trace that points somewhere unhelpful.
 */

import { existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'

let fatal = 0
let warn = 0

const ok = (m, d) => console.log(`  \x1b[32m✓\x1b[0m ${m}${d ? `  \x1b[90m${d}\x1b[0m` : ''}`)
const bad = (m, fix) => { fatal++; console.log(`  \x1b[31m✗\x1b[0m ${m}`); if (fix) console.log(`      \x1b[33m→\x1b[0m ${fix}`) }
const meh = (m, fix) => { warn++; console.log(`  \x1b[33m!\x1b[0m ${m}`); if (fix) console.log(`      \x1b[90m→\x1b[0m ${fix}`) }

// ── .env ──────────────────────────────────────────────────────
console.log('\nEnvironment')

if (!existsSync('.env')) {
  bad('.env is missing', 'cp .env.example .env   (Windows: copy .env.example .env)')
} else {
  ok('.env exists')
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  }
}

const need = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/musemeet?schema=public',
  AUTH_SECRET: 'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"',
  LIVEKIT_API_KEY: 'from https://cloud.livekit.io → Settings → Keys',
  LIVEKIT_API_SECRET: 'from https://cloud.livekit.io → Settings → Keys',
  LIVEKIT_URL: 'wss://<your-project>.livekit.cloud',
  NEXT_PUBLIC_LIVEKIT_URL: 'same value as LIVEKIT_URL',
}

for (const [key, fix] of Object.entries(need)) {
  const v = process.env[key]
  if (!v) bad(`${key} is not set`, fix)
  else ok(key, key.includes('SECRET') || key.includes('KEY') ? '(set)' : v.slice(0, 48))
}

if (!process.env.OTP_PEPPER) {
  meh('OTP_PEPPER is not set', 'optional in dev; set it before production')
}

// ── LiveKit URL sanity ────────────────────────────────────────
const lkUrl = process.env.LIVEKIT_URL
if (lkUrl && !/^wss?:\/\//.test(lkUrl)) {
  bad('LIVEKIT_URL must start with wss:// (not https://)', `got: ${lkUrl}`)
}
if (lkUrl && process.env.NEXT_PUBLIC_LIVEKIT_URL && lkUrl !== process.env.NEXT_PUBLIC_LIVEKIT_URL) {
  meh('LIVEKIT_URL and NEXT_PUBLIC_LIVEKIT_URL differ', 'usually a typo — they should match')
}

// ── Node ──────────────────────────────────────────────────────
console.log('\nRuntime')
const major = Number(process.versions.node.split('.')[0])
if (major < 20) bad(`Node ${process.versions.node} is too old`, 'Next 16 needs Node 20+')
else ok(`Node ${process.versions.node}`)

if (!existsSync('node_modules')) {
  bad('node_modules is missing', 'npm install   (add --legacy-peer-deps if it complains)')
} else {
  ok('dependencies installed')
  // Installing @prisma/client creates .prisma/client with stub files, so the
  // directory existing proves nothing. `prisma generate` is what copies
  // schema.prisma in beside them — that is the only reliable marker.
  if (!existsSync('node_modules/.prisma/client/schema.prisma')) {
    bad('Prisma client not generated', 'npm run db:generate')
  } else {
    ok('Prisma client generated')
  }
}

// ── Postgres reachable ────────────────────────────────────────
console.log('\nDatabase')
const dbUrl = process.env.DATABASE_URL

async function probe(host, port) {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port, timeout: 2500 })
    sock.on('connect', () => { sock.destroy(); resolve(true) })
    sock.on('error', () => resolve(false))
    sock.on('timeout', () => { sock.destroy(); resolve(false) })
  })
}

if (!dbUrl) {
  bad('DATABASE_URL not set — cannot check Postgres')
} else if (dbUrl.startsWith('file:')) {
  bad('DATABASE_URL points at SQLite', 'the schema needs Postgres — enums are unsupported on SQLite')
} else {
  try {
    const u = new URL(dbUrl)
    const isCloud = /neon\.tech|supabase|render\.com|railway|aws|azure|gcp/i.test(u.hostname)

    // Neon and Supabase expose a pooled endpoint alongside a direct one.
    // `prisma db push` and migrations fail intermittently against the pooler,
    // with errors that never mention pooling.
    if (/-pooler\./.test(u.hostname)) {
      meh(
        'DATABASE_URL points at a pooled endpoint',
        'use the direct (unpooled) string for migrations — remove "-pooler" from the host'
      )
    }

    // Managed Postgres rejects unencrypted connections, and the resulting
    // error does not mention SSL.
    if (isCloud && !/sslmode=/.test(dbUrl)) {
      meh('no sslmode in DATABASE_URL', 'cloud Postgres usually needs ?sslmode=require')
    }

    const reachable = await probe(u.hostname, Number(u.port || 5432))
    if (reachable) ok(`Postgres reachable at ${u.hostname}:${u.port || 5432}`)
    else bad(
      `cannot reach Postgres at ${u.hostname}:${u.port || 5432}`,
      isCloud
        ? 'check the connection string, and that the project is not suspended'
        : 'start Postgres — see QUICKSTART.md step 2 (Neon needs no install)'
    )
  } catch {
    bad('DATABASE_URL is not a valid connection string')
  }
}

// ── Advisory ──────────────────────────────────────────────────
console.log('\nNotes')
console.log('  \x1b[90m·\x1b[0m Phone sign-in prints the OTP to this terminal (SMS_PROVIDER=console)')
console.log('  \x1b[90m·\x1b[0m Two testers need two accounts — same account in two tabs disconnects one')
console.log('  \x1b[90m·\x1b[0m Testing from a phone needs an https tunnel; a LAN IP blocks camera access')

// ── Summary ───────────────────────────────────────────────────
console.log()
if (fatal) {
  console.log(`  \x1b[31m${fatal} blocking issue${fatal > 1 ? 's' : ''}\x1b[0m${warn ? `, ${warn} warning${warn > 1 ? 's' : ''}` : ''} — fix the ✗ items above\n`)
  process.exit(1)
}
console.log(`  \x1b[32mReady.\x1b[0m${warn ? ` ${warn} warning${warn > 1 ? 's' : ''}.` : ''}  Run: npm run dev\n`)
