import { isAdmin } from "@/lib/dal"
import { zigbee } from "@/lib/zigbee"

/** Returns the last stored state without contacting the lock. */
export async function GET() {
  if (!(await isAdmin())) return Response.json({ error: "unauthorized" }, { status: 401 })
  const result = await zigbee.status()
  return result.ok
    ? Response.json(result.data)
    : Response.json({ error: result.error }, { status: 502 })
}

export async function POST() {
  if (!(await isAdmin())) return Response.json({ error: "unauthorized" }, { status: 401 })
  const result = await zigbee.pollStatus()
  return result.ok
    ? Response.json(result.data, { headers: { "Cache-Control": "no-store" } })
    : Response.json({ error: result.error }, { status: 502 })
}
