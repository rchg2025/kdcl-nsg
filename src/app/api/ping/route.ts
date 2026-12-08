import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

export async function POST(_req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session || !session.user) {
      return NextResponse.json({ success: false }, { status: 401 })
    }

    const userId = session.user.id
    const role = session.user.role as string
    const isReviewer = role === "ADMIN" || role === "SUPERVISOR"
    const sixtySecondsAgo = new Date(Date.now() - 60_000)

    const [unreadNotifs, unreadMsgsRows, pendingEvidenceCount, rejectedEvalRows] = await Promise.all([
      prisma.notification.count({
        where: { userId, isRead: false }
      }),
      prisma.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "Message" m
        INNER JOIN "ConversationParticipant" cp
          ON cp."conversationId" = m."conversationId"
        WHERE cp."userId" = ${userId}
          AND m."senderId" <> ${userId}
          AND m."createdAt" > GREATEST(cp."lastReadAt", COALESCE(cp."clearedAt", '1970-01-01'::timestamp))
      `,
      isReviewer
        ? prisma.evidence.count({ where: { status: "PENDING" } })
        : Promise.resolve(0),
      isReviewer
        ? prisma.$queryRaw<Array<{ count: number }>>`
            SELECT COUNT(*)::int AS count
            FROM "Evidence" e
            WHERE e."status" = 'APPROVED'
              AND (
                SELECT ev."isApproved"
                FROM "Evaluation" ev
                WHERE ev."evidenceId" = e."id"
                ORDER BY ev."createdAt" DESC
                LIMIT 1
              ) = false
          `
        : Promise.resolve([{ count: 0 }]),
      prisma.user.updateMany({
        where: {
          id: userId,
          OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: sixtySecondsAgo } }]
        },
        data: { lastSeenAt: new Date() }
      })
    ])

    const unreadMsgs = unreadMsgsRows[0]?.count ?? 0
    const rejectedEvalCount = rejectedEvalRows[0]?.count ?? 0

    return NextResponse.json({
      success: true,
      unreadNotifs,
      unreadMsgs,
      pendingEvidenceCount,
      rejectedEvalCount
    })
  } catch {
    return NextResponse.json({ success: false }, { status: 500 })
  }
}
