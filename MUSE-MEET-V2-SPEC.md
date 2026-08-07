# Muse Meet v2 — Production Specification

**Status:** Draft for review
**Date:** August 2026
**Markets:** India, United Kingdom
**Strategy:** Consumer/creator and business tracks in parallel, on a shared core

---

## 0. Executive summary

Muse Meet v1 is a working proof of concept: WebRTC mesh calling, live chat, and an AI sidebar with document grounding. It validated the idea. It cannot become the product, for three structural reasons:

1. **Calls do not reliably connect** across real networks — no TURN, plus three client-side bugs (§1).
2. **Full-mesh P2P cannot scale** past ~5 participants, which makes public rooms, creator spaces, and breakout rooms impossible (§2).
3. **The AI cannot hear the meeting.** It reads typed chat and uploaded documents only, so its output is inference rather than knowledge (§4).

v2 replaces the media layer with an SFU, adds a persistence layer, rebuilds the AI around live transcription, and layers two product surfaces — consumer/creator and business — on one shared core.

**The condition for building both tracks in parallel:** the shared core (§2, §3) must land completely before either track begins. If the tracks start first, they will fork the room model, the identity model, and the permission model, and merging them later costs more than the parallelism saves. Phase 0 is non-negotiable and blocking.

**Team floor:** parallel tracks realistically need 6–8 engineers (2 infra/media, 2 consumer, 2 business, 1 AI, 1 mobile-web/design-eng). Below ~5, sequence the tracks instead.

---

## 1. Why calls fail today — and the fixes

Confirmed by reading `src/hooks/use-meeting.ts` and `src/components/meeting/video-tile.tsx`. Participants could join and chat because signaling succeeded; media never established.

### 1.1 No TURN server — primary cause

`ICE_SERVERS` (`use-meeting.ts:71–77`) contains only Google STUN. STUN discovers your public address but cannot relay. It fails on:

- **Symmetric NAT** — common on corporate networks
- **CGNAT** — the default for most Indian mobile carriers (Jio, Airtel, Vi)
- **Restrictive firewalls** — most UK enterprise networks

An India↔UK call across mobile and office networks is close to the worst case for STUN-only. Roughly 15–20% of consumer connections and a much higher share of enterprise connections require a relay.

**Fix:** deploy TURN (coturn) with both UDP and TCP/TLS on port 443, in Mumbai and London. Issue short-lived HMAC credentials per session — never ship static TURN credentials to the client, they will be scraped and used as an open relay. Included by default if you adopt LiveKit (§2).

### 1.2 Audio is attached to a conditionally-rendered video element

`video-tile.tsx:41`:

```ts
const showVideo = stream && isCameraOn
```

The `<video>` element only renders when `showVideo` is true. **If a participant's camera is off, no media element exists, `srcObject` is never set, and their audio track has no sink — they are inaudible.** Audio delivery is silently coupled to camera state.

**Fix:** render a persistent, hidden `<audio>` element per remote participant, mounted for the lifetime of the participant and independent of camera state. Video elements stay conditional; audio never does.

### 1.3 ICE candidates dropped in a race

`use-meeting.ts:475` calls `addIceCandidate` with no pending queue. Because offer handling is `async`, candidates routinely arrive before `setRemoteDescription` resolves. Those calls throw and are swallowed by the `catch`, silently discarding candidates — producing intermittent failures that reproduce in the wild but not locally.

**Fix:** buffer incoming candidates until `remoteDescription` is set, then flush.

### 1.4 Swallowed autoplay rejection

`el.play().catch(() => {})` hides `NotAllowedError`. Remote audio is unmuted by definition, and browsers block unmuted autoplay without a user gesture.

**Fix:** catch the rejection, set a `needsUserGesture` flag, and render a "Tap to enable audio" affordance.

### 1.5 Additional defects

| Issue | Location | Impact |
|---|---|---|
| No perfect-negotiation / glare handling | `use-meeting.ts:446` | Simultaneous offers deadlock both peers |
| `offerToReceiveAudio/Video` | `use-meeting.ts:290` | No-op under Unified Plan; use `addTransceiver` |
| `ontrack` mutates a shared `MediaStream` | `use-meeting.ts:228` | Reference identity unchanged; React may not re-attach |
| Camera off = `track.enabled = false` | `use-meeting.ts:196` | Still encodes and uploads black frames; wastes uplink |
| Socket via `/?XTransformPort=3003` | `use-meeting.ts:327` | Sandbox Caddy artifact; does not exist in production |
| No `getUserMedia` error surfaced to UI | `use-meeting.ts:156` | Permission denial degrades silently to chat-only |

