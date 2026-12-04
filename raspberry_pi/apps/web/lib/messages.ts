import type { ZigbeeError } from "./zigbee-client"

export type ActionResult = { ok: true } | { ok: false; message: string }

export type LoginState = { error: string | null }

/** The QR code and secret are returned only here, once; the Pi never stores them. */
export type RegisterResult =
  | { ok: true; name: string; slot: number; qrSvg: string; secret: string }
  | { ok: false; message: string }

export const LOCK_WAKE_INSTRUCTIONS =
  "A fechadura provavelmente está em modo de repouso. Pressione qualquer tecla no teclado dela para acordá-la."

const MESSAGES: Record<ZigbeeError, string> = {
  "lock-unreachable": `Falha na comunicação com a fechadura. ${LOCK_WAKE_INSTRUCTIONS}`,
  "lock-timeout":
    "A confirmação demorou. Aguarde e sincronize antes de alterar usuários. Se o cadastro aparecer sem QR, remova o usuário e cadastre novamente.",
  "lock-busy": "Há um comando em andamento. Aguarde a confirmação antes de continuar.",
  "sync-required": "Sincronize os usuários antes de continuar. Se um cadastro aparecer sem QR, remova e cadastre novamente.",
  "slot-in-use": "Esse slot já está em uso. Escolha outro.",
  "not-found": "Esse usuário não existe mais. Atualize a página.",
  invalid: "Os dados enviados não são válidos.",
  "service-down": "O serviço da fechadura está fora do ar. Reinicie o serviço smart-locker-zigbee.",
  internal: "O serviço da fechadura encontrou um erro. Veja o log do smart-locker-zigbee.",
}

const UNLOCK_TIMEOUT =
  "A fechadura demorou para confirmar. Ela pode ter destravado mesmo assim; confira o status."

const LOCK_TIMEOUT =
  "A fechadura demorou para confirmar. Confira se a porta travou."

export function errorMessage(error: ZigbeeError, action: "lock" | "unlock" | "other" = "other"): string {
  if (action === "lock" && error === "lock-timeout") return LOCK_TIMEOUT
  if (action === "unlock" && error === "lock-timeout") return UNLOCK_TIMEOUT
  return MESSAGES[error]
}
