/** Cuánto se fía la app de la lista de conexiones de claude.ai antes de volver a preguntar. */
export const CONNECTORS_TTL = 10 * 60_000
/**
 * Una lista vacía casi siempre es que la cuenta aún no había contestado (la app acababa de
 * arrancar, el Mac acababa de despertar…): se vuelve a preguntar enseguida.
 */
export const EMPTY_CONNECTORS_TTL = 30_000

export function connectorListFresh(cachedAt: number, count: number, now: number): boolean {
  return now - cachedAt <= (count ? CONNECTORS_TTL : EMPTY_CONNECTORS_TTL)
}
