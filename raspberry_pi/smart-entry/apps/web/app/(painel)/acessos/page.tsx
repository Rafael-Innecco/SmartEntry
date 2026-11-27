import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"

import { LiveAccessLog } from "@/components/live-access-log"
import { verifySession } from "@/lib/dal"
import { errorMessage } from "@/lib/messages"
import { zigbee } from "@/lib/zigbee"

const PAGE_SIZE = 200

export default async function AcessosPage() {
  await verifySession()
  const accessLog = await zigbee.accessLog(PAGE_SIZE)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Acessos</CardTitle>
        <CardDescription>
          Tentativas de entrada pelo teclado e destravamentos pelo painel, da mais recente para a mais
          antiga. Mostra os últimos {PAGE_SIZE} eventos.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <LiveAccessLog
          limit={PAGE_SIZE}
          initialEntries={accessLog.ok ? accessLog.data.entries : null}
          initialError={accessLog.ok ? null : errorMessage(accessLog.error)}
        />
      </CardContent>
    </Card>
  )
}
