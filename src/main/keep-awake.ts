import { powerSaveBlocker } from 'electron'

let blocker: number | null = null

/**
 * Modo «mantener despierto»: el ordenador no entra en reposo por inactividad mientras la app está abierta.
 * La pantalla sí puede apagarse. Al cerrar la app, el sistema lo suelta solo.
 */
export function setKeepAwake(on: boolean): void {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
  else if (!on && blocker !== null) {
    powerSaveBlocker.stop(blocker)
    blocker = null
  }
}
