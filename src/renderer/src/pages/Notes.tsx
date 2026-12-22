import { setScreenDetail } from "../screen";
import { ReviewNote } from "../components/ReviewNote";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AiStatus, Item, Note } from "@shared/types";
import { KIND_LABEL } from "@shared/types";
import {
  decidedLabel,
  deleteNoteQuestion,
  NOTE_SORT_LABEL,
  reorderIds,
  sortNotes,
  splitDetected,
  type NoteSort,
} from "@shared/notes";
import { call, useAction, useData } from "../api";
import { NoteEditor } from "../components/Editor";
import { DuePill } from "../components/ItemRow";
import {
  Button,
  Empty,
  ErrorNote,
  Icon,
  inputCls,
  Pill,
  Spinner,
} from "../components/ui";
import { useNav } from "../nav";
import { Workflow, WORKFLOW_NOTE_ID } from "./Workflow";

/** Agrupa las notas por la nota en la que están metidas. Las de primer nivel van con la clave ''. */
function childrenMap(
  notes: Note[],
  sort: NoteSort = "manual",
): Map<string, Note[]> {
  const ids = new Set(notes.map((n) => n.id));
  const map = new Map<string, Note[]>();
  for (const n of notes) {
    const key = n.parentId && ids.has(n.parentId) ? n.parentId : "";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(n);
  }
  // Fijadas arriba; luego el orden elegido. Sin orden a mano, las subnotas van como se crearon (como en Notion).
  for (const [k, list] of map) map.set(k, sortNotes(list, sort, !!k));
  return map;
}

