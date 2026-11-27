"use client"

import { useEffect, useState } from "react"
import { accessLogResponseSchema, type AccessLogEntry } from "@workspace/shared"

import { AccessLogTable } from "@/components/access-log-table"

const POLL_INTERVAL_MS = 1_000
const REQUEST_TIMEOUT_MS = 10_000

export function LiveAccessLog({
  limit,
  initialEntries,
  initialError,
}: {
  limit: number
  initialEntries: AccessLogEntry[] | null
  initialError: string | null
}) {
  const [entries, setEntries] = useState(initialEntries)
  const [error, setError] = useState(initialError)

  useEffect(() => {
    const controller = new AbortController()
    let pending = false

    async function refresh() {
      if (document.visibilityState !== "visible" || pending) return
      pending = true
      try {
        const response = await fetch(`/api/access-log?limit=${limit}`, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        })
        if (response.status === 401) {
          window.location.assign("/login")
          return
        }
        if (!response.ok) throw new Error("Access log unavailable")
        const result = accessLogResponseSchema.parse(await response.json())
        if (controller.signal.aborted) return
        setEntries(result.entries)
        setError(null)
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível atualizar o histórico.")
      } finally {
        pending = false
      }
    }

    const poll = () => void refresh()
    const timer = window.setInterval(poll, POLL_INTERVAL_MS)
    document.addEventListener("visibilitychange", poll)
    poll()
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", poll)
    }
  }, [limit])

  return (
    <>
      {error && <p role="status" className="text-xs text-muted-foreground">{error}</p>}
      {entries !== null && <AccessLogTable entries={entries} />}
    </>
  )
}
