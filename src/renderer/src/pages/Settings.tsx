import { useState } from 'react'
import type { UsageRow, UsageSummary } from '@shared/usage-log'
import type { AiStatus, Settings as S } from '@shared/types'
import { antigravityModel, type AntigravityStatus } from '@shared/antigravity'
import { MAIN_MODELS, MODEL_OPTIONS, OTHER_MODELS } from '@shared/models'
import { accountLabel, MAIN_ACCOUNT, type ClaudeAccount } from '@shared/accounts'
import { call, useAction, useData } from '../api'
import { useUpdateStatus } from '../components/UpdateBanner'
import { DEFAULT_VOICE_SHORTCUT, shortcutFromKey, shortcutSymbols } from '@shared/voice-notes'
import { Button, Card, ErrorNote, Field, Icon, inputBase, inputCls, PageHeader, SectionLabel } from '../components/ui'

export function Settings({ ai, onAi }: { ai: AiStatus | null; onAi: (s: AiStatus) => void }) {
  const { data: s, reload } = useData<S & { shortcut: string | null; voiceShortcut: string | null; voiceShortcutSaved: string }>('settings.get', [], ['settings'])
  const { data: agy, reload: reloadAgy } = useData<AntigravityStatus>('antigravity.status', [], ['settings'])
  const [apiKey, setApiKey] = useState('')

  const update = useAction(async (patch: Partial<S> & { apiKey?: string | null }) => {
    await call('settings.update', patch)
    reload()
  })
  const test = useAction(async () => {
    onAi(await call<AiStatus>('ai.test'))
    reloadAgy()
  })
  const demo = useAction(() => call('demo.load'))
  const upd = useUpdateStatus()
  const checkUpd = useAction(() => call('update.check'))

  if (!s) return null
  return (
    <div className="max-w-2xl">
      <PageHeader title="Ajustes" />

      <SectionLabel>Claude</SectionLabel>
      <Card className="space-y-4 p-4">
        <div className="space-y-2">
          <label className="flex items-start gap-2.5">
            <input type="radio" className="mt-1" checked={s.aiMode === 'claude-code'} onChange={() => update.run({ aiMode: 'claude-code' })} />
            <span>
              <span className="font-medium">Tu cuenta de Claude (a través de Claude Code)</span>
              <span className="block text-[12.5px] text-muted">
                Usa la sesión de Claude Code de este ordenador. Para uso personal. Si no has iniciado sesión, abre una terminal, ejecuta <code>claude</code> y sigue los pasos.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2.5">
            <input type="radio" className="mt-1" checked={s.aiMode === 'api-key'} onChange={() => update.run({ aiMode: 'api-key' })} />
            <span>
              <span className="font-medium">API key de Anthropic</span>
              <span className="block text-[12.5px] text-muted">Necesaria si distribuyes la app a otras personas. Se guarda cifrada en el llavero del sistema.</span>
            </span>
          </label>
        </div>
        {s.aiMode === 'api-key' ? (
          <div className="flex gap-2">
            <input type="password" className={inputCls} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={s.hasApiKey ? 'Guardada. Escribe otra para cambiarla.' : 'sk-ant-…'} />
            <Button
              onClick={async () => {
                await update.run({ apiKey })
                setApiKey('')
              }}
              disabled={!apiKey}
            >
              Guardar
            </Button>
            {s.hasApiKey ? (
              <Button variant="ghost" onClick={() => update.run({ apiKey: null })}>
                Borrar
              </Button>
            ) : null}
          </div>
        ) : null}
        {s.aiMode === 'claude-code' ? <Accounts /> : null}
        <Field label="Modelo para leer y elegir qué hacer" hint="Detecta tareas en tus canales y prepara el plan del día. Basta uno barato.">
          <ModelSelect value={s.quickModel} onChange={(quickModel) => update.run({ quickModel })} antigravity={agy?.models ?? []} />
        </Field>
        {antigravityModel(s.quickModel) ? (
          <p className="-mt-2 text-[12px] text-faint">
            Con Antigravity se ordena tu día y se sacan tareas de tus notas y textos. Lo que se lee de Jira, Slack o el correo lo sigue haciendo Claude, porque esas conexiones son de tu cuenta de Claude. Con una cuenta
            personal, Google puede guardar y revisar lo que se le envía (se puede desactivar en los ajustes de Antigravity).
          </p>
        ) : agy && !agy.installed ? (
          <p className="-mt-2 text-[12px] text-faint">Para usar aquí modelos de Google, instala Antigravity (su programa de terminal, «agy») e inicia sesión en él.</p>
        ) : null}
        {agy?.error ? (
          <p className="-mt-2 text-[12px] text-danger">
            {agy.error}
            {antigravityModel(s.quickModel) ? ' Mientras tanto, lo hace Claude.' : ''}
          </p>
        ) : null}
        <Field label="Modelo para proponer y hacer soluciones" hint="Resuelve tareas y responde en el chat (allí también lo puedes cambiar). Mejor uno potente.">
          <ModelSelect value={s.model} onChange={(model) => update.run({ model })} />
        </Field>
        <div className="flex items-center gap-3">
          <Button busy={test.busy} onClick={() => test.run()}>
            Probar conexión
          </Button>
          {ai ? (
            <span className={`text-[13px] ${ai.ok ? 'text-success' : 'text-danger'}`}>
              <Icon name={ai.ok ? 'check' : 'x'} className="mr-1 inline" />
              {ai.detail}
            </span>
          ) : (
            <span className="text-[13px] text-faint">Sin comprobar</span>
          )}
        </div>
        <label className="flex items-start gap-2.5 border-t border-line pt-3">
          <input type="checkbox" className="mt-1" checked={s.useClaudeCodeConnections} onChange={(e) => update.run({ useClaudeCodeConnections: e.target.checked })} />
          <span>
            <span className="font-medium">Usar también las conexiones de Claude Code</span>
            <span className="block text-[12.5px] text-muted">
              Las herramientas que ya tengas conectadas en Claude Code (Jira, Slack, Notion… con su inicio de sesión) estarán disponibles aquí. También se cargará tu configuración de usuario de Claude Code.
            </span>
          </span>
        </label>
      </Card>

      <SectionLabel>Cuándo se actualiza</SectionLabel>
      <Card className="space-y-3 p-4">
        <Field
          label="Actualizar todo y preparar el día a las"
          hint="Una vez al día: lee Jira, tus calendarios y tus herramientas, y te deja preparado todo lo pendiente. Si a esa hora el Mac estaba apagado o la app cerrada, lo hace en cuanto la abras."
        >
          <select className={`${inputBase} w-64`} value={s.briefHour} onChange={(e) => update.run({ briefHour: Number(e.target.value) })}>
            <option value={-1}>Nunca (solo cuando yo lo pida)</option>
            {Array.from({ length: 13 }, (_, i) => i + 6).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </Field>
      </Card>

      <SectionLabel>Consumo de Claude</SectionLabel>
      <UsageLog />

      <SectionLabel>Actualizaciones</SectionLabel>
      <Card className="space-y-3 p-4 text-[13px]">
        <p>
          Versión instalada: <strong>{upd?.current ?? '…'}</strong>. La app busca versiones nuevas cada pocas horas, las descarga sola y las instala al cerrarla o
          al reiniciar.
        </p>
        <div className="flex items-center gap-3">
          {upd?.state === 'ready' ? (
            <Button onClick={() => void call('update.install')}>Reiniciar y actualizar</Button>
          ) : (
            <Button busy={checkUpd.busy || upd?.state === 'checking' || upd?.state === 'downloading'} disabled={upd?.state === 'dev'} onClick={() => checkUpd.run()}>
              Buscar ahora
            </Button>
          )}
          {upd?.detail ? <span className={upd.state === 'error' ? 'text-danger' : 'text-muted'}>{upd.detail}</span> : null}
        </div>
      </Card>

      <SectionLabel>Notas de voz</SectionLabel>
      <Card className="space-y-3 p-4 text-[13px]">
        <VoiceShortcut current={s.voiceShortcut} saved={s.voiceShortcutSaved} onChange={reload} />
        <p className="text-[12.5px] text-muted">
          Abre una ventanita desde cualquier app para dictar con la tecla de dictado de Claude (o escribir). Enter guarda la nota en Notas → Notas de voz.
          Si tu ratón tiene un botón libre, asígnale esta misma combinación en el programa del ratón.
        </p>
      </Card>

      <SectionLabel>Otros</SectionLabel>
      <Card className="space-y-3 p-4 text-[13px]">
        <p>Captura rápida desde cualquier app: {s.shortcut ? <strong>{s.shortcut}</strong> : <span className="text-danger">no se pudo registrar el atajo</span>}</p>
        <div className="flex items-center gap-3">
          <Button busy={demo.busy} onClick={() => demo.run()}>
            Cargar datos de ejemplo
          </Button>
          <span className="text-faint">Añade una persona ficticia con notas, promesas y agenda para probar la app.</span>
        </div>
      </Card>
      <ErrorNote>{update.error || test.error || demo.error}</ErrorNote>
      <div className="h-10" />
    </div>
  )
}

function ModelSelect({ value, onChange, antigravity = [] }: { value: string; onChange: (v: string) => void; antigravity?: AntigravityStatus['models'] }) {
  const known = [...MODEL_OPTIONS, ...antigravity].some((m) => m.id === value)
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      {MAIN_MODELS.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
      <optgroup label="Otros modelos">
        {OTHER_MODELS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </optgroup>
      {antigravity.length ? (
        <optgroup label="Antigravity (Google)">
          {antigravity.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
      ) : null}
      {known ? null : <option value={value}>{antigravityModel(value) ?? value}</option>}
    </select>
  )
}

type AccountRow = ClaudeAccount & { inUse: boolean; restUntil: string | null }

const timeLabel = (iso: string) => new Date(iso).toLocaleString('es-ES', { weekday: 'long', hour: '2-digit', minute: '2-digit' })

/** Varias cuentas de Claude: se usan en orden y, si una se queda sin uso, sigue la siguiente. */
function Accounts() {
  const { data, reload } = useData<{ accounts: AccountRow[] }>('accounts.list', [], ['settings'])
  const add = useAction(async () => {
    await call('accounts.add')
    reload()
  })
  const remove = useAction(async (id: string) => {
    await call('accounts.remove', id)
    reload()
  })
  const accounts = data?.accounts ?? []
  return (
    <div className="space-y-2 border-t border-line pt-3">
      <div>
        <div className="font-medium">Cuentas de Claude</div>
        <div className="text-[12.5px] text-muted">
          Se usan en este orden. Si una llega a su límite de uso, la app sigue sola con la siguiente y vuelve a la primera cuando se recupera. Para que lea Jira, Slack o el correo con
          otra cuenta, esa cuenta también tiene que tener esas conexiones en claude.ai.
        </div>
      </div>
      <ul className="space-y-1.5">
        {accounts.map((a, i) => (
          <li key={a.id} className="flex items-center gap-2 text-[13px]">
            <span className="w-4 text-faint tabular-nums">{i + 1}.</span>
            <span className="flex-1 truncate">
              {accountLabel(a, i)}
              {a.id === MAIN_ACCOUNT ? <span className="text-faint"> · la de este Mac</span> : null}
            </span>
            {a.restUntil ? (
              <span className="text-[12px] text-warning">Sin uso hasta el {timeLabel(a.restUntil)}</span>
            ) : a.inUse && accounts.length > 1 ? (
              <span className="text-[12px] text-success">En uso</span>
            ) : null}
            {a.id !== MAIN_ACCOUNT ? (
              <Button size="sm" variant="ghost" disabled={remove.busy} onClick={() => remove.run(a.id)}>
                Quitar
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <Button busy={add.busy} onClick={() => add.run()}>
          Añadir otra cuenta
        </Button>
        {add.busy ? <span className="text-[12.5px] text-muted">Inicia sesión con la otra cuenta en el navegador que se ha abierto…</span> : null}
      </div>
      <ErrorNote>{add.error ?? remove.error}</ErrorNote>
    </div>
  )
}

const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} M` : n >= 1000 ? `${Math.round(n / 1000)} mil` : String(n))
const fmtCost = (n: number) => `${n.toFixed(2)} $`

function UsageTable({ title, rows, total }: { title: string; rows: UsageRow[]; total: UsageRow }) {
  return (
    <div>
      <div className="mb-1 font-medium">{title}</div>
      {rows.length ? (
        <table className="w-full text-[12.5px]">
          <thead className="text-faint">
            <tr>
              <th className="py-1 text-left font-normal">Para qué</th>
              <th className="py-1 text-right font-normal">Veces</th>
              <th className="py-1 text-right font-normal">Tokens</th>
              <th className="py-1 text-right font-normal">Coste aprox.</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {[...rows, total].map((r) => (
              <tr key={r.task} className={r === total ? 'border-t border-line font-medium' : ''}>
                <td className="py-1">{r.task}</td>
                <td className="py-1 text-right">{r.times}</td>
                <td className="py-1 text-right">{fmtTokens(r.tokens)}</td>
                <td className="py-1 text-right">{fmtCost(r.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[12.5px] text-faint">Todavía nada.</p>
      )}
    </div>
  )
}

/** Qué ha gastado Claude, por tarea: hoy y los últimos 7 días. */
function UsageLog() {
  const { data: u, reload } = useData<UsageSummary>('ai.usageLog', [], ['brief', 'runs', 'items', 'jira'])
  return (
    <Card className="space-y-4 p-4 text-[13px]">
      <p className="text-[12.5px] text-muted">
        Cada vez que la app usa Claude se apunta aquí. El coste es lo que costaría con API key: con tu cuenta de Claude no pagas eso, pero sirve para comparar qué gasta más.
      </p>
      {u ? (
        <>
          <UsageTable title="Hoy" rows={u.today} total={u.todayTotal} />
          <UsageTable title="Últimos 7 días" rows={u.week} total={u.weekTotal} />
        </>
      ) : null}
      <Button variant="ghost" onClick={() => reload()}>
        Actualizar
      </Button>
    </Card>
  )
}

/** «Atajo de notas de voz»: se hace clic, se pulsa la combinación y queda guardada al momento. */
function VoiceShortcut({ current, saved, onChange }: { current: string | null; saved: string; onChange: () => void }) {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set = async (acc: string) => {
    const r = await call<{ ok: boolean; error?: string }>('voice.shortcut.set', acc)
    setError(r.ok ? null : (r.error ?? 'No se ha podido cambiar el atajo.'))
    onChange()
  }
  const record = (on: boolean) => {
    setRecording(on)
    void call('voice.shortcut.pause', on)
  }

  const label = recording
    ? 'Pulsa la combinación…'
    : current
      ? shortcutSymbols(current)
      : saved
        ? 'No funciona: elige otro'
        : 'Desactivado'

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Atajo de notas de voz</span>
        <button
          className={`min-w-40 rounded-lg border px-3 py-1.5 text-center font-mono text-[13px] outline-none ${
            recording ? 'border-clay bg-clay/10 text-ink' : 'border-line-strong bg-raised hover:bg-hover'
          } ${!current && !recording ? 'text-faint' : ''}`}
          title="Haz clic y pulsa la combinación que quieras"
          onClick={() => record(!recording)}
          onBlur={() => recording && record(false)}
          onKeyDown={(e) => {
            if (!recording) return
            e.preventDefault()
            if (e.key === 'Escape') return record(false)
            const acc = shortcutFromKey(e)
            if (!acc) {
              if (!['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) setError('Usa al menos Ctrl, Opción o Cmd junto con una tecla.')
              return
            }
            record(false)
            void set(acc)
          }}
        >
          {label}
        </button>
        {current !== DEFAULT_VOICE_SHORTCUT ? (
          <Button size="sm" variant="ghost" onClick={() => void set(DEFAULT_VOICE_SHORTCUT)}>
            Volver a {shortcutSymbols(DEFAULT_VOICE_SHORTCUT)}
          </Button>
        ) : null}
        {current ? (
          <Button size="sm" variant="ghost" onClick={() => void set('')}>
            Desactivar
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-[12.5px] text-danger">{error}</p> : null}
    </div>
  )
}
