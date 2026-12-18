import { useRef, useState } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Layers, PauseCircle, Pencil, Play, Plus, RotateCcw, ShieldAlert, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { STATUS_STYLE, currentActorId, formatCompanyProject, getPersonColor, getStageColor, getStatusStyle, getSubtagColor, initials, isQualityRework, isTaskHold, revOf, useTasks, type Status, type Task } from "@/lib/tasks";
import { useHorizontalAutoScroll } from "@/lib/useHorizontalAutoScroll";
import { CardChecklist } from "./Checklist";
import { AssigneePicker, DocTypeBadge, DueDate, FolderCopy, GedeLink, PriorityBadge, StatusSelect, UnassignConfirmDialog, isSoleSelfUnassign } from "./Shared";
import { TaskViewDialog } from "./TaskViewDialog";
import { NewRevisionDialog, RevisionSelect, confirmDeleteRevision } from "./Revisions";

export type GroupBy = "status" | "person" | "project";
type Col = { key: string; title: string; sub?: string | undefined; dot?: string | undefined; color?: string | undefined; avatar?: string | undefined; avatarColor?: string | undefined; items: Task[] };

const UNASSIGNED = "__unassigned__";

export function KanbanView({ groupBy, me, hideRevisionLayers, showCompleted, onEdit, onNew }: { groupBy: GroupBy; me?: string; hideRevisionLayers?: boolean; showCompleted?: boolean; onEdit: (t: Task) => void; onNew: (s: Status) => void }) {
  const { filtered, people, companyOf, moveTask, upsertTask, projects, stages, subtagColors, swapRevision, deleteRevision, toggleQualityRework, toggleCompleteTask, activeTimer, startTimer, stopTimer } = useTasks();
  const isCardDone = (t: Task) => t.isLatestCompleted ?? Boolean(t.completedAt);
  const visibleTasks = showCompleted ? filtered : filtered.filter((t) => !isCardDone(t));
  const sortActiveFirst = (list: Task[]) =>
    [...list].sort((a, b) => Number(isCardDone(a)) - Number(isCardDone(b)) || Number(isTaskHold(a)) - Number(isTaskHold(b)));
  const [over, setOver] = useState<string | null>(null);
  const [revTask, setRevTask] = useState<Task | null>(null);
  const [viewTask, setViewTask] = useState<Task | null>(null);
  const [collapsedRevs, setCollapsedRevs] = useState<Record<string, boolean>>({});
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleVal, setEditingTitleVal] = useState("");
  const [pendingUnassignTask, setPendingUnassignTask] = useState<Task | null>(null);
  const kanbanRef = useRef<HTMLDivElement>(null);
  const { updateFromClientX, stopAutoScroll } = useHorizontalAutoScroll(kanbanRef);

  const stageNamesSet = new Set(stages.map((s) => s.name));
  const colStatus = (t: Task) => t.primaryStatus ?? t.status;
  const colAssignees = (t: Task) => t.primaryAssignees ?? t.assignees;
  const colProject = (t: Task) => t.primaryProjectCode ?? t.projectCode;

  let cols: Col[];
  if (groupBy === "status") {
    cols = stages.map((s, idx) => {
      const st = getStatusStyle(s.name, stages);
      const custom = !STATUS_STYLE[s.name] ? s.color : undefined;
      return {
        key: s.name,
        title: s.name,
        dot: custom ? undefined : st.dot,
        color: custom,
        items: sortActiveFirst(visibleTasks.filter((t) => (stageNamesSet.has(colStatus(t)) ? colStatus(t) === s.name : idx === 0))),
      };
    });
  } else if (groupBy === "person") {
    const peopleIds = new Set(people.map((p) => p.id));
    const unassignedItems = sortActiveFirst(visibleTasks.filter((t) => !colAssignees(t).some((id) => peopleIds.has(id))));
    cols = [
      ...people.map((p) => ({ key: p.id, title: p.name, sub: p.role, avatar: initials(p.name), avatarColor: getPersonColor(p, people), items: sortActiveFirst(visibleTasks.filter((t) => colAssignees(t).includes(p.id))) })),
      { key: UNASSIGNED, title: "Desalocado", sub: "Sem responsável atribuído", avatar: "?", items: unassignedItems },
    ];
  } else {
    const codes = [...new Set(visibleTasks.map((t) => colProject(t)))];
    cols = projects.filter((p) => codes.includes(p.code)).map((p) => ({ key: p.code, title: p.code, sub: `${companyOf(p.code)?.name ?? ""} · ${p.name}`, items: sortActiveFirst(visibleTasks.filter((t) => colProject(t) === p.code)) }));
  }

  const drop = (id: string, key: string) => {
    const t = filtered.find((x) => x.id === id);
    if (!t) return;
    if (groupBy === "status") moveTask(id, key as Status);
    else if (groupBy === "project") upsertTask({ ...t, projectCode: key });
    else if (key === UNASSIGNED) {
      const actor = me || currentActorId();
      if (isSoleSelfUnassign(t.assignees, [], actor)) {
        setPendingUnassignTask(t);
        return;
      }
      upsertTask({ ...t, assignees: [] });
    } else if (!t.assignees.includes(key)) upsertTask({ ...t, assignees: [key] });
  };

  return (
    <div
      ref={kanbanRef}
      onDragOver={(e) => updateFromClientX(e.clientX)}
      onDrop={() => stopAutoScroll()}
      onDragEnd={() => stopAutoScroll()}
      className="kanban-scroll flex h-[calc(100vh-240px)] min-h-[480px] gap-4 overflow-x-auto overflow-y-hidden pb-2"
    >
      {cols.map((c) => (
        <section key={c.key}
          onDragOver={(e) => { e.preventDefault(); setOver(c.key); }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (id) drop(id, c.key); setOver(null); }}
          className={cn("flex h-full w-[300px] shrink-0 flex-col rounded-xl border border-border bg-muted/60 p-3 transition-colors", over === c.key && "border-primary bg-accent")}>
          <header className="mb-3 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {(c.dot || c.color) && <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", c.dot)} style={c.color ? { backgroundColor: c.color } : undefined} />}
              {c.avatar && (
                <span
                  style={c.avatarColor ? { backgroundColor: c.avatarColor } : undefined}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-white"
                >
                  {c.avatar}
                </span>
              )}
              <div className="min-w-0">
                <h2 className="truncate font-semibold leading-tight">{c.title}</h2>
                {c.sub && <p className="truncate text-xs text-muted-foreground">{c.sub}</p>}
              </div>
              <span className="rounded-full bg-card px-2 text-xs text-muted-foreground">{c.items.length}</span>
            </div>
            {groupBy === "status" && <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => onNew(c.key as Status)} aria-label={`Novo documento em ${c.title}`}><Plus className="h-4 w-4" /></Button>}
          </header>
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
            {c.items.map((t) => {
              const hist = t.history ?? [];
              const n = hist.length;
              const back = hist[n - 1];
              const isCardCollapsed = hideRevisionLayers || Boolean(collapsedRevs[t.id]);
              const layers = isCardCollapsed ? [] : hist;
              const qr = isQualityRework(t);
              const cardStyle = getStatusStyle(t.status, stages);
              const stageColor = getStageColor(t.status, stages);
              const customBorder = !STATUS_STYLE[t.status] ? stageColor : undefined;
              const isHold = (t.subtags ?? []).some((s) => s.trim().toUpperCase() === "HOLD");
              const holdColor = getSubtagColor("HOLD", subtagColors);
              return (
               <div key={t.id} data-task-id={t.id} className="relative isolate" style={{ paddingTop: layers.length * 40 }}>
                 {layers.map((layer, index) => (
                   <Button key={layer.rev} type="button" variant="ghost" title={`Trazer a Rev. ${layer.rev} para frente`} aria-label={`Trazer a Rev. ${layer.rev} de ${t.title} para frente`} onClick={(e) => { e.stopPropagation(); swapRevision(t.id, layer.rev); }}
                     style={{ top: index * 40, zIndex: index + 1 }}
                     className={cn("absolute left-0 right-0 flex h-10 w-full items-start justify-start overflow-hidden rounded-t-lg rounded-b-none border border-border border-l-4 bg-card px-3 pt-2.5 pb-0 text-left shadow-card hover:bg-accent", getStatusStyle(layer.status, stages).border, layer.completedAt && "opacity-70 bg-muted/40")}>
                     <div className="flex h-5 w-full items-center justify-between gap-1">
                       <p className="min-w-0 truncate text-[11px] font-medium uppercase text-muted-foreground" title={formatCompanyProject(companyOf(layer.projectCode ?? t.projectCode)?.name, layer.projectCode ?? t.projectCode)}>{formatCompanyProject(companyOf(layer.projectCode ?? t.projectCode)?.name, layer.projectCode ?? t.projectCode)}</p>
                      <div className="flex items-center gap-1">
                         <span className="shrink-0 rounded bg-primary px-1.5 py-0.5 text-[11px] font-bold text-primary-foreground">Rev. {layer.rev}</span>
                         <DocTypeBadge type={layer.docType ?? t.docType} />
                      </div>
                    </div>
                   </Button>
                 ))}
              <ContextMenu>
              <ContextMenuTrigger asChild>
              <article
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                onClick={() => { if (!revTask) setViewTask(t); }}
                style={{
                  borderLeftColor: isHold ? holdColor : (customBorder ?? stageColor),
                  borderTopColor: isHold ? holdColor : `${stageColor}45`,
                  borderRightColor: isHold ? holdColor : `${stageColor}45`,
                  borderBottomColor: isHold ? holdColor : `${stageColor}45`,
                  boxShadow: isHold ? `0 0 0 2px ${holdColor}40` : undefined,
                }}
                className={cn(
                  "relative z-10 cursor-pointer space-y-2 rounded-lg border border-l-[6px] bg-card p-3 shadow-card transition hover:shadow-card-hover active:cursor-grabbing",
                  cardStyle.border,
                  t.completedAt && "opacity-70",
                )}
              >
                {isHold && (
                  <div
                    style={{ backgroundColor: holdColor }}
                    className="flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-white shadow-xs"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    <span>PARADO · HOLD</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{formatCompanyProject(companyOf(t.projectCode)?.name, t.projectCode)}</p>
                  <div className="flex items-center gap-1">
                    {t.completedAt && <span className="rounded bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">Concluído</span>}
                    <span className="inline-flex items-center gap-0.5 rounded bg-primary px-1.5 py-0.5 text-[11px] font-bold text-primary-foreground">
                      Rev. {revOf(t)}
                      {n > 0 && (
                        <button
                          type="button"
                          title={isCardCollapsed ? "Empilhar revisões antigas" : "Desempilhar revisões antigas"}
                          aria-label={isCardCollapsed ? "Empilhar revisões antigas" : "Desempilhar revisões antigas"}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedRevs((prev) => ({ ...prev, [t.id]: !isCardCollapsed }));
                          }}
                          className="ml-0.5 rounded p-0.5 hover:bg-primary-foreground/20"
                        >
                          {isCardCollapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
                        </button>
                      )}
                    </span>
                    <DocTypeBadge type={t.docType} />
                  </div>
                </div>
                {t.sandechCode && (
                  <p className="truncate font-mono text-[10px] font-medium text-muted-foreground">{t.sandechCode}</p>
                )}
                {editingTitleId === t.id ? (
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <Input
                      value={editingTitleVal}
                      autoFocus
                      maxLength={150}
                      className="h-7 text-sm font-semibold"
                      onChange={(e) => setEditingTitleVal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const v = editingTitleVal.trim();
                          if (v) upsertTask({ ...t, title: v });
                          setEditingTitleId(null);
                        } else if (e.key === "Escape") {
                          setEditingTitleId(null);
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-emerald-600"
                      onClick={() => {
                        const v = editingTitleVal.trim();
                        if (v) upsertTask({ ...t, title: v });
                        setEditingTitleId(null);
                      }}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div
                    className="group/title flex items-start justify-between gap-1"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditingTitleId(t.id);
                      setEditingTitleVal(t.title);
                    }}
                  >
                    <h3 className="text-sm font-semibold leading-snug">{t.title}</h3>
                    <button
                      type="button"
                      title="Editar título"
                      aria-label="Editar título"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingTitleId(t.id);
                        setEditingTitleVal(t.title);
                      }}
                      className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition hover:bg-accent hover:text-foreground group-hover/title:opacity-100"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                )}
                {t.activeRevisionId && t.latestRevision && t.activeRevisionId !== t.latestRevision && (
                  <p className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    Rev. {t.activeRevisionId} — {t.assignees.map((id) => people.find((p) => p.id === id)?.name).filter(Boolean).join(", ") || "Sem responsável"}
                  </p>
                )}
                {(t.subtags?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {t.subtags!.map((tag) => {
                      const color = getSubtagColor(tag, subtagColors);
                      return (
                        <span
                          key={tag}
                          style={{ borderColor: color, backgroundColor: `${color}22`, color }}
                          className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                        >
                          {tag}
                        </span>
                      );
                    })}
                  </div>
                )}
                {qr && <span className="inline-flex items-center gap-1 rounded-md border border-status-rework/50 bg-status-rework/15 px-2 py-0.5 text-[11px] font-semibold text-status-rework"><ShieldAlert className="h-3 w-3" />Retrabalho Qualidade</span>}
                {t.notes && <p className="line-clamp-2 text-xs text-muted-foreground">{t.notes}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusSelect task={t} />
                    <RevisionSelect task={t} />
                  </div>
                  <PriorityBadge priority={t.priority} task={t} />
                </div>
                <CardChecklist task={t} />
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                  <div className="flex items-center gap-1.5"><GedeLink url={t.gedeUrl} /><FolderCopy path={t.folderPath} /><DueDate task={t} /></div>
                  <div className="flex items-center gap-1">
                    <Button
                      size="icon"
                      variant={activeTimer?.taskId === t.id ? "destructive" : "ghost"}
                      className="h-7 w-7"
                      title={activeTimer?.taskId === t.id ? "Parar e salvar horas" : "Iniciar contagem de horas"}
                      aria-label={activeTimer?.taskId === t.id ? "Parar cronômetro" : "Iniciar cronômetro"}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (activeTimer?.taskId === t.id) {
                          const log = stopTimer(me);
                          if (log) toast.success(`${log.hours.toFixed(2)}h registradas!`);
                        } else {
                          startTimer(t.id);
                          toast.info("Cronômetro iniciado");
                        }
                      }}
                    >
                      {activeTimer?.taskId === t.id ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3.5 w-3.5" />}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-700"
                      title={t.completedAt ? "Reabrir card" : "Concluir card"}
                      aria-label={t.completedAt ? "Reabrir card" : "Concluir card"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCompleteTask(t.id);
                        toast.success(t.completedAt ? "Card reaberto!" : "Card concluído!");
                      }}
                    >
                      {t.completedAt ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    </Button>
                    <Button size="icon" variant="ghost" className={cn("h-7 w-7", qr && "bg-status-rework/15 text-status-rework")} title={qr ? "Remover Retrabalho Qualidade" : "Registrar Retrabalho Qualidade"} aria-label="Registrar Retrabalho Qualidade" aria-pressed={qr} onClick={(e) => { e.stopPropagation(); toggleQualityRework(t.id); }}><ShieldAlert className="h-3.5 w-3.5" /></Button>
                    <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={(e) => { e.stopPropagation(); setViewTask(null); setRevTask(t); }}><Layers className="h-3 w-3" />Nova Rev</Button>
                    <AssigneePicker task={t} />
                  </div>
                </div>
                 {back && <Button type="button" variant="link" onClick={(e) => { e.stopPropagation(); swapRevision(t.id, back.rev); }} className="h-auto p-0 text-[11px] text-muted-foreground underline-offset-2 hover:text-primary hover:underline">🗂 {n} revis{n === 1 ? "ão anterior" : "ões anteriores"}</Button>}
              </article>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem onSelect={() => { toggleCompleteTask(t.id); toast.success(t.completedAt ? "Card reaberto!" : "Card concluído!"); }}><CheckCircle2 className="mr-2 h-3.5 w-3.5 text-emerald-600" />{t.completedAt ? "Reabrir card" : "Concluir card"}</ContextMenuItem>
                <ContextMenuItem onSelect={() => toggleQualityRework(t.id)}><ShieldAlert className="mr-2 h-3.5 w-3.5" />{qr ? "Remover Retrabalho Qualidade" : "Registrar Retrabalho Qualidade"}</ContextMenuItem>
                <ContextMenuItem onSelect={() => { setViewTask(null); setRevTask(t); }}><Layers className="mr-2 h-3.5 w-3.5" />Nova Rev</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem className="text-destructive focus:text-destructive" onSelect={() => confirmDeleteRevision(t, null, deleteRevision)}><Trash2 className="mr-2 h-3.5 w-3.5" />Excluir esta revisão</ContextMenuItem>
              </ContextMenuContent>
              </ContextMenu>
              </div>
            ); })}
            {c.items.length === 0 && <p className="py-8 text-center text-xs text-muted-foreground">Arraste documentos para cá</p>}
          </div>
        </section>
      ))}
      <TaskViewDialog task={revTask ? null : viewTask} onClose={() => setViewTask(null)} onEdit={onEdit} />
      <NewRevisionDialog task={revTask} onClose={() => setRevTask(null)} />
      <UnassignConfirmDialog
        open={Boolean(pendingUnassignTask)}
        onOpenChange={(o) => { if (!o) setPendingUnassignTask(null); }}
        onConfirm={() => {
          if (!pendingUnassignTask) return;
          upsertTask({ ...pendingUnassignTask, assignees: [] });
          toast.info("Você saiu do card — ele foi movido para Desalocados.");
          setPendingUnassignTask(null);
        }}
      />
    </div>
  );
}