**Recommendation:** do not patch these individually. §1.1–1.4 should be fixed only if you need a working demo in the next two weeks; otherwise they are superseded by §2.

---

## 2. Media architecture — SFU migration

### 2.1 Why mesh cannot continue

In full mesh, each participant encodes and uploads one stream per peer. At *n* participants each client sustains *n−1* uploads:

| Participants | Uploads/client | Uplink @720p |
|---|---|---|
| 3 | 2 | ~3 Mbps |
| 5 | 4 | ~6 Mbps |
| 8 | 7 | ~10.5 Mbps |
| 20 | 19 | ~28 Mbps |

Median Indian residential uplink is well under 10 Mbps, and mobile uplink is far lower. Mesh breaks at 4–5 participants in India regardless of code quality. Public rooms, creator broadcasts, and breakout rooms are all unreachable.

An **SFU** (Selective Forwarding Unit) inverts this: each client uploads exactly one stream, and the server forwards. Uplink becomes constant.

### 2.2 Recommendation: LiveKit

Open source, self-hostable, with a mature React SDK and a managed cloud offering in both `ap-south-1` (Mumbai) and `eu-west-2` (London).

One decision resolves a large fraction of the v2 roadmap:

| Roadmap item | Provided by LiveKit |
|---|---|
| 1. Working A/V | Managed TURN, simulcast, adaptive bitrate, auto-reconnect |
| 4. Screen recording | **Egress** — server-side composite recording direct to S3 |
| 4. Screen share | Native track type, no custom signaling |
| 5. Polls / Q&A | Reliable data messages (replaces socket.io) |
| 7. Breakout rooms | Server API to move participants between rooms |
| 2. Public rooms | Thousands of subscribers per room |
| 6. Creator space | Publisher/subscriber roles, ingress for RTMP |
| 3. AI | **Agents framework** — a server-side bot joins and receives raw audio |

That last row is the unlock for §4. Getting clean, speaker-attributed audio out of a call is the hardest part of building meeting AI, and the agents framework does it natively.

### 2.3 Build vs. buy

| | LiveKit Cloud | Self-hosted LiveKit |
|---|---|---|
| Time to working calls | Days | 2–3 weeks |
| Ops burden | None | Real — autoscaling, TURN, monitoring |
| Cost at scale | ~$0.003–0.005/participant-min | ~10–20× cheaper on Hetzner/OVH |
| India pricing viability | **Does not work** (see below) | Works |

**Critical unit-economics finding.** A ₹199/month consumer plan is roughly $2.30 in revenue. A user doing 15 hours of calls per month consumes 900 participant-minutes, which costs $2.70–4.50 on managed cloud — **gross margin is negative before any other cost.** Indian consumer pricing is only viable on self-hosted media.

**Recommended path:** start on LiveKit Cloud to get calls working in Phase 0, and migrate to self-hosted before the paid consumer tier launches in Phase 3. The SDK is identical; migration is a config change plus infrastructure work.

### 2.4 Regional topology

Deploy SFU nodes in Mumbai and London, with clients routed to the nearest node. Cross-region rooms bridge server-to-server rather than forcing clients across continents. Keep Indian user data in `ap-south-1` (§8.3).

---

## 3. Platform foundation

### 3.1 The persistence problem

All state today lives in the signaling service's memory (`mini-services/meeting-service/index.ts`): rooms, participants, chat, documents, AI history. A restart destroys everything. There is no meeting history, no user account, no analytics, and no way to build streaks, leaderboards, creator profiles, or recordings.

Prisma is installed but its schema is still the boilerplate `User`/`Post`. `next-auth` is installed but not wired up.

### 3.2 Target stack

