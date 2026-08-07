# Phase 5 — Moderation

Schema changed. Run before starting:

```powershell
npm run db:generate
npm run db:push
npm run dev
```

Then make yourself an admin:

```sql
UPDATE "User" SET "isAdmin" = true WHERE email = 'you@example.com';
```

Visit `/moderation`.

---

## What's new

**Report button** on every participant, available to everyone — not just hosts, since the host may be the problem. Six reason categories plus an optional note.

**Remove and block** in the host menu. This matters: plain *remove* only ends the current connection, and they can rejoin with the same link a second later. A ban is recorded in `RoomBan` and checked in `decideJoin()` before a token is issued, so it holds.

**Account suspension** from the moderation queue. `User.suspendedAt` blocks joining any room, checked at token time rather than on page load.

**`/moderation` queue** for admins — open/all filter, dismiss, warn, suspend, unsuspend.

---

## Two ordering details

**The ban is written before the eject.** Doing it the other way round leaves a window where the person can rejoin before the ban row exists.

**Moderation is checked before role assignment** in `decideJoin()`, so a banned host doesn't get host grants on the way out.

Reports also never confirm what action was taken — that would leak moderation outcomes to whoever filed them. And reporting is rate-limited, because mass-reporting is itself a harassment vector.

---

## Files

```
src/app/api/reports/route.ts              create, admin queue
src/app/api/reports/[reportId]/route.ts   dismiss/warn/suspend/unsuspend
src/app/moderation/page.tsx               admin UI
src/components/room/report-dialog.tsx
prisma: RoomBan, User.isAdmin, User.suspendedAt
```

Verified: typecheck clean across all app code, schema consistent at 28 models, 11 moderation invariants confirmed.

---

## What this unblocks — and what it doesn't

Public rooms are now technically possible. They're still blocked at `/api/rooms` on purpose, because tooling is not compliance. Before flipping that switch you still need:

- A named person accountable for OSA compliance
- A documented illegal-content risk assessment
- A children's access assessment, and age assurance if minors can reach it
- A review SLA someone actually owns

The code is ready. The policy work isn't something I can do for you, and it has a longer lead time than the build did.

**Also still missing:** automated classification. Right now a report only exists if a human files one, which doesn't scale to live audio and doesn't satisfy "proportionate systems to prevent illegal content." That needs transcription — which is the same dependency the AI layer is waiting on.

---

## Remaining

| Feature | Blocked on |
|---|---|
| Transcription & AI | Deepgram key + second process |
| Auto-moderation | Depends on transcription |
| Public rooms | Policy work above, not code |
| Recording | S3/R2 + consent flow |
| Whiteboard | tldraw |
| Creator space | Public rooms first |
| Streaks / themes | Free, low value alone |
| Leaderboard | Needs speaking time |

Transcription is now the bottleneck for three separate things: the AI features, auto-moderation, and a non-farmable leaderboard. It's the highest-leverage next step.
