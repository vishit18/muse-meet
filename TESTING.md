# Testing Muse Meet

Three gotchas will cost you an afternoon each if you hit them blind. Read §0 first.

---

## 0. Read this before you start

### ⚠️ Two tabs on one account will kick each other out

Participant identity is now the **user id**, not a random browser value. Open the same room twice while signed in as the same person and LiveKit disconnects one with `DUPLICATE_IDENTITY`.

That is correct behaviour — it is what stops ghost participants — but it makes the obvious test look broken.

**To test with two people you need two accounts.** In development that is free: sign in with any two phone numbers and read the codes from your terminal.

```
Browser A (normal)   → +919876543210
Browser B (private)  → +919876543211
```

A private/incognito window is required — cookies are per-profile, not per-tab.

### ⚠️ `getUserMedia` needs HTTPS, so your phone can't hit `192.168.x.x:3000`

Browsers only allow camera and mic on a secure origin. `localhost` is exempt; a LAN IP is **not**. Point your phone at `http://192.168.1.5:3000` and you get a `SecurityError` with no camera — which looks exactly like a broken app.

This blocks the tests that matter most (mobile data, CGNAT). You need a tunnel:

```bash
cloudflared tunnel --url http://localhost:3000     # no signup
# or
ngrok http 3000
```

Use the resulting `https://…` URL on every device. Set `NEXTAUTH_URL` and `NEXT_PUBLIC_APP_URL` to it, and add `<tunnel>/api/auth/callback/google` to your Google OAuth redirect URIs.

### ⚠️ Without a webhook URL, rooms eventually wedge as "full"

LiveKit can't reach `localhost`. Until you give it a public URL, `participant_left` never fires, `leftAt` stays null, and capacity checks count ghosts.

The same tunnel fixes it — set the webhook to `https://<tunnel>/api/livekit/webhook` in the LiveKit dashboard. For short local sessions you can skip it; just don't be surprised when a room reports people who left.

---

## 1. Automated — run these now

No database, no LiveKit account, no network. ~2 seconds.

```bash
npm install
npm run verify        # typecheck + unit tests
```

| Suite | Covers |
|---|---|
| `room-utils.test.ts` | slug normalisation, ambiguous-character exclusion, 5k-sample collision check |
| `sms.test.ts` | Indian/UK phone parsing, trunk zeros, landline rejection, the cross-country ambiguity hazard |
| `rate-limit.test.ts` | limit boundaries, per-key isolation, window reset, `X-Forwarded-For` handling |

**One test documents a hazard rather than asserting correctness.** `toE164('07911123456', 'IN')` returns `+917911123456` — a UK mobile silently becomes an Indian one, and the OTP goes to a real stranger. Digits cannot disambiguate the two markets, so the mitigation is in the UI: `/signin` displays the resolved E.164 before sending. If you ever remove that display, the hazard goes live again. The test is there to make that trade-off visible.

### Auth-boundary smoke test

```bash
npm run dev           # terminal 1
npm run smoke         # terminal 2
```

Eleven unauthenticated assertions proving the server refuses to do anything interesting without a session. This exists because Phase 0 shipped a token route that accepted a client-supplied `role` — any anonymous caller could request `HOST` and get grants to mute, remove and record. That class of bug reappears during refactors, so it is pinned rather than remembered.

Verified to fail correctly: run against a deliberately vulnerable server and 10 of 11 assertions trip.

```bash
BASE_URL=https://staging.example.com npm run smoke     # works against any env
```

---

## 2. Setup for manual testing

```bash
# 1. Database
docker run -d --name musemeet-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=musemeet postgres:16

# 2. Env
cp .env.example .env
#   AUTH_SECRET   → openssl rand -base64 32
#   OTP_PEPPER    → openssl rand -base64 24
#   DATABASE_URL  → postgresql://postgres:postgres@localhost:5432/musemeet?schema=public
#   LiveKit creds → https://cloud.livekit.io (free tier)

# 3. Schema
npm run db:generate && npm run db:push

# 4. Run
npm run dev
```

**Sign in without configuring anything.** In development `SMS_PROVIDER=console` prints the OTP to your server log — no Google setup, no SMS provider, no DLT:

```
[sms:console] → +919876543210
  482913
```

If `npm install` complains about peer dependencies (next-auth v5 beta against Next 16), use `npm install --legacy-peer-deps`.

---

## 3. Verify each layer independently

When something breaks, this tells you *which* layer.

### Auth

```bash
psql postgresql://postgres:postgres@localhost:5432/musemeet \
  -c 'select id, phone, handle, country from "User";'
```

