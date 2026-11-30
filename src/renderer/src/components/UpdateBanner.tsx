import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/types'
import { call, useEvent } from '../api'
import { Icon } from './ui'

/** Estado de las actualizaciones, vivo: se actualiza cuando el proceso principal avisa. */
export function useUpdateStatus(): UpdateStatus | null {
  const [s, setS] = useState<UpdateStatus | null>(null)
  useEffect(() => void call<UpdateStatus>('update.status').then(setS), [])
  useEvent<UpdateStatus>('update-status', setS)
  return s
}

/** Franja arriba cuando hay una versión nueva lista para instalar. */
export function UpdateBanner() {
  const s = useUpdateStatus()
  if (s?.state !== 'ready') return null
  return (
    <div className="flex items-center gap-2 border-b border-line bg-panel px-8 py-2 text-[12.5px]">
      <Icon name="download" className="text-clay" />
      <span className="flex-1">
        Hay una versión nueva de la app ({s.version}). Se instalará sola cuando cierres la app, o ahora si reinicias.
      </span>
      <button className="font-medium underline" onClick={() => void call('update.install')}>
        Reiniciar ahora
      </button>
    </div>
  )
}

/**
 * Arriba a la derecha: la versión que tienes. Un clic busca si hay una nueva y, si la hay,
 * la descarga y reinicia la app para instalarla.
 */
export function VersionButton() {
  const s = useUpdateStatus()
  /** «Tienes la última» se enseña un momento después de buscar. */
  const [upToDate, setUpToDate] = useState(false)
  const [clicked, setClicked] = useState(false)
  if (!s) return null
  const busy = s.state === 'checking' || s.state === 'downloading'

  const click = async () => {
    if (busy) return
    if (s.state === 'ready') return void call('update.install')
    setClicked(true)
    setUpToDate(false)
    try {
      const r = await call<UpdateStatus>('update.check')
      if (r.state === 'ready') await call('update.install')
      else if (r.state === 'idle') {
        setUpToDate(true)
        setTimeout(() => setUpToDate(false), 4000)
      }
    } finally {
      setClicked(false)
    }
  }

  const label =
    s.state === 'checking'
      ? 'Buscando…'
      : s.state === 'downloading'
        ? `Descargando ${s.version}…`
        : s.state === 'ready'
          ? clicked
            ? 'Reiniciando…'
            : `Instalar ${s.version}`
          : upToDate
            ? 'Tienes la última'
            : `v${s.current}`
  const title =
    s.state === 'dev'
      ? 'En la versión de prueba no se buscan actualizaciones.'
      : s.state === 'ready'
        ? `La versión ${s.version} está lista. Pulsa para reiniciar e instalarla.`
        : (s.detail ?? 'Buscar una versión nueva e instalarla')
  return (
    <button
      onClick={() => void click()}
      disabled={busy || s.state === 'dev'}
      title={title}
      className={`no-drag flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] disabled:cursor-default ${
        s.state === 'ready' ? 'bg-clay/15 font-medium text-clay hover:bg-clay/25' : s.state === 'error' ? 'text-danger hover:bg-hover' : 'text-faint hover:bg-hover hover:text-muted'
      }`}
    >
      {busy ? (
        <Icon name="refresh" className="h-3.5 w-3.5 animate-spin" />
      ) : s.state === 'ready' ? (
        <Icon name="download" className="h-3.5 w-3.5" />
      ) : upToDate ? (
        <Icon name="check" className="h-3.5 w-3.5 text-success" />
      ) : null}
      {label}
    </button>
  )
}
