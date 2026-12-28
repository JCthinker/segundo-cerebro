/**
 * Lo que falta para que se reinicie un límite de uso: «se reinicia en 2 h 15 min».
 * Vacío si no se sabe o si ya ha pasado.
 */
export function resetLabel(iso: string | null, now: number): string {
  if (!iso) return ''
  const mins = Math.ceil((Date.parse(iso) - now) / 60_000)
  if (!(mins > 0)) return ''
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  const parts = d ? [`${d} d`, h ? `${h} h` : ''] : [h ? `${h} h` : '', m ? `${m} min` : '']
  return `se reinicia en ${parts.filter(Boolean).join(' ')}`
}
