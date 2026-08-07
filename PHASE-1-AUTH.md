# Phase 1 — Auth, persistence, and lifecycle

Everything here exists to make one sentence true: **the server decides who you are and what you may do.** Phase 0 got calls working but trusted the client on both counts.

---

## Start the DLT registration today

The single longest lead-time item in the entire roadmap, and it is not code.

Sending transactional SMS to Indian numbers requires **TRAI DLT registration** — your legal entity, a 6-character sender header, and every message template, all approved in advance. Unregistered messages are **dropped silently by carriers**: your SMS provider reports success and nothing reaches the handset. You will lose days debugging your own code before discovering the problem was never in it.

Lead time is days to weeks and cannot be shortened by paying more.

**Consequence for sequencing:** phone OTP is built and ready, but gated behind `PHONE_AUTH_ENABLED=false`. Ship Google sign-in now; flip phone on when DLT clears. Do not put phone auth on the critical path to launch.

Start the paperwork before you read the rest of this document.

---

## What changed

### The security hole that's now closed

Phase 0's token route accepted a client-supplied `role`. Anyone could POST `{"role":"HOST"}` and receive host grants — mute anyone, remove anyone, start recordings.

Now: identity is the session user id, and role comes from `decideJoin()` against the database. The client sends only a room slug.

```
POST /api/livekit/token   { roomSlug }        ← that's the entire body
```

A LiveKit grant is a capability. Once issued it is valid until expiry and **cannot be recalled** — so it has to be right at issue time.

### Role precedence (`src/lib/rooms/service.ts`)

1. Room host → `HOST`
2. Existing participant row → its stored role (survives rejoin)
3. `STAGE` room, non-host → `LISTENER` — **cannot publish**
4. `MEETING` room → `SPEAKER`

Rule 3 is what stops an audience member broadcasting audio to 500 people. Enforced by the LiveKit grant server-side, not by hiding a button.

### Participant lifecycle now comes from the SFU

`/api/livekit/webhook` is signature-verified and drives `leftAt`, `activeSec`, and room end.

Clients don't reliably report leaving — they crash, lose signal, get force-quit. `beforeunload` fires often enough to look like it works in testing and rarely enough to corrupt production data. Left unhandled, every abandoned session leaves `leftAt = null`, and those rows are load-bearing:

- phantom participants in the UI
- capacity checks count ghosts → **rooms wedge as permanently "full"**
- unbounded durations → contribution scoring and billing both wrong

`src/lib/rooms/reconcile.ts` is the safety net, because webhooks travel over a network and the network is not a promise. Any state derived from an external system needs a reconciliation path, not just an event path — events tell you about change, reconciliation tells you the truth.

### OTP hardening

Six digits is a small keyspace, so every control is deliberate:

| Attack | Control |
|---|---|
| Brute force | 5 attempts per challenge, then burned |
| Code harvesting from a DB dump | SHA-256 hashed, salted per-phone, peppered |
| Timing oracle | `timingSafeEqual`, not `===` |
| **SMS pumping fraud** | 60s resend cooldown + 10/phone/day + per-IP limit |
| Replay | `consumedAt`, single use |
| Account enumeration | Identical response for known and unknown numbers |

SMS pumping deserves emphasis: attackers cycle premium-rate numbers to farm carrier revenue share. An unthrottled OTP endpoint can run five figures over a weekend.

### Other fixes

**`next.config.ts` had `typescript: { ignoreBuildErrors: true }`.** That ships type errors to production — the build stops being a safety net and becomes a formality. Removed. If a build breaks now, that is the tool working.

**`reactStrictMode` was `false`.** Strict mode double-invokes effects in dev, which is exactly how you catch media cleanup bugs — a track attached twice but detached once leaks; a peer not torn down leaves a ghost. Now `true`.

**`db.ts` logged every query unconditionally.** In production that writes phone numbers, emails and room titles to stdout — a performance cost and personal data leaking into your log aggregator. Both UK GDPR and DPDP treat those logs as processing.

---

## New files