| Layer | Choice | Rationale |
|---|---|---|
| App | Next.js 16 + React 19 | Keep — restructure to real routes, drop `?room=` single-page |
| Media | LiveKit SFU | §2 |
| DB | PostgreSQL (Neon or RDS) | Relational, multi-region read replicas |
| Cache/realtime | Redis (Upstash or ElastiCache) | Presence, rate limits, leaderboard sorted sets |
| Object storage | S3 or Cloudflare R2 | Recordings, uploads, whiteboard snapshots |
| Auth | Clerk or Auth.js | **Phone OTP is mandatory for India** — phone-first, email secondary |
| Payments | Razorpay + Stripe | UPI/RuPay for India; cards/SEPA for UK |
| Search | Postgres FTS → Typesense later | Public room discovery |
| Transcription | Deepgram streaming | Strong Hindi + Indic support, low latency |
| LLM | Tiered (§4.3) | Drop `z-ai-web-dev-sdk` — sandbox SDK, not production |
| Vector | pgvector | Document retrieval; avoids a separate service |
| Observability | Sentry + OpenTelemetry + Grafana | WebRTC needs deep metrics |

**Drop socket.io entirely.** LiveKit data messages cover chat, polls, reactions, whiteboard sync, and AI broadcast. One realtime transport instead of two.

### 3.3 Data model

Replacing `prisma/schema.prisma` wholesale. Abbreviated — types and indexes omitted for readability.

```prisma
// ---------- Identity ----------
model User {
  id            String   @id @default(cuid())
  phone         String?  @unique      // primary for India
  email         String?  @unique
  handle        String   @unique
  displayName   String
  avatarUrl     String?
  locale        String   @default("en")
  country       String                // IN | GB — drives pricing & compliance
  dateOfBirth   DateTime?             // required: DPDP minors, OSA age assurance
  createdAt     DateTime @default(now())

  creator       CreatorProfile?
  subscription  Subscription?
  streak        Streak?
}

model CreatorProfile {
  id             String  @id @default(cuid())
  userId         String  @unique
  bio            String?
  bannerUrl      String?
  verified       Boolean @default(false)
  followerCount  Int     @default(0)
  payoutAccount  String?               // Razorpay/Stripe Connect
}

model Follow {
  followerId String
  creatorId  String
  createdAt  DateTime @default(now())
  @@id([followerId, creatorId])
}

// ---------- Rooms ----------
enum RoomVisibility { PUBLIC UNLISTED PRIVATE }
enum RoomKind       { MEETING STAGE BREAKOUT }

model Room {
  id              String   @id @default(cuid())
  slug            String   @unique
  title           String
  topic           String?
  kind            RoomKind @default(MEETING)
  visibility      RoomVisibility @default(PRIVATE)
  hostId          String
  categoryId      String?              // sports, languages, tech...
  language        String   @default("en")
  maxParticipants Int      @default(50)
  themeId         String?              // §6.4
  isRecording     Boolean  @default(false)
  scheduledAt     DateTime?
  startedAt       DateTime?
  endedAt         DateTime?
  parentRoomId    String?              // breakout parent
  region          String   @default("ap-south-1")
}

enum ParticipantRole { HOST COHOST SPEAKER LISTENER }

model RoomParticipant {
  id          String   @id @default(cuid())
  roomId      String
  userId      String
  role        ParticipantRole @default(LISTENER)
  joinedAt    DateTime @default(now())
  leftAt      DateTime?
  activeSec   Int      @default(0)   // ACTIVE seconds, not presence — see §6.3
  spokeSec    Int      @default(0)
  @@index([roomId, userId])
}

model Category {
  id     String @id @default(cuid())
  slug   String @unique             // sports, languages, startups, music
  name   String
  icon   String?
}

// ---------- Content ----------
model Message {
  id        String   @id @default(cuid())
  roomId    String
  userId    String
  content   String
  createdAt DateTime @default(now())
}

model Document {
  id            String @id @default(cuid())
  roomId        String
  uploaderId    String
  name          String
  storageKey    String
  charCount     Int
  extractedText String?
  chunks        DocumentChunk[]
}

model DocumentChunk {
  id         String  @id @default(cuid())
  documentId String
  content    String
  embedding  Unsupported("vector(1536)")?
  ordinal    Int
}

model TranscriptSegment {
  id        String @id @default(cuid())
  roomId    String
  speakerId String?
  text      String
  language  String
  startMs   Int
  endMs     Int
  isFinal   Boolean @default(false)
  @@index([roomId, startMs])
}

enum ArtifactType { SUMMARY ACTION_ITEMS DECISIONS CATCHUP FACT_CHECK }

model AIArtifact {
  id        String @id @default(cuid())
  roomId    String
  type      ArtifactType
  content   Json
  forUserId String?              // personalised catch-up
  createdAt DateTime @default(now())
}

model Recording {
  id          String @id @default(cuid())
  roomId      String
  storageKey  String
  durationSec Int
  status      String            // processing | ready | failed
  expiresAt   DateTime?         // retention by plan
}

// ---------- Engagement ----------
model Poll {
  id       String @id @default(cuid())
  roomId   String
  question String
  isAnonymous Boolean @default(false)
  closesAt DateTime?
  options  PollOption[]
}

model PollOption { id String @id @default(cuid()); pollId String; label String; votes PollVote[] }
model PollVote   { id String @id @default(cuid()); optionId String; userId String; @@unique([optionId, userId]) }

model Question {
  id        String @id @default(cuid())
  roomId    String
  userId    String
  content   String
  upvotes   Int    @default(0)
  answeredAt DateTime?
}

model Streak {
  userId       String @id
  currentDays  Int    @default(0)
  longestDays  Int    @default(0)
  lastActiveOn DateTime?
}

model Badge     { id String @id; slug String @unique; name String; description String; iconUrl String }
model UserBadge { userId String; badgeId String; earnedAt DateTime @default(now()); @@id([userId, badgeId]) }

// ---------- Commerce & safety ----------
enum Plan { FREE PLUS CREATOR BUSINESS }

model Subscription {
  id               String @id @default(cuid())
  userId           String @unique
  plan             Plan   @default(FREE)
  provider         String            // razorpay | stripe
  providerSubId    String?
  status           String
  currentPeriodEnd DateTime?
}

model Report {
  id           String @id @default(cuid())
  roomId       String?
  reportedUserId String
  reporterId   String
  reason       String
  status       String @default("open")
  createdAt    DateTime @default(now())
}
```

