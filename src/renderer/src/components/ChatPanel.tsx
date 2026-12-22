import { describeScreen } from '../screen'
import { useEffect, useRef, useState } from 'react'
import type { ActionRun, ApprovalRequest, Item, Note, RunLogEntry } from '@shared/types'
import { serverLabel, serverOf, shortToolName } from '@shared/permissions'
import { dueLabel } from '@shared/plan'
import { toDay } from '@shared/dates'
import { MAX_CHAT_IMAGES, shouldPasteAsImage } from '@shared/paste'
import { MAX_CHAT_FILES } from '@shared/attachments'
import { chatNote, noteOptions, noteQuery, notesInText, splitChatNotes, type ChatNote } from '@shared/chat-notes'
import type { MentionOption } from '@shared/mentions'
import { MentionMenu } from './Mentions'
import { imageFiles, toDataUrl } from '../images'
import type { PastChat } from '@shared/chats'
import { bridge, call, useAction, useData, useEvent } from '../api'
import { useNav } from '../nav'
import { inlineApprovalRuns, QuestionCard, ToolInput, toolAction } from './ApprovalHost'
import { QUESTION_TOOL } from '@shared/questions'
import { Markdown } from './Markdown'
import { fileName, isImagePath, writtenFile } from '@shared/files'
import { SourceLine } from './ItemRow'
import { MAIN_MODELS, MODEL_OPTIONS, OTHER_MODELS, modelShortLabel } from '@shared/models'
import { Button, ErrorNote, Icon, inputCls, Pill, Spinner, textareaCls } from './ui'

/** Lo que hace la app por dentro, en palabras normales. */
const APP_TOOLS: Record<string, string> = {
  search_notes: 'Busca en tus notas',
  get_note: 'Lee una nota',
  list_items: 'Revisa tus tareas',
  get_events: 'Mira tu agenda',
  get_workflow: 'Lee Mi flujo',
  update_item: 'Actualiza la tarea',
  add_item: 'Apunta una tarea',
  show_design: 'Te enseña un diseño'
}

/** Lo que hace Claude con las herramientas de Claude Code, en palabras normales. */
const BUILTIN: Record<string, string> = {
  Read: 'Lee un archivo',
  Glob: 'Busca archivos',
  Grep: 'Busca dentro de archivos',
  LS: 'Mira una carpeta',
  WebSearch: 'Busca en internet',
  WebFetch: 'Lee una página web',
  Skill: 'Usa una de tus skills',
  AskUserQuestion: 'Te hace una pregunta',
  TodoWrite: 'Organiza los pasos',
  Task: 'Pide ayuda a otro Claude',
  Agent: 'Pide ayuda a otro Claude',
  Bash: 'Ejecuta una orden en tu ordenador',
  Write: 'Escribe un archivo',
  Edit: 'Edita un archivo',
  MultiEdit: 'Edita un archivo'
}

/** Una línea del progreso, en llano: «Consulta Gmail», «Te ha pedido OK: enviar mensaje en Slack»… */
function progressLine(e: RunLogEntry): string | null {
  if (e.type === 'text') return e.text
  if (!e.toolName) return e.text
  const server = serverOf(e.toolName)
  const short = shortToolName(e.toolName)
  if (server === 'cerebro') return e.type === 'tool' ? (APP_TOOLS[short] ?? 'Trabaja en la app') : null
  if (e.toolName === 'ToolSearch') return null
  if (!server && e.type === 'tool') return BUILTIN[e.toolName] ?? 'Trabaja'
  const where = server ? serverLabel(server) : 'tu ordenador'
  const what = toolAction(e.toolName)
  if (e.type === 'tool') return what.read ? `Consulta ${where}` : `${what.verb} en ${where}`
  if (e.type === 'approved') return `Aprobado: ${what.verb.toLowerCase()} en ${where}`
  if (e.type === 'denied') return `No se hizo: ${what.verb.toLowerCase()} en ${where}`
  if (e.type === 'draft') return `Borrador preparado: ${what.verb.toLowerCase()} en ${where}`
  return e.text
}

const LINE_ICON: Partial<Record<RunLogEntry['type'], { icon: Parameters<typeof Icon>[0]['name']; tone: string }>> = {
  approved: { icon: 'check', tone: 'text-success' },
  denied: { icon: 'x', tone: 'text-danger' },
  draft: { icon: 'file', tone: 'text-warning' },
  error: { icon: 'x', tone: 'text-danger' }
}

type Line = { e: RunLogEntry; text: string }
/** Lo que se ve de la conversación: tus mensajes, lo que dice Claude y, entre medias, lo que va haciendo. */
type Block = { kind: 'user'; text: string; images?: string[]; files?: string[]; notes?: ChatNote[] } | { kind: 'claude'; text: string } | { kind: 'steps'; lines: Line[] } | { kind: 'files'; paths: string[] } | { kind: 'error'; text: string }

