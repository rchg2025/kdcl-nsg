"use client"

import { useEffect, useRef } from "react"
import { useSession, signOut } from "next-auth/react"
import { usePathname } from "next/navigation"

export interface CountsPayload {
  unreadNotifs: number
  unreadMsgs: number
  pendingEvidenceCount: number
  rejectedEvalCount: number
}

declare global {
  interface Window {
    __kdclCounts?: CountsPayload
  }
}

export default function ActivePing() {
  const { data: session } = useSession()
  const userId = (session?.user as any)?.id as string | undefined
  const pathname = usePathname()
  const pathnameRef = useRef(pathname)

  const prevNotifs = useRef(0)
  const prevMsgs = useRef(0)
  const firstLoad = useRef(true)
  const lastPingAt = useRef(0)
  const logoutTimerRef = useRef<NodeJS.Timeout | null>(null)
  const inFlightRef = useRef(false)

  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])

  useEffect(() => {
    if (!userId) return

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        // Start 5-minute auto-logout timer
        if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current)
        logoutTimerRef.current = setTimeout(() => {
          signOut({ callbackUrl: '/login' })
        }, 5 * 60 * 1000)
      } else {
        // Clear timer if user returns before 5 mins
        if (logoutTimerRef.current) {
          clearTimeout(logoutTimerRef.current)
          logoutTimerRef.current = null
        }
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current)
    }
  }, [userId])

  useEffect(() => {
    if (!userId) return

    const sendPing = async (force = false) => {
      if (document.visibilityState === 'hidden') return
      if (inFlightRef.current) return
      if (!force && Date.now() - lastPingAt.current < 10000) return

      inFlightRef.current = true
      try {
        const res = await fetch("/api/ping", { method: "POST" })
        if (!res.ok) return
        const data = await res.json()

        if (data.success) {
          lastPingAt.current = Date.now()
          const counts: CountsPayload = {
            unreadNotifs: data.unreadNotifs ?? 0,
            unreadMsgs: data.unreadMsgs ?? 0,
            pendingEvidenceCount: data.pendingEvidenceCount ?? 0,
            rejectedEvalCount: data.rejectedEvalCount ?? 0
          }
          window.__kdclCounts = counts
          window.dispatchEvent(new CustomEvent<CountsPayload>("kdcl:counts-updated", { detail: counts }))

          const isNotOnMessagePage = !pathnameRef.current?.startsWith("/messages")

          if (!firstLoad.current) {
            let shouldPlaySound = false

            if (counts.unreadNotifs > prevNotifs.current) {
              shouldPlaySound = true
            }

            if (counts.unreadMsgs > prevMsgs.current && isNotOnMessagePage) {
              shouldPlaySound = true
            }

            if (shouldPlaySound) {
              const audio = new Audio("/sounds/tingtingtinnhan.mp3")
              audio.play().catch(() => {})
            }
          }

          prevNotifs.current = counts.unreadNotifs
          prevMsgs.current = counts.unreadMsgs
          firstLoad.current = false
        }
      } catch {
      } finally {
        inFlightRef.current = false
      }
    }

    const onVisibilityReturn = () => {
      if (document.visibilityState === 'visible') {
        sendPing(false)
      }
    }

    const onRefreshRequested = () => {
      sendPing(true)
    }

    sendPing(true)
    const interval = setInterval(() => sendPing(false), 20000)
    document.addEventListener("visibilitychange", onVisibilityReturn)
    window.addEventListener("kdcl:refresh-counts", onRefreshRequested)

    return () => {
      clearInterval(interval)
      document.removeEventListener("visibilitychange", onVisibilityReturn)
      window.removeEventListener("kdcl:refresh-counts", onRefreshRequested)
    }
  }, [userId])

  return null
}