### 3.4 Routing restructure

Replace the single `?room=` route:

```
/                          landing
/explore                   public room directory (§5.1)
/explore/[category]        sports, languages, ...
/r/[slug]                  room (meeting or stage)
/c/[handle]                creator profile (§5.2)
/dashboard                 my meetings, recordings, artifacts
/dashboard/recordings
/leaderboard
/pricing
/api/...                   route handlers
```

---

## 4. AI layer — building it without the slop

### 4.1 The diagnosis

v1's AI has two problems, and only one of them is about speed.

**It cannot hear the meeting.** It sees typed chat and uploaded documents. In a voice-first product, that means it is reasoning about a transcript it never received. Every downstream feature inherits that blindness.

**It is shaped as a chatbot in a sidebar.** That shape asks a user in a live conversation to stop talking, switch focus, and type at a robot. It is the least likely interaction to survive contact with real usage.

### 4.2 Why it is slow

| Cause | Location | Fix |
|---|---|---|
| Full documents + entire chat + all AI history in every prompt | `src/lib/ai/zai.ts` context builders | Retrieve top-k chunks via pgvector |
| No streaming — awaits full completion, returns JSON | all six `/api/ai/*` routes | Stream tokens over SSE |
| Web search then LLM, strictly sequential | `fact-check`, `research` | Prefetch in parallel; stream the synthesis |
| TTS generated after full text, base64'd over socket.io | 15MB `maxHttpBufferSize` | Per-sentence TTS over HTTP range requests |
| One model for every task | `zai.ts` | Tiered routing (§4.3) |

Target: **first token under 500ms** for anything interactive. Above ~1.5s, users stop asking.

### 4.3 Model routing

| Task | Model class | Why |
|---|---|---|
| Live translation, quick lookups | Fast small model (Groq Llama / Haiku) | Latency dominates |
| Live captions | Deepgram streaming | Purpose-built |
| Catch-up summary | Mid-tier | Runs in background |
| Post-meeting artifacts | Frontier model | Quality matters, latency does not |
| Moderation classification | Small fine-tuned classifier | Volume; cost dominates |

