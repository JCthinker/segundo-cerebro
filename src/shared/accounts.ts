/**
 * Varias cuentas de Claude: se usan en orden y, cuando una llega a su límite de uso,
 * la app pasa sola a la siguiente. Vuelve a la primera en cuanto se recupera.
 */

/** La cuenta con la que Claude Code ya tiene sesión en este Mac. Siempre va primera. */
export const MAIN_ACCOUNT = 'main'

export interface ClaudeAccount {
  id: string
  /** Correo de la cuenta (lo da Claude Code al iniciar sesión). */
  email: string | null
}

/** Hasta cuándo está agotada cada cuenta (ISO). */
export type Exhausted = Record<string, string>

/** Si no sabemos cuándo se recupera, se vuelve a probar pasada una hora. */
const DEFAULT_REST_MS = 60 * 60_000

/** La primera cuenta que no esté agotada. Si lo están todas, la que se recupera antes. */
export function pickAccount(order: string[], exhausted: Exhausted, now: number): string {
  const free = order.find((id) => !exhausted[id] || Date.parse(exhausted[id]) <= now)
  if (free) return free
  return [...order].sort((a, b) => Date.parse(exhausted[a]) - Date.parse(exhausted[b]))[0] ?? MAIN_ACCOUNT
}

/** ¿Queda alguna otra cuenta sin agotar? */
export function hasFreeAccount(order: string[], exhausted: Exhausted, now: number): boolean {
  return order.some((id) => !exhausted[id] || Date.parse(exhausted[id]) <= now)
}

/** Hasta cuándo dar por agotada una cuenta. resetsAt viene de Claude en segundos (o milisegundos). */
export function restUntil(resetsAt: number | string | null | undefined, now: number): string {
  let t = typeof resetsAt === 'string' ? Date.parse(resetsAt) : typeof resetsAt === 'number' ? (resetsAt < 1e12 ? resetsAt * 1000 : resetsAt) : NaN
  if (!Number.isFinite(t) || t <= now) t = now + DEFAULT_REST_MS
  return new Date(t).toISOString()
}

/** ¿Este error es porque la cuenta se ha quedado sin uso? */
export function isLimitError(message: string): boolean {
  return /rate.?limit|usage limit|\b429\b|hit your limit|limit reached|out of (extra )?usage/i.test(message)
}

/** Para enseñar la cuenta: su correo, o «Cuenta 2» si aún no lo sabemos. */
export function accountLabel(a: ClaudeAccount, index: number): string {
  return a.email ?? (a.id === MAIN_ACCOUNT ? 'La cuenta de este Mac' : `Cuenta ${index + 1}`)
}
