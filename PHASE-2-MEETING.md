# Phase 2 — A real meeting, not just a call

Everything here is self-contained: no new external services, no new accounts, no new keys. Restart the dev server and it works.

```powershell
npm run dev
```

No schema changes — `Message` was already modelled and unused.

---

## What's new

### Chat now survives a reload

Messages persist to Postgres and the last 100 load on join. Previously chat lived only in data-channel memory, so a refresh wiped it and a late joiner saw an empty room.

Delivery and persistence are deliberately decoupled. The data channel makes a message appear instantly for everyone; the `POST` is a best-effort durable write. **If the write fails, the message is still delivered** — a database hiccup should never look like a failed send. The client generates the message id so the optimistic echo, the data-channel copy, and the stored row all dedupe against each other, which also makes retries idempotent.

Read and write access both go through `decideJoin()` — the same gate as media. Chat is meeting content: if you can't join, you can't read it.

### Host controls

A **People** panel with per-participant actions: mute, stop publishing, allow publishing, remove.

The buttons are hidden from non-hosts for tidiness only. Real authorisation lives in `/api/rooms/[slug]/moderate`, which re-reads the database on every call — so a stale tab can't act as host after being demoted, and a forged request gets a 403.

Guarded against the ways this goes wrong in practice:

- **Guests can't moderate**, even if they created the room. Removing and silencing people should need an account that can be held to it. Same ceiling `decideJoin()` applies to grants.
- **The target must be in *this* room.** Without that check, a host of any room could act on a participant of any other.
- **You can't act on yourself** — usually a misclick, and self-removal strands the room with no moderator.
- **The host can't be moderated** by a cohort.

"Stop them publishing" is usually the right response to a disruptive participant rather than removal — removal alone lets them rejoin.

### Raise hand and reactions

Six emoji reactions that float and fade, and a raise-hand that badges the People button and sorts raised hands to the top of the list.

Neither is persisted. A raised hand only means anything while the meeting is live, and storing every 👍 would add write load plus a retention obligation for data nobody reads back.

Two different delivery guarantees, on purpose:

- **Reactions are lossy.** Dropping one under congestion is strictly better than delaying audio.
- **Hand state is reliable.** A hand that silently fails to lower stays wrong for the rest of the meeting.

Hands clear automatically when someone disconnects, or they linger forever.

---

## Files

```
src/app/api/rooms/[slug]/messages/route.ts    chat history + persistence
src/app/api/rooms/[slug]/moderate/route.ts    host actions, server-enforced
src/components/room/participants-panel.tsx    people list + controls
src/hooks/use-room-signals.ts                 hands and reactions
src/hooks/use-room-chat.ts                    rewritten with history + dedupe
```

---

## Verification

- Client and server typecheck clean (Prisma types stubbed from the schema, since the engine CDN is blocked in my sandbox)
- 22 unit tests pass
- 21 authorisation and delivery invariants checked against comment-stripped source — host status read from the DB, guests excluded, cross-room targets rejected, chat gated by `decideJoin`, reaction/hand delivery semantics correct

---

## What to try

1. Send chat, refresh the page → messages are still there
2. Raise your hand in the incognito window → the host's People button badges
3. From the host window, People → ⋮ → **Mute** → the other participant's mic cuts
4. **Remove** them → they're dropped with a reason, not a silent failure
5. Send a reaction → it floats over both windows

---

## Still open

**Not started, and each needs a decision from you before I build it:**

| Feature | Blocked on |
|---|---|
| Recording | LiveKit Egress + an S3/R2 bucket. Also needs the consent flow — recording people is a legal act (spec §8.2). |
| Whiteboard | tldraw + Yjs dependency. No external service. |
| Polls & Q&A | Nothing — schema exists, self-contained. Cheapest of these. |
| Transcription & AI | Deepgram key + a separate LiveKit Agent process. Biggest lift, biggest payoff. |
| Breakout rooms | Nothing external — needs the room-move API and UI. |

**Known gaps carried forward:**

- Rate limiting is still in-memory, so per-process. Set `REDIS_URL` and swap the driver before you run more than one instance.
- `activeSec` counts connected time, not speaking time. Don't ship a leaderboard until transcription makes it VAD-verified, or it's farmable on day one.
- Public rooms still blocked at the API pending moderation tooling (UK OSA, spec §8.1).
- No integration tests against a real database. `decideJoin()` and the moderation route are verified by reading and by invariant checks, not by execution.

If you want my order: **polls and Q&A next** (free, self-contained, completes the "real meeting" set), then **transcription**, because every AI feature in your original list depends on it and it's the one thing competitors do badly for Indic languages.
