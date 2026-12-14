import { useState } from "react";
import { ArrowDown, ArrowUp, Check, CheckCircle2, ChevronDown, ChevronUp, Circle, GripVertical, Pencil, Plus, Trash2, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { useTasks, type Task } from "@/lib/tasks";
import { cn } from "@/lib/utils";

const uid = () => Math.random().toString(36).slice(2, 10);

function arrayMove<T>(arr: T[], from: number, to: number): T[] {
  const copy = [...arr];
  const [moved] = copy.splice(from, 1);
  if (moved !== undefined) copy.splice(to, 0, moved);
  return copy;
}

function ItemToggle({ done, onClick, label }: { done: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={done}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn("shrink-0", done ? "text-primary" : "text-muted-foreground hover:text-primary")}
    >
      {done ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
    </button>
  );
}

export function ChecklistEditor({
  task,
  onUpdate,
}: {
  task: Task;
  onUpdate?: (patch: Partial<Pick<Task, "checklist" | "showChecklistOnCard">>) => void;
}) {
  const { updateChecklist: persistChecklist } = useTasks();
  const updateChecklist: typeof persistChecklist = (id, update) => {
    if (onUpdate) onUpdate(update(task));
    else persistChecklist(id, update);
  };
  const [text, setText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const items = task.checklist ?? [];
  const done = items.filter((i) => i.done).length;

  const add = () => {
    const v = text.trim();
    if (!v) return;
    updateChecklist(task.id, (t) => ({ checklist: [...(t.checklist ?? []), { id: uid(), text: v, done: false }] }));
    setText("");
  };

  const saveEdit = (id: string) => {
    const v = editText.trim();
    if (!v) return;
    updateChecklist(task.id, (t) => ({
      checklist: (t.checklist ?? []).map((c) => (c.id === id ? { ...c, text: v } : c)),
    }));
    setEditingId(null);
  };

  const move = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    updateChecklist(task.id, (t) => ({
      checklist: arrayMove(t.checklist ?? [], idx, nextIdx),
    }));
  };

  const handleDropItem = (targetId: string) => {
    if (!dragId || dragId === targetId) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const fromIdx = items.findIndex((i) => i.id === dragId);
    const toIdx = items.findIndex((i) => i.id === targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      updateChecklist(task.id, (t) => ({
        checklist: arrayMove(t.checklist ?? [], fromIdx, toIdx),
      }));
    }
    setDragId(null);
    setOverId(null);
  };

  return (
    <div className="space-y-2" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">Lista de verificação ({done} de {items.length} itens concluídos)</span>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={!!task.showChecklistOnCard} onCheckedChange={(c) => updateChecklist(task.id, () => ({ showChecklistOnCard: c === true }))} />
          Mostrar na visualização de quadro
        </label>
      </div>
      <ul className="space-y-1">
        {items.map((i, idx) => (
          <li
            key={i.id}
            draggable={editingId !== i.id && items.length > 1}
            onDragStart={(e) => {
              e.stopPropagation();
              setDragId(i.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", i.id);
            }}
            onDragOver={(e) => {
              if (!dragId || dragId === i.id) return;
              e.preventDefault();
              e.stopPropagation();
              if (overId !== i.id) setOverId(i.id);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleDropItem(i.id);
            }}
            onDragEnd={() => {
              setDragId(null);
              setOverId(null);
            }}
            className={cn(
              "group flex items-center gap-1.5 rounded px-1 py-0.5 text-sm transition",
              dragId === i.id && "opacity-45",
              overId === i.id && "bg-primary/10 ring-1 ring-primary/40",
            )}
          >
            {items.length > 1 && (
              <span title="Arraste para reordenar" className="cursor-grab text-muted-foreground/50 hover:text-foreground active:cursor-grabbing">
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            )}
            <ItemToggle
              done={i.done}
              label={`Concluir ${i.text}`}
              onClick={() => updateChecklist(task.id, (t) => ({ checklist: (t.checklist ?? []).map((c) => (c.id === i.id ? { ...c, done: !c.done } : c)) }))}
            />
            {editingId === i.id ? (
              <>
                <input
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      saveEdit(i.id);
                    }
                    if (e.key === "Escape") setEditingId(null);
                  }}
                  autoFocus
                  className="flex-1 rounded border border-border bg-background px-2 py-0.5 text-sm outline-none focus:border-primary"
                />
                <button type="button" aria-label="Salvar item" className="rounded p-1 text-emerald-600 hover:bg-emerald-500/10" onClick={() => saveEdit(i.id)}>
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label="Cancelar edição" className="rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => setEditingId(null)}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <>
                <span className={cn("flex-1", i.done && "text-muted-foreground line-through")}>{i.text}</span>
                <button type="button" aria-label={`Mover ${i.text} para cima`} title="Subir" disabled={idx === 0} className="rounded p-1 text-muted-foreground/60 hover:bg-accent hover:text-foreground disabled:opacity-25" onClick={() => move(idx, -1)}>
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button type="button" aria-label={`Mover ${i.text} para baixo`} title="Descer" disabled={idx === items.length - 1} className="rounded p-1 text-muted-foreground/60 hover:bg-accent hover:text-foreground disabled:opacity-25" onClick={() => move(idx, 1)}>
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button type="button" aria-label={`Editar ${i.text}`} title="Editar item" className="rounded p-1 text-muted-foreground/60 hover:bg-accent hover:text-foreground" onClick={() => { setEditingId(i.id); setEditText(i.text); }}>
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Remover ${i.text}`}
                  title="Excluir item"
                  className="rounded p-1 text-muted-foreground/60 transition-colors hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => updateChecklist(task.id, (t) => ({ checklist: (t.checklist ?? []).filter((c) => c.id !== i.id) }))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </li>
        ))}
        <li className="flex items-center gap-2 text-sm">
          <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            onBlur={add}
            placeholder="Adicionar um item"
            className="flex-1 bg-transparent py-1 outline-none placeholder:text-muted-foreground"
          />
        </li>
      </ul>
    </div>
  );
}

export function CardChecklist({ task }: { task: Task }) {
  const { updateChecklist } = useTasks();
  const [expanded, setExpanded] = useState(false);
  const [newText, setNewText] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const items = task.checklist ?? [];
  const done = items.filter((i) => i.done).length;
  const pct = items.length > 0 ? Math.round((done / items.length) * 100) : 0;

  if (!items.length && !expanded) return null;

  const isOpen = expanded || Boolean(task.showChecklistOnCard);

  const addQuick = () => {
    const v = newText.trim();
    if (!v) return;
    updateChecklist(task.id, (t) => ({ checklist: [...(t.checklist ?? []), { id: uid(), text: v, done: false }] }));
    setNewText("");
  };

  const handleDropCardItem = (targetId: string) => {
    if (!dragId || dragId === targetId) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const fromIdx = items.findIndex((i) => i.id === dragId);
    const toIdx = items.findIndex((i) => i.id === targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      updateChecklist(task.id, (t) => ({
        checklist: arrayMove(t.checklist ?? [], fromIdx, toIdx),
      }));
    }
    setDragId(null);
    setOverId(null);
  };

  return (
    <div
      className="space-y-1.5"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-xs text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
        title={isOpen ? "Recolher checklist" : "Expandir checklist"}
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="font-medium tabular-nums">{done}/{items.length}</span>
        {items.length > 0 && (
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </span>
        )}
        {!task.showChecklistOnCard && (isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />)}
      </button>

      {isOpen && (
        <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-border/70 bg-muted/25 p-1.5 text-xs">
          <ul className="space-y-1">
            {items.map((i) => (
              <li
                key={i.id}
                draggable={items.length > 1}
                onDragStart={(e) => {
                  e.stopPropagation();
                  setDragId(i.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", i.id);
                }}
                onDragOver={(e) => {
                  if (!dragId || dragId === i.id) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (overId !== i.id) setOverId(i.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleDropCardItem(i.id);
                }}
                onDragEnd={(e) => {
                  e.stopPropagation();
                  setDragId(null);
                  setOverId(null);
                }}
                className={cn(
                  "flex items-start gap-1 rounded px-1 py-0.5 transition",
                  dragId === i.id && "opacity-45",
                  overId === i.id && "bg-primary/10 ring-1 ring-primary/40",
                )}
              >
                {items.length > 1 && (
                  <span title="Arraste para reordenar" className="mt-0.5 shrink-0 cursor-grab text-muted-foreground/50 hover:text-foreground active:cursor-grabbing">
                    <GripVertical className="h-3 w-3" />
                  </span>
                )}
                <ItemToggle
                  done={i.done}
                  label={`Concluir ${i.text}`}
                  onClick={() => updateChecklist(task.id, (t) => ({ checklist: (t.checklist ?? []).map((c) => (c.id === i.id ? { ...c, done: !c.done } : c)) }))}
                />
                <span className={cn("flex-1 leading-4", i.done && "text-muted-foreground line-through")}>{i.text}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-1 border-t border-border/50 pt-1">
            <Plus className="h-3 w-3 shrink-0 text-muted-foreground" />
            <input
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addQuick();
                }
              }}
              placeholder="Adicionar item..."
              className="flex-1 bg-transparent text-[11px] outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>
      )}
    </div>
  );
}
