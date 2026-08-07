# Phase 0 — Setup and connection test

Working calls on an SFU. This is the blocking foundation from `MUSE-MEET-V2-SPEC.md` §0.

---

## What changed

| Area | v1 | Now |
|---|---|---|
| Media | Full-mesh P2P, hand-rolled signalling | LiveKit SFU |
| NAT traversal | Google STUN only | Managed TURN via LiveKit |
| Signalling | `mini-services/meeting-service` (socket.io, port 3003) | LiveKit — service no longer needed |
| Chat transport | socket.io | LiveKit data channels |
| Audio playback | Attached to a conditional `<video>` | Dedicated persistent `<audio>` per participant |
| Routing | `/?room=XXX` single page | `/r/[slug]` |
| State | In-memory, lost on restart | Prisma + Postgres |
| Max participants | ~4 before uplink collapse | Hundreds |

### New files

```
src/lib/livekit/config.ts            env validation, fails fast in prod
src/lib/livekit/token.ts             access tokens, role → grants
src/lib/livekit/room-service.ts      server-side moderation & breakouts
src/lib/room-utils.ts                slug + identity helpers
src/app/api/livekit/token/route.ts   POST /api/livekit/token
src/hooks/use-room.ts                media layer (replaces use-meeting.ts)
src/hooks/use-room-chat.ts           chat over data channels
src/components/room/participant-tile.tsx   ← the audio fix lives here
src/components/room/room-view.tsx    grid, controls, screen share
src/components/room/room-lobby.tsx   pre-join device check
src/components/room/room-chat.tsx
src/app/r/[slug]/page.tsx            room route
```

### Deprecated, not deleted

The v1 flow still runs at **`/legacy`**, preserved only so the AI panel (ask / summarize / fact-check / research / TTS / doc upload) remains runnable until Phase 2 rebuilds it on live transcription. It carries every defect in spec §1. Do not build on it.

Once the AI layer is ported, delete: `src/app/legacy/`, `src/components/meeting/`, `src/hooks/use-meeting.ts`, `src/hooks/use-wake-word.ts`, `mini-services/`, and the `socket.io` / `socket.io-client` dependencies.

---

## Setup

### 1. Install

```bash
npm install
```

### 2. LiveKit credentials

Create a project at [cloud.livekit.io](https://cloud.livekit.io) — the free tier is enough for Phase 0. Copy the API key, secret, and websocket URL.

```bash
cp .env.example .env
```

Fill in `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL`, `NEXT_PUBLIC_LIVEKIT_URL`.

> **Before the paid consumer tier ships**, migrate to self-hosted LiveKit. At ₹199/month, managed per-participant-minute pricing is negative gross margin. Spec §2.3 has the arithmetic. The SDK is identical — it's a config change plus infra work.

### 3. Database

Calls work without a database — the token route does not touch Prisma yet. Set it up when persistence lands.

```bash
docker run -d --name musemeet-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=musemeet postgres:16

# DATABASE_URL="postgresql://postgres:postgres@localhost:5432/musemeet?schema=public"
npm run db:generate
npm run db:push
```

The schema targets **Postgres, not SQLite** — Prisma enums don't exist on SQLite and room concurrency needs real row locking.

### 4. Run

```bash
npm run dev
```

Open `http://localhost:3000`, click **New meeting**, copy the link, open it in another browser or device.

---

## Connection test matrix

**This is the exit criteria for Phase 0.** v1 passed a two-laptops-on-one-wifi test and still failed in production, because that test exercises none of the paths that actually break. Run every row.

| # | Scenario | Tests | Pass |
|---|---|---|---|
| 1 | Two tabs, same machine | Basic signalling | ☐ |
| 2 | Two devices, same wifi | Local ICE | ☐ |
| 3 | Laptop (wifi) ↔ phone on **mobile data** | **CGNAT — the v1 killer** | ☐ |
| 4 | Both on Jio/Airtel mobile data | Symmetric NAT, relay required | ☐ |
| 5 | One behind corporate VPN | Firewall, TCP/443 fallback | ☐ |
| 6 | India ↔ UK | Cross-region latency | ☐ |
| 7 | **Join with camera off, speak** | **The audio-sink bug** | ☐ |
| 8 | Turn camera off mid-call, keep talking | Audio survives track unpublish | ☐ |
| 9 | Deny camera permission at the prompt | Error is visible, not silent | ☐ |
| 10 | Camera held by Zoom/Teams | `NotReadableError` surfaces | ☐ |
| 11 | Refresh mid-call | Rejoin as same identity, no ghost | ☐ |
| 12 | Kill wifi 5s, restore | Auto-reconnect | ☐ |
| 13 | 6+ participants | Beyond the old mesh ceiling | ☐ |
| 14 | Screen share with audio | ScreenShareAudio track | ☐ |
| 15 | Safari iOS and macOS | Autoplay gate appears and works | ☐ |

**Rows 3, 4 and 7 are the ones that matter.** 3 and 4 reproduce the original failure; 7 reproduces the bug that would have persisted even with TURN.

### Verifying a relay is actually used

Row 4 should force a TURN relay. Confirm rather than assume:

1. Open `chrome://webrtc-internals` during the call
2. Find the active `candidate-pair` with `state: succeeded`
3. Check `localCandidateType` — `relay` means TURN is working

If nothing reaches `succeeded`, ICE is failing — the exact v1 symptom.

---

## Verification already done

- `tsc --noEmit` — clean across all new files
- LiveKit API surface probed against the installed SDK: `DisconnectReason` members, `ParticipantEvent` values, `RoomEvent` members, `Track.Source` members all valid
- Prisma schema checked structurally: 23 models, 5 enums, every relation paired with a back-reference, every model has an id

`prisma validate` could not run in the sandbox (the engine CDN is blocked) — **run it once locally** before the first migration.

---

## Known gaps

Deliberate, and sequenced.

**No auth.** `/api/livekit/token` trusts the client's requested `role`. An unauthenticated caller can request `HOST`.

> **Do not enable public rooms until auth lands.** Roles must be derived server-side from the `RoomParticipant` row. The `TODO(auth)` in the token route marks the spot.

**No persistence yet.** Rooms and chat are ephemeral; the schema is ready but unwired.

**AI is offline** on the new path, at `/legacy` on the old one. Phase 2 rebuilds it on transcription rather than porting a sidebar chatbot — see spec §4.

**No rate limiting** on room creation or token minting. Needed before any public exposure.

---

## Next

1. **Run the test matrix.** Rows 3, 4 and 7 confirm the diagnosis or reveal something new.
2. **Auth** — phone OTP first, given India. Unblocks everything else.
3. **Persist rooms and participants** — the schema is waiting.
4. **Then pick one track.** At three people, running consumer and business in parallel will fork the codebase faster than it ships features. Spec §0 has the reasoning; sequencing is the honest call at this size.
