import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, format, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, ArrowLeft, ArrowRight, Bell, Calendar, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Copy, ExternalLink, Flame, GripVertical, KanbanSquare, ListTodo, MessageSquare, PauseCircle, Pencil, Play, Plus, Search, ShieldAlert, Square, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { PRIORITIES, daysUntil, fmtDate, formatCompanyProject, getPersonColor, getStageColor, getStatusStyle, getSubtagColor, initials, isOverdue, isQualityRework, isTaskHold, personById, revOf, STATUS_STYLE, useTasks, type Task, type TimeLog } from "@/lib/tasks";
import {
  buildFreeActivitySuggestions,
  buildWeeklyTimeSummary,
  CORPORATIVO_TASK_ID,
  FREE_ENTRY_TYPE_SUGGESTIONS,
  isFreeLogId,
  LIVRE_TASK_ID,
  parseDecimalHours,
  roundHours,
} from "@/lib/timeSummary";
import { useHorizontalAutoScroll } from "@/lib/useHorizontalAutoScroll";
import { ChecklistEditor, CardChecklist } from "./Checklist";
import { buildEmissionCardIndex, findCardForEmission } from "@/lib/emissionCardMatch";
import { usePlannedEmissions, type PlannedEmission } from "@/lib/plannedEmissions";
import { formatRelativeTime, useMentionNotifications } from "@/lib/taskChat";
import { AssigneePicker, DocTypeBadge, DueDate, FolderCopy, GedeLink, PriorityBadge, StatusSelect, copyPath } from "./Shared";
import { TaskViewDialog } from "./TaskViewDialog";
import { WeekNavigator } from "./WeekNavigator";

function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  alert,
  active,
  onClick,
}: {
  label: string;
  value: number;
  sub?: string | undefined;
  icon: typeof ListTodo;
  alert?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full rounded-xl border border-border bg-card p-5 text-left shadow-card transition hover:shadow-card-hover",
        alert && value > 0 && "border-status-rework/50 bg-status-rework/5",
        active && "ring-2 ring-primary border-primary",
      )}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <Icon className={cn("h-5 w-5 text-primary", alert && value > 0 && "text-status-rework")} />
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <p className={cn("text-3xl font-bold tracking-tight", alert && value > 0 && "text-status-rework")}>{value}</p>
        {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
      </div>
    </button>
  );
}

const fmtHours = roundHours;
const localToday = () => format(new Date(), "yyyy-MM-dd");
const isCorpId = isFreeLogId;

const ENG_QUOTES = [
  "Fator de segurança 2.0: um café forte antes de abrir qualquer P&ID.",
  "Se a conta não fechar, arredonda o π para 3 e confia no coeficiente de cagaço.",
  "Na engenharia, nada é impossível — só precisa de mais uma revisão.",
  "Documentação em dia é o verdadeiro cálculo estrutural da paz.",
  "Se funcionou de primeira na planilha, desconfie e revise a fórmula.",
  "Quem nunca brigou com uma tolerância de 0,1 mm não sabe o que é emoção.",
  "Rev. 0 é esperança; Rev. C é experiência.",
];

