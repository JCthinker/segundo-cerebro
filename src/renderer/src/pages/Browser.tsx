import { useEffect, useRef, useState, type ReactNode } from 'react'
import { HOME_URL, tabLabel, toUrl } from '@shared/browser'
import { call } from '../api'
import { Spinner } from '../components/ui'

/**
 * El navegador de la app, como en Finletic Dev: pestañas, barra de direcciones y adelante/atrás.
 * Las sesiones (lo que inicias en una web) se guardan aparte de tu Safari o Chrome y se recuerdan.
 * Las pestañas siguen abiertas aunque cambies de pantalla.
 */

/** Lo que hace falta de la etiqueta <webview> de Electron. */
interface WebView extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
  goBack(): void
  goForward(): void
  canGoBack(): boolean
  canGoForward(): boolean
  reload(): void
  stop(): void
}

interface Tab {
  id: number
  /** Lo que carga al abrirse (después manda la propia página). */
  start: string
  url: string
  title: string
  loading: boolean
  back: boolean
  forward: boolean
}

let nextId = 1
const newTab = (url = HOME_URL): Tab => ({ id: nextId++, start: url, url, title: '', loading: true, back: false, forward: false })

export function Browser({ active, incoming }: { active: boolean; incoming: { url: string; key: number } | null }) {
  const [tabs, setTabs] = useState<Tab[]>(() => [newTab(incoming?.url)])
  const [current, setCurrent] = useState(tabs[0].id)
  const [typing, setTyping] = useState<string | null>(null)
  const views = useRef(new Map<number, WebView>())
  const address = useRef<HTMLInputElement>(null)
  const seen = useRef(incoming?.key ?? 0)

  const tab = tabs.find((t) => t.id === current) ?? tabs[0]
  const view = () => views.current.get(tab.id)
  const patch = (id: number, p: Partial<Tab>) => setTabs((cur) => cur.map((t) => (t.id === id ? { ...t, ...p } : t)))

  const open = (url?: string) => {
    const t = newTab(url)
    setTabs((cur) => [...cur, t])
    setCurrent(t.id)
    setTyping(url ? null : '')
    if (!url) setTimeout(() => address.current?.focus(), 0)
  }
  const close = (id: number) => {
    setTabs((cur) => {
      if (cur.length === 1) {
        const t = newTab()
        setCurrent(t.id)
        return [t]
      }
      const i = cur.findIndex((t) => t.id === id)
      const rest = cur.filter((t) => t.id !== id)
      if (id === current) setCurrent(rest[Math.min(i, rest.length - 1)].id)
      return rest
    })
    views.current.delete(id)
  }

  // Un enlace de la app (del chat, de una nota…) llega como pestaña nueva.
  useEffect(() => {
    if (incoming && incoming.key !== seen.current) {
      seen.current = incoming.key
      open(incoming.url)
    }
  }, [incoming])

  // Atajos como en Safari, mientras el navegador está delante.
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return
      const k = e.key.toLowerCase()
      if (k === 't') open()
      else if (k === 'l') address.current?.select()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const go = () => {
    const url = toUrl(typing ?? '')
    if (!url) return
    setTyping(null)
    patch(tab.id, { url, loading: true })
    void view()?.loadURL(url).catch(() => undefined)
    address.current?.blur()
  }

  return (
    <div className="flex h-full flex-col bg-panel">
      {/* Pestañas */}
      <div className="flex shrink-0 items-end gap-1 overflow-x-auto border-b border-line px-2 pt-1.5">
        {tabs.map((t) => (
          <div
            key={t.id}
            onClick={() => {
              setCurrent(t.id)
              setTyping(null)
            }}
            onAuxClick={(e) => e.button === 1 && close(t.id)}
            className={`group flex max-w-[220px] min-w-[120px] cursor-default items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-1.5 text-[12.5px] ${t.id === tab.id ? 'border-line bg-raised text-ink' : 'border-transparent text-muted hover:bg-hover'}`}
            title={t.url}
          >
            {t.loading ? <Spinner className="h-3 w-3" /> : null}
            <span className="min-w-0 flex-1 truncate">{tabLabel(t.title, t.url)}</span>
            <button
              onClick={(e) => {
                e.stopPropagation()
                close(t.id)
              }}
              className="rounded px-1 text-faint opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-ink"
              title="Cerrar pestaña"
            >
              ×
            </button>
          </div>
        ))}
        <button onClick={() => open()} className="mb-1 rounded-md px-2 py-0.5 text-[15px] text-muted hover:bg-hover hover:text-ink" title="Pestaña nueva (⌘T)">
          +
        </button>
      </div>

      {/* Barra de direcciones */}
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
        <NavButton title="Atrás" disabled={!tab.back} onClick={() => view()?.goBack()}>
          <path d="M15 18l-6-6 6-6" />
        </NavButton>
        <NavButton title="Adelante" disabled={!tab.forward} onClick={() => view()?.goForward()}>
          <path d="M9 18l6-6-6-6" />
        </NavButton>
        <NavButton title={tab.loading ? 'Parar' : 'Recargar'} onClick={() => (tab.loading ? view()?.stop() : view()?.reload())}>
          {tab.loading ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />}
        </NavButton>
        <input
          ref={address}
          value={typing ?? tab.url}
          onChange={(e) => setTyping(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => setTyping(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') go()
            if (e.key === 'Escape') {
              setTyping(null)
              e.currentTarget.blur()
            }
          }}
          placeholder="Busca en Google o escribe una dirección"
          spellCheck={false}
          className="h-7 min-w-0 flex-1 rounded-lg border border-line-strong bg-raised px-2.5 text-[12.5px] outline-none focus:border-accent"
        />
        <NavButton title="Abrir en tu navegador de siempre" onClick={() => void call('shell.open', tab.url)}>
          <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
        </NavButton>
      </div>

      {/* Las páginas: todas cargadas, solo se ve la de la pestaña elegida. */}
      <div className="relative min-h-0 flex-1 bg-white">
        {tabs.map((t) => (
          <Page key={t.id} tab={t} shown={t.id === tab.id} onView={(v) => (v ? views.current.set(t.id, v) : views.current.delete(t.id))} onChange={(p) => patch(t.id, p)} />
        ))}
      </div>
    </div>
  )
}

function Page({ tab, shown, onView, onChange }: { tab: Tab; shown: boolean; onView: (v: WebView | null) => void; onChange: (p: Partial<Tab>) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const report = useRef(onChange)
  report.current = onChange

  // La página se crea a mano: la sesión aparte («partition») tiene que estar puesta antes de cargar nada.
  useEffect(() => {
    const host = box.current
    if (!host) return
    const v = document.createElement('webview') as WebView
    v.setAttribute('partition', 'persist:navegador')
    v.setAttribute('allowpopups', 'true')
    v.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%')
    v.setAttribute('src', tab.start)
    const history = () => ({ back: v.canGoBack(), forward: v.canGoForward() })
    const handlers: [string, (e: Event & Record<string, unknown>) => void][] = [
      ['did-start-loading', () => report.current({ loading: true })],
      ['did-stop-loading', () => report.current({ loading: false, url: v.getURL(), ...history() })],
      ['did-navigate', (e) => report.current({ url: String(e.url), ...history() })],
      ['did-navigate-in-page', (e) => e.isMainFrame && report.current({ url: String(e.url), ...history() })],
      ['page-title-updated', (e) => report.current({ title: String(e.title ?? '') })],
      ['did-fail-load', (e) => e.isMainFrame && e.errorCode !== -3 && report.current({ loading: false, title: 'No se ha podido abrir' })]
    ]
    for (const [name, fn] of handlers) v.addEventListener(name, fn as EventListener)
    host.appendChild(v)
    onView(v)
    return () => {
      for (const [name, fn] of handlers) v.removeEventListener(name, fn as EventListener)
      v.remove()
      onView(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={box} className="absolute inset-0" style={{ visibility: shown ? 'visible' : 'hidden' }} />
}

function NavButton({ title, disabled, onClick, children }: { title: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} title={title} className="rounded-md p-1 text-muted hover:bg-hover hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}
