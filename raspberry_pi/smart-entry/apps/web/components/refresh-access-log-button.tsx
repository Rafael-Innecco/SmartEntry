"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"

import { Button } from "@workspace/ui/components/button"
import { RefreshCwIcon } from "lucide-react"

export function RefreshAccessLogButton() {
  const router = useRouter()
  const [refreshing, startRefresh] = useTransition()

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={refreshing}
      onClick={() => startRefresh(() => router.refresh())}
    >
      <RefreshCwIcon
        data-icon="inline-start"
        className={refreshing ? "motion-safe:animate-spin" : undefined}
        aria-hidden
      />
      {refreshing ? "Atualizando…" : "Atualizar histórico"}
    </Button>
  )
}