export function HomeView({ me, onEdit }: { me: string; onEdit: (t: Task) => void }) {
  const { tasks, allTasks, people, projects, companyOf, phaseOf, stages, subtagColors, timeLogs, addTimeLog, updateTimeLog, deleteTimeLog, toggleCompleteTask, toggleQualityRework, upsertTask, updateChecklist, reorderPersonalTasks, activeTimer, startTimer, stopTimer, assignmentNotifications, markAssignmentRead, clearAssignmentNotifications } = useTasks();
  const { notifications: mentionNotifications, markRead: markMentionRead, markAllRead: markAllMentionsRead } = useMentionNotifications(me);
  const { emissions } = usePlannedEmissions();
  const [detail, setDetail] = useState<Task | null>(null);
  const [detailChatOpen, setDetailChatOpen] = useState(false);
  const [notifyPopup, setNotifyPopup] = useState<"overdue" | "rework" | "quality" | "hours" | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);
  const [checkedEmissions, setCheckedEmissions] = useState<Record<string, string | boolean>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const raw = localStorage.getItem("projecthub-emissions-checked-v1");
      return raw ? (JSON.parse(raw) as Record<string, string | boolean>) : {};
    } catch {
      return {};
    }
  });

  // Time tracking form state
  const [logMode, setLogMode] = useState<"card" | "livre">("card");
  const [docSearch, setDocSearch] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [freeTitle, setFreeTitle] = useState("");
  const [freeType, setFreeType] = useState("Corporativo");
  const [freeProject, setFreeProject] = useState("");
  const [workDate, setWorkDate] = useState(localToday);
  const [hoursInput, setHoursInput] = useState("1");
  const [logNotes, setLogNotes] = useState("");
  const [emptyCellKey, setEmptyCellKey] = useState<string | null>(null);
  const [emptyCellHours, setEmptyCellHours] = useState("");
  const [emptyCellNotes, setEmptyCellNotes] = useState("");
  const [weekOffset, setWeekOffset] = useState(0);
  const [kpiFilter, setKpiFilter] = useState<"all" | "mine" | "quality" | "rework" | "critical" | "soon">("all");
  const [sortMode, setSortMode] = useState<"manual" | "auto" | "priority" | "status">(() => {
    if (typeof window === "undefined") return "manual";
    try {
      const saved = localStorage.getItem(`projecthub-home-sort-${me}`);
      if (saved === "auto" || saved === "manual" || saved === "priority" || saved === "status") return saved;
      if (saved === "date") return "auto";
    } catch {}
    return "manual";
  });
  const setAndSaveSortMode = (next: "manual" | "auto" | "priority" | "status") => {
    setSortMode(next);
    try { localStorage.setItem(`projecthub-home-sort-${me}`, next); } catch {}
  };
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleVal, setEditingTitleVal] = useState("");
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editHours, setEditHours] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [cellPopoverKey, setCellPopoverKey] = useState<string | null>(null);
  const [cellEditLogId, setCellEditLogId] = useState<string | null>(null);
  const [cellHours, setCellHours] = useState("");
  const [cellNotes, setCellNotes] = useState("");
  const [cellDate, setCellDate] = useState("");
  const [nowTime, setNowTime] = useState(() => new Date());
  const carouselRef = useRef<HTMLDivElement>(null);
  const { updateFromClientX, stopAutoScroll } = useHorizontalAutoScroll(carouselRef);

  useEffect(() => {
    const id = window.setInterval(() => setNowTime(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hasRework = isQualityRework;

  const person = personById(me);
  const mine = tasks.filter((t) => t.assignees.includes(me));
  const openMine = mine.filter((t) => !t.completedAt && t.status !== "Aprovado");
  const open = openMine;
  const qualityList = open.filter((t) => t.status === "Qualidade");
  const reworkList = open.filter(hasRework);
  const criticalList = open.filter((t) => t.priority === "Crítica");
  const soon = open.filter((t) => daysUntil(t.dueDate) <= 3);
  const late = open.filter((t) => daysUntil(t.dueDate) < 0).length;

  const { latestWeek, myWeeklyEmissions, emissionTaskIds } = useMemo(() => {
    if (emissions.length === 0) {
      return { latestWeek: null as number | null, myWeeklyEmissions: [] as Array<{ emission: PlannedEmission; task: Task }>, emissionTaskIds: new Set<string>() };
    }
    const maxWeek = Math.max(...emissions.map((e) => e.week_number));
    let manualMap: Record<string, string> = {};
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("projecthub-emissions-linked-cards-v1");
        manualMap = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      } catch {
        manualMap = {};
      }
    }
    const myById = new Map(mine.map((t) => [t.id, t]));
    const myCodes = buildEmissionCardIndex(mine);

    const matched: Array<{ emission: PlannedEmission; task: Task }> = [];
    const ids = new Set<string>();
    for (const e of emissions) {
      if (e.week_number !== maxWeek) continue;
      const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
      const manualTask = manualMap[key] ? myById.get(manualMap[key]!) : undefined;
      const autoTask = findCardForEmission(myCodes, e.sandech_code);
      const task = manualTask ?? autoTask;
      if (task) {
        matched.push({ emission: e, task });
        ids.add(task.id);
      }
    }
    return { latestWeek: maxWeek, myWeeklyEmissions: matched, emissionTaskIds: ids };
  }, [emissions, mine]);

  const toggleEmissionCheck = (e: PlannedEmission) => {
    const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
    setCheckedEmissions((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = new Date().toISOString().slice(0, 10);
      }
      try {
        localStorage.setItem("projecthub-emissions-checked-v1", JSON.stringify(next));
        window.dispatchEvent(new Event("projecthub-emissions-check-changed"));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const visibleDocs = useMemo(() => {
    if (kpiFilter === "mine") return openMine;
    if (kpiFilter === "quality") return qualityList;
    if (kpiFilter === "rework") return reworkList;
    if (kpiFilter === "critical") return criticalList;
    if (kpiFilter === "soon") return soon;
    return open;
  }, [kpiFilter, open, openMine, qualityList, reworkList, criticalList, soon]);

  const queue = useMemo(() => {
    const stageOrder = new Map(stages.map((s, idx) => [s.name, s.orderIndex ?? idx]));
    return [...visibleDocs].sort((a, b) => {
      // Cards em Hold SEMPRE vão para o final da fila (em qualquer modo)
      const byHold = Number(isTaskHold(a)) - Number(isTaskHold(b));
      if (byHold !== 0) return byHold;

      if (sortMode === "manual") {
        const oa = a.personalOrder ?? Number.MAX_SAFE_INTEGER;
        const ob = b.personalOrder ?? Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
      } else if (sortMode === "priority") {
        const byPrio = PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority);
        if (byPrio !== 0) return byPrio;
      } else if (sortMode === "status") {
        const sa = stageOrder.get(a.status) ?? 999;
        const sb = stageOrder.get(b.status) ?? 999;
        if (sa !== sb) return sa - sb;
      }
      // Organização Automática (e desempate): Prazo (sem prazo ao final dos ativos) -> Prioridade -> Código/Título
      const da = a.dueDate || "9999-12-31";
      const db = b.dueDate || "9999-12-31";
      const byDate = da.localeCompare(db);
      if (byDate !== 0) return byDate;
      const byPrio = PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority);
      if (byPrio !== 0) return byPrio;
      return (a.sandechCode || a.title).localeCompare(b.sandechCode || b.title);
    });
  }, [visibleDocs, sortMode, stages]);

  const moveCardOrder = (taskId: string, dir: -1 | 1) => {
    const ids = queue.map((t) => t.id);
    const idx = ids.indexOf(taskId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= ids.length) return;
    [ids[idx], ids[target]] = [ids[target]!, ids[idx]!];
    setAndSaveSortMode("manual");
    reorderPersonalTasks(ids);
  };

  const handleDropCard = (targetTaskId: string) => {
    stopAutoScroll();
    if (!draggedTaskId || draggedTaskId === targetTaskId) {
      setDraggedTaskId(null);
      setDragOverTaskId(null);
      return;
    }
    const ids = queue.map((t) => t.id);
    const fromIdx = ids.indexOf(draggedTaskId);
    const toIdx = ids.indexOf(targetTaskId);
    if (fromIdx >= 0 && toIdx >= 0) {
      const [moved] = ids.splice(fromIdx, 1);
      if (moved) ids.splice(toIdx, 0, moved);
      setAndSaveSortMode("manual");
      reorderPersonalTasks(ids);
    }
    setDraggedTaskId(null);
    setDragOverTaskId(null);
  };

  const toggleKpi = (target: "mine" | "quality" | "rework" | "critical" | "soon") => {
    setKpiFilter((cur) => (cur === target ? "all" : target));
    carouselRef.current?.scrollTo({ left: 0, behavior: "smooth" });
  };
  const hour = nowTime.getHours();
  const hello = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const today = nowTime.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  const clockStr = nowTime.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const quoteIdx = (nowTime.getDate() + me.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % ENG_QUOTES.length;
  const engQuote = ENG_QUOTES[quoteIdx]!;

  // Searchable documents for time logging (assigned first; searching matches any open task)
  const searchableDocs = useMemo(() => {
    const q = docSearch.toLowerCase().trim();
    const assigned = tasks.filter((t) => !t.completedAt && t.assignees.includes(me));
    if (!q) return assigned;
    const pool = tasks.filter((t) => !t.completedAt);
    return pool.filter((t) =>
      `${t.title} ${t.projectCode} ${t.docType} ${t.sandechCode ?? ""} ${t.clientCode ?? ""}`.toLowerCase().includes(q),
    );
  }, [tasks, docSearch, me]);

  const freeSuggestions = useMemo(
    () => buildFreeActivitySuggestions(timeLogs, allTasks, projects),
    [timeLogs, allTasks, projects],
  );

  const activeDocId = isCorpId(selectedTaskId) || (selectedTaskId && searchableDocs.some((t) => t.id === selectedTaskId))
    ? selectedTaskId
    : searchableDocs[0]?.id ?? CORPORATIVO_TASK_ID;

  const parseHoursValue = parseDecimalHours;

  const syncWeekToDate = (isoDate: string) => {
    const [yy, mm, dd] = isoDate.split("-").map(Number);
    if (yy && mm && dd) {
      const targetWeekStart = startOfWeek(new Date(yy, mm - 1, dd), { weekStartsOn: 1 });
      const curBase = startOfWeek(new Date(), { weekStartsOn: 1 });
      const diffWeeks = Math.round((targetWeekStart.getTime() - curBase.getTime()) / (7 * 86400000));
      if (diffWeeks !== weekOffset) setWeekOffset(diffWeeks);
    }
  };

  const handleAddLog = () => {
    const h = parseHoursValue(hoursInput);
    if (!workDate) { toast.error("Informe a data"); return; }
    if (!Number.isFinite(h) || h <= 0 || h > 24) { toast.error("Informe uma quantidade válida de horas (ex: 1,5)"); return; }
    const rounded = fmtHours(h);

    if (logMode === "livre") {
      if (!freeTitle.trim()) {
        toast.error("Informe o nome da atividade (ex.: Reunião MC-SP)");
        return;
      }
      if (!freeType.trim()) {
        toast.error("Informe o tipo/categoria (ex.: Corporativo, Coordenação, Reunião)");
        return;
      }
      addTimeLog({
        taskId: LIVRE_TASK_ID,
        personId: me,
        workDate,
        hours: rounded,
        notes: logNotes.trim() || undefined,
        customTitle: freeTitle.trim(),
        entryType: freeType.trim(),
        projectLabel: freeProject.trim() || undefined,
      });
      syncWeekToDate(workDate);
      setFreeTitle("");
      setFreeProject("");
      setLogNotes("");
      toast.success(`${String(rounded).replace(".", ",")}h registradas!`);
      return;
    }

    if (!activeDocId) { toast.error("Selecione um documento"); return; }
    if (isCorpId(activeDocId) && !logNotes.trim()) {
      toast.error("Descreva a atividade corporativa (ex.: Reunião semanal)");
      return;
    }
    addTimeLog({
      taskId: activeDocId,
      personId: me,
      workDate,
      hours: rounded,
      notes: logNotes.trim() || undefined,
      ...(isCorpId(activeDocId) ? { customTitle: logNotes.trim(), entryType: "Corporativo" } : {}),
    });
    syncWeekToDate(workDate);
    setLogNotes("");
    toast.success(`${String(rounded).replace(".", ",")}h registradas!`);
  };

  // Personalized time logs for selected collaborator
  const myTimeLogs = useMemo(
    () => timeLogs.filter((l) => !l.personId || l.personId === me),
    [timeLogs, me],
  );

  // Weekly summary calculation
  const weekStartDate = useMemo(() => {
    const base = startOfWeek(new Date(), { weekStartsOn: 1 });
    return addDays(base, weekOffset * 7);
  }, [weekOffset]);

  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = addDays(weekStartDate, i);
    return {
      key: format(d, "yyyy-MM-dd"),
      label: format(d, "EEE", { locale: ptBR }),
      dayNum: format(d, "dd/MM"),
    };
  }), [weekStartDate]);

  const weekLogs = useMemo(() => {
    const from = weekDays[0]!.key;
    const to = weekDays[6]!.key;
    return myTimeLogs.filter((l) => l.workDate >= from && l.workDate <= to);
  }, [myTimeLogs, weekDays]);

  const weeklySummary = useMemo(
    () => buildWeeklyTimeSummary(weekLogs, allTasks, weekDays.map((d) => d.key)),
    [weekLogs, allTasks, weekDays],
  );
  const weeklyByDoc = weeklySummary.rows;
  const weekTotalHours = weeklySummary.grandTotal;

  const copyWeeklySummary = () => {
    if (weeklyByDoc.length === 0) { toast.error("Nenhum apontamento nesta semana"); return; }
    const fmtH = (v: number) => `${String(fmtHours(v)).replace(".", ",")} h`;
    const header = `Resumo Semanal (${weekDays[0]!.dayNum} a ${weekDays[6]!.dayNum}) — ${person?.name ?? "Colaborador"}`;
    const sep = "----------------------------------------";
    const lines = weeklyByDoc.map((r) => {
      const proj = r.subtitle || "—";
      const docCode = r.task?.sandechCode;
      const doc = docCode ? `${docCode} - ${r.docName}` : r.docName;
      return `• ${proj} | ${doc}: ${fmtH(r.total)}`;
    });
    const footer = `Total Geral da Semana: ${fmtH(weekTotalHours)}`;
    void copyPath([header, sep, ...lines, sep, footer].join("\n"), "Resumo da semana copiado!");
  };

  const myNewAssignments = useMemo(
    () => assignmentNotifications.filter((n) => n.toPersonId === me && !n.read),
    [assignmentNotifications, me],
  );
  const unreadMentions = useMemo(
    () => mentionNotifications.filter((n) => !n.is_read),
    [mentionNotifications],
  );
  const myOverdueDocs = useMemo(
    () => openMine.filter(isOverdue),
    [openMine],
  );
  const qualityDocs = useMemo(
    () => tasks.filter((t) => !t.completedAt && t.status === "Qualidade" && t.assignees.includes(me)),
    [tasks, me],
  );
  const myReworkDocs = useMemo(
    () => openMine.filter(hasRework),
    [openMine],
  );
  const loggedToday = useMemo(() => {
    const todayStr = localToday();
    return timeLogs.some((l) => l.personId === me && l.workDate === todayStr);
  }, [timeLogs, me]);

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span style={{ backgroundColor: getPersonColor(person, people) }} className="grid h-14 w-14 shrink-0 place-items-center rounded-full text-lg font-bold text-white">{person ? initials(person.name) : "?"}</span>
            <div className="min-w-0">
              <h2 className="text-2xl font-bold tracking-tight">{hello}, {person?.name.split(" ")[0]}</h2>
              <p className="text-xs italic text-primary/90">“{engQuote}”</p>
              <p className="mt-1 text-sm text-muted-foreground">{person?.role} · <span className="capitalize">{today}</span></p>
              <p className="mt-0.5 text-sm">Você tem <b>{open.length}</b> documentos em aberto, <b>{soon.length}</b> vencendo nos próximos 3 dias{late > 0 && <>, e <b className="text-destructive">{late} atrasado(s)</b></>}.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2 font-mono text-lg font-bold text-primary">
            <Clock className="h-4 w-4" />
            <span>{clockStr}</span>
          </div>
        </div>

        {(unreadMentions.length > 0 || myNewAssignments.length > 0 || myOverdueDocs.length > 0 || myReworkDocs.length > 0 || qualityDocs.length > 0 || !loggedToday) && (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Bell className="h-3.5 w-3.5 text-primary" />Notificações para você
                {unreadMentions.length > 0 && (
                  <span className="rounded-full bg-primary px-1.5 py-0.2 text-[10px] font-bold text-primary-foreground">
                    {unreadMentions.length}
                  </span>
                )}
              </span>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {unreadMentions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllMentionsRead()}
                    className="rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary hover:bg-primary/20"
                  >
                    Marcar todas como lidas
                  </button>
                )}
                {myOverdueDocs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNotifyPopup("overdue")}
                    className="rounded-full bg-destructive/10 px-2.5 py-0.5 font-semibold text-destructive hover:bg-destructive/20"
                  >
                    {myOverdueDocs.length} atrasado(s)
                  </button>
                )}
                {myReworkDocs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNotifyPopup("rework")}
                    className="rounded-full bg-status-rework/15 px-2.5 py-0.5 font-semibold text-status-rework hover:bg-status-rework/25"
                  >
                    {myReworkDocs.length} em Retrabalho
                  </button>
                )}
                {qualityDocs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNotifyPopup("quality")}
                    className="rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary hover:bg-primary/20"
                  >
                    {qualityDocs.length} em Qualidade
                  </button>
                )}
                {!loggedToday && (
                  <button
                    type="button"
                    onClick={() => setNotifyPopup("hours")}
                    className="rounded-full bg-amber-500/10 px-2.5 py-0.5 font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                  >
                    Nenhuma hora apontada hoje
                  </button>
                )}
                {myNewAssignments.length > 0 && (
                  <button
                    type="button"
                    onClick={() => clearAssignmentNotifications(me)}
                    className="text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
                  >
                    Limpar atribuições
                  </button>
                )}
              </div>
            </div>
            {unreadMentions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {unreadMentions.map((n) => {
                  const target = tasks.find((t) => t.id === n.task_id);
                  return (
                    <div
                      key={n.id}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void markMentionRead(n.id);
                          if (target) {
                            setDetailChatOpen(true);
                            setDetail(target);
                          } else {
                            toast.error("Card não encontrado.");
                          }
                        }}
                        className="flex min-w-0 items-center gap-1.5 text-left hover:underline"
                      >
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        <span className="truncate">
                          <b className="text-blue-700 dark:text-blue-300">{n.sender_name}</b> mencionou você em{" "}
                          <b>{target?.title ?? "Tarefa"}</b>:{" "}
                          <span className="text-muted-foreground">&ldquo;{n.message_preview}&rdquo;</span>
                        </span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">{formatRelativeTime(n.created_at)}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Marcar menção como lida"
                        onClick={() => void markMentionRead(n.id)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {myReworkDocs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {myReworkDocs.slice(0, 4).map((t) => (
                  <button
                    key={`rw-${t.id}`}
                    type="button"
                    onClick={() => setDetail(t)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-status-rework/40 bg-status-rework/10 px-2.5 py-1 text-left text-xs hover:bg-status-rework/20"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-status-rework" />
                    <span>
                      <b>Retrabalho:</b> {t.title}
                      {t.qualityReworkNote ? <span className="text-muted-foreground"> — {t.qualityReworkNote}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {myNewAssignments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {myNewAssignments.slice(0, 6).map((n) => {
                  const target = tasks.find((t) => t.id === n.taskId);
                  return (
                    <div
                      key={n.id}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs",
                        n.action === "removed"
                          ? "border-status-rework/40 bg-status-rework/10"
                          : "border-primary/30 bg-primary/5",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          markAssignmentRead(n.id);
                          if (target) setDetail(target);
                        }}
                        className="text-left hover:underline"
                      >
                        <b className={n.action === "removed" ? "text-status-rework" : "text-primary"}>{n.fromPersonName.split(" ")[0]}</b>{" "}
                        {n.action === "removed" ? "retirou" : "atribuiu"} <b>{n.taskTitle}</b> {n.action === "removed" ? "de você" : "a você"}
                      </button>
                      <button
                        type="button"
                        aria-label="Dispensar notificação"
                        onClick={() => markAssignmentRead(n.id)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Atribuídas a mim"
          value={openMine.length}
          sub={`${mine.length} no total · filtrar`}
          icon={ListTodo}
          active={kpiFilter === "mine"}
          onClick={() => toggleKpi("mine")}
        />
        <Kpi
          label="Em Qualidade"
          value={qualityList.length}
          sub={qualityList.length > 0 ? "Checar aprovação" : "Nenhum"}
          icon={Clock}
          active={kpiFilter === "quality"}
          onClick={() => toggleKpi("quality")}
        />
        <Kpi
          label="Em Retrabalho"
          value={reworkList.length}
          sub={reworkList.length > 0 ? "Requer correção" : "Nenhum"}
          icon={AlertTriangle}
          alert
          active={kpiFilter === "rework"}
          onClick={() => toggleKpi("rework")}
        />
        <Kpi
          label="Críticas"
          value={criticalList.length}
          sub={criticalList.length > 0 ? "Prioridade crítica · filtrar" : "Nenhuma crítica"}
          icon={Flame}
          alert
          active={kpiFilter === "critical"}
          onClick={() => toggleKpi("critical")}
        />
      </div>

      {/* Cards visíveis diretamente no painel com rolagem horizontal */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Meus documentos ({queue.length})
            </h3>
            {kpiFilter !== "all" && (
              <button
                type="button"
                onClick={() => setKpiFilter("all")}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/20"
              >
                Filtro: {kpiFilter === "mine" ? "Atribuídas a mim" : kpiFilter === "quality" ? "Em Qualidade" : kpiFilter === "rework" ? "Em Retrabalho" : kpiFilter === "critical" ? "Críticas" : "Atrasadas / ≤ 3d"}
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={sortMode === "auto" ? "default" : "outline"}
              className="h-7 text-xs"
              onClick={() => setAndSaveSortMode(sortMode === "auto" ? "manual" : "auto")}
            >
              {sortMode === "auto" ? "Organização Automática: Ativa" : "Organizar automaticamente"}
            </Button>
            <Select value={sortMode} onValueChange={(v) => setAndSaveSortMode(v as typeof sortMode)}>
              <SelectTrigger className="h-7 w-[195px] text-xs" aria-label="Modo de ordenação">
                <SelectValue placeholder="Modo de ordenação" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Ordem manual (personalizada)</SelectItem>
                <SelectItem value="auto">Automática (Prazo + Prioridade)</SelectItem>
                <SelectItem value="priority">Maior prioridade</SelectItem>
                <SelectItem value="status">Etapa / Status</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1">
            <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label="Rolar para a esquerda"
                onClick={() => carouselRef.current?.scrollBy({ left: -380, behavior: "smooth" })}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-7 w-7"
                aria-label="Rolar para a direita"
                onClick={() => carouselRef.current?.scrollBy({ left: 380, behavior: "smooth" })}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
        {queue.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-card">Tudo em dia!</div>
        ) : (
          <div
            ref={carouselRef}
            onDragOver={(e) => {
              if (!draggedTaskId) return;
              e.preventDefault();
              updateFromClientX(e.clientX);
            }}
            onDrop={() => stopAutoScroll()}
            onDragEnd={() => stopAutoScroll()}
            className={cn("kanban-scroll flex gap-4 overflow-x-auto pb-3", !draggedTaskId && "snap-x snap-mandatory")}
          >
            {queue.map((t, idx) => {
              const st = getStatusStyle(t.status, stages);
              const stageColor = getStageColor(t.status, stages);
              const customBorder = !STATUS_STYLE[t.status] ? stageColor : undefined;
              const isHold = (t.subtags ?? []).some((s) => s.trim().toUpperCase() === "HOLD");
              const holdColor = getSubtagColor("HOLD", subtagColors);
              const phase = phaseOf(t.phaseId);
              return (
                <article
                  key={t.id}
                  draggable={queue.length > 1}
                  onDragStart={(e) => {
                    setDraggedTaskId(t.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", t.id);
                  }}
                  onDragOver={(e) => {
                    if (!draggedTaskId) return;
                    updateFromClientX(e.clientX);
                    if (draggedTaskId === t.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverTaskId !== t.id) setDragOverTaskId(t.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverTaskId === t.id) setDragOverTaskId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropCard(t.id);
                  }}
                  onDragEnd={() => {
                    stopAutoScroll();
                    setDraggedTaskId(null);
                    setDragOverTaskId(null);
                  }}
                  onClick={() => { setDetailChatOpen(false); setDetail(t); }}
                  style={{
                    borderLeftColor: isHold ? holdColor : (customBorder ?? stageColor),
                    borderTopColor: isHold ? holdColor : `${stageColor}45`,
                    borderRightColor: isHold ? holdColor : `${stageColor}45`,
                    borderBottomColor: isHold ? holdColor : `${stageColor}45`,
                    boxShadow: isHold ? `0 0 0 2px ${holdColor}40` : undefined,
                  }}
                  className={cn(
                    "flex w-[330px] shrink-0 snap-start cursor-pointer flex-col gap-2.5 rounded-xl border border-l-[6px] bg-card p-4 shadow-card transition hover:shadow-card-hover sm:w-[360px]",
                    st.border,
                    draggedTaskId === t.id && "opacity-50 scale-[0.98]",
                    dragOverTaskId === t.id && "ring-2 ring-primary border-primary",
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
                    <div className="flex min-w-0 items-center gap-1">
                      {queue.length > 1 && (
                        <span title="Arraste para reordenar" className="cursor-grab text-muted-foreground/70 hover:text-foreground active:cursor-grabbing">
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                      )}
                      <p className="truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                        {formatCompanyProject(companyOf(t.projectCode)?.name, t.projectCode)}{phase ? ` • ${phase.name}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {queue.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            aria-label="Mover card para a esquerda"
                            onClick={() => moveCardOrder(t.id, -1)}
                            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === queue.length - 1}
                            aria-label="Mover card para a direita"
                            onClick={() => moveCardOrder(t.id, 1)}
                            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <span className="rounded bg-primary px-1.5 py-0.5 text-[11px] font-bold text-primary-foreground">Rev. {revOf(t)}</span>
                      {emissionTaskIds.has(t.id) && latestWeek !== null && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                          Emissão S{latestWeek}
                        </span>
                      )}
                      <DocTypeBadge type={t.docType} />
                    </div>
                  </div>
                  {t.sandechCode && <p className="truncate font-mono text-[11px] font-medium text-muted-foreground">{t.sandechCode}</p>}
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
                      <h4 className="text-sm font-semibold leading-snug">{t.title}</h4>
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
                  {isQualityRework(t) && (
                    <span className="inline-flex w-fit items-center gap-1 rounded-md border border-status-rework/50 bg-status-rework/15 px-2 py-0.5 text-[11px] font-semibold text-status-rework">
                      <ShieldAlert className="h-3 w-3" />Retrabalho Qualidade
                    </span>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
                    <StatusSelect task={t} />
                    <PriorityBadge priority={t.priority} task={t} />
                  </div>
                  <CardChecklist task={t} />
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <DueDate task={t} />
                      <GedeLink url={t.gedeUrl} />
                      <FolderCopy path={t.folderPath} />
                    </div>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <Button
                        type="button"
                        size="sm"
                        variant={activeTimer?.taskId === t.id ? "destructive" : "outline"}
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => {
                          if (activeTimer?.taskId === t.id) {
                            const log = stopTimer(me);
                            if (log) toast.success(`${log.hours.toFixed(2)}h registradas no histórico!`);
                          } else {
                            startTimer(t.id);
                            toast.info("Cronômetro iniciado");
                          }
                        }}
                      >
                        {activeTimer?.taskId === t.id ? <><Square className="h-3 w-3 fill-current" />Parar</> : <><Play className="h-3 w-3" />Iniciar</>}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1 px-2 text-xs text-emerald-700 hover:bg-emerald-500/10"
                        title="Concluir documento"
                        onClick={() => {
                          toggleCompleteTask(t.id);
                          toast.success("Documento concluído!");
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />Concluir
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className={cn("h-7 w-7", isQualityRework(t) && "bg-status-rework/15 text-status-rework")}
                        title={isQualityRework(t) ? "Remover Retrabalho Qualidade" : "Marcar Retrabalho Qualidade"}
                        aria-label="Retrabalho Qualidade"
                        aria-pressed={isQualityRework(t)}
                        onClick={() => toggleQualityRework(t.id)}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => onEdit(t)}
                      >
                        <Pencil className="h-3 w-3" />Editar
                      </Button>
                      <AssigneePicker task={t} />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {myWeeklyEmissions.length > 0 && latestWeek !== null && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              <Calendar className="h-4 w-4 text-primary" />
              Emissões da Semana (S{latestWeek}) · Atribuídas a você ({myWeeklyEmissions.length})
            </h3>
          </div>
          <div className="divide-y divide-border rounded-lg border border-border">
            {myWeeklyEmissions.map(({ emission: e, task }) => {
              const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
              const checked = Boolean(checkedEmissions[key]);
              const gedUrl = e.ged_link || task.gedeUrl || "";
              return (
                <div
                  key={e.id}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-muted/30",
                    checked && "bg-emerald-500/5",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm font-medium text-foreground", checked && "line-through opacity-70")}>
                      <span className="mr-2 font-mono text-xs font-semibold text-primary">{e.sandech_code}</span>
                      {e.title}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {gedUrl && (
                      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" asChild>
                        <a href={gedUrl} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>GED</span>
                        </a>
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => { setDetailChatOpen(false); setDetail(task); }}
                    >
                      <KanbanSquare className="h-3.5 w-3.5 text-primary" />
                      <span>Abrir Card</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={checked ? "default" : "outline"}
                      onClick={() => toggleEmissionCheck(e)}
                      className={cn("h-8 gap-1.5 text-xs", checked && "bg-emerald-600 text-white hover:bg-emerald-700")}
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{checked ? "Checado" : "Check"}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Apontamento Diário de Horas + Resumo Semanal */}
      <div className="grid gap-6 lg:grid-cols-5">
        <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Apontamento Diário de Horas</h3>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLogMode("card")}
                className={cn("rounded-md px-2.5 py-1 font-medium transition", logMode === "card" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
              >
                Card do Kanban
              </button>
              <button
                type="button"
                onClick={() => setLogMode("livre")}
                className={cn("rounded-md px-2.5 py-1 font-medium transition", logMode === "livre" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
              >
                + Apontamento livre
              </button>
            </div>
          </div>
          <div className="space-y-3">
            {logMode === "card" ? (
              <>
                <div className="space-y-1.5">
                  <Label>Buscar documento (código ou nome)</Label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input className="pl-8 text-sm" placeholder="Filtrar por código SANDECH, projeto ou título..." value={docSearch} onChange={(e) => setDocSearch(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Documento</Label>
                  <Select value={activeDocId} onValueChange={setSelectedTaskId}>
                    <SelectTrigger><SelectValue placeholder="Selecione um documento" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CORPORATIVO_TASK_ID}>CORPORATIVO — Reunião / Atividade interna / Outros</SelectItem>
                      {searchableDocs.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.sandechCode ? `${t.sandechCode} · ` : `${t.projectCode} [${t.docType}] · `}{t.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label>Nome da atividade *</Label>
                  <Input
                    list="free-activity-names"
                    placeholder="Ex.: Reunião MC-SP, Organizar Intime, Apoio TI..."
                    value={freeTitle}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFreeTitle(val);
                      const match = freeSuggestions.find((s) => s.label.toLowerCase() === val.trim().toLowerCase());
                      if (match) {
                        setFreeType(match.entryType);
                        if (match.projectLabel) setFreeProject(match.projectLabel);
                      }
                    }}
                    maxLength={140}
                  />
                  <datalist id="free-activity-names">
                    {freeSuggestions.map((s, idx) => (
                      <option key={`${s.label}-${idx}`} value={s.label}>{s.projectLabel ? `${s.entryType} · ${s.projectLabel}` : s.entryType}</option>
                    ))}
                  </datalist>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Tipo / Categoria *</Label>
                    <Input
                      list="free-activity-types"
                      placeholder="Ex.: Corporativo, Coordenação..."
                      value={freeType}
                      onChange={(e) => setFreeType(e.target.value)}
                      maxLength={60}
                    />
                    <datalist id="free-activity-types">
                      {FREE_ENTRY_TYPE_SUGGESTIONS.map((t) => <option key={t} value={t} />)}
                    </datalist>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {FREE_ENTRY_TYPE_SUGGESTIONS.slice(0, 4).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setFreeType(t)}
                          className={cn("rounded border px-1.5 py-0.5 text-[10px] transition", freeType === t ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground hover:bg-muted")}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Projeto / Contexto (opcional)</Label>
                    <Input
                      list="free-activity-projects"
                      placeholder="Ex.: GM-76695, SANDECH..."
                      value={freeProject}
                      onChange={(e) => setFreeProject(e.target.value)}
                      maxLength={80}
                    />
                    <datalist id="free-activity-projects">
                      {projects.map((p) => <option key={p.code} value={p.name ? `${p.code} ${p.name}` : p.code} />)}
                    </datalist>
                  </div>
                </div>
              </>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Data</Label>
                <Input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Horas (ex: 1,5)</Label>
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="ex: 1,5"
                  value={hoursInput}
                  onChange={(e) => setHoursInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddLog();
                    }
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{logMode === "card" && isCorpId(activeDocId) ? "Descrição da atividade corporativa (obrigatório)" : "Observação (opcional)"}</Label>
              <Input
                placeholder={logMode === "livre" || isCorpId(activeDocId) ? "Detalhes adicionais (opcional)..." : "Ex.: elaboração da folha de dados"}
                value={logNotes}
                onChange={(e) => setLogNotes(e.target.value)}
                maxLength={200}
              />
            </div>
            <Button type="button" className="w-full" onClick={handleAddLog}><Plus className="mr-1.5 h-4 w-4" />Registrar horas</Button>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Lançamentos da semana</p>
              <span className="text-[11px] text-muted-foreground">{weekDays[0]!.dayNum} – {weekDays[6]!.dayNum}</span>
            </div>
            {weekLogs.length === 0 ? (
              <p className="rounded-md border border-dashed border-border py-4 text-center text-xs text-muted-foreground">
                Nenhum lançamento nesta semana.
              </p>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                {weekLogs.map((l) => {
                  const isCorp = isCorpId(l.taskId);
                  const t = isCorp ? null : allTasks.find((x) => x.id === l.taskId);
                  const isEditing = editingLogId === l.id;
                  const resolvedTitle = t?.title ?? l.taskTitle;
                  const titleLabel = isCorp
                    ? `${l.customTitle?.trim() || (l.notes?.trim() ? l.notes.trim() : "Corporativo")}${l.entryType ? ` [${l.entryType}]` : ""}${l.projectLabel ? ` · ${l.projectLabel}` : ""}`
                    : (resolvedTitle ? `${resolvedTitle}${t?.deletedAt ? " (excluído)" : ""}` : `Documento (${l.taskId})`);
                  return (
                    <div key={l.id} className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs">
                      {isEditing ? (
                        <div className="space-y-1.5">
                          <p className="truncate font-medium">{titleLabel}</p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Input
                              type="date"
                              className="h-7 w-32 text-xs"
                              value={editDate}
                              onChange={(e) => setEditDate(e.target.value)}
                              aria-label="Editar data"
                            />
                            <Input
                              type="text"
                              inputMode="decimal"
                              placeholder="Horas"
                              className="h-7 w-20 text-xs"
                              value={editHours}
                              onChange={(e) => setEditHours(e.target.value)}
                              aria-label="Editar horas"
                            />
                            <Input
                              className="h-7 min-w-[110px] flex-1 text-xs"
                              placeholder="Observação"
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              maxLength={200}
                            />
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 text-emerald-600"
                              aria-label="Salvar horas"
                              onClick={() => {
                                if (!editDate) {
                                  toast.error("Informe uma data válida");
                                  return;
                                }
                                const h = Number(editHours.replace(",", "."));
                                if (!Number.isFinite(h) || h <= 0 || h > 24) {
                                  toast.error("Informe horas válidas (0.01 a 24)");
                                  return;
                                }
                                updateTimeLog(l.id, { workDate: editDate, hours: Math.round(h * 100) / 100, notes: editNotes.trim() || undefined });
                                setEditingLogId(null);
                                toast.success("Lançamento atualizado!");
                              }}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                            <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Cancelar edição" onClick={() => setEditingLogId(null)}>
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{titleLabel}</p>
                            <p className="text-[11px] text-muted-foreground">{l.workDate.split("-").reverse().join("/")} · <b>{fmtHours(l.hours)}h</b>{!isCorp && l.notes ? ` · ${l.notes}` : ""}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6"
                              aria-label="Editar lançamento"
                              onClick={() => {
                                setEditingLogId(l.id);
                                setEditDate(l.workDate);
                                setEditHours(String(l.hours));
                                setEditNotes(l.notes ?? "");
                              }}
                            >
                              <Pencil className="h-3 w-3" />
                            </Button>
                            <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={() => deleteTimeLog(l.id)} aria-label="Excluir lançamento">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Resumo da Semana</h3>
              <p className="text-xs text-muted-foreground">
                {weekDays[0]!.dayNum} a {weekDays[6]!.dayNum} · Total: <b className="text-foreground">{weekTotalHours}h</b>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <WeekNavigator
                weekOffset={weekOffset}
                onChange={setWeekOffset}
                weekStartDate={weekStartDate}
                weekEndDate={addDays(weekStartDate, 6)}
              />
              <Button type="button" size="sm" variant="secondary" onClick={copyWeeklySummary}><Copy className="mr-1.5 h-3.5 w-3.5" />Copiar resumo</Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-border text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Documento</th>
                  {weekDays.map((d) => (
                    <th key={d.key} className="px-2 py-2 text-center font-semibold capitalize">
                      <div>{d.label}</div>
                      <div className="text-[10px] font-normal">{d.dayNum}</div>
                    </th>
                  ))}
                  <th className="py-2 pl-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {weeklyByDoc.map((row) => (
                  <tr key={row.key}>
                    <td className="max-w-[220px] py-2.5 pr-3">
                      <p className="truncate font-medium text-foreground">
                        {row.docName}{!row.isFree && row.task?.deletedAt ? " (excluído)" : ""}
                      </p>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">
                        {row.isFree ? row.subtitle : (row.task?.sandechCode || row.task?.projectCode || row.subtitle || "—")}
                      </p>
                    </td>
                    {weekDays.map((d) => {
                      const val = row.byDay[d.key];
                      const cellLogs = row.logsByDay[d.key] ?? [];
                      const popKey = `${row.key}::${d.key}`;
                      const openCell = cellPopoverKey === popKey;
                      const openEmpty = emptyCellKey === popKey;
                      const submitEmptyCell = () => {
                        const h = parseDecimalHours(emptyCellHours);
                        if (!Number.isFinite(h) || h <= 0 || h > 24) {
                          toast.error("Informe uma quantidade válida de horas (ex: 1,5)");
                          return;
                        }
                        addTimeLog({
                          taskId: row.taskId,
                          personId: me,
                          workDate: d.key,
                          hours: h,
                          notes: emptyCellNotes.trim() || undefined,
                          ...(row.isFree ? {
                            customTitle: row.docName,
                            entryType: row.entryType || "Atividade livre",
                            projectLabel: row.projectLabel,
                          } : {}),
                        });
                        toast.success(`${String(h).replace(".", ",")}h registradas em ${d.dayNum}!`);
                        setEmptyCellKey(null);
                        setEmptyCellHours("");
                        setEmptyCellNotes("");
                      };
                      return (
                        <td key={d.key} className="px-2 py-2.5 text-center tabular-nums">
                          {val ? (
                            <Popover
                              open={openCell}
                              onOpenChange={(o) => {
                                if (o) {
                                  setCellPopoverKey(popKey);
                                  const first = cellLogs[0];
                                  if (cellLogs.length === 1 && first) {
                                    setCellEditLogId(first.id);
                                    setCellHours(String(first.hours));
                                    setCellNotes(first.notes ?? "");
                                    setCellDate(first.workDate);
                                  } else {
                                    setCellEditLogId(null);
                                  }
                                } else {
                                  setCellPopoverKey(null);
                                  setCellEditLogId(null);
                                }
                              }}
                            >
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  title="Clique para editar ou gerenciar lançamentos deste dia"
                                  className="rounded px-1.5 py-0.5 font-semibold text-primary transition hover:bg-primary/15 hover:underline"
                                >
                                  {fmtHours(val)}h
                                </button>
                              </PopoverTrigger>
                              <PopoverContent align="center" className="w-72 space-y-2.5 p-3 text-left text-xs">
                                <div className="flex items-center justify-between border-b border-border pb-1.5">
                                  <span className="font-semibold text-foreground">{d.label} ({d.dayNum})</span>
                                  <span className="text-[11px] text-muted-foreground">{cellLogs.length} lançamento(s)</span>
                                </div>
                                <div className="max-h-52 space-y-2 overflow-y-auto">
                                  {cellLogs.map((cl) => {
                                    const editingThis = cellEditLogId === cl.id;
                                    const saveCell = () => {
                                      const h = Number(cellHours.replace(",", "."));
                                      if (!Number.isFinite(h) || h < 0 || h > 24) {
                                        toast.error("Informe horas válidas (0 a 24)");
                                        return;
                                      }
                                      if (h === 0) {
                                        deleteTimeLog(cl.id);
                                        toast.success("Lançamento excluído!");
                                        setCellEditLogId(null);
                                        if (cellLogs.length <= 1) setCellPopoverKey(null);
                                        return;
                                      }
                                      if (!cellDate) {
                                        toast.error("Informe a data");
                                        return;
                                      }
                                      updateTimeLog(cl.id, {
                                        workDate: cellDate,
                                        hours: fmtHours(h),
                                        notes: cellNotes.trim() || undefined,
                                      });
                                      toast.success("Horas atualizadas!");
                                      setCellEditLogId(null);
                                      if (cellLogs.length === 1) setCellPopoverKey(null);
                                    };
                                    return editingThis ? (
                                      <div
                                        key={cl.id}
                                        className="space-y-1.5 rounded-md border border-primary/40 bg-muted/30 p-2"
                                        onKeyDown={(ev) => {
                                          if (ev.key === "Enter") { ev.preventDefault(); saveCell(); }
                                          else if (ev.key === "Escape") { ev.preventDefault(); setCellEditLogId(null); if (cellLogs.length === 1) setCellPopoverKey(null); }
                                        }}
                                      >
                                        <div className="flex items-center gap-1.5">
                                          <Input
                                            type="text"
                                            inputMode="decimal"
                                            placeholder="Horas"
                                            autoFocus
                                            value={cellHours}
                                            onChange={(ev) => setCellHours(ev.target.value)}
                                            className="h-7 w-20 text-xs"
                                            aria-label="Horas"
                                          />
                                          <Input
                                            type="date"
                                            value={cellDate}
                                            onChange={(ev) => setCellDate(ev.target.value)}
                                            className="h-7 flex-1 text-xs"
                                            aria-label="Data"
                                          />
                                        </div>
                                        <Input
                                          value={cellNotes}
                                          onChange={(ev) => setCellNotes(ev.target.value)}
                                          placeholder="Observação (opcional)"
                                          className="h-7 text-xs"
                                          maxLength={200}
                                        />
                                        <div className="flex items-center justify-between gap-1">
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-6 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                                            onClick={() => {
                                              deleteTimeLog(cl.id);
                                              toast.success("Lançamento excluído!");
                                              setCellEditLogId(null);
                                              if (cellLogs.length <= 1) setCellPopoverKey(null);
                                            }}
                                          >
                                            <Trash2 className="mr-1 h-3 w-3" />Excluir
                                          </Button>
                                          <div className="flex gap-1">
                                            <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => { setCellEditLogId(null); if (cellLogs.length === 1) setCellPopoverKey(null); }}>
                                              Cancelar
                                            </Button>
                                            <Button type="button" size="sm" className="h-6 px-2 text-[11px]" onClick={saveCell}>
                                              <Check className="mr-1 h-3 w-3" />Salvar
                                            </Button>
                                          </div>
                                        </div>
                                      </div>
                                    ) : (
                                      <div key={cl.id} className="flex items-center justify-between gap-2 rounded border border-border/70 bg-muted/20 px-2 py-1.5">
                                        <div className="min-w-0 flex-1">
                                          <p className="font-semibold text-foreground">{fmtHours(cl.hours)}h</p>
                                          {cl.notes && <p className="truncate text-[10px] text-muted-foreground">{cl.notes}</p>}
                                        </div>
                                        <div className="flex shrink-0 items-center gap-0.5">
                                          <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="h-6 w-6"
                                            aria-label="Editar lançamento"
                                            onClick={() => {
                                              setCellEditLogId(cl.id);
                                              setCellHours(String(cl.hours));
                                              setCellNotes(cl.notes ?? "");
                                              setCellDate(cl.workDate);
                                            }}
                                          >
                                            <Pencil className="h-3 w-3" />
                                          </Button>
                                          <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="h-6 w-6 text-destructive"
                                            aria-label="Excluir lançamento"
                                            onClick={() => {
                                              deleteTimeLog(cl.id);
                                              toast.success("Lançamento excluído");
                                            }}
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </Button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </PopoverContent>
                            </Popover>
                          ) : (
                            <Popover
                              open={openEmpty}
                              onOpenChange={(o) => {
                                if (o) {
                                  setEmptyCellKey(popKey);
                                  setEmptyCellHours("");
                                  setEmptyCellNotes("");
                                } else {
                                  setEmptyCellKey(null);
                                }
                              }}
                            >
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  title="Clique para adicionar horas neste dia"
                                  aria-label={`Adicionar horas em ${d.dayNum} para ${row.docName}`}
                                  className="group/empty inline-flex h-6 w-8 cursor-pointer items-center justify-center rounded text-muted-foreground/50 transition hover:bg-primary/15 hover:text-primary"
                                >
                                  <span className="group-hover/empty:hidden">—</span>
                                  <Plus className="hidden h-3.5 w-3.5 group-hover/empty:inline" />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent align="center" className="w-64 space-y-2 p-3 text-left text-xs">
                                <div className="border-b border-border pb-1.5">
                                  <p className="font-semibold text-foreground">{d.label} ({d.dayNum})</p>
                                  <p className="truncate text-[11px] text-muted-foreground">{row.docName}</p>
                                </div>
                                <div
                                  className="space-y-2"
                                  onKeyDown={(ev) => {
                                    if (ev.key === "Enter") { ev.preventDefault(); submitEmptyCell(); }
                                    else if (ev.key === "Escape") { ev.preventDefault(); setEmptyCellKey(null); }
                                  }}
                                >
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    placeholder="Horas (ex: 1,5)"
                                    autoFocus
                                    value={emptyCellHours}
                                    onChange={(ev) => setEmptyCellHours(ev.target.value)}
                                    className="h-8 text-xs"
                                    aria-label="Horas a adicionar"
                                  />
                                  <Input
                                    placeholder="Observação (opcional)"
                                    value={emptyCellNotes}
                                    onChange={(ev) => setEmptyCellNotes(ev.target.value)}
                                    className="h-7 text-xs"
                                    maxLength={200}
                                  />
                                  <div className="flex justify-end gap-1.5">
                                    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setEmptyCellKey(null)}>
                                      Cancelar
                                    </Button>
                                    <Button type="button" size="sm" className="h-7 px-2.5 text-[11px]" onClick={submitEmptyCell}>
                                      <Check className="mr-1 h-3 w-3" />Salvar
                                    </Button>
                                  </div>
                                </div>
                              </PopoverContent>
                            </Popover>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pl-2 text-right font-bold tabular-nums text-foreground">
                      <Popover
                        open={cellPopoverKey === `${row.key}::TOTAL`}
                        onOpenChange={(o) => {
                          setCellPopoverKey(o ? `${row.key}::TOTAL` : null);
                          setCellEditLogId(null);
                        }}
                      >
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            title="Clique para ver/editar todos os lançamentos deste documento na semana"
                            className="rounded px-1.5 py-0.5 font-bold hover:bg-muted hover:underline"
                          >
                            {fmtHours(row.total)}h
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-72 space-y-2 p-3 text-left text-xs">
                          <p className="border-b border-border pb-1.5 font-semibold">Lançamentos na semana ({row.allLogs.length})</p>
                          <div className="max-h-52 space-y-1.5 overflow-y-auto">
                            {row.allLogs.map((cl) => (
                              <div key={cl.id} className="flex items-center justify-between gap-2 rounded border border-border/70 bg-muted/20 px-2 py-1">
                                <div className="min-w-0 flex-1">
                                  <p className="font-medium">{cl.workDate.split("-").reverse().join("/")} · <b>{fmtHours(cl.hours)}h</b></p>
                                  {cl.notes && <p className="truncate text-[10px] text-muted-foreground">{cl.notes}</p>}
                                </div>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-6 w-6 text-destructive"
                                  onClick={() => { deleteTimeLog(cl.id); toast.success("Lançamento excluído"); }}
                                  aria-label="Excluir lançamento"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        </PopoverContent>
                      </Popover>
                    </td>
                  </tr>
                ))}
                {weeklyByDoc.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-sm text-muted-foreground">Nenhuma hora apontada nesta semana.</td>
                  </tr>
                )}
              </tbody>
              {weeklyByDoc.length > 0 && (
                <tfoot className="border-t-2 border-border font-bold">
                  <tr>
                    <td className="py-2.5 pr-3">Total da semana</td>
                    {weekDays.map((d) => {
                      const daySum = Math.round(weekLogs.filter((l) => l.workDate === d.key).reduce((a, b) => a + b.hours, 0) * 100) / 100;
                      return <td key={d.key} className="px-2 py-2.5 text-center tabular-nums">{daySum > 0 ? `${daySum}h` : "—"}</td>;
                    })}
                    <td className="py-2.5 pl-2 text-right tabular-nums text-primary">{weekTotalHours}h</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {weeklySummary.byTypeTotals.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Por tipo:</span>
              {weeklySummary.byTypeTotals.map((bt) => (
                <span key={bt.type} className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground">
                  {bt.type}: <b>{fmtHours(bt.hours)}h</b>
                </span>
              ))}
            </div>
          )}
        </section>
      </div>

      <TaskViewDialog
        task={detail}
        onClose={() => { setDetail(null); setDetailChatOpen(false); }}
        onEdit={onEdit}
        initialChatOpen={detailChatOpen}
        currentPersonId={me}
      />

      <Dialog open={notifyPopup !== null} onOpenChange={(o) => { if (!o) setNotifyPopup(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              {notifyPopup === "overdue" && `Documentos atrasados (${myOverdueDocs.length})`}
              {notifyPopup === "rework" && `Documentos em Retrabalho (${myReworkDocs.length})`}
              {notifyPopup === "quality" && `Documentos em Qualidade (${qualityDocs.length})`}
              {notifyPopup === "hours" && "Apontamento de horas"}
            </DialogTitle>
            <DialogDescription>
              {notifyPopup === "overdue" && "Estes documentos atribuídos a você estão com o prazo vencido."}
              {notifyPopup === "rework" && "Estes documentos atribuídos a você possuem retrabalho registrado."}
              {notifyPopup === "quality" && "Estes documentos estão na etapa de Qualidade aguardando checagem de aprovação."}
              {notifyPopup === "hours" && "Você ainda não registrou nenhuma hora trabalhada na data de hoje."}
            </DialogDescription>
          </DialogHeader>

          {notifyPopup === "hours" ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
              Use o bloco <b>Apontamento Diário</b> logo abaixo nesta tela para registrar suas horas de hoje.
            </p>
          ) : (
            <div className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {(notifyPopup === "overdue" ? myOverdueDocs : notifyPopup === "rework" ? myReworkDocs : qualityDocs).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setNotifyPopup(null);
                    setDetailChatOpen(false);
                    setDetail(t);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition hover:bg-muted/60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-foreground">
                      {t.sandechCode ? <span className="mr-1.5 font-mono text-primary">{t.sandechCode}</span> : null}
                      {t.title}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {t.projectCode} · {t.status}
                      {notifyPopup === "rework" && t.qualityReworkNote ? ` · ${t.qualityReworkNote}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">
                    {t.dueDate ? fmtDate(t.dueDate) : "—"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
