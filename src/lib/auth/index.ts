import NextAuth, { type DefaultSession } from 'next-auth'
import { PrismaAdapter } from '@auth/prisma-adapter'
import Google from 'next-auth/providers/google'

import { db } from '@/lib/db'

/**
 * Auth.js v5 — Google only.
 *
 * ┌─ Signing in is optional ─────────────────────────────────────┐
 * │ Joining a meeting by link needs no account at all — see      │
 * │ src/lib/auth/guest.ts. That is the Zoom/Meet model and the   │
 * │ default path through this product.                           │
 * │                                                              │
 * │ An account buys you: meeting history, ownership that follows │
 * │ you across devices, and later the creator and paid features. │
 * │ Nothing more, for now.                                       │
 * └──────────────────────────────────────────────────────────────┘
 *
 * Phone OTP was removed. It carried a TRAI DLT registration dependency
 * measured in weeks, and it solved a conversion problem that does not exist
 * before there are users to convert. If it comes back, it belongs alongside
 * the consumer push, not in the foundation.
 *
 * Session strategy is `database`, not JWT — sessions must be revocable.
 * Removing someone from a room, or honouring an erasure request, has to
 * terminate access immediately rather than wait out a token's lifetime.
 */

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      handle: string
      country: string
    } & DefaultSession['user']
  }
}

function slugifyHandle(seed: string): string {
  const base = seed
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 16)
  return base.length >= 3 ? base : `user${base}`
}

/** Handles are unique; retry with a suffix rather than failing signup. */
async function generateUniqueHandle(seed: string): Promise<string> {
  const base = slugifyHandle(seed)
  for (let i = 0; i < 8; i++) {
    const candidate = i === 0 ? base : `${base}${Math.floor(Math.random() * 10000)}`
    const taken = await db.user.findUnique({ where: { handle: candidate } })
    if (!taken) return candidate
  }
  return `user${Date.now().toString(36)}`
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(db),
  session: { strategy: 'database', maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: '/signin' },

  providers: [Google({ allowDangerousEmailAccountLinking: false })],

  callbacks: {
    async session({ session, user }) {
      const row = await db.user.findUnique({
        where: { id: user.id },
        select: { handle: true, country: true, name: true },
      })
      session.user.id = user.id
      session.user.handle = row?.handle ?? ''
      session.user.country = row?.country ?? 'IN'
      if (row?.name) session.user.name = row.name
      return session
    },
  },

  events: {
    /**
     * OAuth signups arrive without a handle, and the adapter creates the row
     * before we can intervene — so backfill immediately after creation.
     */
    async createUser({ user }) {
      if (!user.id) return
      const row = await db.user.findUnique({ where: { id: user.id } })
      if (!row || row.handle) return

      const seed = row.email?.split('@')[0] ?? row.name ?? 'user'
      await db.user.update({
        where: { id: row.id },
        data: { handle: await generateUniqueHandle(seed) },
      })
    },
  },

  trustHost: true,
})
