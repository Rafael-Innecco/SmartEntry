import type { z } from "zod"

import type { healthResponseSchema } from "@workspace/shared"
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert"
import { ServerOffIcon, UnplugIcon } from "lucide-react"

import { errorMessage } from "@/lib/messages"
import type { ZigbeeResult } from "@/lib/zigbee-client"

type Health = ZigbeeResult<z.infer<typeof healthResponseSchema>>

export function HealthBanner({ health }: { health: Health }) {
  if (!health.ok) {
    return (
      <Alert variant="destructive">
        <ServerOffIcon aria-hidden />
        <AlertTitle>Sem comunicação com a fechadura</AlertTitle>
        <AlertDescription>{errorMessage(health.error)}</AlertDescription>
      </Alert>
    )
  }

  if (!health.data.lockConnected) {
    return (
      <Alert variant="destructive">
        <UnplugIcon aria-hidden />
        <AlertTitle>Sem contato recente com a fechadura</AlertTitle>
        <AlertDescription>
          Use “Consultar fechadura” no painel para verificar a conexão.
        </AlertDescription>
      </Alert>
    )
  }

  return null
}
