import { useEffect, useState, type ReactNode } from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileName, isImagePath, localPath } from '@shared/files'
import { call } from '../api'
import { openInBrowser } from '../browser-open'
import { Icon } from './ui'

/**
 * Markdown completo, como en la app de Claude: títulos, listas, tablas, código, citas, enlaces e imágenes.
 * Los enlaces a archivos de tu Mac se convierten en botones que los abren. Nunca pinta HTML crudo.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS} urlTransform={(url) => (localPath(url) ? url : defaultUrlTransform(url))}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

/** El texto plano de un trozo del árbol (para los ids de los títulos y para copiar código). */
type HastNode = { type: string; value?: string; children?: HastNode[] }
function textOf(node?: HastNode): string {
  if (!node) return ''
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

const heading =
  (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
  ({ node, children }: { node?: unknown; children?: ReactNode }) => <Tag id={slug(textOf(node as HastNode))}>{children}</Tag>

const COMPONENTS: Components = {
  h1: heading('h1'),
  h2: heading('h2'),
  h3: heading('h3'),
  h4: heading('h4'),
  h5: heading('h5'),
  h6: heading('h6'),
  a: ({ href, children }) => {
    const path = localPath(href)
    if (path) return <FileLink path={path}>{children}</FileLink>
    return (
      <a
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault()
          // Las webs se abren en el navegador de la app; si aquí no lo hay, en el de siempre.
          if (href && !openInBrowser(href)) void call('shell.open', href)
        }}
      >
        {children}
      </a>
    )
  },
  code: ({ children }) => {
    const text = String(children ?? '')
    const path = localPath(text)
    if (path) return <FileLink path={path} />
    return <code className="md-code">{children}</code>
  },
  pre: ({ node }) => <CodeBlock node={node as HastNode} />,
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  img: ({ src, alt }) => <Picture src={typeof src === 'string' ? src : ''} alt={alt ?? ''} />
}

/** Un bloque de código con su lenguaje y un botón para copiarlo. */
function CodeBlock({ node }: { node: HastNode }) {
  const code = node.children?.[0] as (HastNode & { properties?: { className?: string[] } }) | undefined
  const text = textOf(code).replace(/\n$/, '')
  const lang = code?.properties?.className?.find((c) => c.startsWith('language-'))?.slice('language-'.length)
  const [copied, setCopied] = useState(false)
  return (
    <div className="md-pre">
      <div className="flex items-center justify-between border-b border-line px-3 py-1 text-[11.5px] text-faint">
        <span>{lang ?? 'texto'}</span>
        <button
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-hover hover:text-ink"
          onClick={() => {
            void navigator.clipboard.writeText(text)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          <Icon name={copied ? 'check' : 'file'} className="h-3 w-3" /> {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  )
}

/** Una imagen: de internet, pegada, o un archivo de tu Mac (que se lee por la app). */
function Picture({ src, alt }: { src: string; alt: string }) {
  const path = localPath(src)
  const [data, setData] = useState<string | null>(null)
  useEffect(() => {
    if (path && isImagePath(path)) void call<string | null>('file.image', path).then(setData, () => setData(null))
  }, [path])
  if (path) {
    if (!data) return <FileLink path={path}>{alt || undefined}</FileLink>
    return (
      <button className="block" onClick={() => void call('file.open', path)} title={`Abrir ${fileName(path)}`}>
        <img src={data} alt={alt} className="max-h-80 max-w-full rounded-lg border border-line" />
      </button>
    )
  }
  if (!/^(https?:|data:image\/)/.test(src)) return alt ? <span>{alt}</span> : null
  return <img src={src} alt={alt} className="max-h-80 max-w-full rounded-lg border border-line" />
}

/** Un archivo de tu Mac dentro del texto: un clic lo abre. */
export function FileLink({ path, children }: { path: string; children?: ReactNode }) {
  return (
    <button className="md-file" onClick={() => void call('file.open', path).catch(() => call('file.reveal', path))} title={`Abrir ${path}`}>
      <Icon name="file" className="h-3.5 w-3.5" />
      <span>{children ?? fileName(path)}</span>
    </button>
  )
}

export function slug(s: string): string {
  return 'h-' + s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-')
}
