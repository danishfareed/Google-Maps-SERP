import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

// One client per process, in production too: route handlers and the background
// scheduler are separate bundles, and each extra client is another SQLite writer
// competing for the same lock.
export const prisma = globalForPrisma.prisma ?? new PrismaClient()

globalForPrisma.prisma = prisma
