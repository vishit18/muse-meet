import { describe, expect, it } from 'vitest'

import { generateRoomSlug, isValidSlug, normaliseSlug } from '../room-utils'

describe('normaliseSlug', () => {
  it('lowercases so URLs round-trip', () => {
    expect(normaliseSlug('ABC-1234-XYZ')).toBe('abc-1234-xyz')
  })

  it('handles a pasted link fragment with whitespace', () => {
    expect(normaliseSlug('  abc-1234-xyz  ')).toBe('abc-1234-xyz')
  })

  it('converts spaces to hyphens (users type the code by ear)', () => {
    expect(normaliseSlug('abc 1234 xyz')).toBe('abc-1234-xyz')
  })

  it('strips characters that would break a URL', () => {
    expect(normaliseSlug('abc/1234?xyz#f')).toBe('abc1234xyzf')
  })

  it('collapses repeated and trailing hyphens', () => {
    expect(normaliseSlug('--abc---1234--')).toBe('abc-1234')
  })

  it('is idempotent — normalising twice changes nothing', () => {
    const once = normaliseSlug('  ABC / 1234 ')
    expect(normaliseSlug(once)).toBe(once)
  })
})

describe('isValidSlug', () => {
  it('accepts a generated slug', () => {
    expect(isValidSlug(generateRoomSlug())).toBe(true)
  })

  it('rejects input that normalises to almost nothing', () => {
    expect(isValidSlug('//')).toBe(false)
    expect(isValidSlug('ab')).toBe(false)
  })

  it('rejects absurdly long input', () => {
    expect(isValidSlug('a'.repeat(200))).toBe(false)
  })
})

describe('generateRoomSlug', () => {
  it('produces the readable 3-4-3 shape', () => {
    expect(generateRoomSlug()).toMatch(/^[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3}$/)
  })

  it('excludes visually ambiguous characters', () => {
    // 0/o, 1/l/i are omitted so a code read aloud over a phone call
    // cannot be mistyped.
    const sample = Array.from({ length: 300 }, generateRoomSlug).join('')
    expect(sample).not.toMatch(/[01lio]/)
  })

  it('does not collide across a large sample', () => {
    const slugs = new Set(Array.from({ length: 5000 }, generateRoomSlug))
    expect(slugs.size).toBe(5000)
  })
})
