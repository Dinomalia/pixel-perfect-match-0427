import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MessageSquare, Send, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { getPersonColor, initials, useTasks, type Person } from "@/lib/tasks";
import { formatRelativeTime, useTaskComments } from "@/lib/taskChat";

const ME_KEY = "projecthub-me-v1";

function getCurrentPersonId(people: Person[]): string {
  if (typeof window !== "undefined") {
    try {
      const saved = sessionStorage.getItem(ME_KEY);
      if (saved && people.some((p) => p.id === saved)) return saved;
    } catch {
      /* ignore */
    }
  }
  return people[0]?.id ?? "p1";
}

function renderContentWithMentions(content: string, people: Person[]) {
  const names = people.map((p) => p.name).filter(Boolean).sort((a, b) => b.length - a.length);
  if (names.length === 0) return content;

  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(@(?:${escaped.join("|")}))(?=$|[\\s.,!?;:])`, "gi");
  const parts = content.split(regex);

  return parts.map((part, idx) => {
    if (part.startsWith("@") && names.some((n) => `@${n}`.toLowerCase() === part.toLowerCase())) {
      return (
        <span
          key={idx}
          className="inline-block rounded bg-blue-500/15 px-1.5 py-0.5 text-[12px] font-semibold text-blue-700 dark:text-blue-300"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function extractMentionedIds(content: string, people: Person[], trackedIds: string[]): string[] {
  const ids = new Set<string>();
  const lower = content.toLowerCase();
  for (const p of people) {
    if (lower.includes(`@${p.name.toLowerCase()}`)) {
      ids.add(p.id);
    }
  }
  for (const id of trackedIds) {
    const p = people.find((x) => x.id === id);
    if (p && lower.includes(`@${p.name.toLowerCase()}`)) ids.add(id);
  }
  return Array.from(ids);
}

export function TaskChatPanel({
  taskId,
  currentPersonId,
  onClose,
  className,
}: {
  taskId: string;
  currentPersonId?: string | undefined;
  onClose?: (() => void) | undefined;
  className?: string | undefined;
}) {
  const { people } = useTasks();
  const meId = currentPersonId || getCurrentPersonId(people);
  const currentPerson = people.find((p) => p.id === meId) ?? people[0];

  const { comments, loading, sendComment, removeComment } = useTaskComments(taskId);
  const [draft, setDraft] = useState("");
  const [trackedMentionIds, setTrackedMentionIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStartIdx, setMentionStartIdx] = useState<number>(-1);
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);

  const listEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [comments.length, taskId]);

  const filteredPeople = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase().trim();
    return people.filter((p) => !q || p.name.toLowerCase().includes(q) || p.role.toLowerCase().includes(q));
  }, [people, mentionQuery]);

  useEffect(() => {
    setMentionActiveIdx(0);
  }, [mentionQuery]);

  const detectMention = (value: string, cursorPos: number) => {
    const before = value.slice(0, cursorPos);
    const match = before.match(/(?:^|\s)@([^\n@]*)$/);
    if (match) {
      const atIdx = before.lastIndexOf("@");
      setMentionStartIdx(atIdx);
      setMentionQuery(match[1] ?? "");
    } else {
      setMentionQuery(null);
      setMentionStartIdx(-1);
    }
  };

  const insertMention = (person: Person) => {
    if (mentionStartIdx < 0) return;
    const cursor = textareaRef.current?.selectionStart ?? draft.length;
    const before = draft.slice(0, mentionStartIdx);
    const after = draft.slice(cursor);
    const inserted = `@${person.name} `;
    const next = `${before}${inserted}${after}`;
    setDraft(next);
    setTrackedMentionIds((prev) => (prev.includes(person.id) ? prev : [...prev, person.id]));
    setMentionQuery(null);
    setMentionStartIdx(-1);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const pos = before.length + inserted.length;
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const handleSend = async () => {
    if (!currentPerson || !draft.trim() || sending) return;
    const text = draft.trim();
    const mentionedIds = extractMentionedIds(text, people, trackedMentionIds);
    setSending(true);
    setDraft("");
    setTrackedMentionIds([]);
    setMentionQuery(null);
    try {
      await sendComment(currentPerson, text, mentionedIds);
      requestAnimationFrame(() => listEndRef.current?.scrollIntoView({ behavior: "smooth" }));
    } finally {
      setSending(false);
    }
  };

  const showPopover = mentionQuery !== null && filteredPeople.length > 0;

  return (
    <div className={cn("flex h-full min-h-[380px] flex-col border-border bg-muted/20", className)}>
      <div className="flex items-center justify-between border-b border-border bg-card px-4 py-3 pr-11">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Chat da tarefa</h3>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
            {comments.length}
          </span>
        </div>
        {onClose && (
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 lg:hidden" onClick={onClose} aria-label="Fechar chat">
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {loading && comments.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />Carregando mensagens...
          </div>
        ) : comments.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card/60 p-6 text-center text-xs text-muted-foreground">
            Nenhuma mensagem ainda. Use <span className="font-semibold text-primary">@Nome</span> para mencionar um colaborador.
          </div>
        ) : (
          comments.map((c) => {
            const isMine = currentPerson?.id === c.author_id;
            return (
              <div key={c.id} className="group flex items-start gap-2.5">
                <span style={{ backgroundColor: getPersonColor(c.author_id, people) }} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold text-white">
                  {initials(c.author_name)}
                </span>
                <div className="min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-xs font-semibold">{c.author_name}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">{formatRelativeTime(c.created_at)}</span>
                    </div>
                    {isMine && (
                      <button
                        type="button"
                        onClick={() => void removeComment(c.id, c.author_id)}
                        title="Excluir mensagem"
                        aria-label="Excluir mensagem"
                        className="rounded p-0.5 text-muted-foreground opacity-0 transition hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed">
                    {renderContentWithMentions(c.content, people)}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      <div className="relative border-t border-border bg-card p-3">
        {showPopover && (
          <div
            role="listbox"
            aria-label="Mencionar colaborador"
            className="absolute bottom-full left-3 right-3 z-50 mb-1 max-h-48 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
          >
            {filteredPeople.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={idx === mentionActiveIdx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertMention(p);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition",
                  idx === mentionActiveIdx ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                )}
              >
                <span style={{ backgroundColor: getPersonColor(p, people) }} className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white">
                  {initials(p.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.name}</p>
                  <p className="truncate text-[10px] text-muted-foreground">{p.role}</p>
                </div>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            ref={textareaRef}
            rows={2}
            value={draft}
            placeholder="Escreva uma mensagem... (@ para mencionar)"
            onChange={(e) => {
              const val = e.target.value;
              setDraft(val);
              detectMention(val, e.target.selectionStart ?? val.length);
            }}
            onClick={(e) => detectMention(draft, e.currentTarget.selectionStart ?? draft.length)}
            onKeyDown={(e) => {
              if (showPopover) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMentionActiveIdx((i) => (i + 1) % filteredPeople.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionActiveIdx((i) => (i - 1 + filteredPeople.length) % filteredPeople.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  const chosen = filteredPeople[mentionActiveIdx];
                  if (chosen) insertMention(chosen);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMentionQuery(null);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            className="min-h-[56px] resize-none text-xs"
            maxLength={4000}
          />
          <Button
            type="button"
            size="icon"
            disabled={!draft.trim() || sending}
            onClick={() => void handleSend()}
            aria-label="Enviar mensagem"
            className="h-9 w-9 shrink-0"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground">Enter envia · Shift+Enter quebra linha · @ menciona</p>
      </div>
    </div>
  );
}