### 4.4 Transcription pipeline — the foundation

```
LiveKit room
   └─ AI Agent joins as a participant
        └─ subscribes to all audio tracks (already speaker-separated)
             └─ Deepgram streaming ASR (per-track = free diarization)
                  ├─ interim → live captions via data channel
                  └─ final   → TranscriptSegment rows
                                 ├─ rolling summary (background)
                                 ├─ action-item extraction
                                 ├─ moderation classifier (public rooms)
                                 └─ translation fan-out (§5.3)
```

Because each participant publishes their own track, speaker attribution is free — no diarization model needed. This is the single highest-leverage change in v2.

### 4.5 What to cut

**Auto-play TTS.** A synthetic voice speaking over a live human conversation is actively hostile to the meeting. Off by default; opt-in per user; never audible to the room.

**Wake word** (`src/hooks/use-wake-word.ts`). Browser `SpeechRecognition` is inconsistent across browsers, unavailable on Firefox, and false-triggers constantly. It demos well and fails in production. Cut it; revisit with a proper on-device keyword model if voice invocation proves necessary.

**The Research tab.** A search engine in a sidebar. Users already have one, and theirs is better.

### 4.6 What to keep and deepen

**"What did I miss?"** — the strongest feature in v1. A real job, a clear trigger, no competitor does it well. With transcription it becomes genuinely valuable: what was decided, what was assigned to *you*, and what is still open, scoped to your join time.

**Post-meeting artifacts** — decisions, action items with named owners, open questions, and a draft follow-up message. This is what people pay for.

**Document grounding** — good, once it is retrieval-based rather than prompt-stuffed.

**Live translation** — new, and the strongest differentiator for India (§5.3).

### 4.7 Anti-slop design rules

Codify these; apply to every AI feature before it ships.

1. **The assistant test.** Would you have paid a human assistant to produce this? Summary of a call you missed — yes. Action items with owners — yes. Trivia answered mid-call — no.
2. **Never render an empty prompt box.** An "Ask AI anything" field transfers the work to the user. Show two or three contextual actions derived from what is actually being said.
3. **Output artifacts, not conversation.** The deliverable is a document, a list, a caption — something that persists and can be shared. Chat transcripts with a bot are not deliverables.
4. **Ambient beats invoked.** The best AI in a meeting runs without being asked and surfaces results when they are useful.
5. **Never interrupt the humans.** No audio output into a live room. No modal interruptions. AI occupies the margins.
6. **Show the source.** Every claim links to a transcript timestamp or a document span. Unsourced assertions in a work context are a liability.
7. **Fail silently, not confidently.** If confidence is low, show nothing. A wrong action item assigned to the wrong person destroys trust permanently.
8. **Latency is a feature.** Interactive AI over 1.5s to first token will not be used twice.

---

## 5. Feature specifications

### 5.1 Public rooms (item 2, 8)

Rooms with `visibility = PUBLIC` appear in `/explore`, browsable by category and language. `RoomKind.STAGE` uses a speaker/listener split: a small number of publishers, unlimited subscribers, with a raise-hand promotion flow.

**Discovery ranking:** live participant count, creator follower count, recency, language match to user locale, and category affinity. Start with a weighted SQL score; move to a learned ranker only after there is engagement data.

**Launch categories:** Sports (cricket-first for India), Languages (English practice, regional exchange), Startups & Careers, Music & Culture, Study Together, Tech.

**Moderation is a launch requirement, not a follow-up.** Public rooms are the single largest source of legal and reputational risk in this product (§8). Required at launch: report button, host mute/kick/ban, automated transcript classification, an ops queue with defined SLA, and a hard rate limit on room creation per account.

### 5.2 Creator space (item 6)

Creator profile at `/c/[handle]`: bio, banner, follower count, scheduled and live rooms, past recordings.

- **Follow** → push/email notification when the creator goes live
- **Scheduled rooms** with calendar export and a shareable pre-lobby
- **Stage format** — creator publishes, audience listens, raise-hand to join
- **Monetisation** — ticketed rooms, tipping, subscriber-only rooms; platform fee 10–20%
- **Analytics** — attendance, watch time, follower growth, peak concurrency