A row after sign-in means Auth.js, the adapter, and the OTP flow all work. No row → check the server log for the printed code.

### Authorization

```bash
curl -i -X POST localhost:3000/api/livekit/token \
  -H 'Content-Type: application/json' \
  -d '{"roomSlug":"abc-1234-xyz","role":"HOST"}'
```

**Must be 401.** A 200 means the escalation hole is back.

### Room persistence

```sql
select slug, "hostId", visibility, "startedAt", "endedAt" from "Room";
select "userId", role, "joinedAt", "leftAt", "activeSec" from "RoomParticipant";
```

Join a room: a `RoomParticipant` row appears with `leftAt` null. Leave: `leftAt` fills in and `activeSec` increments — **only if webhooks are reaching you.**

### Webhooks

```bash
curl -i -X POST localhost:3000/api/livekit/webhook \
  -H 'Authorization: Bearer forged' -d '{"event":"room_finished"}'
```

Must be 401. For real deliveries, watch the LiveKit dashboard's webhook log.

### Reconciliation

```bash
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/reconcile
# {"ok":true,"roomsChecked":1,"participantsClosed":1,"roomsEnded":1,"otpsPurged":0}
```

Force a ghost: join a room, kill the browser process (don't click Leave), then run this. `participantsClosed` should be 1.

---

## 4. The manual matrix

**This is the real exit criteria.** v1 passed "two laptops on one wifi" and still failed in production, because that test exercises none of the paths that break.

| # | Scenario | Tests | Pass |
|---|---|---|---|
| 1 | Two accounts, two browser profiles, same machine | Basic signalling | ☐ |
| 2 | Two devices, same wifi | Local ICE | ☐ |
| 3 | Laptop wifi ↔ phone on **mobile data** | **CGNAT — the v1 killer** | ☐ |
| 4 | Both on Jio/Airtel mobile data | Symmetric NAT, relay required | ☐ |
| 5 | One behind corporate VPN | Firewall, TCP/443 fallback | ☐ |
| 6 | India ↔ UK | Cross-region latency | ☐ |
| 7 | **Join with camera off, then speak** | **The audio-sink bug** | ☐ |
| 8 | Turn camera off mid-call, keep talking | Audio survives track unpublish | ☐ |
| 9 | Deny camera permission at the prompt | Error is visible, not silent | ☐ |
| 10 | Camera held by Zoom/Teams | `NotReadableError` surfaces | ☐ |
| 11 | Refresh mid-call | Rejoin, no ghost, no duplicate row | ☐ |
| 12 | Kill wifi 5s, restore | Auto-reconnect | ☐ |
| 13 | 6+ participants | Beyond the old mesh ceiling | ☐ |
| 14 | Screen share with audio | ScreenShareAudio track | ☐ |
| 15 | Safari iOS + macOS | Autoplay gate appears and works | ☐ |
| 16 | Kill browser without leaving, wait, run cron | Ghost reconciliation | ☐ |
| 17 | Sign in with a UK number on the +91 selector | Resolved number is displayed | ☐ |

**Rows 3, 4 and 7 are the ones that matter.** 3 and 4 reproduce your original failure. 7 reproduces the bug that would have survived even after TURN was fixed — audio was attached to a `<video>` element that unmounts when the camera is off, so a camera-off participant was inaudible by construction.

### Confirming TURN is actually used

Row 4 should force a relay. Confirm rather than assume:

1. `chrome://webrtc-internals` during the call
2. Find the `candidate-pair` with `state: succeeded`
3. `localCandidateType: relay` → TURN is working

Nothing reaching `succeeded` means ICE is failing — the exact v1 symptom.

---

## 5. What is not covered

Being explicit so you don't mistake a green run for full coverage.

- **No integration tests.** Everything touching Prisma needs a test database and a Next runtime. `decideJoin()` — the authorization decision — is verified only by reading and by the smoke test's 401s. That's the biggest gap; it deserves a real suite against a throwaway Postgres.
- **No E2E.** Two-participant media flows are manual. Playwright with two browser contexts and fake media devices (`--use-fake-device-for-media-stream`) would automate rows 1, 7, 8 and 11.
- **No load testing.** Row 13 is "does it work", not "does it work at 200".
- **`prisma validate` has never run here** — the engine CDN is blocked in my sandbox. Run it locally before your first migration.
- **OTP logic is untested end-to-end.** The hardening (hashing, timing-safe compare, attempt caps) is reviewed but needs a DB to exercise.

If you want one of these next, integration tests around `decideJoin()` are the highest value — it is the function standing between a listener and a stage full of people.
