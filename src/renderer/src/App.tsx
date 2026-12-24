import { useCallback, useEffect, useState } from 'react'
import type { ActionRun, AiStatus, Item, Settings as S } from '@shared/types'
import { call, useData, useEvent } from './api'
import { NavContext, type Page } from './nav'
import { ApprovalHost } from './components/ApprovalHost'
import { ItemEditor } from './components/ItemEditor'
import { ChatDock, type ChatTab, type TabInfo } from './components/ChatPanel'
import { UpdateBanner, VersionButton } from './components/UpdateBanner'
import { Icon } from './components/ui'
import { Onboarding } from './Onboarding'
import { Dashboard } from './pages/Dashboard'
import { Notes } from './pages/Notes'
import { History } from './pages/History'
import { Backlog } from './pages/Backlog'
import { WORKFLOW_NOTE_ID } from './pages/Workflow'
import { UsageMeter } from './components/UsageMeter'
import { Sources } from './pages/Sources'
import { InitiativeSheet } from './components/InitiativeSheet'
import { setScreenPage } from './screen'
import { Browser } from './pages/Browser'
import { setBrowserOpener } from './browser-open'

const SCREEN_LABEL: Record<string, string> = {
  today: 'Dashboard (Hoy)',
  backlog: 'Backlog',
  notes: 'Notas',
  history: 'Historial',
  browser: 'Navegador',
  settings: 'Ajustes',
  sources: 'Ajustes · Entradas'
}
import { Settings } from './pages/Settings'

const NAV: { page: Page; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { page: 'today', label: 'Dashboard', icon: 'sun' },
  { page: 'backlog', label: 'Backlog', icon: 'route' },
  { page: 'notes', label: 'Notas', icon: 'notes' },
  { page: 'history', label: 'Historial', icon: 'history' },
  { page: 'browser', label: 'Navegador', icon: 'search' }
]

/** Ajustes agrupa lo que se configura una vez: Claude, de dónde sale el contexto y tus reglas. */
const SETTINGS_TABS: { page: Page; label: string }[] = [
  { page: 'settings', label: 'General' },
  { page: 'sources', label: 'Entradas' }
]
const isSettings = (p: Page) => SETTINGS_TABS.some((t) => t.page === p)

