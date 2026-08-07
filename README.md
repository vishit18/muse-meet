# Muse Meet

Browser-based video meetings with an AI layer. Join by link, no account needed. 

**Stack:** Next.js 16 · React 19 · LiveKit SFU · PostgreSQL + Prisma · Auth.js v5 · Tailwind

---

## Quick start

See **[QUICKSTART.md](./QUICKSTART.md)** — about 15 minutes, most of it a LiveKit signup.

```bash
npm install
npm run db:generate && npm run db:push
npm run doctor      # checks env, database, LiveKit config
npm run dev
```

---

## What works

Calls (audio, video, screen share) · guest join with no account · chat with history · host controls (mute, remove, block) · polls · Q&A · raise hand · reactions · breakout rooms · reporting and a moderation queue · connection diagnostics.

## What doesn't yet

Transcription and the AI layer · recording · whiteboard · public rooms · creator profiles · engagement mechanics.

The v1 AI features (ask, summarise, fact-check, research) still run at `/legacy` on the old WebRTC mesh. They're kept only until the AI layer is rebuilt on live transcription — don't build on that path.

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run doctor` | Pre-flight check — env, Postgres, LiveKit |
| `npm run verify` | Typecheck + unit tests |
| `npm run smoke` | Auth-boundary checks against a running server |
| `npm run db:push` | Sync the schema |

---

## Documentation

Written in build order. Each explains what changed and why.

| Doc | Covers |
|---|---|
| [QUICKSTART.md](./QUICKSTART.md) | Setup and first call |
| [TESTING.md](./TESTING.md) | Test matrix and known gotchas |
| [MUSE-MEET-V2-SPEC.md](./MUSE-MEET-V2-SPEC.md) | Architecture, roadmap, pricing, compliance |
| [PHASE-0-SETUP.md](./PHASE-0-SETUP.md) | Mesh → SFU migration |
| [PHASE-1-AUTH.md](./PHASE-1-AUTH.md) | Auth, persistence, participant lifecycle |
| [PHASE-2-MEETING.md](./PHASE-2-MEETING.md) | Chat, host controls, reactions |
| [PHASE-3-POLLS-QA.md](./PHASE-3-POLLS-QA.md) | Polls and Q&A |
| [PHASE-4-BREAKOUTS.md](./PHASE-4-BREAKOUTS.md) | Breakout rooms |
| [PHASE-5-MODERATION.md](./PHASE-5-MODERATION.md) | Reports, bans, suspension |

---

## Things that will bite you

- **Two tabs in one browser disconnect each other.** Identity is cookie-pinned, so the second join looks like the same person. Use a private window for a second participant.
- **Phones can't use `http://192.168.x.x:3000`.** Camera and mic need a secure origin. Use a tunnel (`cloudflared tunnel --url http://localhost:3000`).
- **Without a LiveKit webhook URL, rooms accumulate ghosts.** People who close their laptop are never marked as having left.
- **Rate limiting is in-memory**, so per-process. Set `REDIS_URL` and swap the driver before running more than one instance.

---

## Before production

Public rooms are blocked at the API on purpose — a public user-to-user service carries UK Online Safety Act duties from the moment it's live. See spec §8.

Self-host LiveKit before launching paid consumer tiers; managed per-minute pricing is negative margin at ₹199/month. See spec §2.3.
