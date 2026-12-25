import { useEffect, useRef, useState } from 'react'
import { bridge, call, useEvent } from './api'
import { Icon, Spinner } from './components/ui'
import { enterSaves, type VoiceDraft } from '@shared/voice-notes'

/**
 * Ventanita de notas de voz. Se dicta con Quick write (o se escribe a mano).
 *
 * El campo no lo controla React a propósito: el dictado puede meter el texto sin los avisos normales del
 * teclado, y React lo borraría al volver a pintar. Por eso el texto se lee siempre del propio campo, y se
 * mira cada medio segundo por si ha cambiado sin avisar.
 */
export function VoiceCapture() {
  const ref = useRef<HTMLTextAreaElement>(null)
  const lastChange = useRef(0)
  const lastSeen = useRef('')
  const privadaRef = useRef(false)
  const [privada, setPrivadaState] = useState(false)
  const [hasText, setHasText] = useState(false)
  // Lo que había de antes (borrador recuperado o cerrado con Esc): se ofrece descartarlo.
  const [recovered, setRecovered] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const text = () => ref.current?.value ?? ''

  const saveDraft = () => void call('voice.draft.set', text(), privadaRef.current).catch(() => undefined)

  const setPrivada = (on: boolean) => {
    privadaRef.current = on
    setPrivadaState(on)
    saveDraft()
  }

  /** El texto ha cambiado (con aviso o sin él): se apunta cuándo y se guarda el borrador. */
  const changed = () => {
    const t = text()
    if (t === lastSeen.current) return
    lastSeen.current = t
    lastChange.current = Date.now()
    setHasText(!!t.trim())
    if (!t.trim()) setRecovered(false)
    setError(null)
    saveDraft()
  }

  const setText = (t: string) => {
    if (ref.current) ref.current.value = t
    lastSeen.current = t
    setHasText(!!t.trim())
  }

  const focusEnd = () => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }

  /** Al abrirse: si el campo está vacío y quedó un borrador (por un cierre o un fallo), vuelve. */
  const opened = async () => {
    setError(null)
    if (!text().trim()) {
      const d = await call<VoiceDraft | null>('voice.draft.get').catch(() => null)
      if (d && !text().trim()) {
        setText(d.text)
        privadaRef.current = d.privada
        setPrivadaState(d.privada)
      }
    }
    setRecovered(!!text().trim())
    focusEnd()
  }

  const close = () => {
    changed()
    bridge.closeVoice()
  }

  const save = async () => {
    changed()
    const t = text()
    if (!t.trim() || busy) return
    setBusy(true)
    try {
      await call('voice.save', t, privadaRef.current)
      setText('')
      setRecovered(false)
      privadaRef.current = false
      setPrivadaState(false)
      bridge.closeVoice()
    } catch (e) {
      // La ventana sigue abierta con el texto; el borrador también sigue guardado.
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const discard = () => {
    setText('')
    setRecovered(false)
    privadaRef.current = false
    setPrivadaState(false)
    void call('voice.draft.clear')
    focusEnd()
  }

  useEffect(() => {
    void opened()
    // Vigilante: el dictado puede meter texto sin avisar.
    const t = setInterval(changed, 500)
    const onFocus = () => focusEnd()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', onFocus)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEvent('voice-shown', () => void opened())
  // Atajo otra vez: con texto, guarda; vacío, no cierra (el dictado puede estar aún en camino).
  useEvent('voice-shortcut', () => {
    changed()
    if (text().trim()) void save()
    else focusEnd()
  })

  return (
    <div className="flex h-screen flex-col bg-raised p-4 text-ink">
      <div className="mb-2 flex items-center gap-2 text-[12px] text-muted [-webkit-app-region:drag]">
        <Icon name="mic" className="h-3.5 w-3.5 text-clay" /> Nota de voz
        <span className="ml-auto text-faint">Enter guarda · ⇧ Enter, otra línea · Esc cierra</span>
      </div>
      <textarea
        ref={ref}
        autoFocus
        defaultValue=""
        disabled={busy}
        onInput={changed}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            changed()
            if (enterSaves(text(), lastChange.current, Date.now())) void save()
            // Si el texto acaba de entrar, ese Enter es del dictado: un salto de línea, no guardar.
            else if (text().trim()) document.execCommand('insertText', false, '\n')
          }
        }}
        placeholder="Mantén la tecla de dictado y habla…"
        className="min-h-0 flex-1 resize-none rounded-lg border border-line bg-page px-3 py-2.5 text-[15px] leading-relaxed outline-none placeholder:text-faint focus:border-line-strong"
      />
      <div className="mt-2 flex h-6 items-center gap-3 text-[12px]">
        <label className="flex cursor-pointer items-center gap-1.5 text-muted" title="Si la marcas, Claude no la lee ni la busca">
          <input type="checkbox" checked={privada} onChange={(e) => setPrivada(e.target.checked)} className="accent-clay" />
          Privada
        </label>
        {recovered && hasText ? (
          <button onClick={discard} className="text-faint hover:text-danger">
            Descartar lo de antes
          </button>
        ) : null}
        <span className="ml-auto min-w-0 truncate">
          {busy ? (
            <span className="flex items-center gap-2 text-muted">
              <Spinner /> Guardando…
            </span>
          ) : error ? (
            <span className="text-danger" title={error}>
              No se ha guardado: {error}
            </span>
          ) : null}
        </span>
      </div>
    </div>
  )
}
