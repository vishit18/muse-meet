import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Was `log: ['query']` unconditionally. In production that logs every
    // statement including bound parameters — phone numbers, emails, room
    // titles — into stdout, which is both a performance cost and a personal
    // data leak into whatever aggregates your logs. UK GDPR and DPDP both
    // treat those logs as processing.
    log:
      process.env.NODE_ENV === 'development'
        ? ['warn', 'error']
        : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