**Payouts are a build, not a feature flag.** Razorpay Route for India, Stripe Connect for UK. Creator payouts trigger KYC, TDS withholding in India, and 1099/VAT considerations in the UK. Budget for it explicitly.

### 5.3 Live translation — the India differentiator

Not on the original list; the strongest opportunity in it.

Real-time captions translated per-viewer: a room hosted in Hindi renders live English captions for a London participant and Tamil for a Chennai participant. Deepgram transcribes; a fast model translates; captions fan out over data channels.

This is a genuine wedge. Zoom and Meet translate a narrow set of language pairs and handle Indic languages poorly. "Language rooms" (item 8) become far more compelling when the language barrier is partially dissolved — and it makes cross-market India↔UK rooms work, which is exactly your two launch markets.

### 5.4 Screen share, recording, whiteboard (item 4)

- **Screen share** — LiveKit native track; layout switches to presenter-primary
- **Recording** — LiveKit Egress composite to S3. Requires: visible indicator, an audible announcement, and per-participant consent capture (§8.2). Retention by plan.
- **Whiteboard** — do not build a CRDT engine. Use tldraw with a Yjs backend synced over LiveKit data channels. Snapshot to S3 on room end.

### 5.5 Polls and Q&A (item 5)

Straightforward once persistence exists. Polls: host-created, live results, optional anonymity, results in the post-meeting artifact. Q&A: attendee submissions, upvoting, host marks answered — the essential format for stages and large meetings.

**AI addition worth building:** cluster semantically similar questions so a host with 200 attendees sees eight themes rather than 200 rows. This passes the assistant test.

### 5.6 Breakout rooms (item 7)

Child `Room` records with `parentRoomId`. Host assigns manually, randomly, or by AI-suggested grouping. Server-side participant move via LiveKit API. Features: timer with countdown, broadcast-to-all, host hop-between, auto-return on expiry.

**AI addition:** each breakout produces a short summary; on return the host receives a consolidated digest of all groups. This is a real job that currently requires a human notetaker per room — and it is a strong Business-tier anchor.

### 5.7 Room themes (item 10)

At room creation, derive a visual theme from the title and category: colour palette, background gradient or ambient art, accent colours. Generate **once**, cache on the `Room`, and offer a curated preset library as the default path.

Keep this cheap and bounded. Per-user or continuously-regenerating themes are exactly the kind of AI that costs money and adds nothing. A well-designed preset library plus optional generation for paid tiers is the right scope.

### 5.8 Streaks, badges, leaderboard (items 9, 11)

**A design warning worth taking seriously.** The proposed leaderboard metric — most minutes spent in meetings — rewards the wrong behaviour. It incentivises idling in rooms to farm rank, it inflates infrastructure cost with zero engagement value, and it optimises for screen time in a product people use for work. Ranking users by hours spent on your app is not a metric you want to defend publicly, and it degrades the experience of everyone in a room with a farmer.

**Measure contribution instead:**

| Metric | Signal |
|---|---|
| Rooms hosted that others attended | Creating value |
| Speaking time (VAD-verified, not presence) | Actual participation |
| Questions answered / upvotes received | Helpfulness |
| Follower growth | Audience value |
| Days active (capped daily accrual) | Consistency without farming |

**Guardrails:** cap daily point accrual, require verified activity (speaking or reacting) rather than presence, ignore self-hosted rooms with no other participants, and reset leaderboards weekly so they stay winnable.

**Badges** work better than leaderboards for retention and carry none of the perverse incentives: first room hosted, 10 rooms hosted, 100 followers, language-exchange milestones, helpful-answer counts.

**Under-18 caveat:** India's DPDP Act restricts behavioural tracking and engagement-optimised design for minors. Gate streaks and leaderboards off for under-18 accounts (§8.3).

---

## 6. Pricing and packaging

### 6.1 Principles

- **PPP-adjusted, not converted.** ₹199 ≈ £1.90, but Indian consumers benchmark against Spotify (₹119) and YouTube Premium (₹149), not against Zoom.
- **Free tier is the growth engine.** Public rooms and listening must be unlimited and free. That is the acquisition loop.
- **Charge business, subsidise consumer.** Business seats fund consumer infrastructure.
- **UPI is mandatory in India.** Card penetration is low; UPI and RuPay via Razorpay are table stakes.

