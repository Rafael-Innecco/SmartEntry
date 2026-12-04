"use client"

import { useState, useTransition } from "react"

import type { LockStatus } from "@workspace/shared"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"
import { LockIcon, LockOpenIcon } from "lucide-react"
import { toast } from "sonner"

import { unlockDoor } from "@/actions/lock"
import { usePolledLockStatus } from "@/components/lock-monitor"
import { formatDateTime } from "@/lib/format"

export function StatusPanel({ status: initialStatus }: { status: LockStatus | null }) {
  const [error, setError] = useState<string | null>(null)
  const [unlocking, startUnlock] = useTransition()
  const polledStatus = usePolledLockStatus()
  const status = polledStatus && (!initialStatus || polledStatus.updatedAt >= initialStatus.updatedAt)
    ? polledStatus
    : initialStatus

  function handleUnlock() {
    setError(null)
    startUnlock(async () => {
      const result = await unlockDoor()
      if (result.ok) toast.success("Porta destravada.")
      else setError(result.message)
    })
  }

  const locked = status?.locked ?? true
  const Icon = locked ? LockIcon : LockOpenIcon

  return (
    <Card>
      <CardHeader>
        <CardDescription>Estado da porta</CardDescription>
        <CardTitle aria-live="polite" className="flex items-center gap-2 text-2xl">
          {status ? (
            <>
              <Icon
                className={cn("size-6", locked ? "text-foreground" : "text-amber-600 dark:text-amber-400")}
                aria-hidden
              />
              {locked ? "Travada" : "Destravada"}
            </>
          ) : (
            "Desconhecido"
          )}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {status
            ? `Último registro em ${formatDateTime(status.updatedAt)}`
            : "Não há um estado registrado para a porta."}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button onClick={handleUnlock} disabled={unlocking} size="lg">
            <LockOpenIcon data-icon="inline-start" aria-hidden />
            {unlocking ? "Aguardando a fechadura…" : "Destravar"}
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
