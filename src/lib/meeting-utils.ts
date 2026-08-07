/**
 * Generate a short, human-friendly room ID like " ABC-1234-XYZ "
 * (3 segments, easy to share via voice / chat).
 */
export function generateRoomId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no confusing chars (0/O, 1/I)
  const pick = (n: number) =>
    Array.from({ length: n }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('')
  return `${pick(3)}-${pick(4)}-${pick(3)}`
}

/**
 * Generate a stable peer ID for the current browser session.
 * Persisted in localStorage so reconnects after refresh keep the same ID.
 */
export function getOrCreatePeerId(): string {
  if (typeof window === 'undefined') return ''
  const KEY = 'muse_peer_id'
  let id = localStorage.getItem(KEY)
  if (!id) {
    id = `peer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(KEY, id)
  }
  return id
}

export function generateMessageId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}
