import { useEffect, useState } from "react";
import { Building2, CalendarDays, Check, CheckCircle2, Copy, FileText, FolderOpen, Hash, History, Layers, Link2, MessageSquare, NotebookPen, Pencil, Play, Plus, RotateCcw, ShieldAlert, Square, Tag, Trash2, Users, Briefcase, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { docLabel, fmtDate, formatProjectLine, getPersonColor, getStageColor, getStatusStyle, getSubtagColor, initials, personById, revOf, STATUS_STYLE, useTasks, type Task } from "@/lib/tasks";
import { Label } from "@/components/ui/label";
import { useTaskCommentCounts } from "@/lib/taskChat";
import { cn } from "@/lib/utils";
import { ChecklistEditor } from "./Checklist";
import { AssigneePicker, copyPath, DocTypeBadge, FolderCopy, GedeLink, StatusBadge } from "./Shared";
import { TaskChatPanel } from "./TaskChatPanel";
import { toastDeleted } from "./Trash";

function Row({ icon: Icon, label, children }: { icon: typeof Tag; label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[148px_1fr] items-center gap-3 py-2.5">
      <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-muted/80 text-muted-foreground">
          <Icon className="h-3.5 w-3.5" />
        </span>
        {label}
      </span>
      <div className="min-w-0 text-sm">{children}</div>
    </div>
  );
}

function CopyableCode({ value, label }: { value?: string | undefined; label: string }) {
  if (!value?.trim()) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground">{value}</code>
      <button
        type="button"
        onClick={() => copyPath(value, `${label} copiado!`)}
        title={`Copiar ${label}`}
        aria-label={`Copiar ${label}`}
        className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <Copy className="h-3 w-3" />Copiar
      </button>
    </span>
  );
}