function blocks(run: ActionRun): Block[] {
  const out: Block[] = []
  let saidSinceUser = false
  for (const e of run.log) {
    if (e.type === 'user') {
      out.push({ kind: 'user', text: e.text, images: e.images, files: e.files, notes: e.notes })
      saidSinceUser = false
    } else if (e.type === 'text') {
      out.push({ kind: 'claude', text: e.text })
      saidSinceUser = true
    } else if (e.type === 'result') {
      // El resumen final repite lo último que dijo: solo se enseña si no dijo nada antes.
      if (!saidSinceUser && e.text.trim()) out.push({ kind: 'claude', text: e.text })
      saidSinceUser = true
    } else if (e.type === 'error') {
      out.push({ kind: 'error', text: e.text })
    } else {
      // Lo que crea o cambia en tu Mac se enseña como tarjeta para abrirlo, justo después de sus pasos.
      const path = writtenFile(e)
      if (path) {
        const files = [...out].reverse().find((b) => b.kind !== 'steps')
        if (files?.kind === 'files') {
          if (!files.paths.includes(path)) files.paths.push(path)
        } else out.push({ kind: 'files', paths: [path] })
      }
      const text = progressLine(e)
      if (!text) continue
      // Los pasos siguen juntos aunque entre medias haya salido la tarjeta de un archivo.
      const last = out.at(-1)?.kind === 'files' && out.at(-2)?.kind === 'steps' ? out.at(-2) : out.at(-1)
      if (last?.kind === 'steps') last.lines.push({ e, text })
      else out.push({ kind: 'steps', lines: [{ e, text }] })
    }
  }
  return out
}

/** Algo escrito fuera del panel (p. ej. en la caja del dashboard) que se le manda a Claude. */
export interface Incoming {
  text: string
  n: number
}

/** Una pestaña del panel: una conversación con Claude que sigue viva aunque no la estés mirando. */
export interface ChatTab {
  key: number
  item: Item | null
  goal?: string
  /** Una conversación anterior que se abre para leerla o seguirla. */
  run?: ActionRun
  /** Lo que se le manda desde fuera del panel. */
  incoming?: Incoming
}

/** Lo que la pestaña cuenta de sí misma para dibujarla arriba. */
export interface TabInfo {
  runId: string | null
  title: string
  state: 'idle' | 'working' | 'waiting' | 'error'
}

const DOT: Record<TabInfo['state'], string> = {
  idle: '',
  working: 'bg-clay animate-pulse',
  waiting: 'bg-warning',
  error: 'bg-danger'
}

