import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type {
  ActionRun,
  Brief,
  CalendarEvent,
  Item,
  ItemKind,
  ItemStatus,
  McpServer,
  Note,
  RunLogEntry,
  Source,
  SourceType
} from '@shared/types'
import { addDays, defaultDueDate, toDay } from '@shared/dates'
import { textForAi } from '@shared/mentions'
import { toolFromRef } from '@shared/dedupe'
import { cleanNoteText, type ItemNote } from '@shared/item-notes'
import { textToDoc } from '@shared/plain-doc'
import type { VoiceOrigin } from '@shared/voice-notes'
import { decrypt, encrypt } from './secrets'
import type { UsageEntry } from '@shared/usage-log'

let db: Database.Database

const SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', content_json TEXT NOT NULL DEFAULT '',
  plain TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, extracted_at TEXT
);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(note_id UNINDEXED, title, plain, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, due_date TEXT,
  prep_days INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
  source_type TEXT NOT NULL, source_ref TEXT, source_snippet TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, done_at TEXT
);
CREATE INDEX IF NOT EXISTS items_status ON items(status);
CREATE TABLE IF NOT EXISTS workflow_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, markdown TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, config_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, last_sync TEXT, last_error TEXT
);
CREATE TABLE IF NOT EXISTS mcp_servers (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0, location TEXT, attendees_json TEXT NOT NULL DEFAULT '[]', description TEXT
);
CREATE INDEX IF NOT EXISTS events_start ON events(start);
CREATE TABLE IF NOT EXISTS briefs (date TEXT PRIMARY KEY, json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS action_runs (
  id TEXT PRIMARY KEY, item_id TEXT, goal TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
  log_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS item_notes (id TEXT PRIMARY KEY, item_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS item_notes_item ON item_notes(item_id, created_at);
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, task TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
  input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage(at);
`

export function openDb(file: string): void {
  db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(SCHEMA)
  // Notas dentro de notas: columna añadida después; se crea si falta.
  const noteCols = db.prepare('PRAGMA table_info(notes)').all() as { name: string }[]
  // Notas de voz: antes de añadir la marca, una copia de seguridad de todo, por si acaso.
  if (!noteCols.some((c) => c.name === 'kind')) {
    backupOnce(file, 'antes-notas-de-voz')
    db.exec("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'normal'")
    db.exec('ALTER TABLE notes ADD COLUMN origin TEXT')
  }
  if (!noteCols.some((c) => c.name === 'parent_id')) db.exec('ALTER TABLE notes ADD COLUMN parent_id TEXT')
  // Notas que la IA no puede leer; las de antes siguen siendo legibles.
  if (!noteCols.some((c) => c.name === 'ai_readable')) db.exec('ALTER TABLE notes ADD COLUMN ai_readable INTEGER NOT NULL DEFAULT 1')
  // Notas fijadas arriba y orden puesto a mano al arrastrar.
  if (!noteCols.some((c) => c.name === 'pinned')) db.exec('ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0')
  if (!noteCols.some((c) => c.name === 'position')) db.exec('ALTER TABLE notes ADD COLUMN position REAL')
  // Nombre de la herramienta de donde sale una tarea (Slack, Gmail…): añadido después.
  const itemCols = db.prepare('PRAGMA table_info(items)').all() as { name: string }[]
  if (!itemCols.some((c) => c.name === 'source_tool')) db.exec('ALTER TABLE items ADD COLUMN source_tool TEXT')
  if (!itemCols.some((c) => c.name === 'context')) db.exec('ALTER TABLE items ADD COLUMN context TEXT')
  if (!itemCols.some((c) => c.name === 'dismiss_reason')) db.exec('ALTER TABLE items ADD COLUMN dismiss_reason TEXT')
  if (!itemCols.some((c) => c.name === 'tag')) db.exec('ALTER TABLE items ADD COLUMN tag TEXT')
  if (!itemCols.some((c) => c.name === 'target_key')) db.exec('ALTER TABLE items ADD COLUMN target_key TEXT')
  // Tareas sacadas de una nota que aún no has aceptado o rechazado; las de antes se dan por aceptadas.
  if (!itemCols.some((c) => c.name === 'needs_review')) db.exec('ALTER TABLE items ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0')
  // Ya no se guardan la persona ni el área de las tareas.
  if (itemCols.some((c) => c.name === 'person')) db.exec('ALTER TABLE items DROP COLUMN person')
  if (itemCols.some((c) => c.name === 'area_id')) db.exec('ALTER TABLE items DROP COLUMN area_id')
  db.exec('DROP TABLE IF EXISTS areas')
  // Ya no hay buzón: lo detectado que esperaba aprobación pasa a tu lista.
  db.prepare("UPDATE items SET status = 'active' WHERE status = 'proposed'").run()
  // Tareas de herramientas que no guardaron de cuál salen: se deduce del enlace.
  const noTool = db.prepare("SELECT id, source_ref FROM items WHERE source_type = 'mcp' AND source_tool IS NULL").all() as { id: string; source_ref: string | null }[]
  for (const r of noTool) {
    const tool = toolFromRef(r.source_ref)
    if (tool) db.prepare('UPDATE items SET source_tool = ? WHERE id = ?').run(tool, r.id)
  }
  // Una sola vez: lo pendiente que no tenía fecha pasa a tenerla mañana.
  if (!getSetting('migr.undatedTomorrow')) {
    db.prepare(
      "UPDATE items SET due_date = ?, updated_at = ? WHERE due_date IS NULL AND kind != 'decision' AND status IN ('proposed', 'active')"
    ).run(addDays(toDay(new Date()), 1), now())
    setSetting('migr.undatedTomorrow', '1')
  }
  closeStaleRuns()
}

const now = () => new Date().toISOString()

/** Copia completa de la base de datos al lado de la original (`cerebro.<motivo>.db`), si aún no existe. */
function backupOnce(file: string, reason: string): void {
  const hasData = (db.prepare('SELECT COUNT(*) AS n FROM notes').get() as { n: number }).n > 0
  if (!hasData || file === ':memory:') return
  const target = file.replace(/\.db$/, '') + `.${reason}.db`
  if (existsSync(target)) return
  db.prepare('VACUUM INTO ?').run(target)
}

// ---------- consumo de Claude ----------
export function addUsage(e: UsageEntry): void {
  db.prepare('INSERT INTO ai_usage(at, task, model, input, output, cache_read, cache_write, cost) VALUES(?, ?, ?, ?, ?, ?, ?, ?)').run(
    e.at, e.task, e.model, e.input, e.output, e.cacheRead, e.cacheWrite, e.cost
  )
  // Se guardan los últimos 90 días.
  db.prepare('DELETE FROM ai_usage WHERE at < ?').run(new Date(Date.now() - 90 * 24 * 60 * 60_000).toISOString())
}
export function listUsage(sinceIso: string): UsageEntry[] {
  type Row = { at: string; task: string; model: string; input: number; output: number; cache_read: number; cache_write: number; cost: number }
  return (db.prepare('SELECT * FROM ai_usage WHERE at >= ? ORDER BY at').all(sinceIso) as Row[]).map((r) => ({
    at: r.at, task: r.task, model: r.model, input: r.input, output: r.output, cacheRead: r.cache_read, cacheWrite: r.cache_write, cost: r.cost
  }))
}

// ---------- settings ----------
export function getSetting(key: string): string | null {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return r?.value ?? null
}
export function setSetting(key: string, value: string | null): void {
  if (value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  else db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

// ---------- notes ----------
type NoteRow = { id: string; parent_id: string | null; title: string; content_json: string; plain: string; created_at: string; updated_at: string; ai_readable: number; pinned?: number; position?: number | null; kind?: string; origin?: string | null }
const toNote = (r: NoteRow): Note => ({
  parentId: r.parent_id ?? null,
  aiReadable: !!r.ai_readable,
  pinned: !!r.pinned,
  position: r.position ?? null,
  kind: r.kind === 'voz' ? 'voz' : 'normal',
  origin: (r.origin as Note['origin']) ?? null,
  id: r.id, title: r.title, contentJson: r.content_json, plain: r.plain, createdAt: r.created_at, updatedAt: r.updated_at
})

export function listNotes(): Note[] {
  return (db.prepare('SELECT * FROM notes ORDER BY updated_at DESC').all() as NoteRow[]).map(toNote)
}
export function getNote(id: string): Note | null {
  const r = db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as NoteRow | undefined
  return r ? toNote(r) : null
}
export function createNote(title = '', parentId: string | null = null): Note {
  const id = randomUUID()
  const t = now()
  const parent = parentId && getNote(parentId) ? parentId : null
  db.prepare('INSERT INTO notes(id, parent_id, title, content_json, plain, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)').run(id, parent, title, '', '', t, t)
  db.prepare('INSERT INTO notes_fts(note_id, title, plain) VALUES(?, ?, ?)').run(id, title, '')
  return getNote(id)!
}
export function saveNote(id: string, title: string, contentJson: string, plain: string): Note {
  db.prepare('UPDATE notes SET title = ?, content_json = ?, plain = ?, updated_at = ? WHERE id = ?').run(title, contentJson, plain, now(), id)
  db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(id)
  db.prepare('INSERT INTO notes_fts(note_id, title, plain) VALUES(?, ?, ?)').run(id, title, plain)
  return getNote(id)!
}
/** Notas de voz, las más recientes primero. */
export function listVoiceNotes(): Note[] {
  return (db.prepare("SELECT * FROM notes WHERE kind = 'voz' ORDER BY created_at DESC").all() as NoteRow[]).map(toNote)
}
/** Guarda una nota de voz nueva. El título se pone solo, con la fecha. */
export function createVoiceNote(text: string, title: string, aiReadable: boolean, origin: VoiceOrigin = 'escritorio', at = now()): Note {
  const id = randomUUID()
  const t = at
  db.transaction(() => {
    db.prepare(
      "INSERT INTO notes(id, parent_id, title, content_json, plain, created_at, updated_at, ai_readable, kind, origin) VALUES(?, NULL, ?, ?, ?, ?, ?, ?, 'voz', ?)"
    ).run(id, title, textToDoc(text), text, t, t, aiReadable ? 1 : 0, origin)
    db.prepare('INSERT INTO notes_fts(note_id, title, plain) VALUES(?, ?, ?)').run(id, title, text)
  })()
  return getNote(id)!
}
/** Cambia el texto de una nota de voz. No toca la fecha de creación ni el título. */
export function updateVoiceNote(id: string, text: string): Note | null {
  const n = getNote(id)
  if (!n || n.kind !== 'voz') return null
  return saveNote(id, n.title, textToDoc(text), text)
}

/** Ids de todas las notas que cuelgan de esta (hijas, nietas…), sin incluirla. */
export function noteDescendants(id: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE sub(id) AS (SELECT id FROM notes WHERE parent_id = ? UNION SELECT n.id FROM notes n JOIN sub ON n.parent_id = sub.id)
       SELECT id FROM sub`
    )
    .all(id) as { id: string }[]
  return rows.map((r) => r.id)
}
/** Borra la nota y todas las que tiene dentro. */
export function deleteNote(id: string): void {
  const ids = [id, ...noteDescendants(id)]
  const del = db.transaction(() => {
    for (const n of ids) {
      db.prepare('DELETE FROM notes WHERE id = ?').run(n)
      db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(n)
    }
  })
  del()
}
/** Mete la nota dentro de otra (o la saca al nivel principal con null). No deja meter una nota dentro de sí misma ni de sus hijas. */
export function moveNote(id: string, parentId: string | null): boolean {
  if (parentId === id) return false
  if (parentId && (!getNote(parentId) || noteDescendants(id).includes(parentId))) return false
  db.prepare('UPDATE notes SET parent_id = ? WHERE id = ?').run(parentId, id)
  return true
}
/** Fija la nota arriba de la lista (o la suelta). No cuenta como editarla. */
export function setNotePinned(id: string, on: boolean): void {
  db.prepare('UPDATE notes SET pinned = ? WHERE id = ?').run(on ? 1 : 0, id)
}
/** Guarda el orden a mano de un nivel: las notas quedan en ese orden, todas en la nota `parentId` (null = principal). */
export function reorderNotes(ids: string[], parentId: string | null): boolean {
  const moved = ids.filter((id) => getNote(id)?.parentId !== parentId)
  for (const id of moved) if (!moveNote(id, parentId)) return false
  const set = db.prepare('UPDATE notes SET position = ? WHERE id = ?')
  db.transaction(() => ids.forEach((id, i) => set.run(i, id)))()
  return true
}
/** Deja o no que la IA lea la nota. No cuenta como editarla. */
export function setNoteAiReadable(id: string, on: boolean): void {
  db.prepare('UPDATE notes SET ai_readable = ? WHERE id = ?').run(on ? 1 : 0, id)
}
export function markNoteExtracted(id: string): void {
  db.prepare('UPDATE notes SET extracted_at = ? WHERE id = ?').run(now(), id)
}
/** Con forAi, las notas privadas no salen: úsalo siempre que el resultado vaya a la IA. */
export function searchNotes(q: string, limit = 8, forAi = false): { id: string; title: string; snippet: string }[] {
  const terms = q
    .split(/\s+/)
    .map((w) => w.replace(/["*^():]/g, ''))
    .filter((w) => w.length > 1)
  if (!terms.length) return []
  const match = terms.map((w) => `"${w}"*`).join(' OR ')
  const hits = db
    .prepare(
      `SELECT note_id AS id, title, snippet(notes_fts, 2, '«', '»', '…', 24) AS snippet
       FROM notes_fts WHERE notes_fts MATCH ?${forAi ? ' AND note_id IN (SELECT id FROM notes WHERE ai_readable = 1)' : ''} ORDER BY rank LIMIT ?`
    )
    .all(match, limit) as { id: string; title: string; snippet: string }[]
  if (!forAi) return hits
  // Si la nota menciona una privada, el fragmento podría llevar su título: se da el principio de la nota sin él.
  return hits.map((h) => {
    const n = getNote(h.id)
    const text = n ? textForAi(n, getNote) : ''
    return n && text !== n.plain ? { ...h, snippet: text.slice(0, 200) } : h
  })
}

// ---------- items ----------
type ItemRow = {
  id: string; kind: ItemKind; title: string; due_date: string | null; prep_days: number
  status: ItemStatus; source_type: SourceType; source_ref: string | null
  source_snippet: string | null; source_tool: string | null; context: string | null; dismiss_reason: string | null; tag: string | null; needs_review?: number; target_key: string | null; created_at: string; updated_at: string; done_at: string | null
}
const toItem = (r: ItemRow): Item => ({
  id: r.id, kind: r.kind, title: r.title, dueDate: r.due_date, prepDays: r.prep_days,
  status: r.status, sourceType: r.source_type, sourceRef: r.source_ref,
  sourceSnippet: r.source_snippet, sourceTool: r.source_tool ?? null,
  context: r.context ?? null, dismissReason: r.dismiss_reason ?? null, tag: r.tag === 'producto' || r.tag === 'jc' ? r.tag : null, targetKey: r.target_key ?? null, needsReview: !!r.needs_review, createdAt: r.created_at, updatedAt: r.updated_at, doneAt: r.done_at
})

export function listItems(filter: { status?: ItemStatus[]; kind?: ItemKind[] } = {}): Item[] {
  const where: string[] = []
  const args: string[] = []
  if (filter.status?.length) {
    where.push(`status IN (${filter.status.map(() => '?').join(',')})`)
    args.push(...filter.status)
  }
  if (filter.kind?.length) {
    where.push(`kind IN (${filter.kind.map(() => '?').join(',')})`)
    args.push(...filter.kind)
  }
  const sql = `SELECT * FROM items ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date, created_at DESC`
  return (db.prepare(sql).all(...args) as ItemRow[]).map(toItem)
}
export function getItem(id: string): Item | null {
  const r = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as ItemRow | undefined
  return r ? toItem(r) : null
}
export type NewItem = Pick<Item, 'kind' | 'title'> & Partial<Omit<Item, 'id' | 'createdAt' | 'updatedAt'>>
export function createItem(p: NewItem): Item {
  const id = randomUUID()
  const t = now()
  db.prepare(
    `INSERT INTO items(id, kind, title, due_date, prep_days, status, source_type, source_ref, source_snippet, source_tool, context, tag, target_key, needs_review, created_at, updated_at, done_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, p.kind, p.title.trim(), defaultDueDate(p.kind, p.dueDate, toDay(new Date())), p.prepDays ?? 0,
    p.status ?? 'active', p.sourceType ?? 'manual', p.sourceRef ?? null, p.sourceSnippet ?? null, p.sourceTool ?? null,
    p.context?.trim() || null, p.tag ?? null, p.targetKey ?? null, p.needsReview ? 1 : 0, t, t, null
  )
  return getItem(id)!
}
export function updateItem(id: string, patch: Partial<Omit<Item, 'id' | 'createdAt'>>): Item | null {
  const cur = getItem(id)
  if (!cur) return null
  const next = { ...cur, ...patch, updatedAt: now() }
  if (patch.status === 'done' && cur.status !== 'done') next.doneAt = now()
  if (patch.status && patch.status !== 'done') next.doneAt = null
  // El motivo de descarte solo tiene sentido mientras siga descartado.
  if (patch.status && patch.status !== 'dismissed') next.dismissReason = null
  db.prepare(
    `UPDATE items SET kind=?, title=?, due_date=?, prep_days=?, status=?, source_type=?, source_ref=?, source_snippet=?, context=?, dismiss_reason=?, tag=?, target_key=?, needs_review=?, updated_at=?, done_at=? WHERE id=?`
  ).run(
    next.kind, next.title, next.dueDate, next.prepDays, next.status, next.sourceType,
    next.sourceRef, next.sourceSnippet, next.context?.trim() || null, next.dismissReason?.trim() || null, next.tag ?? null, next.targetKey ?? null, next.needsReview ? 1 : 0, next.updatedAt, next.doneAt, id
  )
  return getItem(id)
}
/** Solo para los datos de ejemplo: fecha en que se apuntó la tarea. */
export function setItemCreatedAt(id: string, iso: string): void {
  db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(iso, id)
}
export function deleteItem(id: string): void {
  db.prepare('DELETE FROM items WHERE id = ?').run(id)
  db.prepare('DELETE FROM item_notes WHERE item_id = ?').run(id)
}

// ---------- notas de una tarea ----------
type ItemNoteRow = { id: string; item_id: string; text: string; created_at: string }
const toItemNote = (r: ItemNoteRow): ItemNote => ({ id: r.id, itemId: r.item_id, text: r.text, createdAt: r.created_at })
export function listItemNotes(itemId: string): ItemNote[] {
  return (db.prepare('SELECT * FROM item_notes WHERE item_id = ? ORDER BY created_at').all(itemId) as ItemNoteRow[]).map(toItemNote)
}
export function addItemNote(itemId: string, text: string): ItemNote | null {
  const clean = cleanNoteText(text)
  if (!clean || !getItem(itemId)) return null
  const id = randomUUID()
  db.prepare('INSERT INTO item_notes(id, item_id, text, created_at) VALUES(?, ?, ?, ?)').run(id, itemId, clean, now())
  db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(now(), itemId)
  return toItemNote(db.prepare('SELECT * FROM item_notes WHERE id = ?').get(id) as ItemNoteRow)
}
export function deleteItemNote(id: string): void {
  db.prepare('DELETE FROM item_notes WHERE id = ?').run(id)
}
/** Evita duplicar propuestas cuando se vuelve a analizar la misma nota. */
export function countProposed(): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM items WHERE status = 'proposed'").get() as { n: number }).n
}

// ---------- workflow ----------
export function getWorkflow(): { markdown: string; version: number; updatedAt: string | null } {
  const r = db.prepare('SELECT id, markdown, created_at FROM workflow_versions ORDER BY id DESC LIMIT 1').get() as
    | { id: number; markdown: string; created_at: string }
    | undefined
  return r ? { markdown: r.markdown, version: r.id, updatedAt: r.created_at } : { markdown: '', version: 0, updatedAt: null }
}
export function saveWorkflow(markdown: string): { version: number } {
  if (getWorkflow().markdown === markdown) return { version: getWorkflow().version }
  const r = db.prepare('INSERT INTO workflow_versions(markdown, created_at) VALUES(?, ?)').run(markdown, now())
  return { version: Number(r.lastInsertRowid) }
}
export function listWorkflowVersions(): { version: number; createdAt: string; preview: string }[] {
  return (db.prepare('SELECT id, created_at, substr(markdown, 1, 120) AS p FROM workflow_versions ORDER BY id DESC LIMIT 50').all() as {
    id: number; created_at: string; p: string
  }[]).map((r) => ({ version: r.id, createdAt: r.created_at, preview: r.p }))
}
export function getWorkflowVersion(version: number): string | null {
  const r = db.prepare('SELECT markdown FROM workflow_versions WHERE id = ?').get(version) as { markdown: string } | undefined
  return r?.markdown ?? null
}

// ---------- sources ----------
type SourceRow = { id: string; kind: 'ics' | 'mcp'; name: string; config_json: string; enabled: number; last_sync: string | null; last_error: string | null }
const toSource = (r: SourceRow): Source => ({
  id: r.id, kind: r.kind, name: r.name, config: JSON.parse(r.config_json), enabled: !!r.enabled, lastSync: r.last_sync, lastError: r.last_error
})
export function listSources(): Source[] {
  return (db.prepare('SELECT * FROM sources ORDER BY name').all() as SourceRow[]).map(toSource)
}
export function upsertSource(s: Omit<Source, 'id' | 'lastSync' | 'lastError'> & { id?: string }): Source {
  const id = s.id ?? randomUUID()
  db.prepare(
    `INSERT INTO sources(id, kind, name, config_json, enabled) VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, name = excluded.name, config_json = excluded.config_json, enabled = excluded.enabled`
  ).run(id, s.kind, s.name, JSON.stringify(s.config), s.enabled ? 1 : 0)
  return listSources().find((x) => x.id === id)!
}
export function markSourceSynced(id: string, error: string | null): void {
  db.prepare('UPDATE sources SET last_sync = ?, last_error = ? WHERE id = ?').run(now(), error, id)
}
export function deleteSource(id: string): void {
  db.prepare('DELETE FROM sources WHERE id = ?').run(id)
  db.prepare('DELETE FROM events WHERE source_id = ?').run(id)
}

// ---------- MCP servers ----------
type McpRow = { id: string; name: string; config_json: string; enabled: number }
export function listMcpServers(): McpServer[] {
  return (db.prepare('SELECT * FROM mcp_servers ORDER BY name').all() as McpRow[]).map((r) => ({
    id: r.id, name: r.name, config: JSON.parse(decrypt(r.config_json)), enabled: !!r.enabled
  }))
}
export function upsertMcpServer(s: Omit<McpServer, 'id'> & { id?: string }): McpServer {
  const id = s.id ?? randomUUID()
  db.prepare(
    `INSERT INTO mcp_servers(id, name, config_json, enabled) VALUES(?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, config_json = excluded.config_json, enabled = excluded.enabled`
  ).run(id, s.name, encrypt(JSON.stringify(s.config)), s.enabled ? 1 : 0)
  return listMcpServers().find((x) => x.id === id)!
}
export function deleteMcpServer(id: string): void {
  db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id)
}

// ---------- events ----------
type EventRow = { id: string; source_id: string; title: string; start: string; end: string; all_day: number; location: string | null; attendees_json: string; description: string | null }
const toEvent = (r: EventRow): CalendarEvent => ({
  id: r.id, sourceId: r.source_id, title: r.title, start: r.start, end: r.end, allDay: !!r.all_day,
  location: r.location, attendees: JSON.parse(r.attendees_json), description: r.description
})
export function replaceEvents(sourceId: string, events: CalendarEvent[]): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM events WHERE source_id = ?').run(sourceId)
    const ins = db.prepare(
      'INSERT OR REPLACE INTO events(id, source_id, title, start, end, all_day, location, attendees_json, description) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    for (const e of events) ins.run(e.id, sourceId, e.title, e.start, e.end, e.allDay ? 1 : 0, e.location, JSON.stringify(e.attendees), e.description)
  })
  tx()
}
export function listEvents(fromIso: string, toIso: string): CalendarEvent[] {
  return (db.prepare('SELECT * FROM events WHERE start < ? AND end > ? ORDER BY start').all(toIso, fromIso) as EventRow[]).map(toEvent)
}

// ---------- briefs ----------
export function getBrief(date: string): Brief | null {
  const r = db.prepare('SELECT json FROM briefs WHERE date = ?').get(date) as { json: string } | undefined
  return r ? (JSON.parse(r.json) as Brief) : null
}
export function saveBrief(b: Brief): void {
  db.prepare('INSERT INTO briefs(date, json, created_at) VALUES(?, ?, ?) ON CONFLICT(date) DO UPDATE SET json = excluded.json, created_at = excluded.created_at').run(
    b.date, JSON.stringify(b), now()
  )
}

// ---------- action runs ----------
type RunRow = { id: string; item_id: string | null; goal: string; mode: 'normal' | 'drafts'; status: ActionRun['status']; log_json: string; created_at: string }
const toRun = (r: RunRow): ActionRun => ({
  id: r.id, itemId: r.item_id, goal: r.goal, mode: r.mode, status: r.status, log: JSON.parse(r.log_json), createdAt: r.created_at
})
export function createRun(itemId: string | null, goal: string, mode: 'normal' | 'drafts', status: ActionRun['status'] = 'running'): ActionRun {
  const id = randomUUID()
  db.prepare('INSERT INTO action_runs(id, item_id, goal, mode, status, log_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)').run(
    id, itemId, goal, mode, status, '[]', now()
  )
  return getRun(id)!
}
/** Actualiza un encargo que solo tenía plan: nuevo objetivo, modo y estado (al rehacer el plan o lanzarlo). */
export function updatePlannedRun(id: string, goal: string, mode: 'normal' | 'drafts', status: ActionRun['status']): boolean {
  return db.prepare("UPDATE action_runs SET goal = ?, mode = ?, status = ? WHERE id = ? AND status = 'planned'").run(goal, mode, status, id).changes > 0
}
export function getRun(id: string): ActionRun | null {
  const r = db.prepare('SELECT * FROM action_runs WHERE id = ?').get(id) as RunRow | undefined
  return r ? toRun(r) : null
}
export function appendRunLog(id: string, entry: RunLogEntry): void {
  const run = getRun(id)
  if (!run) return
  run.log.push(entry)
  db.prepare('UPDATE action_runs SET log_json = ? WHERE id = ?').run(JSON.stringify(run.log), id)
}
export function setRunStatus(id: string, status: ActionRun['status']): void {
  db.prepare('UPDATE action_runs SET status = ? WHERE id = ?').run(status, id)
}
/** Si la app se cerró con Claude trabajando, ese encargo no terminó: se marca como detenido. */
export function closeStaleRuns(): void {
  db.prepare("UPDATE action_runs SET status = 'cancelled' WHERE status = 'running'").run()
}
export function listRuns(limit = 30): ActionRun[] {
  return (db.prepare('SELECT * FROM action_runs ORDER BY created_at DESC LIMIT ?').all(limit) as RunRow[]).map(toRun)
}

export function isEmpty(): boolean {
  const n = (db.prepare('SELECT (SELECT COUNT(*) FROM notes) + (SELECT COUNT(*) FROM items) + (SELECT COUNT(*) FROM workflow_versions) AS n').get() as { n: number }).n
  return n === 0
}
