/**
 * Room slug and identity helpers.
 *
 * Supersedes meeting-utils.ts, which generated uppercase room ids that do not
 * round-trip cleanly through URLs. Slugs here are lowercase and URL-safe so
 * /r/abc-1234-xyz works without encoding.
 */

// Ambiguous characters removed: 0/O, 1/I/l.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

function pick(n: number): string {
  const bytes =
    typeof crypto !== 'undefined' && crypto.getRandomValues
      ? crypto.getRandomValues(new Uint8Array(n))
      : null

  return Array.from({ length: n }, (_, i) => {
    const r = bytes ? bytes[i] / 256 : Math.random()
    return ALPHABET[Math.floor(r * ALPHABET.length)]
  }).join('')
}

/** e.g. "abc-1234-xyz" — short enough to read aloud over a phone call. */
export function generateRoomSlug(): string {
  return `${pick(3)}-${pick(4)}-${pick(3)}`
}

/** Accepts user-typed input in any case/spacing and returns canonical form. */
export function normaliseSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export function isValidSlug(input: string): boolean {
  const s = normaliseSlug(input)
  return s.length >= 3 && s.length <= 64
}

/**
 * Stable identity for this browser, persisted so a refresh mid-call rejoins
 * as the same participant rather than appearing as a ghost duplicate.
 *
 * TODO(auth): replace with the authenticated user id once sessions land.
 */
export function getOrCreateIdentity(): string {
  if (typeof window === 'undefined') return ''
  const KEY = 'muse_identity'
  let id = window.localStorage.getItem(KEY)
  if (!id) {
    id = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(KEY, id)
  }
  return id
}

export function getStoredDisplayName(): string {
  if (typeof window === 'undefined') return ''
  return window.localStorage.getItem('muse_display_name') ?? ''
}

export function storeDisplayName(name: string): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem('muse_display_name', name.trim())
}
