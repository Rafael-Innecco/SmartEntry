"use client"

import { createContext, useContext, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  statusPollResponseSchema,
  type StatusPollResponse,
} from "@workspace/shared"

import { HealthBanner, type Health } from "@/components/health-banner"

const LockStatusContext = createContext<StatusPollResponse["status"]>(null)

export function usePolledLockStatus() {
  return useContext(LockStatusContext)
}

export function LockMonitor({
  initialHealth,
  children,
}: {
  initialHealth: Health
  children: React.ReactNode
}) {
  const router = useRouter()
  const [snapshot, setSnapshot] = useState<StatusPollResponse | null>(null)
  const [serviceFailed, setServiceFailed] = useState(false)

  useEffect(() => {
    let request: AbortController | undefined
    let latestAccessId: number | null | undefined
    let unauthorized = false

    async function poll() {
      if (document.hidden || request || unauthorized) return
      const controller = new AbortController()
      request = controller
      try {
        const response = await fetch("/api/status", {
          method: "POST",
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
        })
        if (controller.signal.aborted) return
        if (response.status === 401) {
          unauthorized = true
          router.replace("/login")
          return
        }
        if (!response.ok) throw new Error("Status request failed")
        const next = statusPollResponseSchema.parse(await response.json())
        if (controller.signal.aborted) return
        setSnapshot(next)
        setServiceFailed(false)
        if (next.latestAccessId !== latestAccessId) {
          latestAccessId = next.latestAccessId
          router.refresh()
        }
      } catch {
        if (!controller.signal.aborted) setServiceFailed(true)
      } finally {
        if (request === controller) request = undefined
      }
    }

    function onVisibilityChange() {
      if (document.hidden) {
        request?.abort()
        request = undefined
      } else {
        void poll()
      }
    }

    void poll()
    const timer = window.setInterval(poll, 1_000)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      request?.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [router])

  const lockResponded = snapshot?.lockResponded
  const health: Health = serviceFailed
    ? { ok: false, error: "service-down" }
    : lockResponded == null
      ? initialHealth
      : { ok: true, data: { ok: true, lockConnected: lockResponded } }

  return (
    <LockStatusContext.Provider value={snapshot?.status ?? null}>
      <HealthBanner health={health} />
      {children}
    </LockStatusContext.Provider>
  )
}
