# Run it right now

No account, no OTP, no Google setup. Click a link, type a name, join — the way Meet works.

---

## 1. Install

```bash
npm install          # add --legacy-peer-deps if it complains about peers
```

## 2. Database

You have Docker now:

```bash
docker run -d --name musemeet-pg -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=musemeet postgres:16
```

*(Or a free cloud DB at [neon.tech](https://neon.tech) — use the **direct** connection string, not the pooled one with `-pooler` in the host, and keep `?sslmode=require`.)*

## 3. LiveKit credentials

[cloud.livekit.io](https://cloud.livekit.io) → free tier, no card → create a project → **Settings → Keys**.

The only external dependency you can't skip. Without a media server there is nothing to connect to.

## 4. Configure

```bash
cp .env.example .env          # PowerShell: copy .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

```ini
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/musemeet?schema=public"
AUTH_SECRET=<paste the generated value>
NEXTAUTH_URL=http://localhost:3000

LIVEKIT_API_KEY=<from LiveKit>
LIVEKIT_API_SECRET=<from LiveKit>
LIVEKIT_URL=wss://your-project.livekit.cloud
NEXT_PUBLIC_LIVEKIT_URL=wss://your-project.livekit.cloud
```

`LIVEKIT_URL` must be `wss://`, not `https://`. Both LiveKit values are the same string.

`AUTH_SECRET` is needed even though sign-in is optional — it signs the guest cookie.

## 5. Go

```bash
npm run db:generate
npm run db:push
npm run doctor        # checks env, probes Postgres, validates the LiveKit URL
npm run dev
```

---

## Your first call

1. `http://localhost:3000` → **New meeting**
2. Device check appears → type any name → **Join meeting**

That's it. No sign-in.

For a second person: click **Copy link**, open it in a **private/incognito window**, type a different name, join.

> **Why incognito and not a second tab?** Participant identity is pinned to a cookie so that refreshing mid-call resumes instead of leaving a ghost. Two tabs share cookies, so the second join is treated as the same person and LiveKit drops one with `DUPLICATE_IDENTITY`. A private window has its own cookie jar.

---

## What signing in is for

Nothing, right now, except keeping your meetings across devices. It's a Google button and it's entirely optional — `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` can stay empty and everything still works.

Later it gates creator profiles, paid plans, and hosting public or stage rooms.

**Guests can't become room admins.** A guest hosting their own room still gets a `SPEAKER` grant — no removing participants, no starting recordings. Those need an account you can be held to. It's enforced server-side in `decideJoin()`, not by hiding buttons.

---

## What works

Sign-in-free join, room creation, audio, video, screen share, chat, mute and camera controls, participant persistence, reconnect.

**Not wired up:** the AI assistant. It's parked at `/legacy` on the old mesh code and gets rebuilt on live transcription in Phase 2.

---

## Testing from a phone

Your phone **cannot** use `http://192.168.x.x:3000`. Camera and mic need a secure origin; `localhost` is exempt, a LAN IP is not. You'll get a camera-less page that looks like a bug.

```bash
cloudflared tunnel --url http://localhost:3000
```

Use the `https://…` URL everywhere, and set `NEXTAUTH_URL` and `NEXT_PUBLIC_APP_URL` to it.

While the tunnel is up, also point LiveKit's webhook (dashboard → Settings → Webhooks) at `https://<tunnel>/api/livekit/webhook`. Without it, anyone who closes their laptop is never marked as having left, and rooms slowly fill with people who aren't there.

---

## If something breaks

| Symptom | Cause |
|---|---|
| Connects but no audio or video | LiveKit creds wrong, or `LIVEKIT_URL` is `https://` instead of `wss://` |
| One window disconnects the other | Two tabs, one cookie jar. Use incognito. |
| "That meeting does not exist" | Slug typo, or the database was reset after the room was created |
| No camera on your phone | Not on HTTPS — use the tunnel |
| `PrismaClientInitializationError` | Postgres isn't running, or `npm run db:push` hasn't run |
| Guest name doesn't update | Cookie pins your guest row; the name updates on next join |

`npm run doctor` catches most of these before you start.

---

## Then

```bash
npm run verify   # typecheck + 22 unit tests
npm run smoke    # 16 boundary checks against your running server
```

`TESTING.md` has the manual matrix. Rows 3, 4 and 7 are the ones that matter — phone on mobile data, both peers on mobile data, and joining with the camera off.