export function App() {
  const [page, setPage] = useState<Page>('today')
  const [param, setParam] = useState<string | null>(null)
  // Las conversaciones con Claude, en pestañas en el panel de la derecha. Siguen vivas aunque no se miren.
  // El panel está siempre a mano (se puede plegar) y empieza con una pestaña en blanco.
  const [tabs, setTabs] = useState<ChatTab[]>(() => [{ key: 1, item: null }])
  const [active, setActive] = useState<number | null>(1)
  const [showChat, setShowChat] = useState(true)
  const [tabInfo, setTabInfo] = useState<Record<number, TabInfo>>({})
  const openTab = (tab: Omit<ChatTab, 'key'>) => {
    const key = Date.now() + Math.random()
    setTabs((cur) => [...cur, { ...tab, key }])
    setActive(key)
    setShowChat(true)
  }
  const pickTab = (key: number) => {
    setActive(key)
    setShowChat(true)
  }
  const newChat = (item: Item | null, goal?: string) => {
    // Si esa tarea ya tiene su conversación abierta, se vuelve a ella.
    const open = item ? tabs.find((t) => t.item?.id === item.id) : undefined
    if (open && !goal) pickTab(open.key)
    else openTab({ item, goal })
  }
  const isBlank = (t: ChatTab | undefined) => !!t && !t.item && !t.run && !t.incoming && !tabInfo[t.key]?.runId
  const closeTab = (key: number) => {
    const rest = tabs.filter((t) => t.key !== key)
    setTabInfo(({ [key]: _, ...others }) => others)
    // Al cerrar la última conversación, el panel se pliega y deja una en blanco para cuando se vuelva a abrir.
    if (rest.every(isBlank)) {
      const blank = rest.at(-1) ?? { key: Date.now() + Math.random(), item: null }
      setTabs([blank])
      setActive(blank.key)
      setShowChat(false)
      return
    }
    setTabs(rest)
    if (active === key) setActive(rest.at(-1)!.key)
  }
  const [editing, setEditing] = useState<{ item: Item | null; defaults?: Partial<Item> } | null>(null)
  const [sheet, setSheet] = useState<string | null>(null)
  // Al abrir la nota de origen de una tarea: a dónde volver después.
  const [back, setBack] = useState<{ page: Page; param: string | null; item: Item; reopen: boolean } | null>(null)
  // Para que Claude sepa qué estás mirando cuando le hablas.
  useEffect(() => {
    setScreenPage(SCREEN_LABEL[page] ?? page)
  }, [page, param])
  const [ai, setAi] = useState<AiStatus | null>(null)
  const { data: settings, reload: reloadSettings } = useData<S & { shortcut: string | null }>('settings.get', [], ['settings'])

  const refreshAi = useCallback(() => void call<AiStatus | null>('ai.status').then(setAi), [])
  useEffect(() => {
    refreshAi()
    const t = setInterval(refreshAi, 15_000)
    return () => clearInterval(t)
  }, [refreshAi])
  useEvent('data-changed', refreshAi)

  // Primera comprobación de la IA, en segundo plano, cuando la app ya está configurada.
  useEffect(() => {
    if (settings?.onboarded && ai === null) void call<AiStatus>('ai.test').then(setAi)
  }, [settings?.onboarded, ai])

  const go = useCallback((p: Page, prm?: string) => {
    setEditing(null) // si estabas en la ficha de una tarea (p. ej. al abrir su nota), se cierra
    setBack(null)
    // Mi flujo vive ahora dentro de Notas, como una página fija.
    if (p === 'workflow') {
      setPage('notes')
      setParam(WORKFLOW_NOTE_ID)
      return
    }
    setPage(p)
    setParam(prm ?? null)
  }, [])

  // El navegador se monta la primera vez que se abre y luego sigue vivo, con sus pestañas.
  const [browserUsed, setBrowserUsed] = useState(false)
  const [toBrowser, setToBrowser] = useState<{ url: string; key: number } | null>(null)
  const openWeb = useCallback(
    (url: string) => {
      setBrowserUsed(true)
      setToBrowser({ url, key: Date.now() + Math.random() })
      go('browser')
    },
    [go]
  )
  useEffect(() => {
    setBrowserOpener(openWeb)
    return () => setBrowserOpener(null)
  }, [openWeb])
  useEffect(() => {
    if (page === 'browser') setBrowserUsed(true)
  }, [page])
  // Lo que una web abre en ventana nueva llega como pestaña nueva.
  useEvent<string>('browser-open', (url) => openWeb(url))

  if (!settings) return null
  if (!settings.onboarded) return <Onboarding onDone={reloadSettings} />

  const nav = {
    page,
    param,
    go,
    resolve: newChat,
    // Cada cosa nueva que le pides a Claude desde fuera del panel va en su propia pestaña.
    talk: (text: string) => {
      const incoming = { text, n: Date.now() }
      const cur = tabs.find((t) => t.key === active)
      if (cur && isBlank(cur)) {
        setTabs((all) => all.map((t) => (t.key === cur.key ? { ...t, incoming } : t)))
        setShowChat(true)
      } else openTab({ item: null, incoming })
    },
    openChat: (runId: string) => {
      const open = tabs.find((t) => tabInfo[t.key]?.runId === runId)
      if (open) return pickTab(open.key)
      void call<ActionRun | null>('runs.get', runId).then((run) => {
        if (!run) return
        // Si estás en una pestaña en blanco, se abre ahí; si no, en una nueva.
        const cur = tabs.find((t) => t.key === active)
        if (cur && isBlank(cur)) {
          const key = Date.now() + Math.random()
          setTabs((all) => all.map((t) => (t.key === cur.key ? { key, item: null, run } : t)))
          setTabInfo(({ [cur.key]: _, ...others }) => others)
          setActive(key)
          setShowChat(true)
        } else openTab({ item: null, run })
      })
    },
    editItem: (item: Item | null, defaults?: Partial<Item>) => setEditing({ item, defaults }),
    openInitiative: (key: string) => setSheet(key),
    openSourceNote: (item: Item, noteId: string) => {
      const from = { page, param, item, reopen: editing?.item?.id === item.id }
      go('notes', noteId)
      setBack(from)
    }
  }
  const goBack = () => {
    if (!back) return
    go(back.page, back.param ?? undefined)
    if (back.reopen) setEditing({ item: back.item })
  }

  return (
    <NavContext.Provider value={nav}>
      <div className="flex h-full flex-col">
        {/* Menú arriba, en la franja de la ventana (a la derecha de los botones de macOS); se arrastra desde los huecos. */}
        <header className="drag flex h-11 shrink-0 items-center gap-1 border-b border-line bg-panel pr-3 pl-20">
          <nav className="no-drag flex gap-0.5">
            {NAV.map((n) => (
              <button
                key={n.page}
                onClick={() => go(n.page)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px] ${page === n.page ? 'bg-selected font-medium text-ink' : 'text-muted hover:bg-hover hover:text-ink'}`}
              >
                <Icon name={n.icon} className="h-3.5 w-3.5" />
                {n.label}
              </button>
            ))}
          </nav>
          <div className="flex-1" />
          <div className="no-drag group relative">
            <button
              onClick={() => go('settings')}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] text-faint hover:bg-hover hover:text-muted"
              title={ai?.ok ? 'Claude conectado' : ai ? 'Claude sin conexión' : 'Comprobando Claude…'}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${ai?.ok ? 'bg-success' : ai ? 'bg-danger' : 'bg-faint'}`} />
              {ai?.ok ? 'Conectado' : ai ? 'Sin conexión' : 'Comprobando…'}
            </button>
            {/* Al pasar el ratón: el detalle de la conexión y cuánto llevas gastado del plan. */}
            <div className="invisible absolute top-full right-0 z-30 w-60 pt-1 opacity-0 transition-opacity group-hover:visible group-hover:opacity-100">
              <div className="rounded-xl border border-line bg-raised py-2.5 shadow-lg">
                <div className="px-2.5 text-[12px] text-muted">{ai?.ok ? 'Claude conectado' : ai ? (ai.detail ?? 'Claude sin conexión') : 'Comprobando Claude…'}</div>
                {ai?.ok && settings.aiMode === 'claude-code' ? <UsageMeter /> : null}
              </div>
            </div>
          </div>
          <button
            aria-pressed={settings.keepAwake}
            onClick={() => void call('settings.update', { keepAwake: !settings.keepAwake }).then(reloadSettings)}
            className={`no-drag flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] ${settings.keepAwake ? 'bg-selected font-medium text-ink' : 'text-faint hover:bg-hover hover:text-muted'}`}
            title={
              settings.keepAwake
                ? 'El ordenador no se dormirá mientras la app esté abierta (la pantalla sí puede apagarse, y si cierras la tapa se duerme). Pulsa para quitarlo.'
                : 'Pulsa para que el ordenador no se duerma mientras la app esté abierta'
            }
          >
            <Icon name="coffee" className="h-3.5 w-3.5" />
            {settings.keepAwake ? 'No se duerme' : 'Mantener despierto'}
          </button>
          <VersionButton />
          <button
            onClick={() => go('settings')}
            className={`no-drag flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px] ${isSettings(page) ? 'bg-selected font-medium text-ink' : 'text-muted hover:bg-hover hover:text-ink'}`}
          >
            <Icon name="settings" className="h-3.5 w-3.5" /> Ajustes
          </button>
        </header>
        <div className="flex min-h-0 flex-1">
          {browserUsed ? (
            <main className={page === 'browser' ? 'flex min-w-0 flex-1 flex-col' : 'hidden'}>
              <UpdateBanner />
              <div className="min-h-0 flex-1">
                <Browser active={page === 'browser'} incoming={toBrowser} />
              </div>
            </main>
          ) : null}
          <main className={page === 'browser' ? 'hidden' : 'min-w-0 flex-1 overflow-y-auto'}>
            <UpdateBanner />
            {back && page === 'notes' ? (
              <div className="flex items-center gap-2 border-b border-line bg-panel px-8 py-2 text-[13px]">
                <button className="font-medium text-clay hover:underline" onClick={goBack}>
                  ← Volver a la tarea «{back.item.title}»
                </button>
              </div>
            ) : null}
            {ai && !ai.ok && page !== 'settings' ? (
              <div className="flex items-center gap-2 border-b border-line bg-warning-bg px-8 py-2 text-[12.5px] text-warning">
                <Icon name="sparkles" />
                <span className="flex-1">{ai.detail} La app funciona igual, pero sin detectar elementos ni resolver con Claude.</span>
                <button className="font-medium underline" onClick={() => go('settings')}>
                  Ajustes
                </button>
              </div>
            ) : null}
            <div
              className={
                page === 'notes'
                  ? 'h-full px-8 py-6'
                  : page === 'backlog'
                    ? 'px-8 pt-6 pb-6'
                    : page === 'today'
                      ? 'mx-auto max-w-5xl px-8 pt-6 pb-6 xl:max-w-7xl 2xl:max-w-[1600px]'
                      : 'mx-auto max-w-5xl px-8 pt-6 pb-6'
              }
            >
              {isSettings(page) ? (
                <div className="mb-6 flex gap-1 border-b border-line">
                  {SETTINGS_TABS.map((t) => (
                    <button
                      key={t.page}
                      onClick={() => go(t.page)}
                      className={`-mb-px border-b-2 px-3 py-2 text-[13px] ${page === t.page ? 'border-ink font-medium text-ink' : 'border-transparent text-muted hover:text-ink'}`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {page === 'today' && <Dashboard ai={ai} />}
              {page === 'backlog' && <Backlog />}
              {page === 'notes' && <Notes ai={ai} />}
              {page === 'history' && <History />}
              {page === 'sources' && <Sources ai={ai} />}
              {page === 'settings' && <Settings ai={ai} onAi={setAi} />}
            </div>
          </main>

          <ChatDock
            tabs={tabs}
            active={active}
            shown={showChat}
            info={tabInfo}
            onInfo={(key, i) => setTabInfo((cur) => ({ ...cur, [key]: i }))}
            onPick={pickTab}
            onNew={() => openTab({ item: null })}
            onCloseTab={closeTab}
            onHide={() => setShowChat(false)}
            onShow={() => setShowChat(true)}
            shortcut={settings.shortcut}
            defaultModel={settings.model}
          />
        </div>
      </div>

      {sheet ? <InitiativeSheet jiraKey={sheet} onClose={() => setSheet(null)} /> : null}
      {editing ? <ItemEditor item={editing.item} defaults={editing.defaults} onClose={() => setEditing(null)} /> : null}
      <ApprovalHost />
    </NavContext.Provider>
  )
}
