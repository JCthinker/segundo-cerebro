import { dialog, ipcMain, shell, BrowserWindow } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { REPLACED_BY_REVIEW } from '@shared/notes'
import { isImagePath, localPath, opensSafely } from '@shared/files'
import { isHtmlPath } from '@shared/designs'
import { openWindow } from './designs'
import { addDays, toDay } from '@shared/dates'
import { rankItems, scoreItem } from '@shared/priority'
import { toggleCheck } from '@shared/plan'
import { buildHistory } from '@shared/history'
import type { CalendarEvent, MeetingInfo, TodayView } from '@shared/types'
import * as db from './db'
import { dataChanged } from './events'
import { getSettings, updateSettings } from './settings'
import { setKeepAwake } from './keep-awake'
import { seedDemo, seedTemplateOnly } from './seed'
import { agentEnv, cachedAiStatus, friendlyError, markAiFailure, markAiOk, testAi } from './agent/client'
import { connectorLabel, listClaudeConnectors } from './agent/connectors'
import { parsePermissions } from '@shared/permissions'
import { dayRange, generateBrief } from './agent/brief'
import { antigravityStatus } from './agent/antigravity'
import { extractNote, noteClosed, noteEdited } from './note-extract'
import { chatClose, chatSend, chatStart, chatStop } from './agent/chat'
import { pastChats } from '../shared/chats'
import { claudeUsage } from './agent/usage'
import { summarizeUsage } from '@shared/usage-log'
import { accountsView, addAccount, refreshMainEmail, removeAccount } from './accounts'
import { answerApproval, pendingForRun } from './agent/permissions-gate'
import { appendToSection, suggestRules } from './agent/suggest-rules'
import { capture, connectorEventsSourceId, importFile, importTranscript, isCalendarConnector, syncConnectorCalendars, syncIcs, syncMcpSource } from './sources'
import { shortcutLabel } from './shortcut'
import { cleanVoiceText, parseDraft } from '@shared/voice-notes'
import { saveVoiceNote, VOICE_DRAFT } from './voice'
import { pauseVoiceShortcut, savedShortcut, setVoiceShortcut, voiceShortcut } from './voice-window'
import { checkForUpdate, installNow, updateStatus } from './updater'
import { currentFlow, hideCurrentFlow } from './flow-now'
import { MEETING_LABEL, meetingType, prepFromJira } from '@shared/meetings'
import { lastNewsAt, newsRunning, retargetItem, reviewNews } from './novedades'
import { currentMeasures, planMeasurements, recordMeasure, setMeasureDate } from './measure'
import { addRoadNotes, listRoadNotes, markRoadNote } from './roadlog'
import { nextStepFor, stagePath } from '@shared/initiative'
import { sprintRowFor } from '@shared/sprint'
import { meetingNoteIds, noteForMeeting, reviewNote, type ReviewEntry } from './meetings'
import { forgetLesson, hideFlow, learn, lessonsSinceSuggest, listLessons, markSuggested } from './learning'
import { getSnapshot, guessJira, jiraConnector, jiraPrefs, jiraProjects, jiraSyncing, lastJiraError, saveJiraPrefs, syncJira } from './jira'

/** Llamadas que usan la IA: anotan el estado de la conexión. */
async function withAi<T>(fn: () => Promise<T>): Promise<T> {
  try {
    const r = await fn()
    markAiOk()
    return r
  } catch (e) {
    markAiFailure(e)
    throw new Error(friendlyError(e))
  }
}

function todayView(): TodayView {
  const date = toDay(new Date())
  // Agenda de los próximos 7 días, para el dashboard.
  const from = dayRange(date).from
  const to = dayRange(addDays(date, 6)).to
  const events = db.listEvents(from, to)
  const pastEvents = db.listEvents(dayRange(addDays(date, -14)).from, new Date().toISOString()).filter((e) => new Date(e.end) <= new Date())
  const brief = db.getBrief(date)
  const active = db.listItems({ status: ['active'] })
  return {
    date,
    ranked: rankItems(active, date),
    doneToday: db
      .listItems({ status: ['done'] })
      .filter((i) => i.doneAt && toDay(new Date(i.doneAt)) === date)
      .map((i) => scoreItem(i, date)),
    events,
    brief,
    pastEvents,
    flow: currentFlow(),
    weeklyAnswered: !!brief && db.getSetting('weekly.answered') === brief.generatedAt,
    meetings: meetingInfo(events),
    lessonsNew: lessonsSinceSuggest(),
    order: dashboardOrder()
  }
}

