# Phase 3 — Polls and Q&A

**Schema changed this time.** Run the migration before starting:

```powershell
npm run db:generate
npm run db:push
npm run dev
```

---

## Two integrity bugs I had to fix on the way

### The unique constraint was not enough

`PollVote` has `@@unique([optionId, userId])`, which looks like it prevents double voting. It doesn't. It stops one person voting twice for the *same* option, and cheerfully allows them to vote for **every** option in the poll.

Single-choice integrity is enforced in the vote handler: clear this user's votes across the whole poll, then insert the new one — both inside a transaction, so re-voting is atomic. Without the transaction, a crash between delete and insert silently drops someone's vote entirely.

### `Question.upvotes` was a bare integer

Anyone could press the button a hundred times and float their own question to the top. Same failure mode as ranking a leaderboard by presence: **if a signal can be manufactured for free, it will be.**

Added `QuestionUpvote` with `@@id([questionId, userId])`. The counter stays as a denormalised field for sorting, but it's now written in the same transaction as the row it summarises — a counter that drifts from its rows is worse than no counter, because the ordering lies and nobody notices.

That's the schema change requiring `db:push`.

---

## What you get

**Q&A** — anyone asks, anyone upvotes (once, toggleable), host marks answered. Sorted unanswered-first then by votes, which is the order a host actually works through. Answered questions stay visible rather than vanishing, so latecomers can see what's been covered instead of asking it again.

**Polls** — host composes 2–8 options, optionally anonymous. Results are hidden until you vote, so early answers don't anchor later ones; the host and closed polls always show them. Live vote bars, close early or on a timer.

Both live in a new sidebar tab with an unread badge.

**On "anonymous" polls:** the response hides *who* voted, but `PollVote` still records the user — one-vote-per-person is unenforceable otherwise. Anonymity here means "not shown to participants," not "not recorded." Worth knowing before you ever describe these as untraceable in a privacy policy.

---

## How the realtime works

Changes broadcast a small "refresh" nudge over the data channel and every client refetches, rather than syncing deltas.

Deltas would be more efficient and much more fragile — a dropped packet leaves someone showing wrong vote counts with no way to detect it. Refetching is always correct, the payloads are small, and the nudge is debounced so a burst of votes causes one refetch rather than twenty.

---

## Files

```
src/lib/rooms/access.ts                                 shared room gate
src/app/api/rooms/[slug]/polls/route.ts                 list, create
src/app/api/rooms/[slug]/polls/[pollId]/route.ts        vote, close, delete
src/app/api/rooms/[slug]/questions/route.ts             list, ask
src/app/api/rooms/[slug]/questions/[questionId]/route.ts upvote, answer, delete
src/hooks/use-room-interactive.ts
src/components/room/interactive-panel.tsx
```

I also extracted `requireRoomAccess` / `requireHost` into `lib/rooms/access.ts`. The authorise-then-check pattern was being copy-pasted into each new route, which is exactly how one of them eventually ships a weaker check.

---

## Verification

- Client and server typecheck clean
- Schema consistent — 27 models, all relations paired
- 22 unit tests pass
- 21 integrity invariants confirmed: single-choice voting atomic, options scoped to their poll, polls scoped to their room, anonymous polls don't leak voter ids, upvotes toggle, counters transactional, host-only actions gated, guests excluded from moderation

---

## Try it

1. Host window → **Polls & Q&A** tab → **New poll** → two options → Start
2. Guest window → vote → both sides update within a second
3. Guest asks a question → host sees it, marks it answered → it greys out and drops down the list
4. Try upvoting twice → it toggles off rather than counting twice

---

## Still open

| Feature | Blocked on |
|---|---|
| Transcription & AI | Deepgram key + a separate LiveKit Agent process |
| Recording | S3/R2 bucket + consent flow (spec §8.2) |
| Whiteboard | tldraw + Yjs — no external service |
| Breakout rooms | Nothing external; needs room-move API and UI |

Carried forward: rate limiting is still per-process in-memory, `activeSec` is connected time not speaking time, public rooms remain blocked pending moderation tooling, and there are still no integration tests against a real database.

**My recommendation is transcription next.** Every AI feature in your original list depends on it, and live Indic translation is the one thing Zoom and Meet genuinely do badly — it's your actual wedge. It needs a Deepgram key and a small agent process alongside Next, so tell me if you want that before I start pulling in dependencies.
