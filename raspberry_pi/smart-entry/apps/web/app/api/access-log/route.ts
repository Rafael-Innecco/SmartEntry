import { isAdmin } from "@/lib/dal"
import { zigbee } from "@/lib/zigbee"

const headers = { "Cache-Control": "private, no-store" }

export async function GET(request: Request) {
  if (!(await isAdmin())) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers })
  }

  const limit = Number(new URL(request.url).searchParams.get("limit"))
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return Response.json({ error: "invalid" }, { status: 400, headers })
  }

  const result = await zigbee.accessLog(limit)
  return result.ok
    ? Response.json(result.data, { headers })
    : Response.json({ error: result.error }, { status: 502, headers })
}
