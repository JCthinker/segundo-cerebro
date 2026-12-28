import { useEffect, useState } from 'react'
import type { ClaudeUsage } from '@shared/types'
import { resetLabel } from '@shared/usage-reset'
import { call } from '../api'

/** Consumo de tu plan de Claude: cuánto llevas de las últimas 5 horas y de la semana, y cuánto falta para que se reinicie. */
export function UsageMeter() {
  const [u, setU] = useState<ClaudeUsage | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const load = (refresh: boolean) => void call<ClaudeUsage>('ai.usage', refresh).then(setU).catch(() => undefined)
    load(false)
    const t = setInterval(() => load(true), 5 * 60_000)
    return () => clearInterval(t)
  }, [])
  // La cuenta atrás avanza sola cada medio minuto.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  if (!u?.available) return null
  return (
    <div className="space-y-1.5 px-2.5 pt-2" title={u.plan ? `Plan ${u.plan}` : undefined}>
      {u.account ? <div className="truncate text-[11px] text-faint">Usando {u.account}</div> : null}
      {u.windows.slice(0, 3).map((w) => {
        const reset = resetLabel(w.resetsAt, now)
        return (
          <div key={w.label}>
            <div className="flex text-[11px] text-faint">
              <span className="flex-1 truncate">{w.label}</span>
              <span className="tabular-nums">{w.percent}%</span>
            </div>
            <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-hover">
              <div
                className={`h-full rounded-full ${w.percent >= 90 ? 'bg-danger' : w.percent >= 70 ? 'bg-warning' : 'bg-clay'}`}
                style={{ width: `${Math.min(100, Math.max(2, w.percent))}%` }}
              />
            </div>
            {reset ? <div className="mt-0.5 truncate text-[11px] tabular-nums text-faint">{reset}</div> : null}
          </div>
        )
      })}
    </div>
  )
}
