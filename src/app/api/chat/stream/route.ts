// SSE Stream endpoint for realtime chat

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const POLL_INTERVAL_MS = 2500;
const HEARTBEAT_INTERVAL_MS = 20000;
const MAX_STREAM_LIFETIME_MS = 5 * 60 * 1000;

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const currentUserId = (session.user as any).id;
  const { searchParams } = new URL(req.url);
  const rawLastDate = searchParams.get("lastMessageDate");
  let lastMessageDate: Date | null = rawLastDate && !Number.isNaN(Date.parse(rawLastDate))
    ? new Date(rawLastDate)
    : null;

  const encoder = new TextEncoder();
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let maxLifetimeTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  let cleanup = () => {
    closed = true;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (maxLifetimeTimer) {
      clearTimeout(maxLifetimeTimer);
      maxLifetimeTimer = null;
    }
  };

  const stream = new ReadableStream({
    start(controller) {
      const closeStream = () => {
        if (closed) return;
        cleanup();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      const onAbort = () => closeStream();
      req.signal.addEventListener("abort", onAbort, { once: true });

      const originalCleanup = cleanup;
      cleanup = () => {
        req.signal.removeEventListener("abort", onAbort);
        originalCleanup();
      };

      const sendRaw = (text: string) => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(text));
          return true;
        } catch {
          closeStream();
          return false;
        }
      };

      const send = (data: unknown) => sendRaw(`data: ${JSON.stringify(data)}\n\n`);

      if (!send({ type: "connected", message: "Chat SSE connected" })) return;

      // Heartbeat detects broken sockets even when no messages arrive
      heartbeatTimer = setInterval(() => {
        sendRaw(": ping\n\n");
      }, HEARTBEAT_INTERVAL_MS);

      // Recycle long-lived streams cleanly so closures/buffers cannot accumulate
      maxLifetimeTimer = setTimeout(() => {
        closeStream();
      }, MAX_STREAM_LIFETIME_MS);

      const poll = async () => {
        if (closed || req.signal.aborted) {
          closeStream();
          return;
        }

        try {
          if (!lastMessageDate) {
            const newestMessage = await prisma.message.findFirst({
              where: {
                conversation: {
                  participants: { some: { userId: currentUserId } },
                },
              },
              orderBy: { createdAt: "desc" },
              select: { createdAt: true },
            });
            lastMessageDate = newestMessage ? newestMessage.createdAt : new Date();
          } else {
            const newMessages = await prisma.message.findMany({
              where: {
                conversation: {
                  participants: { some: { userId: currentUserId } },
                },
                createdAt: { gt: lastMessageDate },
              },
              include: {
                sender: { select: { id: true, name: true } },
              },
              orderBy: { createdAt: "asc" },
              take: 100,
            });

            if (newMessages.length > 0) {
              const convIds = Array.from(new Set(newMessages.map(m => m.conversationId)));
              const participants = await prisma.conversationParticipant.findMany({
                where: {
                  userId: currentUserId,
                  conversationId: { in: convIds },
                },
                select: { conversationId: true, clearedAt: true },
              });
              const clearedMap = new Map(
                participants.map(p => [p.conversationId, p.clearedAt])
              );

              const filtered = newMessages.filter(msg => {
                const clearedAt = clearedMap.get(msg.conversationId);
                return !(clearedAt && msg.createdAt <= clearedAt);
              });

              lastMessageDate = newMessages[newMessages.length - 1].createdAt;

              if (filtered.length > 0) {
                send({ type: "messages", data: filtered });
              }
            }
          }
        } catch {
          // Suppress transient DB errors in loop
        } finally {
          if (!closed && !req.signal.aborted) {
            pollTimer = setTimeout(poll, POLL_INTERVAL_MS);
          }
        }
      };

      pollTimer = setTimeout(poll, POLL_INTERVAL_MS);
    },
    cancel() {
      cleanup();
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