/** Cadena de notas desde la principal hasta esta (incluida). */
function ancestry(notes: Note[], id: string): Note[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const out: Note[] = [];
  let cur = byId.get(id);
  while (cur && out.length < 50) {
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

const SORT_KEY = "notes.sort";
function loadSort(): NoteSort {
  const v = localStorage.getItem(SORT_KEY);
  return v && v in NOTE_SORT_LABEL ? (v as NoteSort) : "manual";
}

type DropPlace = "before" | "after" | "inside";

const OPEN_KEY = "notes.open";
function loadOpen(): Set<string> {
  try {
    return new Set(
      JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as string[],
    );
  } catch {
    return new Set();
  }
}

export function Notes({ ai }: { ai: AiStatus | null }) {
  const { param, go } = useNav();
  const { data: notes = [] } = useData<Note[]>("notes.list", [], ["notes"]);
  const [q, setQ] = useState("");
  const { data: hits } = useData<
    { id: string; title: string; snippet: string }[]
  >("notes.search", [q], []);
  const selected =
    param ?? notes.find((n) => !n.parentId)?.id ?? notes[0]?.id ?? null;
  const [sort, setSortState] = useState<NoteSort>(loadSort);
  const setSort = (v: NoteSort) => {
    setSortState(v);
    try {
      localStorage.setItem(SORT_KEY, v);
    } catch {
      /* sin almacenamiento: solo se pierde el orden elegido */
    }
  };
  const kids = useMemo(() => childrenMap(notes, sort), [notes, sort]);

  const [open, setOpen] = useState<Set<string>>(loadOpen);
  const setOpenSaved = (next: Set<string>) => {
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
    } catch {
      /* sin almacenamiento: solo se pierde qué carpetas estaban abiertas */
    }
  };
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpenSaved(next);
  };
  const expand = (ids: string[]) => {
    if (ids.every((i) => open.has(i))) return;
    setOpenSaved(new Set([...open, ...ids]));
  };

  // Al abrir una subnota, despliega las notas que la contienen para que se vea en la lista.
  useEffect(() => {
    if (!selected) return;
    const chain = ancestry(notes, selected)
      .slice(0, -1)
      .map((n) => n.id);
    if (chain.length) expand(chain);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, notes]);

  const create = async (parentId: string | null = null) => {
    const n = await call<Note>("notes.create", parentId);
    if (parentId) expand([parentId]);
    go("notes", n.id);
  };

  // Arrastrar una nota: al borde de arriba o de abajo de otra la coloca ahí; en el centro la mete dentro.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<{ id: string; place: DropPlace } | null>(
    null,
  );
  const drop = async (target: string | null, place: DropPlace = "inside") => {
    const id = dragId;
    setDragId(null);
    setDropOn(null);
    if (!id || id === target) return;
    if (!target || place === "inside") {
      await call("notes.move", id, target);
      if (target) expand([target]);
      return;
    }
    const t = notes.find((n) => n.id === target);
    if (!t) return;
    const parent = t.parentId && kids.has(t.parentId) ? t.parentId : null;
    const level = (kids.get(parent ?? "") ?? []).map((n) => n.id);
    await call("notes.reorder", reorderIds(level, id, target, place), parent);
    // Colocar a mano pasa la lista a «A mi gusto», partiendo de como se veía.
    if (sort !== "manual") setSort("manual");
  };
  const placeFor = (e: React.DragEvent<HTMLElement>): DropPlace => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.3 ? "before" : y > 0.7 ? "after" : "inside";
  };

  const row = (n: Note, depth: number): React.ReactNode => {
    const children = kids.get(n.id) ?? [];
    const isOpen = open.has(n.id);
    return (
      <div key={n.id}>
        <div
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            setDragId(n.id);
          }}
          onDragEnd={() => {
            setDragId(null);
            setDropOn(null);
          }}
          onDragOver={(e) => {
            if (!dragId || dragId === n.id) return;
            e.preventDefault();
            const place = placeFor(e);
            setDropOn((d) =>
              d?.id === n.id && d.place === place ? d : { id: n.id, place },
            );
          }}
          onDragLeave={() => setDropOn((d) => (d?.id === n.id ? null : d))}
          onDrop={(e) => {
            e.preventDefault();
            void drop(n.id, placeFor(e));
          }}
          style={{ paddingLeft: 4 + depth * 14 }}
          className={`group relative mb-0.5 flex items-center gap-0.5 rounded-lg pr-1 ${
            dropOn?.id === n.id && dropOn.place === "inside"
              ? "bg-selected ring-1 ring-clay"
              : n.id === selected
                ? "bg-selected"
                : "hover:bg-hover"
          } ${dragId === n.id ? "opacity-50" : ""}`}
        >
          {dropOn?.id === n.id && dropOn.place !== "inside" ? (
            <div
              className={`pointer-events-none absolute right-1 left-1 h-0.5 rounded bg-clay ${
                dropOn.place === "before" ? "-top-px" : "-bottom-px"
              }`}
            />
          ) : null}
          <button
            onClick={() => toggle(n.id)}
            className={`grid h-5 w-5 shrink-0 place-items-center rounded text-faint hover:bg-hover hover:text-ink ${children.length ? "" : "invisible"}`}
            aria-label={isOpen ? "Plegar" : "Desplegar"}
          >
            <Icon
              name="chevron"
              className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-90" : ""}`}
            />
          </button>
          <button
            onClick={() => go("notes", n.id)}
            className="min-w-0 flex-1 py-1.5 text-left"
          >
            <div className="truncate text-[13px] font-medium">
              {n.title || "Sin título"}
            </div>
          </button>
          <button
            onClick={() => void call("notes.setPinned", n.id, !n.pinned)}
            className={`grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-hover hover:text-ink ${
              n.pinned
                ? "text-clay"
                : "text-faint opacity-0 group-hover:opacity-100"
            }`}
            title={n.pinned ? "Quitar de arriba" : "Fijar arriba"}
            aria-label={n.pinned ? "Quitar de arriba" : "Fijar arriba"}
          >
            <Icon name="pin" className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => void create(n.id)}
            className="grid h-5 w-5 shrink-0 place-items-center rounded text-faint opacity-0 hover:bg-hover hover:text-ink group-hover:opacity-100"
            title="Nueva nota dentro de esta"
            aria-label="Nueva nota dentro de esta"
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
          </button>
        </div>
        {isOpen ? children.map((c) => row(c, depth + 1)) : null}
      </div>
    );
  };

  const roots = kids.get("") ?? [];
  const draggingNested =
    !!dragId && !!notes.find((n) => n.id === dragId)?.parentId;

  return (
    <div className="-mx-8 -my-6 flex h-[calc(100vh)] min-h-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-line">
        <div className="flex items-center gap-2 p-3 pt-6">
          <input
            className={inputCls}
            placeholder="Buscar en notas"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void create()}
            title="Nueva nota"
            aria-label="Nueva nota"
          >
            <Icon name="plus" />
          </Button>
        </div>
        {!q.trim() ? (
          <label className="-mt-1 flex items-center gap-1 px-3 pb-2 text-[12px] text-faint">
            Orden:
            <select
              className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-[12px] text-muted outline-none hover:bg-hover"
              value={sort}
              onChange={(e) => setSort(e.target.value as NoteSort)}
              aria-label="Cómo ordenar las notas"
            >
              {(Object.keys(NOTE_SORT_LABEL) as NoteSort[]).map((k) => (
                <option key={k} value={k}>
                  {NOTE_SORT_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {q.trim() ? (
            <>
              {(hits ?? []).map((h) => (
                <button
                  key={h.id}
                  onClick={() => go("notes", h.id)}
                  className={`mb-0.5 block w-full rounded-lg px-2.5 py-2 text-left ${h.id === selected ? "bg-selected" : "hover:bg-hover"}`}
                >
                  <div className="truncate text-[13px] font-medium">
                    {h.title || "Sin título"}
                  </div>
                  <div className="truncate text-[12px] text-faint">
                    {h.snippet || " "}
                  </div>
                </button>
              ))}
              {!(hits ?? []).length ? (
                <p className="px-2 py-4 text-[12.5px] text-faint">
                  Sin resultados
                </p>
              ) : null}
            </>
          ) : (
            <>
              {draggingNested ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropOn({ id: "", place: "inside" });
                  }}
                  onDragLeave={() =>
                    setDropOn((d) => (d?.id === "" ? null : d))
                  }
                  onDrop={(e) => {
                    e.preventDefault();
                    void drop(null);
                  }}
                  className={`mb-1 rounded-lg border border-dashed px-2.5 py-2 text-center text-[12px] ${
                    dropOn?.id === ""
                      ? "border-clay bg-selected text-ink"
                      : "border-line-strong text-faint"
                  }`}
                >
                  Suelta aquí para sacarla fuera
                </div>
              ) : null}
              <button
                onClick={() => go("notes", WORKFLOW_NOTE_ID)}
                className={`mb-0.5 flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-1 pl-1.5 text-left ${
                  selected === WORKFLOW_NOTE_ID ? "bg-selected" : "hover:bg-hover"
                }`}
                title="Cómo trabajas: Claude lo lee siempre. Se puede editar, no borrar."
              >
                <Icon name="route" className="h-3.5 w-3.5 text-clay" />
                <span className="truncate text-[13px] font-medium">Mi flujo</span>
              </button>
              {roots.map((n) => row(n, 0))}
              {!roots.length ? (
                <p className="px-2 py-4 text-[12.5px] text-faint">
                  Aún no hay notas
                </p>
              ) : null}
              {roots.length ? (
                <p className="px-2 pt-3 text-[11.5px] leading-snug text-faint">
                  Arrastra una nota para cambiarla de sitio, o suéltala en el
                  centro de otra para meterla dentro.
                </p>
              ) : null}
            </>
          )}
        </div>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        {selected === WORKFLOW_NOTE_ID ? (
          <Workflow ai={ai} />
        ) : selected ? (
          <NoteView
            key={selected}
            id={selected}
            ai={ai}
            notes={notes}
            onCreateChild={() => void create(selected)}
          />
        ) : (
          <div className="p-10">
            <Empty
              title="Escribe tu primera nota"
              action={
                <Button variant="primary" onClick={() => void create()}>
                  Nueva nota
                </Button>
              }
            >
              Al cerrar la nota, Claude detecta lo que tienes que hacer y lo
              añade a tu lista.
            </Empty>
          </div>
        )}
      </section>
    </div>
  );
}

function NoteView({
  id,
  ai,
  notes,
  onCreateChild,
}: {
  id: string;
  ai: AiStatus | null;
  notes: Note[];
  onCreateChild: () => void;
}) {
  const { go } = useNav();
  const [reviewing, setReviewing] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const aiReadable =
    notes.find((n) => n.id === id)?.aiReadable ?? note?.aiReadable ?? true;
  useEffect(() => {
    // Claude recibe lo que hay en pantalla: de una nota privada, ni el título.
    setScreenDetail(
      aiReadable ? `nota «${title || "sin título"}»` : "una nota privada",
    );
  }, [title, aiReadable]);
  const [saved, setSaved] = useState(true);
  const draft = useRef<{ json: string; plain: string } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { data: allItems = [] } = useData<Item[]>(
    "items.list",
    [{}],
    ["items"],
  );
  const [justRejected, setJustRejected] = useState<string[]>([]);
  useEffect(() => setJustRejected([]), [id]);
  const { toReview, accepted, rejected } = splitDetected(
    allItems,
    id,
    justRejected,
  );

  const extract = useAction(() => call<number>("notes.extract", id));
  const aiOk = useRef(false);
  aiOk.current = !!ai?.ok;

  useEffect(() => {
    void call<Note>("notes.get", id).then((n) => {
      setNote(n);
      setTitle(n?.title ?? "");
    });
    return () => {
      clearTimeout(saveTimer.current);
      // Al salir de la nota se guarda y, si ha cambiado, Claude la lee una sola vez.
      void flush().then(() => {
        if (aiOk.current) void call("notes.closed", id);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Refs para que el guardado al salir de la nota vea siempre lo último escrito.
  const titleRef = useRef(title);
  titleRef.current = title;
  const noteRef = useRef(note);
  noteRef.current = note;
  const dirty = useRef(false);

  const flush = async () => {
    if (!dirty.current) return;
    dirty.current = false;
    const d = draft.current ?? {
      json: noteRef.current?.contentJson ?? "",
      plain: noteRef.current?.plain ?? "",
    };
    await call("notes.save", id, titleRef.current, d.json, d.plain);
    setSaved(true);
  };

  const schedule = () => {
    dirty.current = true;
    setSaved(false);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flush(), 700);
  };

  if (!note) return null;

  return (
    <div className="mx-auto max-w-3xl px-10 pt-10 pb-24">
      <div className="mb-2 flex items-center gap-2 text-[12px] text-faint">
        <span>{saved ? "Guardado" : "Guardando…"}</span>
        {extract.busy ? (
          <span className="flex items-center gap-1.5">
            · <Spinner className="h-3 w-3" /> Claude está leyendo la nota
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <MoveTo notes={notes} id={id} />
          {aiReadable ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                busy={extract.busy}
                onClick={() => flush().then(() => extract.run())}
              >
                <Icon name="sparkles" className="text-clay" /> Analizar ahora
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!ai?.ok}
                onClick={() => void flush().then(() => setReviewing(true))}
                title="Claude separa lo que va a Jira (decisiones, tareas FP, preguntas) de lo que son encargos para ti"
              >
                <Icon name="route" /> Revisar y repartir
              </Button>
            </>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              const inside = descendants(notes, id).length;
              if (!window.confirm(deleteNoteQuestion(title, inside))) return;
              await call("notes.delete", id);
              go("notes", note.parentId ?? undefined);
            }}
            aria-label="Eliminar nota"
          >
            <Icon name="trash" />
          </Button>
        </div>
      </div>
      <AiToggle
        on={aiReadable}
        onChange={(on) => void call("notes.setAiReadable", id, on)}
      />
      <Breadcrumbs notes={notes} id={id} title={title} />
      <input
        className="mb-4 w-full bg-transparent text-[28px] font-semibold tracking-tight outline-none placeholder:text-faint"
        placeholder="Sin título"
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          schedule();
        }}
      />
      <Suggestions
        items={toReview}
        onReject={(i) => setJustRejected((r) => [...r, i.id])}
      />
      <Decided accepted={accepted} rejected={rejected} />
      <NoteEditor
        noteId={id}
        notes={notes}
        contentJson={note.contentJson}
        onChange={(json, plain) => {
          draft.current = { json, plain };
          schedule();
        }}
      />
      <ErrorNote>{extract.error}</ErrorNote>
      {reviewing ? <ReviewNote noteId={id} title={title} onClose={() => setReviewing(false)} /> : null}

      <SubNotes notes={notes} id={id} onCreate={onCreateChild} />
    </div>
  );
}

/** Interruptor de cada nota: si la IA puede leerla o es privada. */
function AiToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      title={
        on
          ? "Apágalo para que la IA no lea esta nota ni la encuentre al buscar"
          : "Enciéndelo para que la IA pueda leer esta nota"
      }
      className="mb-5 flex items-center gap-2 text-[12.5px] text-muted hover:text-ink"
    >
      <span
        className={`flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? "bg-clay" : "bg-line-strong"}`}
      >
        <span
          className={`h-3 w-3 rounded-full bg-white transition-transform ${on ? "translate-x-3" : ""}`}
        />
      </span>
      {on ? "La IA puede leerla" : "Nota privada: la IA no puede leerla"}
    </button>
  );
}

/** Lo que Claude ha sacado de la nota: se acepta o se rechaza con un clic. */
function Suggestions({
  items,
  onReject,
}: {
  items: Item[];
  onReject: (i: Item) => void;
}) {
  const { editItem } = useNav();
  if (!items.length) return null;
  return (
    <section
      aria-label="Tareas que Claude ha visto en esta nota"
      className="mb-5 rounded-xl border border-line bg-raised px-3 py-2"
    >
      <div className="flex items-center gap-2 py-1 text-[12.5px] font-medium text-muted">
        <Icon name="sparkles" className="text-clay" /> Claude ha visto esto en
        la nota
      </div>
      {items.map((i) => {
        const rejected = i.status === "dismissed";
        return (
          <div
            key={i.id}
            className="flex items-center gap-2 border-t border-line py-2"
          >
            <button
              className={`min-w-0 flex-1 text-left text-[13px] hover:underline ${rejected ? "text-faint line-through" : ""}`}
              onClick={() => editItem(i)}
            >
              {i.title}
            </button>
            {rejected ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void call("items.update", i.id, { status: "active" })
                }
              >
                Deshacer
              </Button>
            ) : (
              <>
                <DuePill item={i} />
                <Button
                  size="sm"
                  title="Quitarla también del dashboard"
                  onClick={() => {
                    onReject(i);
                    void call("items.update", i.id, { status: "dismissed" });
                  }}
                >
                  <Icon name="x" /> Rechazar
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  title="Dejarla en tu lista"
                  onClick={() =>
                    void call("items.update", i.id, {
                      status: "active",
                      needsReview: false,
                    })
                  }
                >
                  <Icon name="check" /> Aceptar
                </Button>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Lo ya aceptado o rechazado, plegado en una línea para no estorbar al escribir. Lo rechazado se puede recuperar. */
function Decided({
  accepted,
  rejected,
}: {
  accepted: Item[];
  rejected: Item[];
}) {
  const { editItem } = useNav();
  if (!accepted.length && !rejected.length) return null;
  return (
    <details className="group mb-5 text-[12.5px] text-muted">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-ink [&::-webkit-details-marker]:hidden">
        <Icon
          name="chevron"
          className="h-3.5 w-3.5 transition-transform group-open:rotate-90"
        />
        {decidedLabel(accepted.length, rejected.length)}
      </summary>
      <div className="mt-1 pl-5">
        {accepted.map((i) => (
          <div
            key={i.id}
            className="flex items-center gap-2 border-b border-line py-2 last:border-0"
          >
            <button
              className={`min-w-0 flex-1 text-left text-[13px] hover:underline ${i.status === "done" ? "text-faint line-through" : "text-ink"}`}
              onClick={() => editItem(i)}
            >
              {i.title}
            </button>
            <Pill>{KIND_LABEL[i.kind]}</Pill>
            <DuePill item={i} />
            <Pill tone={i.status === "done" ? "success" : "info"}>
              {i.status === "done" ? "Hecho" : "En tu lista"}
            </Pill>
          </div>
        ))}
        {rejected.map((i) => (
          <div
            key={i.id}
            className="flex items-center gap-2 border-b border-line py-2 last:border-0"
          >
            <button
              className="min-w-0 flex-1 text-left text-[13px] text-faint line-through hover:underline"
              onClick={() => editItem(i)}
            >
              {i.title}
            </button>
            <Pill>Rechazada</Pill>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void call("items.update", i.id, { status: "active" })
              }
            >
              Deshacer
            </Button>
          </div>
        ))}
      </div>
    </details>
  );
}

function descendants(notes: Note[], id: string): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    for (const n of notes)
      if (n.parentId === p && !out.includes(n.id)) {
        out.push(n.id);
        walk(n.id);
      }
  };
  walk(id);
  return out;
}

/** «Nota principal / Subnota / …» encima del título, para saber dónde estás. */
function Breadcrumbs({
  notes,
  id,
  title,
}: {
  notes: Note[];
  id: string;
  title: string;
}) {
  const { go } = useNav();
  const chain = ancestry(notes, id).slice(0, -1);
  if (!chain.length) return null;
  return (
    <div className="mb-1 flex flex-wrap items-center gap-1 text-[12.5px] text-faint">
      {chain.map((n) => (
        <span key={n.id} className="flex items-center gap-1">
          <button
            className="max-w-[16rem] truncate hover:text-ink hover:underline"
            onClick={() => go("notes", n.id)}
          >
            {n.title || "Sin título"}
          </button>
          <Icon name="chevron" className="h-3 w-3" />
        </span>
      ))}
      <span className="max-w-[16rem] truncate text-muted">
        {title || "Sin título"}
      </span>
    </div>
  );
}

/** Desplegable para meter esta nota dentro de otra (o sacarla). */
function MoveTo({ notes, id }: { notes: Note[]; id: string }) {
  const note = notes.find((n) => n.id === id);
  if (!note) return null;
  const blocked = new Set([id, ...descendants(notes, id)]);
  const kids = childrenMap(notes);
  const options: { id: string; label: string }[] = [];
  const walk = (key: string, depth: number) => {
    for (const n of kids.get(key) ?? []) {
      if (blocked.has(n.id)) continue;
      options.push({
        id: n.id,
        label: `${"\u00a0\u00a0".repeat(depth)}${n.title || "Sin título"}`,
      });
      walk(n.id, depth + 1);
    }
  };
  walk("", 0);
  return (
    <label className="flex items-center gap-1 text-[12px] text-faint">
      Dentro de
      <select
        className="max-w-[11rem] rounded-md bg-transparent px-1.5 py-1 text-[12px] text-muted outline-none hover:bg-hover"
        value={note.parentId ?? ""}
        title="Meter esta nota dentro de otra"
        aria-label="Meter esta nota dentro de otra"
        onChange={(e) => void call("notes.move", id, e.target.value || null)}
      >
        <option value="">ninguna</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Lista de las notas que hay dentro de esta, como las subpáginas de Notion. */
function SubNotes({
  notes,
  id,
  onCreate,
}: {
  notes: Note[];
  id: string;
  onCreate: () => void;
}) {
  const { go } = useNav();
  const children = childrenMap(notes).get(id) ?? [];
  return (
    <div className="mt-8">
      {children.length ? (
        <div className="mb-1 text-[12.5px] font-medium text-muted">
          Notas dentro de esta
        </div>
      ) : null}
      {children.map((c) => (
        <button
          key={c.id}
          onClick={() => go("notes", c.id)}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13.5px] hover:bg-hover"
        >
          <Icon name="notes" className="text-faint" />
          <span className="truncate underline decoration-line-strong underline-offset-4">
            {c.title || "Sin título"}
          </span>
        </button>
      ))}
      <Button size="sm" variant="ghost" onClick={onCreate}>
        <Icon name="plus" /> Nota dentro de esta
      </Button>
    </div>
  );
}
