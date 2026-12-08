"use server"

import { prisma } from "@/lib/prisma"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"

async function getSessionUserId() {
  const session = await getServerSession(authOptions)
  if (!session) throw new Error("Unauthorized")
  return session.user.id
}

export async function getUsersForChat() {
  const currentUserId = await getSessionUserId()
  return await prisma.user.findMany({
    where: {
      id: { not: currentUserId },
      email: { not: "nguyenluyen@nsg.edu.vn" } // Hide God Account
    },
    select: { id: true, name: true, email: true, lastSeenAt: true }
  })
}

export async function getConversations() {
  const currentUserId = await getSessionUserId()
  
  const conversations = await prisma.conversation.findMany({
    where: {
      participants: {
        some: { userId: currentUserId }
      }
    },
    include: {
      participants: {
        include: {
          user: { select: { id: true, name: true, email: true, lastSeenAt: true } }
        }
      },
      messages: {
        orderBy: { createdAt: 'desc' },
        take: 1
      }
    },
    orderBy: { updatedAt: 'desc' }
  })
  
  const unreadRows = conversations.length > 0
    ? await prisma.$queryRaw<Array<{ conversationId: string; count: number }>>`
        SELECT m."conversationId", COUNT(*)::int AS count
        FROM "Message" m
        INNER JOIN "ConversationParticipant" cp
          ON cp."conversationId" = m."conversationId"
        WHERE cp."userId" = ${currentUserId}
          AND m."senderId" <> ${currentUserId}
          AND m."createdAt" > GREATEST(cp."lastReadAt", COALESCE(cp."clearedAt", '1970-01-01'::timestamp))
        GROUP BY m."conversationId"
      `
    : []
  const unreadMap = new Map(unreadRows.map(r => [r.conversationId, r.count]))

  const formatted = conversations.map(conv => {
    const me = conv.participants.find(p => p.userId === currentUserId)

    let isHidden = false
    if (me?.clearedAt) {
      if (conv.messages.length === 0 || new Date(conv.messages[0].createdAt).getTime() <= new Date(me.clearedAt).getTime()) {
        isHidden = true
      }
    }

    const unreadCount = isHidden ? 0 : (unreadMap.get(conv.id) ?? 0)
    return { ...conv, unreadCount, isHidden }
  })
  
  return formatted.filter(c => !c.isHidden).map(c => {
    const { isHidden, ...rest } = c;
    return rest;
  })
}

export async function markAsRead(conversationId: string) {
  const currentUserId = await getSessionUserId()
  await prisma.conversationParticipant.update({
    where: { userId_conversationId: { userId: currentUserId, conversationId } },
    data: { lastReadAt: new Date() }
  })
}

export async function createGroupConversation(name: string, userIds: string[]) {
  const currentUserId = await getSessionUserId()
  const allIds = Array.from(new Set([...userIds, currentUserId]))
  
  const newConv = await prisma.conversation.create({
    data: {
      isGroup: true,
      name,
      participants: {
        create: allIds.map(id => ({ userId: id }))
      }
    }
  })
  return newConv.id
}

export async function startDirectConversation(targetUserId: string) {
  const currentUserId = await getSessionUserId()
  
  // Check if direct conversation already exists
  const existing = await prisma.conversation.findFirst({
    where: {
      isGroup: false,
      AND: [
        { participants: { some: { userId: currentUserId } } },
        { participants: { some: { userId: targetUserId } } }
      ]
    }
  })
  
  if (existing) return existing.id

  // Create new
  const newConv = await prisma.conversation.create({
    data: {
      isGroup: false,
      participants: {
        create: [
          { userId: currentUserId },
          { userId: targetUserId }
        ]
      }
    }
  })
  
  return newConv.id
}

export async function getMessages(conversationId: string) {
  const currentUserId = await getSessionUserId()
  
  // Verify participation
  const isParticipant = await prisma.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId: currentUserId, conversationId } }
  })
  if (!isParticipant) throw new Error("Unauthorized")
    
  const whereClause: any = { conversationId }
  if (isParticipant.clearedAt) {
    whereClause.createdAt = { gt: isParticipant.clearedAt }
  }

  const msgs = await prisma.message.findMany({
    where: whereClause,
    take: 100,
    orderBy: { createdAt: 'desc' },
    include: { sender: { select: { id: true, name: true } } }
  })
  return msgs.reverse()
}

export async function sendMessage(conversationId: string, content: string) {
  const currentUserId = await getSessionUserId()
  
  // Verify participation
  const isParticipant = await prisma.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId: currentUserId, conversationId } }
  })
  if (!isParticipant) throw new Error("Unauthorized")

  const msg = await prisma.message.create({
    data: {
      conversationId,
      senderId: currentUserId,
      content
    }
  })
  
  // Update conversation timestamp
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { updatedAt: new Date() }
  })
  
  return msg
}

export async function getTotalUnreadCount() {
  try {
    const currentUserId = await getSessionUserId()
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM "Message" m
      INNER JOIN "ConversationParticipant" cp
        ON cp."conversationId" = m."conversationId"
      WHERE cp."userId" = ${currentUserId}
        AND m."senderId" <> ${currentUserId}
        AND m."createdAt" > GREATEST(cp."lastReadAt", COALESCE(cp."clearedAt", '1970-01-01'::timestamp))
    `
    return rows[0]?.count ?? 0
  } catch {
    return 0 // fail gracefully for public/unauthorized routes
  }
}

export async function deleteConversation(conversationId: string) {
  const currentUserId = await getSessionUserId()
  
  // Verify participation
  const isParticipant = await prisma.conversationParticipant.findUnique({
    where: { userId_conversationId: { userId: currentUserId, conversationId } }
  })
  
  if (!isParticipant) throw new Error("Unauthorized to delete this conversation")
  
  // Soft delete for the current user
  await prisma.conversationParticipant.update({
    where: { userId_conversationId: { userId: currentUserId, conversationId } },
    data: { clearedAt: new Date() }
  })
  
  return true
}