### 6.2 Tiers

| | **Free** | **Plus** | **Creator** | **Business** |
|---|---|---|---|---|
| **India** | ₹0 | ₹199/mo · ₹1,999/yr | ₹599/mo · ₹5,999/yr | ₹1,299/seat/mo |
| **UK** | £0 | £5.99/mo · £59/yr | £14.99/mo · £149/yr | £19/seat/mo |
| Group meeting length | 40 min | Unlimited | Unlimited | Unlimited |
| Participants | 8 | 50 | 200 | 300 |
| Public rooms (join) | Unlimited | Unlimited | Unlimited | Unlimited |
| Public rooms (host) | 1 concurrent | 3 | Unlimited | Unlimited |
| Live captions | ✓ | ✓ | ✓ | ✓ |
| Live translation | 1 language | Unlimited | Unlimited | Unlimited |
| Post-meeting summary | Last 3 meetings | Unlimited | Unlimited | Unlimited |
| Document context | 2 docs | 10 docs | 25 docs | Unlimited |
| Cloud recording | — | 10 hrs | 100 hrs | Unlimited |
| Whiteboard | View | ✓ | ✓ | ✓ |
| Polls & Q&A | ✓ | ✓ | ✓ | ✓ |
| Breakout rooms | — | — | ✓ | ✓ |
| Custom room themes | Presets | AI-generated | AI-generated | Branded |
| Creator monetisation | — | — | ✓ (10% fee) | — |
| Creator analytics | — | Basic | Full | — |
| Admin console / SSO | — | — | — | ✓ |
| Retention controls | — | — | — | ✓ |
| Support | Community | Email | Priority | SLA |

### 6.3 Notes on packaging

- **40-minute free limit** matches Zoom's well-understood anchor. Applies to *group meetings only* — public rooms are never time-limited, because that is your growth surface.
- **Live captions free for everyone.** Cheap, high perceived value, and an accessibility feature that should not be paywalled.
- **Breakout rooms start at Creator.** They are the clearest business-value feature and a natural upgrade trigger.
- **Recording hours, not storage**, is the cleaner meter for users.

### 6.4 Creator monetisation

Ticketed rooms (creator sets price), tips during live rooms, and subscriber-only rooms. Platform fee 10% on Creator tier; 20% on Free — a strong upgrade incentive. Payouts monthly, ₹1,000 / £25 minimum, with KYC via Razorpay Route or Stripe Connect.

---

## 7. Roadmap

Phase 0 is blocking for both tracks. Durations assume the team floor in §0.

### Phase 0 — Foundation (Weeks 1–5) · *blocking*

- Migrate media to LiveKit; delete the mesh implementation and socket.io
- Working A/V verified across: Jio mobile ↔ UK broadband, corporate NAT, VPN
- Postgres + Prisma schema (§3.3); Redis; S3/R2
- Auth: phone OTP (India), Google, Apple, email
- Route restructure (§3.4)
- Observability: Sentry, WebRTC stats pipeline, connection-success dashboard

**Exit criteria:** ≥98% connection success across the test matrix; p50 join time under 3s; zero in-memory state.

### Phase 1 — Two tracks (Weeks 6–13)

**Track A — Consumer/Creator**
Public rooms and `/explore`; categories and language filters; stage format with raise-hand; creator profiles and follows; go-live notifications; report/mute/kick/ban plus the moderation queue.

**Track B — Business**
Screen share; cloud recording with consent flow; polls and Q&A; whiteboard (tldraw + Yjs); breakout rooms; dashboard with recordings and artifacts.

### Phase 2 — AI layer (Weeks 10–17, overlapping)

Live transcription agent; live captions; live translation (§5.3); retrieval-based document grounding (pgvector); streaming responses; post-meeting artifacts; rebuilt catch-up; question clustering; breakout digests; moderation classifier. Remove TTS auto-play, wake word, and the research tab.

### Phase 3 — Engagement & monetisation (Weeks 16–22)

Streaks, badges, contribution leaderboard with guardrails; room themes; Razorpay and Stripe with plan gating; creator monetisation and payouts; **migrate to self-hosted SFU** (§2.3) before paid consumer launch.

### Phase 4 — Compliance, scale, launch (Weeks 20–26)