/** El orden a mano del dashboard. Si lo guardado está roto, como si no hubiera. */
function dashboardOrder(): string[] {
  try {
    const v = JSON.parse(db.getSetting('dashboard.order') ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

export { measuresForFlow } from './flow-now'

function meetingInfo(events: CalendarEvent[]): Record<string, MeetingInfo> {
  const snap = getSnapshot()
  const notes = meetingNoteIds()
  const now = new Date()
  return Object.fromEntries(
    events
      .filter((e) => !e.allDay)
      .map((e) => {
        const type = meetingType(e.title)
        return [e.id, { type, label: MEETING_LABEL[type], jira: prepFromJira(type, snap, now), noteId: notes[e.id] ?? null }]
      })
  )
}

const api: Record<string, (...args: any[]) => unknown> = {
  // ajustes e IA
  'settings.get': () => ({ ...getSettings(), shortcut: shortcutLabel(), voiceShortcut: voiceShortcut(), voiceShortcutSaved: savedShortcut() }),
  'settings.update': (patch) => {
    const s = updateSettings(patch)
    setKeepAwake(s.keepAwake)
    return s
  },
  'ai.status': () => cachedAiStatus(),
  'update.status': () => updateStatus(),
  'update.check': () => checkForUpdate(),
  'update.install': () => installNow(),
  'ai.test': () => testAi(),
  'antigravity.status': () => antigravityStatus(),
  'ai.usage': (refresh?: boolean) => claudeUsage(!!refresh),
  'ai.usageLog': () => summarizeUsage(db.listUsage(new Date(Date.now() - 8 * 24 * 60 * 60_000).toISOString()), new Date()),
  'accounts.list': async () => {
    await refreshMainEmail().catch(() => undefined)
    return accountsView()
  },
  'accounts.add': () => addAccount(),
  'accounts.remove': (id: string) => removeAccount(id),
  'onboarding.finish': (opts: { demo: boolean }) => {
    if (db.isEmpty()) (opts.demo ? seedDemo : seedTemplateOnly)()
    updateSettings({ onboarded: true })
    dataChanged('all')
    return true
  },
  'demo.load': () => {
    seedDemo()
    dataChanged('all')
    return true
  },

  // jira
  'jira.get': async () => ({
    snapshot: getSnapshot(),
    connector: await jiraConnector(),
    syncing: jiraSyncing(),
    error: lastJiraError(),
    projects: jiraProjects(),
    prefs: jiraPrefs()
  }),
  'jira.savePrefs': (p) => {
    const resync = saveJiraPrefs(p)
    if (resync) void syncJira().catch(() => undefined)
    return resync
  },
  'jira.guess': () => withAi(() => guessJira()),
  'jira.sync': () => syncJira().then(() => true),
  'measure.list': () => currentMeasures(),
  'initiative.get': (key: string) => {
    const snap = getSnapshot()
    const i = snap?.initiatives.find((x) => x.key.toUpperCase() === key.toUpperCase())
    if (!snap || !i) return null
    const roadNotes = listRoadNotes(i.key).slice().reverse()
    const linked = new Map<string, { id: string; title: string }>()
    for (const n of roadNotes) if (n.noteId && db.getNote(n.noteId)) linked.set(n.noteId, { id: n.noteId, title: n.noteTitle ?? '' })
    for (const n of db.searchNotes(i.key, 10)) if (!linked.has(n.id)) linked.set(n.id, { id: n.id, title: n.title })
    return {
      initiative: i,
      path: stagePath(i.status),
      nextStep: nextStepFor(i, snap, new Date()),
      work: sprintRowFor(i, snap, new Date()),
      measure: currentMeasures().find((m) => m.key === i.key) ?? null,
      roadNotes,
      notes: [...linked.values()]
    }
  },
  'roadnotes.mark': (id: string, registered: boolean) => {
    markRoadNote(id, registered)
    dataChanged('jira')
    return true
  },
  'measure.plan': () => withAi(() => planMeasurements()),
  'measure.setDate': (key: string, date: string) => setMeasureDate(key, date),
  'measure.record': (key: string, text: string) => recordMeasure(key, text),

  // hoy
  'today.get': () => todayView(),
  'today.setOrder': (keys: string[]) => {
    db.setSetting('dashboard.order', JSON.stringify(keys.filter((k) => typeof k === 'string').slice(0, 1000)))
    dataChanged('items')
    return true
  },
  'brief.check': (eventId: string, text: string, on: boolean) => {
    const b = db.getBrief(toDay(new Date()))
    if (b) db.saveBrief(toggleCheck(b, eventId, text, on))
    dataChanged('brief')
    return true
  },
  'brief.generate': async (useAI: boolean) => {
    const b = useAI ? await withAi(() => generateBrief(true)) : await generateBrief(false)
    dataChanged('brief')
    return b
  },

  'brief.react': (agree: boolean, reason?: string) => {
    const b = db.getBrief(toDay(new Date()))
    if (b) db.setSetting('weekly.answered', b.generatedAt)
    const w = b?.weekly ?? ''
    if (!agree) learn('lo que toca esta semana', `${reason ? `Dijo: «${reason}»` : 'No estaba de acuerdo'} (sobre «${w.length > 90 ? `${w.slice(0, 90)}…` : w}»)`)
    dataChanged('brief')
    return true
  },
  'flow.hide': (key: string, how: 'later' | 'notNeeded' | 'done', title: string) => {
    if (!hideCurrentFlow(key, how)) hideFlow(key, how, title)
    dataChanged('brief')
    return true
  },
  'learning.list': () => listLessons().slice().reverse(),
  'learning.forget': (at: string) => {
    forgetLesson(at)
    dataChanged('workflow')
    return true
  },

  // novedades
  'news.get': () => ({ running: newsRunning(), last: lastNewsAt() }),
  'news.review': () => withAi(() => reviewNews()),
  'items.retarget': (id: string, key: string) => retargetItem(id, key),

  // elementos
  'items.list': (filter) => db.listItems(filter),
  'items.get': (id: string) => db.getItem(id),
  'items.create': (p) => {
    const i = db.createItem(p)
    dataChanged('items')
    return i
  },
  'items.update': (id: string, patch) => {
    const i = db.updateItem(id, patch)
    dataChanged('items')
    return i
  },
  'items.delete': (id: string) => {
    db.deleteItem(id)
    dataChanged('items')
    return true
  },
  'items.notes': (itemId: string) => db.listItemNotes(itemId),
  'items.addNote': (itemId: string, text: string) => {
    const n = db.addItemNote(itemId, text)
    dataChanged('items')
    return n
  },
  'items.deleteNote': (id: string) => {
    db.deleteItemNote(id)
    dataChanged('items')
    return true
  },

  // notas
  'notes.list': () => db.listNotes(),
  'notes.get': (id: string) => db.getNote(id),
  'notes.create': (parentId?: string | null) => {
    const n = db.createNote('', parentId ?? null)
    dataChanged('notes')
    return n
  },
  'notes.save': (id: string, title: string, json: string, plain: string) => {
    const n = db.saveNote(id, title, json, plain)
    noteEdited(id)
    dataChanged('notes') // para que la lista y las migas de pan muestren el título nuevo
    return n
  },
  'notes.delete': (id: string) => {
    db.deleteNote(id)
    dataChanged('notes')
    return true
  },
  'notes.move': (id: string, parentId: string | null) => {
    const ok = db.moveNote(id, parentId)
    dataChanged('notes')
    return ok
  },
  'notes.setPinned': (id: string, on: boolean) => {
    db.setNotePinned(id, on)
    dataChanged('notes')
    return true
  },
  'notes.reorder': (ids: string[], parentId: string | null) => {
    const ok = db.reorderNotes(ids, parentId)
    dataChanged('notes')
    return ok
  },
  'notes.setAiReadable': (id: string, on: boolean) => {
    db.setNoteAiReadable(id, on)
    dataChanged('notes')
    return true
  },
  'notes.extract': (id: string) => extractNote(id),
  /** Se sale de la nota: si ha cambiado, Claude la lee (sin hacer esperar a la pantalla). */
  'notes.closed': (id: string) => {
    noteClosed(id)
    return true
  },
  'notes.search': (q: string) => db.searchNotes(q, 20),

  // notas de voz
  'voice.list': () => db.listVoiceNotes(),
  /** Guarda lo dictado. Si Claude puede leerla, la lee ya (sin hacer esperar a la ventanita). */
  'voice.save': (text: string, privada: boolean) => {
    const n = saveVoiceNote(text, privada)
    return n
  },
  'voice.update': (id: string, text: string) => {
    const clean = cleanVoiceText(text)
    if (!clean) throw new Error('La nota no puede quedarse vacía. Si ya no la quieres, bórrala.')
    const n = db.updateVoiceNote(id, clean)
    if (!n) throw new Error('Esa nota de voz ya no existe.')
    noteEdited(id)
    noteClosed(id)
    dataChanged('notes')
    return n
  },
  'voice.delete': (id: string) => {
    if (db.getNote(id)?.kind !== 'voz') return false
    db.deleteNote(id)
    dataChanged('notes')
    return true
  },
  /** Cambia el atajo de notas de voz ('' lo desactiva). Si no se puede, se queda el de antes. */
  'voice.shortcut.set': (acc: string) => {
    const r = setVoiceShortcut(acc)
    dataChanged('settings')
    return r
  },
  'voice.shortcut.pause': (on: boolean) => {
    pauseVoiceShortcut(on)
    return true
  },
  'voice.draft.get': () => parseDraft(db.getSetting(VOICE_DRAFT)),
  'voice.draft.set': (text: string, privada: boolean) => {
    db.setSetting(VOICE_DRAFT, text.trim() ? JSON.stringify({ text, privada, at: new Date().toISOString() }) : null)
    return true
  },
  'voice.draft.clear': () => {
    db.setSetting(VOICE_DRAFT, null)
    return true
  },
  'meeting.note': (eventId: string) => {
    const e = db.listEvents(dayRange(addDays(toDay(new Date()), -30)).from, dayRange(addDays(toDay(new Date()), 60)).to).find((x) => x.id === eventId)
    if (!e) throw new Error('No encuentro esa reunión en tu calendario.')
    const id = noteForMeeting(e)
    dataChanged('notes')
    return id
  },
  'notes.review': (id: string) => withAi(() => reviewNote(id)),
  /** Reparte lo revisado: encargos a tu lista; lo de Jira se lo pasa a Claude (que pide OK antes de escribir). */
  'notes.distribute': (id: string, chosen: ReviewEntry[], skipped: ReviewEntry[]) => {
    const note = db.getNote(id)
    // Lo que la detección automática había sacado de esta nota queda sustituido por lo que repartes ahora.
    for (const i of db.listItems({ status: ['active'] }).filter((x) => x.sourceType === 'note' && x.sourceRef === id))
      db.updateItem(i.id, { status: 'dismissed', dismissReason: REPLACED_BY_REVIEW })
    for (const e of chosen.filter((x) => x.tag === 'ENCARGO'))
      db.createItem({ kind: 'promise', title: e.text + (e.person ? ` (${e.person})` : ''), dueDate: null, prepDays: 0, status: 'active', sourceType: 'note', sourceRef: id, sourceSnippet: null, sourceTool: null, context: `De la nota «${note?.title ?? ''}»` })
    addRoadNotes(
      chosen
        .filter((e) => e.tag !== 'ENCARGO' && e.roadKey)
        .map((e) => ({ key: e.roadKey!, tag: e.tag, text: e.text + (e.person ? ` (${e.person})` : ''), noteId: id, noteTitle: note?.title ?? null }))
    )
    for (const e of skipped) learn('repartir notas', `No quiso repartir: [${e.tag}] ${e.text}`)
    dataChanged('items')
    db.setSetting(`note.distributed.${id}`, new Date().toISOString())
    return true
  },

  // entradas
  capture: (text: string) => withAi(() => capture(text)),
  transcript: (text: string, title: string) => withAi(() => importTranscript(text, title)),
  'file.import': async () => {
    const win = BrowserWindow.getFocusedWindow()
    const r = await dialog.showOpenDialog(win!, {
      title: 'Elige un archivo para analizar',
      properties: ['openFile'],
      filters: [{ name: 'Documentos', extensions: ['pdf', 'txt', 'md', 'markdown', 'csv', 'html', 'eml', 'vtt', 'srt'] }]
    })
    if (r.canceled || !r.filePaths[0]) return null
    return withAi(() => importFile(r.filePaths[0]))
  },

  /** «Adjuntar» en el chat: elige uno o varios archivos de cualquier tipo. Devuelve sus rutas. */
  'file.pick': async () => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = { title: 'Adjuntar archivos', properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? [] : r.filePaths
  },

  // mi flujo
  'workflow.get': () => db.getWorkflow(),
  'workflow.save': (md: string) => {
    const r = db.saveWorkflow(md)
    dataChanged('workflow')
    return r
  },
  'workflow.versions': () => db.listWorkflowVersions(),
  'workflow.version': (v: number) => db.getWorkflowVersion(v),
  'workflow.suggest': () =>
    withAi(() => suggestRules()).then((r) => {
      markSuggested()
      dataChanged('brief')
      return r
    }),
  'workflow.appendRule': (section: string, rule: string) => {
    const md = appendToSection(db.getWorkflow().markdown, section, rule)
    db.saveWorkflow(md)
    dataChanged('workflow')
    return db.getWorkflow()
  },
  'workflow.export': async () => {
    const win = BrowserWindow.getFocusedWindow()
    const r = await dialog.showSaveDialog(win!, { title: 'Exportar Mi flujo como skill', defaultPath: 'SKILL.md' })
    if (r.canceled || !r.filePath) return null
    const md = db.getWorkflow().markdown
    const skill = `---\nname: mi-flujo\ndescription: Cómo trabaja el usuario: prioridades, reglas, personas clave y permisos. Úsalo para priorizar, planificar o actuar en su nombre.\n---\n\n${md}`
    await writeFile(r.filePath, skill, 'utf8')
    return r.filePath
  },

  // fuentes y herramientas
  'sources.list': () => db.listSources(),
  'sources.upsert': async (s) => {
    const src = db.upsertSource(s)
    if (src.kind === 'ics') await syncIcs(src).catch(() => undefined)
    dataChanged('sources')
    return db.listSources().find((x) => x.id === src.id)
  },
  'sources.delete': (id: string) => {
    db.deleteSource(id)
    dataChanged('sources')
    dataChanged('events')
    return true
  },
  'sources.sync': async (id: string) => {
    const s = db.listSources().find((x) => x.id === id)
    if (!s) return 0
    return s.kind === 'ics' ? syncIcs(s) : withAi(() => syncMcpSource(s))
  },
  'connectors.list': async (refresh?: boolean) => {
    try {
      return await listClaudeConnectors(agentEnv(), !!refresh)
    } catch (e) {
      throw new Error(friendlyError(e))
    }
  },
  'connectors.syncCalendars': () => withAi(() => syncConnectorCalendars(true)),
  'connectors.toggle': (name: string, on: boolean) => {
    const cur = getSettings().claudeConnectorsOff.filter((n) => n !== name)
    updateSettings({ claudeConnectorsOff: on ? cur : [...cur, name] })
    dataChanged('mcp')
    if (isCalendarConnector(name)) {
      if (on) void syncConnectorCalendars(true).catch(() => undefined)
      else {
        db.replaceEvents(connectorEventsSourceId(name), [])
        dataChanged('events')
      }
    }
    const label = connectorLabel(name).toLowerCase()
    const hasRule = parsePermissions(db.getWorkflow().markdown).some((r) => r.pattern.toLowerCase().replace(/\s+/g, '_').startsWith(label.replace(/\s+/g, '_')))
    return { hasRule }
  },
  'mcp.list': () => db.listMcpServers(),
  'mcp.upsert': (s) => {
    if (!/^[a-zA-Z0-9-]+$/.test(s.name)) throw new Error('El nombre solo puede tener letras, números y guiones.')
    const r = db.upsertMcpServer(s)
    dataChanged('mcp')
    return r
  },
  'mcp.delete': (id: string) => {
    db.deleteMcpServer(id)
    dataChanged('mcp')
    return true
  },

  // resolver y preguntar
  'chat.start': (itemId: string | null, text: string, drafts: boolean, where?: string, images?: unknown, model?: unknown, files?: unknown, notes?: unknown) => chatStart(itemId, text, drafts, where, images, model, files, notes),
  'chat.send': (runId: string, text: string, drafts: boolean, where?: string, images?: unknown, model?: unknown, files?: unknown, notes?: unknown) => chatSend(runId, text, drafts, where, images, model, files, notes),
  'chat.stop': (runId: string) => chatStop(runId),
  'chat.close': (runId: string) => chatClose(runId),
  'runs.list': () => db.listRuns(),
  'chats.list': () => pastChats(db.listRuns(200)),
  'history.get': () => buildHistory(db.listItems({ status: ['done', 'dismissed'] }), db.listRuns(1000)),
  'runs.get': (id: string) => db.getRun(id),
  'approvals.answer': (id: string, approved: boolean, always?: boolean, answers?: Record<string, string>) => answerApproval(id, approved, !!always, answers),
  'approvals.pending': (runId: string) => pendingForRun(runId),

  'shell.open': (url: string) => {
    if (/^https?:\/\/|^mailto:/.test(url)) void shell.openExternal(url)
    return true
  },

  // archivos que Claude crea o menciona en el chat
  'file.info': async (raw: string) => {
    const p = realPath(raw)
    const st = p ? await stat(p).catch(() => null) : null
    return st ? { path: p, exists: true, dir: st.isDirectory(), size: st.size } : { path: p, exists: false, dir: false, size: 0 }
  },
  'file.open': async (raw: string) => {
    const p = realPath(raw)
    if (!p) throw new Error('No es la ruta de un archivo.')
    const st = await stat(p).catch(() => null)
    if (!st) throw new Error('Ese archivo ya no está ahí.')
    // Lo que ejecutaría algo (apps, órdenes…) solo se enseña en el Finder.
    if (!st.isDirectory() && !opensSafely(p)) return shell.showItemInFolder(p), true
    // Las páginas web (los diseños de Claude) se abren en la ventana de diseños de la app.
    if (st.isFile() && isHtmlPath(p)) return openWindow(p), true
    const err = await shell.openPath(p)
    if (err) throw new Error(err)
    return true
  },
  'file.reveal': (raw: string) => {
    const p = realPath(raw)
    if (p) shell.showItemInFolder(p)
    return true
  },
  'file.image': async (raw: string) => {
    const p = realPath(raw)
    if (!p || !isImagePath(p)) return null
    const st = await stat(p).catch(() => null)
    if (!st?.isFile() || st.size > 15 * 1024 * 1024) return null
    const ext = p.split('.').pop()!.toLowerCase()
    const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
    return `data:${mime};base64,${(await readFile(p)).toString('base64')}`
  }
}

/** La ruta de verdad, con «~» cambiado por tu carpeta de usuario. */
function realPath(raw: string): string | null {
  const p = localPath(raw)
  return p ? p.replace(/^~(?=\/)/, homedir()) : null
}

export function registerIpc(): void {
  ipcMain.handle('api', async (_e, method: string, ...args: unknown[]) => {
    const fn = api[method]
    if (!fn) return { ok: false, error: `Método desconocido: ${method}` }
    try {
      return { ok: true, data: await fn(...args) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
