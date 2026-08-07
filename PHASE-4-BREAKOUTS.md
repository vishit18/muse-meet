# Phase 4 — Breakout rooms

No schema change, no new dependencies. Restart and go:

```powershell
npm run dev
```

---

## The thing that shapes the whole design

**LiveKit has no "move participant between rooms."** Rooms are independent. A move is three separate things:

1. The server grants access to the child room
2. The host broadcasts a signal over the data channel
3. Each client disconnects and navigates to the new slug

The client does the actual moving, which creates one failure mode worth naming.

### The ghost bug this avoids

If the client navigates without awaiting `disconnect()`, the socket closes by page-teardown instead of cleanly. LiveKit keeps that participant alive server-side for roughly 30 seconds, so **everyone left behind sees a ghost** — and the capacity check counts it.

So `moveToRoom` awaits `leave()` before routing, and the move signal is applied via state rather than navigating directly from the data handler. Same class of bug as the `leftAt` problem webhooks fixed, arriving through a different door.

---

## How access works

Child rooms are created **PRIVATE**, and `decideJoin()` requires a pre-existing `RoomParticipant` row for a private room. So **assignment is the authorisation** — someone who guesses or is sent a breakout slug still can't get in.

Child rooms inherit the parent's `hostId`, which is what lets the host drop into any group without a special case.

---

## What it does

**Host:** pick a number of rooms (1–20), optional auto-close timer, one click. Everyone present is distributed round-robin so group sizes differ by at most one. The host stays in the main room — auto-dropping you into Group 1 is a surprising default when you have eight groups to supervise.

From the panel the host can join any group, broadcast a message into all of them ("two minutes left"), and bring everyone back.

**Participants:** moved automatically, see a "you are in a breakout room" banner, and can return to the main room themselves.

**Guards:** can't nest breakouts, can't open a second set while one is open, can't open from inside a breakout. Assignment moves you out of sibling groups in the same transaction, so memberships can't accumulate and counts can't drift.

---

## Files

```
src/lib/rooms/breakouts.ts                        create, assign, close
src/app/api/rooms/[slug]/breakouts/route.ts       GET/POST/PATCH/DELETE
src/hooks/use-room-breakouts.ts                   move signals, host actions
src/components/room/breakouts-panel.tsx           host controls + countdown
```

---

## Verification

- Client and server typecheck clean
- 22 unit tests pass
- 20 invariants confirmed: child rooms private, host inherited, nesting refused, sibling-leave atomic with assignment, close transactional, host-only mutations, disconnect-before-navigate, route remounts on slug change

I also caught a bug in my own code during this: the countdown used `useState(() => …)` where an effect belonged. That's a lazy initialiser — the returned cleanup is discarded and the interval leaks on every unmount. Fixed.

---

## Try it

1. Host + guest in a room → **Breakout rooms** (split icon) → 2 rooms → Open
2. The guest is moved automatically; the host stays
3. Host clicks **Join** on a group → drops in → returns via the panel
4. Type "two minutes left" → **Megaphone** → appears as a banner in every group
5. **Bring everyone back** → everyone returns to the main room

---

## Remaining, unchanged

| Feature | Blocked on |
|---|---|
| Transcription & AI | **Deepgram key + a second process — your call** |
| Recording | S3/R2 bucket + consent flow |
| Whiteboard | tldraw + Yjs |
| Public rooms | Moderation tooling first (UK OSA) |
| Creator space | Depends on public rooms to be meaningful |
| Streaks / badges | Free to build, but thin without a reason to return |
| Leaderboard | Needs speaking time, not connected time |
| Room themes | Free to build, cosmetic |

Business meeting features are now essentially complete: calls, screen share, chat with history, host controls, polls, Q&A, raise hand, reactions, breakout rooms.

**What's left is either your consumer/creator half — which needs public rooms, which needs moderation — or the AI layer, which needs a Deepgram key.** Those are the two real forks. Everything else on the list is decoration on top of one of them.