```
src/lib/auth/index.ts               Auth.js v5 config
src/lib/auth/otp.ts                 issue/verify, hardened
src/lib/auth/sms.ts                 provider routing + DLT warning
src/lib/rate-limit.ts               pluggable, Redis-ready
src/lib/rooms/service.ts            create/join + authorization
src/lib/rooms/reconcile.ts          ghost-participant sweep
src/app/signin/page.tsx             Google + phone OTP
src/app/api/auth/[...nextauth]/     Auth.js handlers
src/app/api/auth/phone/start/       OTP issue
src/app/api/rooms/                  room creation
src/app/api/livekit/webhook/        lifecycle (signature-verified)
src/app/api/cron/reconcile/         scheduled housekeeping
```

**Auth.js over a hosted provider** on unit economics: at ₹199/mo ARPU with low single-digit conversion, per-MAU pricing eats a large share of consumer revenue at the scale this product targets. More work up front, materially cheaper where you're aiming.

**Session strategy is `database`, not JWT** — sessions must be revocable. Removing someone from a public room, or honouring a DPDP erasure request, has to terminate access immediately rather than wait out a token's lifetime.

---

## Setup

```bash
npm install

docker run -d --name musemeet-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=musemeet postgres:16

cp .env.example .env
# AUTH_SECRET:  openssl rand -base64 32
# OTP_PEPPER:   openssl rand -base64 24
# Google OAuth redirect: http://localhost:3000/api/auth/callback/google

npm run db:generate && npm run db:push
npm run dev
```

In development `SMS_PROVIDER=console` prints the OTP to your server log, so phone sign-in works offline with no provider and no DLT.

**Point LiveKit's webhook** at `https://your-domain/api/livekit/webhook` (use a tunnel locally). Skipping this is what causes the wedged-room bug above.

**Schedule the cron** every 5 minutes:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://host/api/cron/reconcile
```

---

## Verification done

- `tsc --noEmit` clean across all client and non-Prisma modules
- Auth.js v5 API surface probed against `next-auth@5.0.0-beta.32` — `NextAuth()` return shape, `PrismaAdapter`, Google and Credentials providers all valid
- LiveKit server SDK probed — `WebhookReceiver.receive`, `AccessToken.addGrant/toJwt`, all four `RoomServiceClient` methods valid
- Schema: 27 models, 5 enums, all relations paired with back-references, all models have a unique identifier, **Auth.js adapter field contract satisfied** (`id`/`name`/`email`/`emailVerified`/`image`)
- All 31 `db.*` call sites resolve to real delegates; every compound key (`roomId_userId`, `provider_providerAccountId`, `identifier_token`) matches a generated `@@unique`; every queried field exists

`prisma generate` and `prisma validate` could not run here — the engine CDN is blocked in my sandbox. **Run both locally before your first migration.** That is the one gap in the above.

> A note on `User`: the Auth.js adapter binds by exact field name, so `displayName`/`avatarUrl` were renamed to `name`/`image`. Renaming them back will silently break OAuth signup — the adapter fails to populate, without erroring.

---

## Known gaps

**Public rooms are blocked at the API** (`/api/rooms` returns 403 for `visibility: PUBLIC`). Deliberate: under the UK Online Safety Act a public user-to-user service carries duties from the moment it is live — report/review/action pipeline, illegal content risk assessment, age assurance, a named responsible person. Unblock only when that exists. Spec §8.1.

**Rate limiting is in-memory**, therefore per-process. With more than one instance the effective limit multiplies by instance count. Fine for now, not fine at launch — set `REDIS_URL` and swap the driver.

**`clientKey()` trusts `X-Forwarded-For`.** Confirm your ingress strips inbound XFF, or a caller can rotate the header to reset their own bucket.

**`activeSec` is connected time**, not speaking time. Phase 2 replaces it with VAD-confirmed audio so contribution scoring can't be farmed by idling. Do not ship a leaderboard before that lands.

**No email provider** — Google and phone only. Add Resend/Nodemailer if you want magic links.

---

## Next

1. **Run `prisma generate && prisma db push` locally** and sign in. That closes the one verification gap above.
2. **Start DLT registration** if you haven't.
3. **Persist chat** — `Message` is modelled but chat is still ephemeral over data channels.
4. **Then the transcription pipeline** (spec §4.4). It's the foundation every AI feature depends on, and until it exists the assistant is inferring from typed chat rather than hearing the meeting.

I'd hold public rooms, creator space, and the engagement mechanics until transcription and moderation are real. At three people, that ordering is the difference between shipping and thrashing.
