import 'server-only'

/**
 * Rate limiting.
 *
 * In-memory by default so it works today with no extra infrastructure, behind
 * an interface that swaps to Redis without touching call sites.
 *
 * ⚠️ The in-memory limiter is per-process. The moment you run more than one
 * instance — any autoscaling deploy, or Vercel — each instance keeps its own
 * counters and the effective limit multiplies by instance count. It is a
 * development and single-instance control, not a production one.
 *
 * Set REDIS_URL and swap the driver before public launch. Public rooms
 * without a shared limiter is how you get an SMS bill or an SFU bill you
 * did not plan for.
 */

export interface RateLimitOptions {
  limit: number
  windowSec: number
}

export interface RateLimitResult {
  ok: boolean
  remaining: number
  retryAfterSec: number
}

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()

// Bound memory: a hostile caller can otherwise mint unlimited keys.
const MAX_KEYS = 50_000

function sweep(now: number) {
  if (buckets.size < MAX_KEYS) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
  // Still oversized after clearing expired entries — drop the oldest.
  if (buckets.size >= MAX_KEYS) {
    const excess = buckets.size - Math.floor(MAX_KEYS * 0.8)
    let dropped = 0
    for (const key of buckets.keys()) {
      buckets.delete(key)
      if (++dropped >= excess) break
    }
  }
}

async function memoryLimit(
  key: string,
  { limit, windowSec }: RateLimitOptions
): Promise<RateLimitResult> {
  const now = Date.now()
  sweep(now)

  const existing = buckets.get(key)
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowSec * 1000 })
    return { ok: true, remaining: limit - 1, retryAfterSec: 0 }
  }

  existing.count += 1
  const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000)

  if (existing.count > limit) {
    return { ok: false, remaining: 0, retryAfterSec }
  }
  return { ok: true, remaining: limit - existing.count, retryAfterSec }
}

export async function rateLimit(
  key: string,
  options: RateLimitOptions
): Promise<RateLimitResult> {
  // TODO(redis): when REDIS_URL is set, replace with an atomic
  // INCR + EXPIRE (or a sliding-window script). The call sites do not change.
  return memoryLimit(key, options)
}

/**
 * Best-effort client identity for limiting.
 *
 * X-Forwarded-For is client-controllable unless a trusted proxy overwrites
 * it. Take the FIRST entry only behind a proxy you control; otherwise a
 * caller can rotate the header to reset their own bucket. Confirm your
 * ingress (Caddy, ALB, Cloudflare) strips inbound XFF before trusting this.
 */
export function clientKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim()
  return req.headers.get('x-real-ip') ?? 'unknown'
}
