/** Cada cuánto hace la app sola lo que gasta Claude. */

/**
 * Calendarios de la cuenta de claude.ai: cada 2 horas. El programador mira cada 30 minutos,
 * así que se deja un margen para que la lectura de las 2 horas no se salte a la siguiente vuelta.
 */
export const CONNECTOR_CAL_EVERY = 2 * 60 * 60_000 - 5 * 60_000

/** Si falla la preparación del día (p. ej. por el límite de uso), no se reintenta sola hasta pasada una hora. */
export const BRIEF_RETRY_AFTER = 60 * 60_000

/** ¿Ha pasado ya el tiempo de espera desde la última vez? Si nunca ocurrió, sí. */
export function waitedEnough(last: number | null | undefined, wait: number, now: number): boolean {
  return last == null || now - last >= wait
}

/** Hora por defecto de la ronda de la mañana. */
export const DEFAULT_MORNING_HOUR = 7

/**
 * ¿Toca ya la ronda de la mañana? Una vez al día, a partir de la hora elegida
 * (si el Mac estaba dormido a esa hora, en cuanto se abra). -1 = nunca.
 */
export function morningDue(hour: number, now: Date, doneToday: boolean): boolean {
  if (hour < 0 || doneToday) return false
  return now.getHours() >= hour
}