/** El panel de la derecha: pestañas arriba y, debajo, la conversación elegida. */
export function ChatDock({
  tabs,
  active,
  shown,
  info,
  onInfo,
  onPick,
  onNew,
  onCloseTab,
  onHide,
  onShow,
  shortcut,
  defaultModel
}: {
  tabs: ChatTab[]
  active: number | null
  shown: boolean
  info: Record<number, TabInfo>
  onInfo: (key: number, i: TabInfo) => void
  onPick: (key: number) => void
  onNew: () => void
  onCloseTab: (key: number) => void
  onHide: () => void
  onShow: () => void
  shortcut: string | null
  /** Modelo con el que empiezan las conversaciones nuevas (el último que elegiste). */
  defaultModel: string
}) {
  const [width, setWidth] = usePanelWidth()
  const { data: notes } = useData<Note[]>('notes.list', [], ['notes'])
  if (!tabs.length) return null
  const busy = tabs.map((t) => info[t.key]).filter((i) => i && i.state !== 'idle')
  const waiting = busy.some((i) => i.state === 'waiting')
  return (
    <>
      {/* Plegado: una franja a la derecha, bien a la vista, para volver a abrirlo. */}
      {shown ? null : (
        <button
          onClick={onShow}
          title={waiting ? 'Claude espera tu OK · Abrir el panel de Claude' : 'Abrir el panel de Claude'}
          className="group flex h-full w-12 shrink-0 flex-col items-center gap-3 border-l border-line bg-raised pt-5 text-clay hover:bg-clay/5"
        >
          <Icon name="chevron" className="h-4 w-4 rotate-180 text-muted group-hover:text-clay" />
          <Icon name="sparkles" className="h-5 w-5" />
          <span className="text-[13px] font-semibold tracking-wide [writing-mode:vertical-rl]">Claude</span>
          {busy.length ? (
            <span className="flex flex-col gap-1.5">
              {busy.map((i, n) => (
                <span key={n} className={`h-2 w-2 rounded-full ${DOT[i.state]}`} />
              ))}
            </span>
          ) : null}
          {waiting ? <span className="px-1 text-center text-[10.5px] leading-tight font-medium text-warning">Espera tu OK</span> : null}
        </button>
      )}
      <aside style={{ width }} className={`relative h-full shrink-0 flex-col border-l border-line bg-raised ${shown ? 'flex' : 'hidden'}`}>
        {/* Tirador: arrastra el borde izquierdo para hacer el panel más ancho o más estrecho; doble clic lo deja como al principio. */}
        <div
          title="Arrastra para cambiar el ancho · doble clic para volver al normal"
          className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize hover:bg-clay/30 active:bg-clay/40"
          onDoubleClick={() => setWidth(PANEL_DEFAULT)}
          onMouseDown={(e) => {
            e.preventDefault()
            const move = (ev: MouseEvent) => setWidth(window.innerWidth - ev.clientX)
            const up = () => {
              window.removeEventListener('mousemove', move)
              window.removeEventListener('mouseup', up)
              document.body.style.cursor = ''
              document.body.style.userSelect = ''
            }
            document.body.style.cursor = 'col-resize'
            document.body.style.userSelect = 'none'
            window.addEventListener('mousemove', move)
            window.addEventListener('mouseup', up)
          }}
        />
        <div className="flex items-end gap-1 border-b border-line bg-panel px-2 pt-2">
          <div className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
            {tabs.map((t) => {
              const i = info[t.key]
              const on = t.key === active
              return (
                <div
                  key={t.key}
                  className={`group flex max-w-[160px] min-w-[72px] shrink items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-1.5 text-[12.5px] ${
                    on ? '-mb-px border-line bg-raised font-medium text-ink' : 'border-transparent text-muted hover:bg-hover hover:text-ink'
                  }`}
                >
                  <button className="flex min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => onPick(t.key)} title={i?.title}>
                    {i && i.state !== 'idle' ? <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[i.state]}`} /> : null}
                    <span className="truncate">{i?.title ?? 'Nueva'}</span>
                  </button>
                  <button
                    className={`shrink-0 rounded p-0.5 text-faint hover:bg-hover hover:text-ink ${on ? '' : 'opacity-0 group-hover:opacity-100'}`}
                    onClick={() => onCloseTab(t.key)}
                    title="Cerrar esta conversación (queda en el Historial)"
                  >
                    <Icon name="x" className="h-3 w-3" />
                  </button>
                </div>
              )
            })}
          </div>
          <button className="mb-1 shrink-0 rounded-lg p-1.5 text-muted hover:bg-hover hover:text-ink" onClick={onNew} title="Nueva conversación">
            <Icon name="plus" />
          </button>
          <button className="mb-1 shrink-0 rounded-lg p-1.5 text-muted hover:bg-hover hover:text-ink" onClick={onHide} title="Ocultar el panel (las conversaciones siguen abiertas)">
            <Icon name="chevron" />
          </button>
        </div>
        {tabs.map((t) => (
          <ChatPanel
            key={t.key}
            visible={t.key === active}
            item={t.item}
            initialGoal={t.goal}
            initialRun={t.run}
            incoming={t.incoming ?? null}
            notes={notes ?? []}
            shortcut={shortcut}
            defaultModel={defaultModel}
            onInfo={(i) => onInfo(t.key, i)}
          />
        ))}
      </aside>
    </>
  )
}

function ChatPanel({
  item,
  initialGoal,
  initialRun,
  incoming,
  notes,
  visible,
  shortcut,
  defaultModel,
  onInfo
}: {
  item: Item | null
  initialGoal?: string
  initialRun?: ActionRun
  incoming: Incoming | null
  /** Todas las notas, para mencionarlas con @. */
  notes: Note[]
  visible: boolean
  shortcut: string | null
  defaultModel: string
  onInfo: (i: TabInfo) => void
}) {
  const [text, setText] = useState(initialGoal ?? '')
  /** Con qué modelo habla esta conversación. Se puede cambiar en cualquier momento; vale desde el siguiente mensaje. */
  const [model, setModel] = useState(defaultModel)
  const pickModel = (m: string) => {
    setModel(m)
    // Las conversaciones nuevas empiezan con el último que elegiste.
    void call('settings.update', { model: m })
  }
  const [draftsOnly, setDraftsOnly] = useState(false)
  /** En una pestaña en blanco, la caja también sirve para pegar el acta de una reunión. */
  const [acta, setActa] = useState(false)
  const [actaTitle, setActaTitle] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const note = useAction(async () => {
    if (!text.trim()) throw new Error('Pega el acta primero.')
    const n = await call<number>('transcript', text, actaTitle)
    setMsg(n ? `${apuntadas(n)} en tu lista.` : 'No he encontrado nada que hacer en esa acta.')
    setText('')
    setActaTitle('')
    setActa(false)
  })
  const fromFile = useAction(async () => {
    const n = await call<number | null>('file.import')
    if (n !== null) setMsg(n ? `${apuntadas(n)} del archivo en tu lista.` : 'No he encontrado nada que hacer en el archivo.')
  })
  /** Imágenes pegadas que se mandarán con el próximo mensaje. */
  const [images, setImages] = useState<string[]>([])
  const addImages = async (files: File[]) => {
    const urls = await Promise.all(files.map(toDataUrl))
    setImages((cur) => [...cur, ...urls].slice(0, MAX_CHAT_IMAGES))
    input.current?.focus()
  }
  /** Archivos de tu Mac (de cualquier tipo) que se mandarán con el próximo mensaje: sus rutas. */
  const [files, setFiles] = useState<string[]>([])
  const addFiles = (paths: string[]) => {
    setFiles((cur) => [...cur, ...paths.filter((p) => p && !cur.includes(p))].slice(0, MAX_CHAT_FILES))
    input.current?.focus()
  }
  /** Lo arrastrado o pegado: lo que viene de un archivo de tu Mac se adjunta; una captura pegada, como imagen. */
  const takeFiles = (list: FileList): boolean => {
    const all = Array.from(list)
    if (!all.length) return false
    const withPath = all.map((f) => ({ f, path: bridge.pathForFile(f) }))
    addFiles(withPath.filter((x) => x.path).map((x) => x.path))
    const loose = imageFiles(list).filter((f) => !withPath.find((x) => x.f === f)?.path)
    if (loose.length) void addImages(loose)
    return true
  }
  /** Notas elegidas con @. Solo se mandan las que siguen escritas en el mensaje. */
  const [picked, setPicked] = useState<ChatNote[]>([])
  const [caret, setCaret] = useState(0)
  const [menuIndex, setMenuIndex] = useState(0)
  /** La @ cuyo menú has cerrado con Esc: no vuelve a salir hasta que escribas otra. */
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const typing = acta || !visible ? null : noteQuery(text, caret, picked)
  const options = typing && typing.from !== closedAt ? noteOptions(typing.query, notes, toDay(new Date())) : []
  const marked = Math.min(menuIndex, options.length - 1)
  const mention = (o: MentionOption) => {
    if (!typing) return
    const n = chatNote({ id: o.id, title: o.label })
    const before = `${text.slice(0, typing.from)}@${n.title} `
    setPicked((cur) => [...cur.filter((x) => x.id !== n.id), n])
    setText(before + text.slice(caret).replace(/^ /, ''))
    setCaret(before.length)
    // El cursor se coloca cuando el texto nuevo ya está en la caja.
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(before.length, before.length)
    })
  }
  const pick = useAction(async () => addFiles(await call<string[]>('file.pick')))
  const [run, setRun] = useState<ActionRun | null>(initialRun ?? null)
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const bottom = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const runId = run?.id ?? null

  useEvent<ActionRun>('run-updated', (r) => {
    if (r && r.id === runId) setRun(r)
  })
  // Las aprobaciones de esta conversación se piden aquí mismo, no en una tarjeta aparte.
  useEvent<ApprovalRequest>('approval-request', (r) => {
    if (r.runId === runId) setApprovals((q) => (q.some((x) => x.id === r.id) ? q : [...q, r]))
  })
  useEvent<string>('approval-closed', (id) => setApprovals((q) => q.filter((r) => r.id !== id)))
  useEffect(() => {
    if (!runId) return
    inlineApprovalRuns.add(runId)
    // Lo que ya estuviera esperando tu respuesta antes de abrir este chat, también se ve aquí.
    void call<ApprovalRequest[]>('approvals.pending', runId).then((list) =>
      setApprovals((q) => [...q, ...(list ?? []).filter((r) => !q.some((x) => x.id === r.id))])
    )
    return () => {
      inlineApprovalRuns.delete(runId)
      void call('chat.close', runId)
    }
  }, [runId])

  // Siempre a la vista lo último que ha pasado.
  const size = run?.log.length ?? 0
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [size, approvals.length, visible])
  useEffect(() => {
    if (visible) input.current?.focus()
  }, [visible])

  const working = run?.status === 'running'
  const pending = approvals[0]

  const send = useAction(async (typed?: string) => {
    const said = (typed ?? text).trim()
    // Lo que llega desde fuera (la caja del dashboard) va sin las imágenes pegadas aquí.
    const pics = typed === undefined ? images : []
    const attached = typed === undefined ? files : []
    const mentioned = typed === undefined ? notesInText(said, picked) : []
    if (!said && !pics.length && !attached.length && !(item && !run)) return
    if (typed === undefined) {
      setText('')
      setImages([])
      setFiles([])
      setPicked([])
    }
    if (!run) setRun(await call<ActionRun>('chat.start', item?.id ?? null, said, draftsOnly, describeScreen(), pics, model, attached, mentioned))
    else await call('chat.send', run.id, said, draftsOnly, describeScreen(), pics, model, attached, mentioned)
    input.current?.focus()
  })
  // Lo que llega desde fuera se envía tal cual, como si lo hubieras escrito aquí.
  const seen = useRef(0)
  useEffect(() => {
    if (incoming && incoming.n !== seen.current) {
      seen.current = incoming.n
      void send.run(incoming.text)
    }
  }, [incoming, send])
  const answer = (id: string, ok: boolean, always = false) => {
    void call('approvals.answer', id, ok, always)
    setApprovals((q) => q.filter((r) => r.id !== id))
  }

  const status = working
    ? pending
      ? { label: 'Espera tu OK', tone: 'warning' as const }
      : { label: 'Trabajando…', tone: 'clay' as const }
    : run?.status === 'error'
      ? { label: 'Error', tone: 'danger' as const }
      : null
  const title = item ? item.title : run ? run.goal : 'Nueva'
  const state: TabInfo['state'] = working ? (pending ? 'waiting' : 'working') : run?.status === 'error' ? 'error' : 'idle'
  const report = useRef(onInfo)
  report.current = onInfo
  useEffect(() => report.current({ runId, title, state }), [runId, title, state])
  const lines = run ? blocks(run) : []
  const last = lines.at(-1)
  const now = working && last?.kind === 'steps' ? [...last.lines].reverse().find((l) => l.e.type === 'tool') : undefined

  return (
    <div className={`min-h-0 flex-1 flex-col ${visible ? 'flex' : 'hidden'}`}>
      {/* Cabecera */}
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <Icon name="sparkles" className="text-clay" />
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{item ? item.title : run ? run.goal : 'Claude'}</h2>
        {status ? <Pill tone={status.tone}>{status.label}</Pill> : null}
      </div>

      {/* Conversación */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {item ? <Context item={item} /> : null}
        <div className="mt-5 space-y-4">
          {lines.map((b, i) =>
            b.kind === 'user' ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[80%] space-y-2 rounded-2xl rounded-br-md bg-hover px-4 py-2.5 text-[14px] whitespace-pre-wrap">
                  {b.images?.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {b.images.map((src, j) => (
                        <img key={j} src={src} alt="Imagen pegada" className="max-h-48 max-w-full rounded-lg" />
                      ))}
                    </div>
                  ) : null}
                  {b.files?.length ? <FileChips paths={b.files} /> : null}
                  {b.text ? <UserText text={b.text} mentioned={b.notes ?? []} notes={notes} /> : null}
                </div>
              </div>
            ) : b.kind === 'claude' ? (
              <div key={i} className="font-voice text-[14.5px] leading-relaxed">
                <Markdown text={b.text} />
              </div>
            ) : b.kind === 'files' ? (
              <FileCards key={i} paths={b.paths} />
            ) : b.kind === 'error' ? (
              <ErrorNote key={i}>{b.text}</ErrorNote>
            ) : (
              <Steps key={i} lines={b.lines} />
            )
          )}
          {working && !pending ? (
            <div className="flex items-center gap-2 text-[13.5px] text-muted">
              <Spinner /> {now?.text ?? 'Pensando'}…
            </div>
          ) : null}
          {run?.status === 'cancelled' ? <p className="text-[13px] text-faint">Claude se paró aquí. Puedes seguir hablándole.</p> : null}
          {!run && !item ? <Blank shortcut={shortcut} /> : null}
          {!run && item ? (
            <p className="text-[13px] text-faint">Cuéntale cómo quieres que lo haga, o pulsa Intro para que lo resuelva. Antes de enviar o cambiar algo te pedirá el OK aquí mismo.</p>
          ) : null}
        </div>
        <div ref={bottom} />
      </div>

      {/* Siempre disponible: aprobar o seguir hablando */}
      <div className="border-t border-line bg-panel px-4 py-3">
        {pending?.toolName === QUESTION_TOOL ? (
          <QuestionCard key={pending.id} request={pending} onDone={() => setApprovals((q) => q.filter((r) => r.id !== pending.id))} />
        ) : pending ? (
          <div className="mb-3 rounded-xl border border-warning/40 bg-warning-bg/40 p-4">
            <div className="text-[14px] font-medium">
              ¿{toolAction(pending.toolName).verb} en {pending.serverName ?? 'Claude'}?
            </div>
            <p className="text-[12.5px] text-muted">Esto es lo que va a hacer. No pasa nada hasta que lo apruebes.</p>
            <div className="max-h-[30vh] overflow-y-auto">
              <ToolInput input={pending.input} />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              {approvals.length > 1 ? <span className="mr-auto text-[12px] text-faint">{approvals.length - 1} más después</span> : null}
              <Button variant="ghost" onClick={() => answer(pending.id, false)}>
                No
              </Button>
              <Button variant="secondary" onClick={() => answer(pending.id, true, true)} title="No te lo volverá a preguntar mientras dure esta conversación">
                Sí a todo esto
              </Button>
              <Button variant="primary" onClick={() => answer(pending.id, true)}>
                <Icon name="check" /> Sí
              </Button>
            </div>
          </div>
        ) : null}

        <ErrorNote>{send.error || note.error || fromFile.error}</ErrorNote>
        {msg ? <p className="mb-1 text-[13px] text-success">{msg}</p> : null}
        {acta ? <input className={`${inputCls} mt-1`} value={actaTitle} onChange={(e) => setActaTitle(e.target.value)} placeholder="Título de la reunión" /> : null}
        {images.length ? (
          <div className="mt-1 flex flex-wrap gap-2">
            {images.map((src, i) => (
              <div key={i} className="relative">
                <img src={src} alt="Imagen pegada" className="h-16 w-16 rounded-lg border border-line object-cover" />
                <button
                  className="absolute -top-1.5 -right-1.5 rounded-full border border-line bg-raised p-0.5 text-muted hover:text-ink"
                  onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}
                  title="Quitar imagen"
                >
                  <Icon name="x" className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {files.length ? (
          <div className="mt-1">
            <FileChips paths={files} onRemove={(p) => setFiles((cur) => cur.filter((x) => x !== p))} />
          </div>
        ) : null}
        <textarea
          ref={input}
          autoFocus={visible}
          rows={acta ? 8 : Math.min(8, Math.max(2, text.split('\n').length))}
          className={`${textareaCls} mt-1 text-[14px]`}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
            setMenuIndex(0)
            if (closedAt !== null && e.target.value[closedAt] !== '@') setClosedAt(null)
            setMsg(null)
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onBlur={() => setClosedAt(typing?.from ?? null)}
          onFocus={() => setClosedAt(null)}
          onPaste={(e) => {
            // Archivos copiados en el Finder: se adjuntan.
            const fromFinder = Array.from(e.clipboardData.files).some((f) => bridge.pathForFile(f))
            if (fromFinder) {
              e.preventDefault()
              takeFiles(e.clipboardData.files)
              return
            }
            const pics = imageFiles(e.clipboardData.files)
            if (
              !shouldPasteAsImage(
                pics.map((f) => ({ mime: f.type })),
                e.clipboardData.getData('text/plain')
              )
            )
              return
            e.preventDefault()
            void addImages(pics)
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return
            e.preventDefault()
            takeFiles(e.dataTransfer.files)
          }}
          onKeyDown={(e) => {
            if (options.length && !e.nativeEvent.isComposing) {
              const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
              if (step) setMenuIndex((marked + step + options.length) % options.length)
              else if (e.key === 'Escape') setClosedAt(typing?.from ?? null)
              else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') mention(options[marked])
              if (step || e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                e.preventDefault()
                e.stopPropagation()
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !acta) {
              e.preventDefault()
              void send.run()
            }
          }}
          placeholder={
            acta
              ? 'Pega aquí el acta o la transcripción: Claude apuntará en tu lista lo que haya que hacer'
              : run
                ? working
                  ? 'Puedes escribirle mientras trabaja: lo leerá al terminar el paso en curso…'
                  : 'Contéstale o pídele algo más…'
                : item
                  ? 'Cuéntale cómo quieres que lo haga, o pulsa Intro para que lo resuelva…'
                  : 'Pídele algo, cuéntale algo o pregúntale… (con @ mencionas una nota; también puedes pegar imágenes o arrastrar archivos)'
          }
        />
        {options.length ? (
          <MentionMenu
            menu={{
              items: options,
              // Siempre encima de la caja, para no tapar los botones.
              rect: () => {
                const r = input.current?.getBoundingClientRect()
                return r ? new DOMRect(r.left, r.top, r.width, window.innerHeight - r.top) : null
              },
              choose: mention
            }}
            index={marked}
            onHover={setMenuIndex}
          />
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!run && !item ? (
            <>
              <button className={`rounded-md px-2 py-1 text-[12px] ${acta ? 'bg-selected text-ink' : 'text-muted hover:bg-hover'}`} onClick={() => setActa(!acta)}>
                <Icon name="users" className="mr-1 inline h-3.5 w-3.5" />
                Acta de reunión
              </button>
              <button className="rounded-md px-2 py-1 text-[12px] text-muted hover:bg-hover" onClick={() => fromFile.run()}>
                <Icon name="file" className="mr-1 inline h-3.5 w-3.5" />
                {fromFile.busy ? 'Analizando…' : 'Analizar un archivo'}
              </button>
            </>
          ) : null}
          {acta ? null : (
            <button
              className="rounded-md px-2 py-1 text-[12px] text-muted hover:bg-hover"
              onClick={() => pick.run()}
              title="Adjunta archivos de tu Mac (PDF, Excel, Word, imágenes…) para que Claude los lea, los suba a Jira o los mande por Slack"
            >
              <Icon name="paperclip" className="mr-1 inline h-3.5 w-3.5" />
              Adjuntar
            </button>
          )}
          {acta ? null : (
            <label className="flex items-center gap-2 text-[12px] text-muted" title="Prepara correos y mensajes, pero no envía ni cambia nada">
              <input type="checkbox" checked={draftsOnly} onChange={(e) => setDraftsOnly(e.target.checked)} />
              Solo borradores
            </label>
          )}
          {acta ? null : (
            <label className="flex items-center gap-1 text-[12px] text-muted" title="Con qué modelo de Claude habla esta conversación. Puedes cambiarlo cuando quieras: vale desde tu siguiente mensaje.">
              <Icon name="sparkles" className="h-3.5 w-3.5" />
              <select className="cursor-pointer rounded-md bg-transparent py-1 pr-1 text-[12px] text-muted hover:bg-hover hover:text-ink" value={model} onChange={(e) => pickModel(e.target.value)}>
                {MAIN_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {modelShortLabel(m.id)}
                  </option>
                ))}
                <optgroup label="Otros modelos">
                  {OTHER_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {modelShortLabel(m.id)}
                    </option>
                  ))}
                </optgroup>
                {MODEL_OPTIONS.some((m) => m.id === model) ? null : <option value={model}>{model}</option>}
              </select>
            </label>
          )}
          <div className="ml-auto flex gap-2">
            {working ? (
              <Button variant="danger" onClick={() => run && call('chat.stop', run.id)}>
                Detener
              </Button>
            ) : null}
            {acta ? (
              <Button variant="claude" busy={note.busy} disabled={!text.trim()} onClick={() => note.run()}>
                <Icon name="sparkles" /> Sacar tareas
              </Button>
            ) : (
              <Button variant="claude" busy={send.busy} disabled={!text.trim() && !images.length && !files.length && !(item && !run)} onClick={() => send.run()}>
                <Icon name="arrow" /> Enviar
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Lo que escribiste, con las notas mencionadas como botones que las abren. */
function UserText({ text, mentioned, notes }: { text: string; mentioned: ChatNote[]; notes: Note[] }) {
  const { go } = useNav()
  return (
    <div>
      {splitChatNotes(text, mentioned).map((p, i) => {
        if (!p.note) return p.text
        const id = p.note.id
        const exists = notes.some((n) => n.id === id)
        return (
          <button
            key={i}
            type="button"
            className={`mention mention-chat${exists ? '' : ' mention-gone'}`}
            title={exists ? 'Abrir esta nota' : 'Esta nota ya no existe'}
            disabled={!exists}
            onClick={() => go('notes', id)}
          >
            <Icon name="notes" className="h-3.5 w-3.5" />
            {p.note.title}
          </button>
        )
      })}
    </div>
  )
}

const apuntadas = (n: number) => `${n} ${n === 1 ? 'cosa apuntada' : 'cosas apuntadas'}`

/** Una pestaña en blanco: qué puedes pedirle y, debajo, las conversaciones anteriores para seguirlas. */
function Blank({ shortcut }: { shortcut: string | null }) {
  const { openChat } = useNav()
  const [all, setAll] = useState(false)
  const { data: chats } = useData<PastChat[]>('chats.list', [], ['runs'])
  const shown = all ? (chats ?? []) : (chats ?? []).slice(0, 8)
  return (
    <div>
      <p className="text-[13px] text-faint">
        Pídele algo, cuéntale algo para que lo apunte o pregúntale: «le dije a Ana que el jueves le mando el informe», «¿qué tengo que preparar para mañana?». Antes de enviar o cambiar algo te pedirá
        el OK aquí mismo.
        {shortcut ? ` Desde cualquier app: ${shortcut}.` : ''}
      </p>
      {shown.length ? (
        <div className="mt-5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-muted">
            <Icon name="history" className="h-3.5 w-3.5" /> Conversaciones anteriores
          </div>
          <div className="rounded-xl border border-line bg-panel">
            {shown.map((c) => (
              <button key={c.id} onClick={() => openChat(c.id)} className="flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-hover">
                <span className="min-w-0 flex-1 truncate text-[13px]">{c.title}</span>
                <span className="shrink-0 text-[11.5px] text-faint first-letter:uppercase">{c.when}</span>
              </button>
            ))}
            {chats && chats.length > shown.length ? (
              <button className="w-full px-3 py-2 text-left text-[12.5px] text-muted hover:text-ink" onClick={() => setAll(true)}>
                Ver las {chats.length - shown.length} más antiguas
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** Lo que va haciendo Claude entre mensaje y mensaje, recogido en una línea que se puede abrir. */
function Steps({ lines }: { lines: Line[] }) {
  const [open, setOpen] = useState(false)
  const marks = lines.filter((l) => LINE_ICON[l.e.type])
  return (
    <div className="text-[12.5px] text-muted">
      <button className="flex items-center gap-1 hover:text-ink" onClick={() => setOpen(!open)}>
        <Icon name="chevron" className={`h-3 w-3 transition-transform ${open ? 'rotate-90' : ''}`} />
        {lines.length === 1 ? lines[0].text : `${lines.length} pasos`}
      </button>
      {!open && marks.length ? (
        <div className="mt-1 space-y-0.5 pl-4">
          {marks.map(({ e, text }, i) => (
            <div key={i} className="flex gap-2">
              <Icon name={LINE_ICON[e.type]!.icon} className={`mt-0.5 h-3.5 w-3.5 ${LINE_ICON[e.type]!.tone}`} />
              <span>{text}</span>
            </div>
          ))}
        </div>
      ) : null}
      {open ? (
        <div className="mt-1 rounded-lg border border-line px-3 py-1.5">
          {lines.map(({ e, text }, i) => {
            const st = LINE_ICON[e.type]
            return (
              <div key={i} className="flex gap-2 py-0.5">
                {st ? <Icon name={st.icon} className={`mt-0.5 h-3.5 w-3.5 ${st.tone}`} /> : <span className="w-3.5 text-faint">·</span>}
                <span className="min-w-0 flex-1 whitespace-pre-wrap">{text}</span>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/** Los archivos que Claude ha creado o cambiado en tu Mac: un clic los abre, como en la app de Claude. */
/** Archivos adjuntos a un mensaje, en pequeño: nombre y, si aún no se ha enviado, una × para quitarlo. */
function FileChips({ paths, onRemove }: { paths: string[]; onRemove?: (path: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {paths.map((p) => (
        <span key={p} className="flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-panel px-2 py-1 text-[12.5px]" title={p}>
          <Icon name="file" className="h-3.5 w-3.5 shrink-0 text-muted" />
          <button className="truncate hover:underline" onClick={() => void call('file.open', p)}>
            {fileName(p)}
          </button>
          {onRemove ? (
            <button className="shrink-0 text-muted hover:text-ink" onClick={() => onRemove(p)} title="Quitar archivo">
              <Icon name="x" className="h-3 w-3" />
            </button>
          ) : null}
        </span>
      ))}
    </div>
  )
}

function FileCards({ paths }: { paths: string[] }) {
  return (
    <div className="space-y-1.5">
      {paths.map((p) => (
        <FileCard key={p} path={p} />
      ))}
    </div>
  )
}

function FileCard({ path }: { path: string }) {
  const { data: info } = useData<{ exists: boolean; dir: boolean; size: number } | null>('file.info', [path], ['runs'])
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (info?.exists && isImagePath(path)) void call<string | null>('file.image', path).then(setPreview, () => undefined)
  }, [info?.exists, path])
  // Si se rechazó o no llegó a crearse, no hay nada que abrir.
  if (!info?.exists) return null
  const folder = path.slice(0, path.length - fileName(path).length).replace(/\/$/, '')
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-panel p-2.5">
      {preview ? (
        <img src={preview} alt="" className="h-10 w-10 shrink-0 rounded-md border border-line object-cover" />
      ) : (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-hover text-muted">
          <Icon name="file" className="h-5 w-5" />
        </div>
      )}
      <button className="min-w-0 flex-1 text-left" onClick={() => void call('file.open', path)} title={`Abrir ${path}`}>
        <div className="truncate text-[13.5px] font-medium">{fileName(path)}</div>
        <div className="truncate text-[11.5px] text-faint">
          {folder.replace(/^\/Users\/[^/]+/, '~')}
          {info.size ? ` · ${sizeLabel(info.size)}` : ''}
        </div>
      </button>
      <Button variant="ghost" onClick={() => void call('file.reveal', path)} title="Mostrar en el Finder">
        <Icon name="search" />
      </Button>
      <Button variant="secondary" onClick={() => void call('file.open', path)}>
        Abrir
      </Button>
    </div>
  )
}

const sizeLabel = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** El contexto de la tarea, grande y legible: es lo que Claude va a usar. */
function Context({ item }: { item: Item }) {
  const today = toDay(new Date())
  const facts = [item.dueDate ? `Vence ${dueLabel(today, item.dueDate)}` : null, !item.sourceRef && item.sourceTool ? `De ${item.sourceTool}` : null].filter(Boolean)
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="mb-1.5 text-[12px] font-medium text-muted">Contexto</div>
      {item.context ? (
        <p className="text-[14px] leading-relaxed whitespace-pre-wrap">{item.context}</p>
      ) : (
        <p className="text-[13px] text-faint">Esta tarea no tiene contexto. Si sabes algo que Claude deba tener en cuenta, escríbelo abajo.</p>
      )}
      {item.sourceSnippet ? <blockquote className="mt-3 border-l-2 border-line-strong pl-3 text-[13.5px] text-muted italic">«{item.sourceSnippet}»</blockquote> : null}
      {facts.length ? <div className="mt-3 text-[12.5px] text-faint">{facts.join(' · ')}</div> : null}
      {item.sourceRef ? (
        <div className="mt-2">
          <SourceLine item={{ ...item, sourceSnippet: null }} full />
        </div>
      ) : null}
    </div>
  )
}

/** Ancho del panel de Claude: se guarda en este Mac para que se quede como lo dejaste. */
const PANEL_DEFAULT = 420
const PANEL_MIN = 320
const PANEL_KEY = 'chatPanelWidth'
const clampWidth = (w: number) => Math.round(Math.max(PANEL_MIN, Math.min(w, window.innerWidth - 360)))

function usePanelWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem(PANEL_KEY)) || PANEL_DEFAULT))
  useEffect(() => {
    // Si la ventana se hace pequeña, que el panel no tape la página.
    const fit = () => setWidth((w) => clampWidth(w))
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  const set = (w: number) => {
    const v = clampWidth(w)
    setWidth(v)
    localStorage.setItem(PANEL_KEY, String(v))
  }
  return [width, set]
}
