/** Atajos que se escriben solos en una línea de una nota y se activan con Intro. */

/** Tamaño de la tabla vacía que crea «/tabla»: la primera fila es la cabecera. */
export const NEW_TABLE = { rows: 3, cols: 3 } as const

/** ¿La línea es el atajo «/tabla»? Da igual mayúsculas y espacios alrededor. */
export function isTableCommand(line: string): boolean {
  return line.trim().toLowerCase() === '/tabla'
}