DPDP and UK GDPR implementation; Online Safety Act readiness (§8.1); DPIA; load testing to 10k concurrent; multi-region failover; PWA and mobile-web optimisation; India beta first, UK once OSA controls are verified.

---

## 8. Compliance — read before building public rooms

This section carries the largest unbudgeted cost in the plan.

### 8.1 UK Online Safety Act

Public rooms make Muse Meet a **user-to-user service** under the OSA, in force and enforced by Ofcom. Duties include:

- **Illegal content risk assessment**, documented and kept current
- **Proportionate systems** to prevent and remove illegal content
- **Children's access assessment**; if minors can access, a children's risk assessment and **highly effective age assurance**
- **Reporting and complaints** mechanisms
- **Transparency reporting** above the relevant thresholds
- A **named senior person** accountable for compliance

Penalties reach £18m or 10% of global revenue. Live audio/video is materially harder to moderate than text — you cannot review it before publication, so controls must be real-time and reactive: transcript classification, rapid report handling, and host tooling.

**This is the strongest argument for launching public rooms in India first** and enabling them in the UK only after controls are verified.

### 8.2 Recording consent

UK GDPR requires a lawful basis for recording, and recordings of identifiable people are personal data. Required: pre-recording announcement, persistent visible indicator, per-participant consent capture, the ability to decline and remain in the meeting, subject access request handling, and defined retention with automated deletion.

### 8.3 India DPDP Act 2023

- Clear consent notice in English and major regional languages
- Data-fiduciary obligations; a named **grievance officer**
- **Under-18s require verifiable parental consent**, with behavioural tracking and engagement-optimised design restricted — this directly constrains streaks, leaderboards, and notifications for minors
- Breach notification to the Data Protection Board
- Right to erasure with genuine backend deletion

### 8.4 Data residency

Keep Indian user data in `ap-south-1` and UK data in `eu-west-2`. Cross-border transfers need documented safeguards. Regional isolation is far cheaper to design now than to retrofit.

### 8.5 Compliance checklist

- [ ] DPIA for public rooms and recording
- [ ] OSA illegal-content and children's risk assessments
- [ ] Age assurance for UK public rooms
- [ ] Grievance officer appointed (India) and named OSA responsible person (UK)
- [ ] Privacy policy and terms in English + Hindi
- [ ] Consent flows for recording and transcription
- [ ] Retention and deletion automation
- [ ] Moderation SLA and audit logging
- [ ] Report → review → action pipeline with metrics

---

## 9. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Parallel tracks fork the codebase | **High** | Phase 0 blocking; shared room/identity/permission model; single team owns core |
| Media cost exceeds Indian consumer revenue | **High** | Self-host SFU before paid consumer launch (§2.3) |
| Public-room moderation overwhelms the team | **High** | India-first launch; automated classification; strict rate limits |
| OSA non-compliance in the UK | **High** | Delay UK public rooms until §8.1 is verified |
| Zoom/Meet ship comparable AI | Medium | Differentiate on Indic translation and public/creator rooms, not on meeting AI |
| Creator payouts blocked by KYC/tax | Medium | Start Razorpay Route and Stripe Connect onboarding in Phase 1 |
| Engagement mechanics attract farming | Medium | Contribution metrics and guardrails (§5.8) |
| Team too small for parallel tracks | **High** | Reassess at Phase 0 exit; sequence if below 5 engineers |

---

## 10. Immediate next steps

1. **Confirm team size.** This determines whether parallel tracks are viable or the plan should sequence (§0).
2. **Spike LiveKit this week.** Two engineers, three days: room join, publish, subscribe, screen share. Validates §2 before committing.
3. **Test the real failure.** Reproduce the broken call with `chrome://webrtc-internals` open on both ends and confirm ICE never reaches `connected` — verifies the §1.1 diagnosis empirically.
4. **Decide cloud vs. self-hosted media**, with §2.3 unit economics in front of you.
5. **Start compliance in parallel, not after.** Engage UK counsel on OSA scope now; it has the longest lead time of anything here.
6. **Cut scope honestly.** Twelve feature areas across two product categories in one release is a great deal. Phase 0 plus one track's Phase 1 plus transcription would be a strong, shippable v2.
