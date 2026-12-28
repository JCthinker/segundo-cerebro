/** ¿Es `candidate` más nueva que `current`? ("0.1.10" > "0.1.9"; acepta "v" delante.) */
export function isNewer(candidate: string, current: string): boolean {
  const a = candidate.replace(/^v/, '').split('.').map(Number)
  const b = current.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d > 0
  }
  return false
}

/** ¿Son la misma versión? ("v1.2.0" = "1.2.0") */
export const sameVersion = (a: string, b: string): boolean => !isNewer(a, b) && !isNewer(b, a)

/**
 * Qué hacer con lo que haya que instalar, sabiendo cuál es la última versión publicada:
 * - install: la descargada sigue siendo la última → se instala.
 * - download: la última es otra (más nueva, o la descargada se retiró) → se baja la última.
 * - drop: la última no es más nueva que la que tienes → no se instala nada.
 * - wait: no se pudo saber cuál es la última → no se instala hasta poder comprobarlo.
 */
export function beforeInstall(latest: string | null, downloaded: string | null, current: string): 'install' | 'download' | 'drop' | 'wait' {
  if (latest === null) return 'wait'
  if (!isNewer(latest, current)) return 'drop'
  return downloaded && sameVersion(latest, downloaded) ? 'install' : 'download'
}