export function TaskViewDialog({ task: initial, onClose, onEdit, initialChatOpen, currentPersonId }: { task: Task | null; onClose: () => void; onEdit: (t: Task) => void; initialChatOpen?: boolean; currentPersonId?: string }) {
  const { companyOf, projects, tasks, phaseOf, stages, availableSubtags, subtagColors, setSubtagColor, addSubtag, toggleTaskSubtag, toggleCompleteTask, upsertTask, deleteTask, undo, activeTimer, startTimer, stopTimer } = useTasks();
  const commentCounts = useTaskCommentCounts();
  const [newTag, setNewTag] = useState("");
  const [editingNotes, setEditingNotes] = useState(false);
  const [draftNotes, setDraftNotes] = useState("");
  const [chatOpen, setChatOpen] = useState(initialChatOpen ?? true);
  const [mobileTab, setMobileTab] = useState<"details" | "chat">(initialChatOpen ? "chat" : "details");
  const [reworkPopupOpen, setReworkPopupOpen] = useState(false);
  const [reworkDate, setReworkDate] = useState("");
  const [reworkNote, setReworkNote] = useState("");
  const [reworkCount, setReworkCount] = useState(1);

  useEffect(() => {
    setChatOpen(initialChatOpen ?? true);
    setMobileTab(initialChatOpen ? "chat" : "details");
    setReworkPopupOpen(false);
  }, [initial?.id, initialChatOpen]);

  if (!initial) return null;
  const task = tasks.find((x) => x.id === initial.id) ?? initial;
  const project = projects.find((p) => p.code === task.projectCode);
  const phase = phaseOf(task.phaseId);
  const people = task.assignees.map((a) => personById(a)).filter((p) => !!p);
  const st = getStatusStyle(task.status, stages);
  const customColor = !STATUS_STYLE[task.status] ? getStageColor(task.status, stages) : undefined;
  const chatCount = commentCounts[task.id] ?? 0;

  const openReworkPopup = (incrementIfExisting = true) => {
    setReworkDate(task.qualityReworkAt || new Date().toISOString().slice(0, 10));
    setReworkNote(task.qualityReworkNote ?? "");
    const base = task.qualityRework ?? 0;
    setReworkCount(incrementIfExisting ? base + 1 : Math.max(1, base));
    setReworkPopupOpen(true);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent onClick={(e) => e.stopPropagation()} className={cn("max-h-[90vh] gap-0 overflow-hidden p-0", chatOpen ? "sm:max-w-5xl" : "sm:max-w-2xl")}>
        <div className={cn("h-1.5 w-full", !customColor && st.dot)} style={customColor ? { backgroundColor: customColor } : undefined} />
        <div className={cn("flex max-h-[calc(90vh-6px)] flex-col", chatOpen && "lg:grid lg:grid-cols-[1fr_360px]")}>
          <div className={cn("max-h-[calc(90vh-6px)] overflow-y-auto bg-background", chatOpen && mobileTab === "chat" && "hidden lg:block")}>
          <DialogHeader className="space-y-2.5 border-b border-border bg-gradient-to-b from-muted/50 to-card px-6 pb-4 pt-5 text-left">
            <p className="pr-8 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {companyOf(task.projectCode)?.name} • {task.projectCode}{phase ? ` • ${phase.name}` : ""}
            </p>
            <DialogTitle className="pr-8 text-xl font-bold leading-snug tracking-tight">{task.title}</DialogTitle>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-primary px-1.5 py-0.5 text-[11px] font-bold text-primary-foreground">Rev. {revOf(task)}</span>
                <DocTypeBadge type={task.docType} />
                <StatusBadge status={task.status} />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant={activeTimer?.taskId === task.id ? "destructive" : "outline"}
                  className="h-8"
                  onClick={() => {
                    if (activeTimer?.taskId === task.id) {
                      const log = stopTimer(task.assignees[0]);
                      if (log) toast.success(`${log.hours.toFixed(2)}h registradas no histórico!`);
                    } else {
                      startTimer(task.id);
                      toast.info("Cronômetro iniciado");
                    }
                  }}
                >
                  {activeTimer?.taskId === task.id ? <><Square className="h-3 w-3 fill-current" />Parar</> : <><Play className="h-3.5 w-3.5" />Iniciar</>}
                </Button>
                <Button
                  size="sm"
                  variant={task.completedAt ? "secondary" : "outline"}
                  className="h-8"
                  onClick={() => {
                    toggleCompleteTask(task.id);
                    toast.success(task.completedAt ? "Documento reaberto!" : "Documento concluído!");
                  }}
                >
                  {task.completedAt ? <><RotateCcw className="h-3.5 w-3.5" />Reabrir</> : <><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />Concluir</>}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={(task.qualityRework ?? 0) > 0 ? "secondary" : "outline"}
                  className="h-8 gap-1.5 border-status-rework/40 text-status-rework hover:bg-status-rework/10"
                  onClick={() => openReworkPopup(true)}
                  title="Adicionar Retrabalho Qualidade"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span>Retrabalho</span>
                </Button>
                <Button size="sm" variant="outline" className="h-8" onClick={() => { onClose(); onEdit(task); }}><Pencil className="h-3.5 w-3.5" />Editar</Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => {
                    if (!window.confirm(`Mover o card "${task.title}" e todas as suas revisões para a Lixeira?`)) return;
                    deleteTask(task.id);
                    onClose();
                    toastDeleted("Card movido para a Lixeira", undo);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />Excluir card
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={chatOpen ? "default" : "outline"}
                  className="h-8 gap-1.5"
                  onClick={() => {
                    const next = !chatOpen;
                    setChatOpen(next);
                    if (next) setMobileTab("chat");
                  }}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Chat</span>
                  <span className={cn("rounded-full px-1.5 py-0.2 text-[10px] font-bold", chatOpen ? "bg-primary-foreground/20 text-primary-foreground" : "bg-primary/15 text-primary")}>
                    {chatCount}
                  </span>
                </Button>
              </div>
            </div>
          </DialogHeader>
          <div className="space-y-4 p-6">
          <div className="divide-y divide-border/70 rounded-xl border border-border bg-card px-4 shadow-xs">
            <Row icon={Building2} label="Cliente">{companyOf(task.projectCode)?.name ?? "—"}</Row>
            <Row icon={Briefcase} label="Projeto">{formatProjectLine(task.projectCode, project?.name) || "—"}</Row>
            {phase && <Row icon={Layers} label="Fase">{phase.name}</Row>}
            <Row icon={FileText} label="Disciplina"><span className="inline-flex items-center gap-2"><DocTypeBadge type={task.docType} />{docLabel(task.docType)}</span></Row>
            <Row icon={Hash} label="Código SANDECH"><CopyableCode value={task.sandechCode} label="Código SANDECH" /></Row>
            <Row icon={Hash} label="Código Cliente"><CopyableCode value={task.clientCode} label="Código Cliente" /></Row>
            <Row icon={Users} label="Responsáveis">
              <div className="flex flex-wrap items-center gap-2">
                <AssigneePicker task={task} />
                {people.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {people.map((p) => p.name).join(", ")}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">Desalocado / Sem responsável</span>
                )}
              </div>
            </Row>
            <Row icon={CalendarDays} label="Prazo">
              {task.startDate && task.dueDate
                ? `${fmtDate(task.startDate)} → ${fmtDate(task.dueDate)}`
                : task.dueDate
                  ? fmtDate(task.dueDate)
                  : task.startDate
                    ? `${fmtDate(task.startDate)} → Sem prazo`
                    : "Sem prazo"}
            </Row>
            <Row icon={Link2} label="GED">{task.gedeUrl ? <span className="flex items-center gap-2"><GedeLink url={task.gedeUrl} /><span className="break-all text-xs text-muted-foreground">{task.gedeUrl}</span></span> : "—"}</Row>
            <Row icon={FolderOpen} label="Caminho">{task.folderPath ? <span className="flex items-center gap-2"><FolderCopy path={task.folderPath} /><code className="break-all text-xs">{task.folderPath}</code></span> : "—"}</Row>
          </div>
          {((task.qualityRework ?? 0) > 0 || task.qualityReworkNote?.trim()) && (
            <section className="space-y-1.5 rounded-xl border border-status-rework/40 border-l-4 border-l-status-rework bg-status-rework/10 p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-status-rework">
                  <ShieldAlert className="h-4 w-4" />
                  Retrabalho Qualidade ({Math.max(1, task.qualityRework ?? 1)}x)
                </h3>
                <div className="flex items-center gap-2">
                  {task.qualityReworkAt && (
                    <span className="rounded bg-status-rework/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-status-rework">
                      Data: {fmtDate(task.qualityReworkAt)}
                    </span>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-status-rework hover:bg-status-rework/15"
                    onClick={() => openReworkPopup(false)}
                  >
                    <Pencil className="mr-1 h-3 w-3" />Editar
                  </Button>
                </div>
              </div>
              <p className="text-sm text-foreground">
                <span className="font-semibold">Motivo: </span>
                {task.qualityReworkNote?.trim() ? task.qualityReworkNote : <span className="text-muted-foreground">Sem motivo anotado.</span>}
              </p>
            </section>
          )}
          <section className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Tag className="h-3.5 w-3.5" />Subtags</h3>
            <div className="flex flex-wrap gap-1.5">
              {availableSubtags.map((tag) => {
                const active = (task.subtags ?? []).some((s) => s.toLowerCase() === tag.toLowerCase());
                const color = getSubtagColor(tag, subtagColors);
                return (
                  <span key={tag} className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/20 pr-1.5">
                    <button
                      type="button"
                      onClick={() => toggleTaskSubtag(task.id, tag)}
                      style={active ? { borderColor: color, backgroundColor: `${color}24`, color } : undefined}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-xs font-medium transition",
                        !active && "border-transparent text-muted-foreground hover:bg-accent",
                      )}
                    >
                      {tag}
                    </button>
                    <label
                      title={`Alterar cor da subtag ${tag}`}
                      className="relative inline-block h-3.5 w-3.5 shrink-0 cursor-pointer rounded-full border border-black/20 shadow-xs"
                      style={{ backgroundColor: color }}
                    >
                      <input
                        type="color"
                        value={color}
                        onChange={(e) => setSubtagColor(tag, e.target.value)}
                        aria-label={`Alterar cor da subtag ${tag}`}
                        className="sr-only"
                      />
                    </label>
                  </span>
                );
              })}
            </div>
            <div className="flex gap-2">
              <Input
                className="h-8 text-xs"
                placeholder="Nova subtag..."
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const created = addSubtag(newTag);
                    if (created) {
                      if (!(task.subtags ?? []).some((s) => s.toLowerCase() === created.toLowerCase())) toggleTaskSubtag(task.id, created);
                      setNewTag("");
                    }
                  }
                }}
                maxLength={40}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  const created = addSubtag(newTag);
                  if (!created) return;
                  if (!(task.subtags ?? []).some((s) => s.toLowerCase() === created.toLowerCase())) toggleTaskSubtag(task.id, created);
                  setNewTag("");
                }}
              >
                <Plus className="mr-1 h-3.5 w-3.5" />Criar subtag
              </Button>
            </div>
          </section>
          <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><NotebookPen className="h-3.5 w-3.5" />Descrição / Observações</h3>
              {!editingNotes && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-xs"
                  onClick={() => { setDraftNotes(task.notes ?? ""); setEditingNotes(true); }}
                >
                  <Pencil className="h-3 w-3" />Editar
                </Button>
              )}
            </div>
            {editingNotes ? (
              <div className="space-y-2">
                <Textarea
                  rows={4}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  maxLength={2000}
                  autoFocus
                />
                <div className="flex justify-end gap-1.5">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditingNotes(false)}><X className="mr-1 h-3.5 w-3.5" />Cancelar</Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      upsertTask({ ...task, notes: draftNotes });
                      setEditingNotes(false);
                      toast.success("Descrição atualizada!");
                    }}
                  >
                    <Check className="mr-1 h-3.5 w-3.5" />Salvar descrição
                  </Button>
                </div>
              </div>
            ) : (
              <div
                onClick={() => { setDraftNotes(task.notes ?? ""); setEditingNotes(true); }}
                title="Clique para editar a descrição"
                className="cursor-text whitespace-pre-wrap rounded-lg border border-border bg-muted/50 p-3 text-sm transition hover:border-primary/40"
              >
                {task.notes?.trim() ? task.notes : <span className="text-muted-foreground">Sem descrição. Clique para adicionar...</span>}
              </div>
            )}
          </section>
          <div className="rounded-xl border border-border bg-card p-4 shadow-xs"><ChecklistEditor task={task} /></div>
          <section className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <History className="h-3.5 w-3.5" />Histórico de Etapas & Responsáveis
              </p>
              {(task.lastElaborators?.length ?? 0) > 0 && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  Elaborado por: {task.lastElaborators!.map((id) => personById(id)?.name.split(" ")[0] ?? id).join(", ")}
                </span>
              )}
            </div>
            {(task.stageHistory?.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhuma movimentação registrada ainda. Ao mover entre etapas (Elaboração → Verificação → Em Aprovação → Qualidade), o histórico aparecerá aqui e retornará automaticamente para o(s) elaborador(es) ao entrar em Qualidade.</p>
            ) : (
              <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-1 text-xs">
                {[...task.stageHistory!].reverse().map((ev) => {
                  const who = ev.assignees.map((id) => personById(id)?.name ?? id).join(", ") || "Sem responsável";
                  const when = new Date(ev.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
                  return (
                    <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={ev.stage} />
                        <span className="font-medium text-foreground">{who}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        {when}{ev.by ? ` · por ${ev.by.split(" ")[0]}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          </div>
          </div>
          {chatOpen && (
            <div className="flex max-h-[calc(90vh-6px)] flex-col border-t border-border lg:border-l lg:border-t-0">
              <div className="flex items-center gap-1 border-b border-border bg-muted/40 p-2 lg:hidden">
                <Button type="button" size="sm" variant={mobileTab === "details" ? "default" : "ghost"} className="h-7 flex-1 text-xs" onClick={() => setMobileTab("details")}>
                  Detalhes
                </Button>
                <Button type="button" size="sm" variant={mobileTab === "chat" ? "default" : "ghost"} className="h-7 flex-1 text-xs" onClick={() => setMobileTab("chat")}>
                  Chat ({chatCount})
                </Button>
              </div>
              <TaskChatPanel
                taskId={task.id}
                currentPersonId={currentPersonId}
                onClose={() => { setChatOpen(false); setMobileTab("details"); }}
                className={cn(mobileTab !== "chat" && "hidden lg:flex")}
              />
            </div>
          )}
        </div>
        {reworkPopupOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            onClick={(e) => { e.stopPropagation(); setReworkPopupOpen(false); }}
          >
            <div
              className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-base font-bold text-status-rework">
                  <ShieldAlert className="h-4 w-4" />
                  Retrabalho Qualidade
                </h3>
                <button
                  type="button"
                  onClick={() => setReworkPopupOpen(false)}
                  aria-label="Fechar"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="rework-date">Data do Retrabalho</Label>
                  <Input
                    id="rework-date"
                    type="date"
                    value={reworkDate}
                    onChange={(e) => setReworkDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rework-count">Ocorrências</Label>
                  <Input
                    id="rework-count"
                    type="number"
                    min={0}
                    max={99}
                    value={reworkCount}
                    onChange={(e) => setReworkCount(Math.max(0, Math.min(99, Number(e.target.value) || 0)))}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rework-note">Motivo anotado</Label>
                <Textarea
                  id="rework-note"
                  rows={3}
                  placeholder="Descreva o motivo do retrabalho..."
                  value={reworkNote}
                  onChange={(e) => setReworkNote(e.target.value)}
                  maxLength={300}
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setReworkPopupOpen(false)}>
                  Cancelar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    upsertTask({
                      ...task,
                      qualityRework: reworkCount,
                      qualityReworkAt: reworkCount > 0 ? (reworkDate || new Date().toISOString().slice(0, 10)) : undefined,
                      qualityReworkNote: reworkNote.trim() || undefined,
                    });
                    setReworkPopupOpen(false);
                    toast.success("Retrabalho Qualidade salvo!");
                  }}
                >
                  Salvar Retrabalho
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
