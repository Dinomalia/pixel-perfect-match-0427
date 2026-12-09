import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, differenceInCalendarDays, format, isValid, isWeekend, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, CalendarDays, CheckSquare, ChevronDown, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, Scissors, Search, Send, Settings, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { fmtDate, getPersonColor, getStageColor, getStatusStyle, initials, STATUS_STYLE, useTasks, type Task } from "@/lib/tasks";
import { usePlannedEmissions, type PlannedEmission } from "@/lib/plannedEmissions";
import { buildEmissionCardIndex, findCardForEmission } from "@/lib/emissionCardMatch";
import { dateKey, deliveryAlert, ganttStart, personalDeliveries, weekStart } from "@/lib/timeline";
import { ChecklistEditor } from "./Checklist";
import { EmissionsView } from "./EmissionsView";
import { ImportEmissionsDialog } from "./ImportEmissionsDialog";
import { AssigneePicker, StatusBadge } from "./Shared";
import { TaskViewDialog } from "./TaskViewDialog";

function useToday() {
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    const refresh = () => setToday(new Date());
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return today;
}

const PERSON_PALETTE = [
  "#6b1d2f", "#2563eb", "#059669", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#4f46e5",
];

function personColor(personId: string | undefined, allIds: string[]): string {
  if (!personId) return "#cbd5e1";
  const idx = allIds.indexOf(personId);
  return PERSON_PALETTE[(idx >= 0 ? idx : 0) % PERSON_PALETTE.length]!;
}

// Feriados nacionais + SP / RJ fixos e móveis comuns
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month, day);
}

function getHolidayName(d: Date): string | null {
  const y = d.getFullYear();
  const mmdd = format(d, "MM-dd");
  const fixed: Record<string, string> = {
    "01-01": "Confraternização Universal",
    "01-20": "São Sebastião (RJ)",
    "01-25": "Aniversário de São Paulo (SP)",
    "04-21": "Tiradentes",
    "04-23": "São Jorge (RJ)",
    "05-01": "Dia do Trabalho",
    "07-09": "Revolução Constitucionalista (SP)",
    "09-07": "Independência do Brasil",
    "10-12": "Nossa Sra. Aparecida",
    "11-02": "Finados",
    "11-15": "Proclamação da República",
    "11-20": "Consciência Negra",
    "12-25": "Natal",
  };
  if (fixed[mmdd]) return fixed[mmdd]!;
  const easter = easterSunday(y);
  const key = dateKey(d);
  if (key === dateKey(addDays(easter, -47))) return "Carnaval";
  if (key === dateKey(addDays(easter, -2))) return "Sexta-feira Santa";
  if (key === dateKey(addDays(easter, 60))) return "Corpus Christi";
  return null;
}

type SortCol = "title" | "status" | "start" | "due" | null;
type SortDir = "asc" | "desc";

type BarDrag = {
  taskId: string;
  mode: "move" | "start" | "end";
  originX: number;
  origStart: string;
  origDue: string;
  deltaDays: number;
  moved: boolean;
};

export function TimelineView({ onEdit }: { onEdit: (task: Task) => void }) {
  const { filtered, people, projects, stages, availableSubtags, companyOf, phaseOf, upsertTask, moveTask } = useTasks();
  const today = useToday();
  const [offset, setOffset] = useState(0);
  const [zoom, setZoom] = useState<"week" | "15days">("week");
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [sideW, setSideW] = useState(480);
  const [fullscreen, setFullscreen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [detail, setDetail] = useState<Task | null>(null);
  const [subView, setSubView] = useState<"gantt" | "emissions">("gantt");
  const [importEmissionsOpen, setImportEmissionsOpen] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const { emissions, loading: emissionsLoading, upsertBatch, deleteWeek } = usePlannedEmissions();

  // MECRON filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("active"); // "active" | "all" | stageName
  const [tagFilter, setTagFilter] = useState("all");
  const [personFilter, setPersonFilter] = useState("all");
  const [onlyPlanned, setOnlyPlanned] = useState(false);
  const [onlyLinkedEmission, setOnlyLinkedEmission] = useState(false);
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");

  // Sorting & bulk selection
  const [sortCol, setSortCol] = useState<SortCol>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState("Elaboração");

  // Interactive bar drag, cut-day mode & inline checklist expansion
  const [barDrag, setBarDrag] = useState<BarDrag | null>(null);
  const [cutMode, setCutMode] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const resizingRef = useRef<{ startX: number; startW: number } | null>(null);

  useEffect(() => {
    if (!scrollTargetId) return;
    const el = rowRefs.current[scrollTargetId];
    const container = scrollContainerRef.current;
    if (el && container) {
      const elRect = el.getBoundingClientRect();
      const contRect = container.getBoundingClientRect();
      // Só rola se a linha saiu da área visível (ex.: desceu muito na escadinha)
      if (elRect.top < contRect.top + 56 || elRect.bottom > contRect.bottom) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
    setScrollTargetId(null);
  }, [scrollTargetId]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !detail) setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, detail]);

  const dayWidth = zoom === "week" ? 84 : 44;
  const rowH = 44;

  const focusedWeekStart = useMemo(
    () => (rangeStart && isValid(parseISO(rangeStart)) ? weekStart(parseISO(rangeStart)) : addDays(weekStart(today ?? new Date()), offset)),
    [today, offset, rangeStart],
  );
  const focusedSpanDays = zoom === "week" ? 7 : 15;
  const focusedWeekEnd = useMemo(() => addDays(focusedWeekStart, focusedSpanDays - 1), [focusedWeekStart, focusedSpanDays]);
  const isCurrentWeek = offset === 0 && !rangeStart && !rangeEnd;
  const focusedWeekLabel = useMemo(() => {
    const sameYear = focusedWeekStart.getFullYear() === focusedWeekEnd.getFullYear();
    return sameYear
      ? `${format(focusedWeekStart, "dd/MM")} - ${format(focusedWeekEnd, "dd/MM")}`
      : `${format(focusedWeekStart, "dd/MM/yy")} - ${format(focusedWeekEnd, "dd/MM/yy")}`;
  }, [focusedWeekStart, focusedWeekEnd]);

  const start = useMemo(() => {
    if (rangeStart && isValid(parseISO(rangeStart))) return parseISO(rangeStart);
    return focusedWeekStart;
  }, [focusedWeekStart, rangeStart]);

  const days = useMemo(() => {
    if (rangeStart && rangeEnd && isValid(parseISO(rangeStart)) && isValid(parseISO(rangeEnd))) {
      const diff = differenceInCalendarDays(parseISO(rangeEnd), parseISO(rangeStart)) + 1;
      return Math.min(180, Math.max(7, diff));
    }
    return focusedSpanDays;
  }, [rangeStart, rangeEnd, focusedSpanDays]);

  const dates = useMemo(() => Array.from({ length: days }, (_, i) => addDays(start, i)), [start, days]);

  const monthSpans = useMemo(() => {
    const spans: { label: string; count: number }[] = [];
    for (const d of dates) {
      const label = format(d, "MMMM yyyy", { locale: ptBR });
      const last = spans[spans.length - 1];
      if (last && last.label === label) last.count += 1;
      else spans.push({ label, count: 1 });
    }
    return spans;
  }, [dates]);

  const personIds = useMemo(() => people.map((p) => p.id), [people]);

  const linkedEmissionByTaskId = useMemo(() => {
    const index = buildEmissionCardIndex(filtered);
    const map = new Map<string, PlannedEmission>();
    for (const em of emissions) {
      const card = findCardForEmission(index, em.sandech_code);
      if (card && !map.has(card.id)) map.set(card.id, em);
    }
    return map;
  }, [filtered, emissions]);

  // Global pointer handlers for resizing sidebar and dragging/resizing Gantt bars
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (resizingRef.current) {
        const nextW = Math.min(760, Math.max(300, resizingRef.current.startW + (e.clientX - resizingRef.current.startX)));
        setSideW(nextW);
        return;
      }
      if (barDrag) {
        const pxDelta = e.clientX - barDrag.originX;
        const moved = barDrag.moved || Math.abs(pxDelta) > 4;
        const deltaDays = Math.round(pxDelta / dayWidth);
        if (deltaDays !== barDrag.deltaDays || moved !== barDrag.moved) {
          setBarDrag((prev) => (prev ? { ...prev, deltaDays, moved } : null));
        }
      }
    };

    const onUp = () => {
      if (resizingRef.current) {
        resizingRef.current = null;
      }
      if (barDrag) {
        const task = filtered.find((t) => t.id === barDrag.taskId);
        if (task) {
          if (!barDrag.moved && barDrag.mode === "move") {
            setDetail(task);
          } else if (barDrag.deltaDays !== 0) {
            let nextStart = barDrag.origStart;
            let nextDue = barDrag.origDue;
            if (barDrag.mode === "move") {
              nextStart = dateKey(addDays(parseISO(barDrag.origStart), barDrag.deltaDays));
              nextDue = dateKey(addDays(parseISO(barDrag.origDue), barDrag.deltaDays));
            } else if (barDrag.mode === "start") {
              const candidate = dateKey(addDays(parseISO(barDrag.origStart), barDrag.deltaDays));
              nextStart = candidate <= barDrag.origDue ? candidate : barDrag.origDue;
            } else if (barDrag.mode === "end") {
              const candidate = dateKey(addDays(parseISO(barDrag.origDue), barDrag.deltaDays));
              nextDue = candidate >= barDrag.origStart ? candidate : barDrag.origStart;
            }
            upsertTask({ ...task, startDate: nextStart, dueDate: nextDue });
            setScrollTargetId(task.id);
            toast.success(`Prazo atualizado: ${fmtDate(nextStart)} → ${fmtDate(nextDue)}`);
          }
        }
        setBarDrag(null);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [barDrag, dayWidth, filtered, upsertTask]);

  if (!today) return <p className="py-8 text-sm text-muted-foreground">Carregando cronograma…</p>;

  const live = filtered.filter((t) => {
    if (t.deletedAt || !t.dueDate) return false;
    const isDone = Boolean(t.completedAt || t.isLatestCompleted || t.status === "Aprovado");
    if (!includeCompleted && statusFilter !== "Aprovado" && statusFilter !== "all" && isDone) return false;
    if (statusFilter === "active" && isDone) return false;
    if (statusFilter !== "active" && statusFilter !== "all" && t.status !== statusFilter) return false;
    if (personFilter === "none" && t.assignees.length > 0) return false;
    if (personFilter !== "all" && personFilter !== "none" && !t.assignees.includes(personFilter)) return false;
    if (tagFilter !== "all" && !(t.subtags ?? []).some((s) => s.toLowerCase() === tagFilter.toLowerCase())) return false;
    if (onlyPlanned && !(t.plannedDays?.length || t.startDate)) return false;
    if (onlyLinkedEmission && !linkedEmissionByTaskId.has(t.id)) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const hay = `${t.title} ${t.projectCode} ${t.docType} ${t.sandechCode ?? ""} ${t.clientCode ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const nameOf = (id: string) => people.find((p) => p.id === id)?.name;
  const taskStartStr = (t: Task) => (t.startDate && isValid(parseISO(t.startDate)) ? t.startDate : dateKey(ganttStart(t)));

  const cycleSort = (col: Exclude<SortCol, null>) => {
    if (sortCol !== col) {
      setSortCol(col);
      setSortDir("asc");
    } else if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortCol(null);
    }
  };

  const sortList = (list: Task[]) => {
    if (!sortCol) {
      return [...list].sort(
        (x, y) =>
          x.dueDate.localeCompare(y.dueDate) ||
          taskStartStr(x).localeCompare(taskStartStr(y)) ||
          x.title.localeCompare(y.title),
      );
    }
    const mul = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortCol === "title") return a.title.localeCompare(b.title) * mul;
      if (sortCol === "status") return a.status.localeCompare(b.status) * mul;
      if (sortCol === "start") return taskStartStr(a).localeCompare(taskStartStr(b)) * mul;
      return a.dueDate.localeCompare(b.dueDate) * mul;
    });
  };

  // Lista única em "escadinha" (sem agrupamento por projeto): entregas mais próximas no topo
  const groups = [{ key: "__SORTED__", code: "", phaseId: undefined as string | undefined, tasks: sortList(live) }];

  const todayIdx = differenceInCalendarDays(today, start);

  const toggleExcludedDay = (task: Task, dayStr: string) => {
    const current = new Set(task.excludedDays ?? []);
    const cutting = !current.has(dayStr);
    if (cutting) current.add(dayStr);
    else current.delete(dayStr);
    upsertTask({ ...task, excludedDays: [...current].sort() });
    toast.info(cutting ? `Dia ${fmtDate(dayStr)} cortado da barra` : `Dia ${fmtDate(dayStr)} restaurado na barra`);
  };

  const orderedAssignees = (t: Task) => {
    const list = t.assignees
      .map((id) => people.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    if (personFilter !== "all" && personFilter !== "__none__") {
      list.sort((a, b) => (a.id === personFilter ? -1 : b.id === personFilter ? 1 : 0));
    }
    return list;
  };

  const activeFilterSummary = () => {
    const parts: string[] = [];
    if (personFilter === "__none__") parts.push("Resp.: Sem responsável");
    else if (personFilter !== "all") parts.push(`Resp.: ${nameOf(personFilter) ?? personFilter}`);
    if (statusFilter !== "active" && statusFilter !== "all") parts.push(`Status: ${statusFilter}`);
    else if (statusFilter === "all") parts.push("Status: Todos");
    if (tagFilter !== "all") parts.push(`Rótulo: ${tagFilter}`);
    if (searchQuery.trim()) parts.push(`Busca: "${searchQuery.trim()}"`);
    if (onlyPlanned) parts.push("Apenas planejados");
    if (onlyLinkedEmission) parts.push("Apenas em Emissões");
    if (includeCompleted) parts.push("Incluir concluídos");
    return parts.join(" · ");
  };

  const exportWeekExcel = (spanDays: 7 | 15) => {
    const periodEnd = addDays(focusedWeekStart, spanDays - 1);
    const periodDays = Array.from({ length: spanDays }, (_, i) => addDays(focusedWeekStart, i));
    const startKey = dateKey(focusedWeekStart);
    const endKey = dateKey(periodEnd);
    const periodTasks = sortList(live).filter((t) => taskStartStr(t) <= endKey && t.dueDate >= startKey);
    if (periodTasks.length === 0) {
      toast.info(`Nenhum documento programado para estes ${spanDays} dias.`);
      return;
    }

    const dayHeaders = periodDays.map((d) => format(d, "EEE dd/MM", { locale: ptBR }));
    const rows = periodTasks.map((t) => {
      const tStart = taskStartStr(t);
      const tEnd = t.dueDate;
      const excluded = new Set(t.excludedDays ?? []);
      const assigneesList = orderedAssignees(t);
      const sigs = assigneesList.map((p) => initials(p.name)).join(", ") || "—";
      const row: Record<string, string> = {
        "Código SANDECH": t.sandechCode || t.projectCode || "",
        Documento: t.title,
        Projeto: t.projectCode,
        Status: t.status,
        "Resp.": sigs,
        Início: fmtDate(tStart),
        Fim: fmtDate(tEnd),
      };
      periodDays.forEach((d, idx) => {
        const key = dateKey(d);
        const label = dayHeaders[idx]!;
        if (key < tStart || key > tEnd) row[label] = "";
        else if (excluded.has(key)) row[label] = "× (Cortado)";
        else if (key === tEnd) row[label] = "⚙ Conclusão";
        else row[label] = "■";
      });
      return row;
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [
      { wch: 22 },
      { wch: 40 },
      { wch: 16 },
      { wch: 16 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      ...periodDays.map(() => ({ wch: 12 })),
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${spanDays} dias (${format(focusedWeekStart, "dd-MM")})`);
    XLSX.writeFile(wb, `cronograma-${spanDays}d-${format(focusedWeekStart, "dd-MM")}_a_${format(periodEnd, "dd-MM-yyyy")}.xlsx`);
    toast.success(`Excel (${spanDays} dias) exportado (${periodTasks.length} documento(s))`);
  };

  const hexToRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return [124, 29, 46];
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : [124, 29, 46];
  };

  const exportWeekPdf = (spanDays: 7 | 15) => {
    const periodEnd = addDays(focusedWeekStart, spanDays - 1);
    const periodDays = Array.from({ length: spanDays }, (_, i) => addDays(focusedWeekStart, i));
    const startKey = dateKey(focusedWeekStart);
    const endKey = dateKey(periodEnd);
    const periodTasks = sortList(live).filter((t) => taskStartStr(t) <= endKey && t.dueDate >= startKey);
    if (periodTasks.length === 0) {
      toast.info(`Nenhum documento programado para estes ${spanDays} dias.`);
      return;
    }

    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 10;
    const infoW = spanDays === 15 ? 98 : 112;
    const respX = spanDays === 15 ? 58 : 68;
    const statusX = spanDays === 15 ? 74 : 86;
    const dayColW = (pageW - margin * 2 - infoW) / spanDays;
    const rowHeight = 8.5;
    const filterNote = activeFilterSummary();

    const drawHeader = (pageNum: number) => {
      doc.setFillColor(124, 29, 46);
      doc.rect(margin, margin, pageW - margin * 2, 13, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.text(`MEC JR — Cronograma (${spanDays} dias)`, margin + 3, margin + 5.8);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      const subText = `Período: ${format(focusedWeekStart, "dd/MM/yyyy")} a ${format(periodEnd, "dd/MM/yyyy")}  •  ${periodTasks.length} documento(s)${filterNote ? `  •  ${filterNote}` : ""}  •  Pág. ${pageNum}`;
      doc.text(subText.slice(0, 145), margin + 3, margin + 10.5);

      // Legend
      doc.setTextColor(60, 60, 60);
      doc.setFontSize(7.5);
      doc.text("Legenda: Barra colorida = Ativo (cor do responsável)   |   ● = Dia de conclusão   |   × = Dia cortado", margin, margin + 17.5);

      // Table column headers
      const hy = margin + 20;
      doc.setFillColor(242, 244, 247);
      doc.setDrawColor(215, 218, 224);
      doc.rect(margin, hy, pageW - margin * 2, 8.5, "FD");
      doc.setTextColor(30, 30, 30);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.text("Documento / Código", margin + 2, hy + 5.4);
      doc.text("Resp.", margin + respX, hy + 5.4);
      doc.text("Status", margin + statusX, hy + 5.4);

      periodDays.forEach((d, idx) => {
        const dx = margin + infoW + idx * dayColW;
        if (isWeekend(d)) {
          doc.setFillColor(232, 235, 240);
          doc.rect(dx, hy, dayColW, 8.5, "FD");
        } else {
          doc.rect(dx, hy, dayColW, 8.5, "D");
        }
        if (spanDays === 15) {
          doc.setFontSize(6.5);
          const wd = format(d, "EEEEE", { locale: ptBR }).toUpperCase();
          doc.text(wd, dx + dayColW / 2, hy + 3.4, { align: "center" });
          doc.text(format(d, "dd/MM"), dx + dayColW / 2, hy + 7.1, { align: "center" });
        } else {
          doc.setFontSize(7.5);
          const label = format(d, "EEE dd/MM", { locale: ptBR });
          doc.text(label.charAt(0).toUpperCase() + label.slice(1), dx + dayColW / 2, hy + 5.4, { align: "center" });
        }
      });

      return hy + 8.5;
    };

    let pageNum = 1;
    let y = drawHeader(pageNum);

    periodTasks.forEach((t, rowIdx) => {
      if (y + rowHeight > pageH - margin) {
        doc.addPage();
        pageNum += 1;
        y = drawHeader(pageNum);
      }

      const tStart = taskStartStr(t);
      const tEnd = t.dueDate;
      const excluded = new Set(t.excludedDays ?? []);
      const assigneesList = orderedAssignees(t);
      const firstPerson = assigneesList[0];
      const [r, g, b] = hexToRgb(getPersonColor(firstPerson));

      // Row background
      if (rowIdx % 2 === 1) {
        doc.setFillColor(250, 250, 252);
        doc.rect(margin, y, infoW, rowHeight, "F");
      }
      doc.setDrawColor(225, 228, 232);
      doc.rect(margin, y, infoW, rowHeight, "D");

      // Document text
      const code = t.sandechCode || t.projectCode;
      const titleClipped = `${code ? `${code} · ` : ""}${t.title}`.slice(0, spanDays === 15 ? 34 : 42);
      doc.setTextColor(25, 25, 25);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.text(titleClipped, margin + 2, y + 5.3);

      // Resp. colored initials badges (matching Cronograma avatars)
      if (assigneesList.length === 0) {
        doc.setTextColor(130, 130, 130);
        doc.setFontSize(7);
        doc.text("—", margin + respX + 2, y + 5.3);
      } else {
        const shown = assigneesList.slice(0, 2);
        shown.forEach((p, idx) => {
          const [pr, pg, pb] = hexToRgb(getPersonColor(p));
          const cx = margin + respX + 3.2 + idx * 6.2;
          const cy = y + rowHeight / 2;
          doc.setFillColor(pr, pg, pb);
          doc.circle(cx, cy, 2.8, "F");
          doc.setTextColor(255, 255, 255);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(5.4);
          doc.text(initials(p.name), cx, cy + 0.8, { align: "center" });
        });
        if (assigneesList.length > 2) {
          doc.setTextColor(90, 90, 90);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6);
          doc.text(`+${assigneesList.length - 2}`, margin + respX + 12.6, y + 5.1);
        }
      }

      doc.setTextColor(80, 80, 80);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.text(t.status.slice(0, 13), margin + statusX, y + 5.3);

      // Day cells + Gantt bar segments
      periodDays.forEach((d, idx) => {
        const key = dateKey(d);
        const dx = margin + infoW + idx * dayColW;
        if (isWeekend(d)) {
          doc.setFillColor(244, 245, 248);
          doc.rect(dx, y, dayColW, rowHeight, "F");
        }
        doc.setDrawColor(225, 228, 232);
        doc.rect(dx, y, dayColW, rowHeight, "D");

        const inRange = key >= tStart && key <= tEnd;
        if (!inRange) return;

        if (excluded.has(key)) {
          doc.setTextColor(180, 40, 40);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(8);
          doc.text("×", dx + dayColW / 2, y + 5.5, { align: "center" });
        } else {
          doc.setFillColor(r, g, b);
          doc.roundedRect(dx + 0.6, y + 1.6, dayColW - 1.2, rowHeight - 3.2, 0.8, 0.8, "F");
          if (key === tEnd) {
            doc.setFillColor(255, 255, 255);
            doc.circle(dx + dayColW - 2.4, y + rowHeight / 2, 1.2, "F");
            doc.setDrawColor(30, 30, 30);
            doc.circle(dx + dayColW - 2.4, y + rowHeight / 2, 1.2, "D");
          }
        }
      });

      y += rowHeight;
    });

    doc.save(`cronograma-${spanDays}d-${format(focusedWeekStart, "dd-MM")}_a_${format(periodEnd, "dd-MM-yyyy")}.pdf`);
    toast.success(`PDF (${spanDays} dias) exportado (${periodTasks.length} documento(s))`);
  };

  const allVisibleSelected = live.length > 0 && live.every((t) => selectedIds.includes(t.id));
  const toggleSelectAll = () => {
    if (allVisibleSelected) setSelectedIds([]);
    else setSelectedIds(live.map((t) => t.id));
  };

  const SortIcon = ({ col }: { col: Exclude<SortCol, null> }) =>
    sortCol !== col ? <ArrowUpDown className="h-3 w-3 opacity-50" /> : sortDir === "asc" ? <ArrowUp className="h-3 w-3 text-primary" /> : <ArrowDown className="h-3 w-3 text-primary" />;

  return (
    <section
      className={cn(
        "space-y-3",
        fullscreen && "fixed inset-0 z-40 flex flex-col overflow-hidden bg-background p-4 sm:p-6",
      )}
      aria-label="Cronograma Gantt"
    >
      {/* Cabeçalho principal */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold">Cronograma</h2>
              {subView === "gantt" && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                  <CalendarDays className="h-3.5 w-3.5" />
                  Semana: {format(focusedWeekStart, "dd/MM")} — {format(focusedWeekEnd, "dd/MM/yyyy")}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {subView === "gantt"
                ? `Visão: ${format(start, "dd MMM", { locale: ptBR })} — ${format(addDays(start, days - 1), "dd MMM yyyy", { locale: ptBR })} · ${live.length} documento(s)`
                : "Previsão de Emissões SANDECH da Semana"}
            </p>
          </div>
          <Tabs value={subView} onValueChange={(v) => setSubView(v as "gantt" | "emissions")}>
            <TabsList className="h-9">
              <TabsTrigger value="gantt" className="text-xs">Gantt (Projetos)</TabsTrigger>
              <TabsTrigger value="emissions" className="text-xs">Emissões da Semana</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setImportEmissionsOpen(true)}>
            <Upload className="mr-1.5 h-4 w-4" />Importar Emissões (.xlsx)
          </Button>
          {subView === "gantt" && (
            <>
              {sidebarHidden && (
                <Button type="button" size="sm" variant="outline" onClick={() => setSidebarHidden(false)}>
                  <PanelLeftOpen className="mr-1.5 h-4 w-4" />Mostrar painel
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="sm" variant="outline" title="Exportar cronograma em Excel (7 ou 15 dias a partir desta semana)">
                    <FileSpreadsheet className="mr-1.5 h-4 w-4 text-emerald-600" />
                    Exportar Excel
                    <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => exportWeekExcel(7)}>
                    7 dias ({format(focusedWeekStart, "dd/MM")} — {format(addDays(focusedWeekStart, 6), "dd/MM")})
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => exportWeekExcel(15)}>
                    15 dias ({format(focusedWeekStart, "dd/MM")} — {format(addDays(focusedWeekStart, 14), "dd/MM")})
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="sm" variant="outline" title="Exportar cronograma em PDF (7 ou 15 dias a partir desta semana)">
                    <FileText className="mr-1.5 h-4 w-4 text-rose-600" />
                    Exportar PDF
                    <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => exportWeekPdf(7)}>
                    7 dias ({format(focusedWeekStart, "dd/MM")} — {format(addDays(focusedWeekStart, 6), "dd/MM")})
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => exportWeekPdf(15)}>
                    15 dias ({format(focusedWeekStart, "dd/MM")} — {format(addDays(focusedWeekStart, 14), "dd/MM")})
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Tabs value={zoom} onValueChange={(v) => setZoom(v as "week" | "15days")}>
                <TabsList className="h-9">
                  <TabsTrigger value="week" className="text-xs">Semana</TabsTrigger>
                  <TabsTrigger value="15days" className="text-xs">15 dias</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="inline-flex items-center gap-1">
                <Button
                  size="icon"
                  variant="outline"
                  aria-label="Semana anterior"
                  onClick={() => {
                    setRangeStart("");
                    setRangeEnd("");
                    setOffset((v) => v - 7);
                  }}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant={isCurrentWeek ? "secondary" : "outline"}
                  className="min-w-[136px] justify-center font-medium tabular-nums"
                  title={isCurrentWeek ? "Você está na semana atual" : "Clique para voltar para a semana atual (Hoje)"}
                  onClick={() => {
                    setRangeStart("");
                    setRangeEnd("");
                    setOffset(0);
                  }}
                >
                  {isCurrentWeek ? "Hoje" : focusedWeekLabel}
                </Button>
                <Button
                  size="icon"
                  variant="outline"
                  aria-label="Próxima semana"
                  onClick={() => {
                    setRangeStart("");
                    setRangeEnd("");
                    setOffset((v) => v + 7);
                  }}
                >
                  <ChevronRight />
                </Button>
              </div>
              <Button
                type="button"
                variant={fullscreen ? "default" : "outline"}
                size="sm"
                onClick={() => setFullscreen((f) => !f)}
                title={fullscreen ? "Sair da tela cheia (Esc)" : "Expandir cronograma em tela cheia"}
              >
                {fullscreen ? <><Minimize2 className="mr-1.5 h-4 w-4" />Sair da tela cheia</> : <><Maximize2 className="mr-1.5 h-4 w-4" />Tela cheia</>}
              </Button>
            </>
          )}
        </div>
      </div>

      {subView === "emissions" ? (
        <EmissionsView
          emissions={emissions}
          loading={emissionsLoading}
          selectedWeek={selectedWeek}
          onSelectWeek={setSelectedWeek}
          onDeleteWeek={deleteWeek}
          onOpenImport={() => setImportEmissionsOpen(true)}
          onOpenTask={(t) => setDetail(t)}
        />
      ) : (
        <>
          {/* Barra de Filtros MECRON */}
          <div className="flex flex-wrap items-end gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
            <div className="min-w-[180px] flex-1 space-y-1">
              <label className="text-[11px] font-semibold uppercase text-muted-foreground">Tarefa / Código</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar documento, código..."
                  className="h-8 pl-8 text-xs"
                />
              </div>
            </div>

            <div className="w-40 space-y-1">
              <label className="text-[11px] font-semibold uppercase text-muted-foreground">Status</label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Em atividade</SelectItem>
                  <SelectItem value="all">Todos</SelectItem>
                  {stages.map((s) => <SelectItem key={s.id} value={s.name}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="w-36 space-y-1">
              <label className="text-[11px] font-semibold uppercase text-muted-foreground">Rótulos</label>
              <Select value={tagFilter} onValueChange={setTagFilter}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {availableSubtags.map((tag) => <SelectItem key={tag} value={tag}>{tag}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="w-44 space-y-1">
              <label className="text-[11px] font-semibold uppercase text-muted-foreground">Atribuído a</label>
              <Select value={personFilter} onValueChange={setPersonFilter}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="none">Sem responsável</SelectItem>
                  {people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="w-36 space-y-1">
              <label className="text-[11px] font-semibold uppercase text-muted-foreground">Início</label>
              <Input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} className="h-8 text-xs" />
            </div>

            <div className="w-36 space-y-1">
              <label className="text-[11px] font-semibold uppercase text-muted-foreground">Término</label>
              <Input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} className="h-8 text-xs" />
            </div>

            <div className="flex flex-wrap items-center gap-3 pb-1 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                <input type="checkbox" checked={onlyPlanned} onChange={(e) => setOnlyPlanned(e.target.checked)} className="accent-primary" />
                Só com planejamento
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
                <input type="checkbox" checked={onlyLinkedEmission} onChange={(e) => setOnlyLinkedEmission(e.target.checked)} className="accent-amber-500" />
                Plano de Emissão
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                <input type="checkbox" checked={includeCompleted} onChange={(e) => setIncludeCompleted(e.target.checked)} className="accent-primary" />
                Incluir concluídos
              </label>
              {(searchQuery || statusFilter !== "active" || tagFilter !== "all" || personFilter !== "all" || onlyPlanned || onlyLinkedEmission || includeCompleted || rangeStart || rangeEnd) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setSearchQuery("");
                    setStatusFilter("active");
                    setTagFilter("all");
                    setPersonFilter("all");
                    setOnlyPlanned(false);
                    setOnlyLinkedEmission(false);
                    setIncludeCompleted(false);
                    setRangeStart("");
                    setRangeEnd("");
                  }}
                >
                  <X className="mr-1 h-3 w-3" />Limpar
                </Button>
              )}
            </div>
          </div>

          {/* Barra de ações em lote + Legenda */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-3">
              {selectedIds.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-primary/10 px-2.5 py-1 text-foreground">
                  <span className="font-semibold text-primary">{selectedIds.length} selecionada(s)</span>
                  <Select value={bulkStatus} onValueChange={setBulkStatus}>
                    <SelectTrigger className="h-7 w-36 bg-card text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {stages.map((s) => <SelectItem key={s.id} value={s.name}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => {
                      selectedIds.forEach((id) => moveTask(id, bulkStatus));
                      toast.success(`${selectedIds.length} atividade(s) movida(s) para "${bulkStatus}"`);
                      setSelectedIds([]);
                    }}
                  >
                    Aplicar status
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSelectedIds([])}>
                    Cancelar
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={cutMode ? "destructive" : "outline"}
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => setCutMode((v) => !v)}
                    title="Ativar tesoura para cortar um dia específico da barra (ou clique com botão direito na barra)"
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    {cutMode ? "Modo Tesoura ativo (clique na barra para cortar)" : "Cortar dia na barra"}
                  </Button>
                  <span className="text-[11px]">
                    Clique na barra para abrir o card · Arraste a barra para mover datas · Clique no documento à esquerda para abrir checks · <b>Ctrl+Z</b> desfaz
                  </span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300"><span className="size-2.5 rounded-sm bg-amber-500" />Plano de Emissão (linkado)</span>
              <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-muted-foreground/30" />Fim de semana</span>
              <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-amber-400/50" />Feriado SP/RJ</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-sm border border-dashed border-muted-foreground/60" />Dia cortado</span>
            </div>
          </div>

          <div
            ref={scrollContainerRef}
            className={cn(
              "kanban-scroll select-none overflow-auto rounded-xl border border-border bg-card shadow-card",
              fullscreen ? "min-h-0 flex-1" : "max-h-[70vh]",
            )}
            role="region"
            aria-label="Gantt de documentos"
            tabIndex={0}
          >
            <div style={{ minWidth: (sidebarHidden ? 0 : sideW) + days * dayWidth }}>
              {/* Cabeçalho */}
              <div className="sticky top-0 z-30 flex border-b border-border bg-card">
                {!sidebarHidden && (
                  <div
                    style={{ width: sideW }}
                    className="sticky left-0 z-40 relative flex shrink-0 items-center gap-1 border-r border-border bg-card px-2 py-2 text-[11px] font-semibold uppercase text-muted-foreground"
                  >
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                      title="Selecionar todas"
                      className="mr-1 accent-primary"
                    />
                    <button type="button" onClick={() => cycleSort("title")} className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-foreground">
                      <span>Tarefa</span><SortIcon col="title" />
                    </button>
                    <button type="button" onClick={() => cycleSort("status")} className="flex w-[106px] shrink-0 items-center gap-1 hover:text-foreground">
                      <span>Status</span><SortIcon col="status" />
                    </button>
                    <button type="button" onClick={() => cycleSort("start")} className="flex w-[86px] shrink-0 items-center gap-1 hover:text-foreground">
                      <span>Início</span><SortIcon col="start" />
                    </button>
                    <button type="button" onClick={() => cycleSort("due")} className="flex w-[86px] shrink-0 items-center gap-1 hover:text-foreground">
                      <span>Fim</span><SortIcon col="due" />
                    </button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 shrink-0"
                      title="Recolher painel lateral"
                      aria-label="Recolher painel lateral"
                      onClick={() => setSidebarHidden(true)}
                    >
                      <PanelLeftClose className="h-3.5 w-3.5" />
                    </Button>
                    {/* Alça de redimensionamento */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        resizingRef.current = { startX: e.clientX, startW: sideW };
                      }}
                      onDoubleClick={() => setSideW(480)}
                      title="Arraste para ajustar largura (duplo clique restaura)"
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                    />
                  </div>
                )}

                <div className="flex flex-col">
                  <div className="flex border-b border-border bg-muted/40">
                    {monthSpans.map((m, idx) => (
                      <div
                        key={`${m.label}-${idx}`}
                        style={{ width: m.count * dayWidth }}
                        className="shrink-0 truncate border-r border-border px-2 py-1 text-[11px] font-semibold capitalize text-foreground"
                      >
                        {m.label}
                      </div>
                    ))}
                  </div>
                  <div className="flex">
                    {dates.map((d) => {
                      const dKey = dateKey(d);
                      const isToday = dKey === dateKey(today);
                      const weekend = isWeekend(d);
                      const holiday = getHolidayName(d);
                      return (
                        <div
                          key={dKey}
                          style={{ width: dayWidth }}
                          title={holiday ?? undefined}
                          className={cn(
                            "shrink-0 border-r border-border py-1 text-center text-[10px]",
                            weekend && "bg-muted/60",
                            holiday && "bg-amber-400/20 text-amber-800 dark:text-amber-200",
                            isToday ? "bg-primary/15 font-bold text-primary" : "text-muted-foreground",
                          )}
                        >
                          <p className="capitalize">{format(d, "EEEEE", { locale: ptBR })}</p>
                          <p>{format(d, "dd")}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {groups.map((g) => {
                const open = g.key === "__SORTED__" ? true : !collapsed[g.key];
                const proj = projects.find((p) => p.code === g.code);
                const phase = phaseOf(g.phaseId);

                const groupStarts = g.tasks.map((t) => differenceInCalendarDays(parseISO(taskStartStr(t)), start));
                const groupEnds = g.tasks.map((t) => differenceInCalendarDays(parseISO(t.dueDate), start) + 1);
                const gLeft = g.tasks.length ? Math.max(0, Math.min(...groupStarts)) : 0;
                const gRight = g.tasks.length ? Math.min(days, Math.max(...groupEnds)) : 0;

                return (
                  <div key={g.key}>
                    {g.key !== "__SORTED__" && (
                      <div className="flex border-b border-border bg-muted/40">
                        {!sidebarHidden && (
                          <button
                            type="button"
                            aria-expanded={open}
                            onClick={() => setCollapsed((c) => ({ ...c, [g.key]: open }))}
                            style={{ width: sideW }}
                            className="sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-r border-border bg-muted/80 px-3 py-2 text-left text-xs font-bold"
                          >
                            {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                            <span className="truncate">
                              {companyOf(g.code)?.name} • {g.code}{phase ? ` · ${phase.name}` : ""}
                            </span>
                            <span className="ml-auto shrink-0 rounded-full bg-card px-1.5 text-[10px] font-medium text-muted-foreground">{g.tasks.length}</span>
                          </button>
                        )}
                        <div className="relative flex-1 py-2">
                          {sidebarHidden && (
                            <button
                              type="button"
                              onClick={() => setCollapsed((c) => ({ ...c, [g.key]: open }))}
                              className="relative z-10 flex items-center gap-1.5 px-3 text-xs font-bold"
                            >
                              {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                              {companyOf(g.code)?.name} • {g.code}{phase ? ` · ${phase.name}` : ""} ({g.tasks.length})
                            </button>
                          )}
                          {gRight > gLeft && (
                            <div
                              className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-primary/35"
                              style={{ left: gLeft * dayWidth + 2, width: Math.max(6, (gRight - gLeft) * dayWidth - 4) }}
                            />
                          )}
                        </div>
                      </div>
                    )}

                    {open && g.tasks.map((t) => {
                      const baseStartStr = taskStartStr(t);
                      const isDraggingThis = barDrag?.taskId === t.id;
                      const effStartStr =
                        isDraggingThis && barDrag.mode === "move"
                          ? dateKey(addDays(parseISO(baseStartStr), barDrag.deltaDays))
                          : isDraggingThis && barDrag.mode === "start"
                            ? dateKey(addDays(parseISO(baseStartStr), barDrag.deltaDays))
                            : baseStartStr;
                      const effDueStr =
                        isDraggingThis && barDrag.mode === "move"
                          ? dateKey(addDays(parseISO(t.dueDate), barDrag.deltaDays))
                          : isDraggingThis && barDrag.mode === "end"
                            ? dateKey(addDays(parseISO(t.dueDate), barDrag.deltaDays))
                            : t.dueDate;

                      const s = differenceInCalendarDays(parseISO(effStartStr), start);
                      const e = differenceInCalendarDays(parseISO(effDueStr), start) + 1;
                      const left = Math.max(0, s);
                      const right = Math.min(days, e);
                      const ownerNames = t.assignees.map((id) => nameOf(id)).filter(Boolean).join(", ") || "Sem responsável";
                      const owner = t.assignees[0] ? nameOf(t.assignees[0]) : undefined;
                      const dayColor = getPersonColor(t.assignees[0], people);
                      const barHex = dayColor;
                      const excludedSet = new Set(t.excludedDays ?? []);
                      const doneChecks = (t.checklist ?? []).filter((c) => c.done).length;
                      const totalChecks = (t.checklist ?? []).length;
                      const linkedEm = linkedEmissionByTaskId.get(t.id);
                      const isExpanded = Boolean(expandedIds[t.id]);

                      // Divide o intervalo visível da barra em segmentos contínuos (cortando os dias em excludedDays)
                      const barSegments: { fromIdx: number; toIdx: number }[] = [];
                      const cutIndices: number[] = [];
                      if (right > left) {
                        let segStart: number | null = null;
                        for (let i = left; i < right; i++) {
                          const dStr = dateKey(dates[i]!);
                          if (excludedSet.has(dStr)) {
                            cutIndices.push(i);
                            if (segStart !== null) {
                              barSegments.push({ fromIdx: segStart, toIdx: i });
                              segStart = null;
                            }
                          } else if (segStart === null) {
                            segStart = i;
                          }
                        }
                        if (segStart !== null) {
                          barSegments.push({ fromIdx: segStart, toIdx: right });
                        }
                      }

                      return (
                        <div
                          key={t.id}
                          ref={(el) => { rowRefs.current[t.id] = el; }}
                          className="border-b border-border/80"
                        >
                          <div
                            className={cn(
                              "flex hover:bg-muted/20",
                              linkedEm && "bg-amber-500/10 hover:bg-amber-500/15",
                            )}
                            style={{ height: rowH }}
                          >
                            {!sidebarHidden && (
                              <div
                                style={{ width: sideW }}
                                className={cn(
                                  "sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-r border-border bg-card px-2 py-1",
                                  linkedEm && "border-l-4 border-l-amber-500 bg-amber-500/10",
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedIds.includes(t.id)}
                                  onChange={(ev) =>
                                    setSelectedIds((prev) =>
                                      ev.target.checked ? [...prev, t.id] : prev.filter((id) => id !== t.id),
                                    )
                                  }
                                  className="shrink-0 accent-primary"
                                />
                                <button
                                  type="button"
                                  onClick={() => setExpandedIds((prev) => ({ ...prev, [t.id]: !prev[t.id] }))}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-accent"
                                  title="Clique para abrir/fechar checklist inline"
                                >
                                  {isExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-primary" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                                  <div className="min-w-0 flex-1">
                                    <p className="flex items-center gap-1 truncate font-mono text-[10px] font-semibold text-muted-foreground">
                                      <span className="truncate">[{t.docType}] {t.sandechCode || t.projectCode}</span>
                                      {linkedEm && (
                                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1 py-0.2 font-sans text-[9px] font-bold text-amber-800 dark:text-amber-300" title={`Plano de Emissão: Semana ${linkedEm.week_number} (${fmtDate(linkedEm.forecast_date)})`}>
                                          <Send className="h-2.5 w-2.5" />S{linkedEm.week_number}
                                        </span>
                                      )}
                                      {totalChecks > 0 && (
                                        <span className="inline-flex shrink-0 items-center gap-0.5 text-primary">
                                          <CheckSquare className="inline h-2.5 w-2.5" />{doneChecks}/{totalChecks}
                                        </span>
                                      )}
                                    </p>
                                    <p className="truncate text-xs font-medium">{t.title}</p>
                                  </div>
                                </button>
                                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                                  <AssigneePicker task={t} />
                                </div>
                                <div className="w-[104px] shrink-0">
                                  <Select value={t.status} onValueChange={(v) => moveTask(t.id, v)}>
                                    <SelectTrigger className="h-7 px-1.5 text-[11px]"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                      {stages.map((st) => <SelectItem key={st.id} value={st.name} className="text-xs">{st.name}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                </div>
                                <input
                                  type="date"
                                  value={baseStartStr}
                                  onChange={(ev) => {
                                    if (ev.target.value) upsertTask({ ...t, startDate: ev.target.value });
                                  }}
                                  aria-label="Data de início"
                                  className="h-7 w-[86px] shrink-0 rounded border border-input bg-background px-1 text-[10px]"
                                />
                                <input
                                  type="date"
                                  value={t.dueDate}
                                  onChange={(ev) => {
                                    if (ev.target.value) upsertTask({ ...t, dueDate: ev.target.value });
                                  }}
                                  aria-label="Data final"
                                  className="h-7 w-[86px] shrink-0 rounded border border-input bg-background px-1 text-[10px]"
                                />
                              </div>
                            )}

                            <div className="relative flex-1">
                              {/* Grade de fundo (fins de semana e feriados SP/RJ) */}
                              <div className="pointer-events-none absolute inset-0 flex">
                                {dates.map((d) => {
                                  const dKey = dateKey(d);
                                  const weekend = isWeekend(d);
                                  const holiday = getHolidayName(d);
                                  return (
                                    <div
                                      key={dKey}
                                      style={{ width: dayWidth }}
                                      className={cn(
                                        "h-full shrink-0 border-r border-border/40",
                                        weekend && "bg-muted/50",
                                        holiday && "bg-amber-400/15",
                                      )}
                                    />
                                  );
                                })}
                              </div>

                              {todayIdx >= 0 && todayIdx < days && (
                                <div
                                  className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-primary/80"
                                  style={{ left: todayIdx * dayWidth + dayWidth / 2 }}
                                />
                              )}

                              {/* Dias cortados (gaps na barra indicando dias sem trabalho) */}
                              {cutIndices.map((idx) => {
                                const dStr = dateKey(dates[idx]!);
                                return (
                                  <button
                                    key={`cut-${dStr}`}
                                    type="button"
                                    onClick={() => toggleExcludedDay(t, dStr)}
                                    title={`Dia ${fmtDate(dStr)} cortado (não trabalhado) — clique para restaurar`}
                                    style={{ left: idx * dayWidth + 2, width: Math.max(12, dayWidth - 4) }}
                                    className="absolute bottom-2 top-2 z-10 flex items-center justify-center rounded border border-dashed border-muted-foreground/60 bg-background/70 text-[10px] text-muted-foreground hover:border-primary hover:text-primary"
                                  >
                                    ×
                                  </button>
                                );
                              })}

                              {/* Engrenagem fixa no dia de conclusão (sempre visível e com alto contraste, mesmo se o último dia for cortado) */}
                              {e >= 1 && e <= days && (
                                <span
                                  title={`Dia de conclusão: ${fmtDate(effDueStr)}`}
                                  style={{ left: (e - 1) * dayWidth + dayWidth - 18 }}
                                  className="pointer-events-none absolute top-1/2 z-20 grid h-4 w-4 -translate-y-1/2 place-items-center rounded-full bg-white text-slate-900 shadow-sm ring-1 ring-black/25"
                                >
                                  <Settings className="h-2.5 w-2.5" />
                                </span>
                              )}

                              {/* Segmentos contínuos da barra do documento */}
                              {barSegments.map((seg, segIdx) => {
                                const segLeft = seg.fromIdx * dayWidth + 2;
                                const segWidth = Math.max(20, (seg.toIdx - seg.fromIdx) * dayWidth - 4);
                                const isFirst = segIdx === 0;
                                const isLast = segIdx === barSegments.length - 1;
                                const compactLabel = `${t.docType} · ${t.sandechCode || t.projectCode}`;

                                return (
                                  <Tooltip key={`seg-${seg.fromIdx}`}>
                                    <TooltipTrigger asChild>
                                      <div
                                        onPointerDown={(ev) => {
                                          if (ev.button === 2) return;
                                          if (cutMode) {
                                            ev.stopPropagation();
                                            const rect = ev.currentTarget.parentElement?.getBoundingClientRect();
                                            if (rect) {
                                              const dayIdx = Math.min(days - 1, Math.max(0, Math.floor((ev.clientX - rect.left) / dayWidth)));
                                              toggleExcludedDay(t, dateKey(dates[dayIdx]!));
                                            }
                                            return;
                                          }
                                          ev.stopPropagation();
                                          setBarDrag({
                                            taskId: t.id,
                                            mode: "move",
                                            originX: ev.clientX,
                                            origStart: baseStartStr,
                                            origDue: t.dueDate,
                                            deltaDays: 0,
                                            moved: false,
                                          });
                                        }}
                                        onContextMenu={(ev) => {
                                          ev.preventDefault();
                                          const rect = ev.currentTarget.parentElement?.getBoundingClientRect();
                                          if (rect) {
                                            const dayIdx = Math.min(days - 1, Math.max(0, Math.floor((ev.clientX - rect.left) / dayWidth)));
                                            toggleExcludedDay(t, dateKey(dates[dayIdx]!));
                                          }
                                        }}
                                        style={{
                                          left: segLeft,
                                          width: segWidth,
                                          backgroundColor: barHex,
                                        }}
                                        className={cn(
                                          "absolute bottom-1.5 top-1.5 z-10 flex items-center rounded-md text-white shadow-sm transition hover:brightness-110",
                                          cutMode ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing",
                                        )}
                                      >
                                        {isFirst && !cutMode && (
                                          <div
                                            onPointerDown={(ev) => {
                                              ev.stopPropagation();
                                              setBarDrag({
                                                taskId: t.id,
                                                mode: "start",
                                                originX: ev.clientX,
                                                origStart: baseStartStr,
                                                origDue: t.dueDate,
                                                deltaDays: 0,
                                                moved: true,
                                              });
                                            }}
                                            title="Arraste para alterar Início"
                                            className="h-full w-2 shrink-0 cursor-ew-resize rounded-l-md hover:bg-black/25"
                                          />
                                        )}
                                        <span className="min-w-0 flex-1 truncate px-1.5 text-[11px] font-semibold">
                                          {isFirst ? compactLabel : ""}
                                        </span>
                                        {isLast && !cutMode && (
                                          <div
                                            onPointerDown={(ev) => {
                                              ev.stopPropagation();
                                              setBarDrag({
                                                taskId: t.id,
                                                mode: "end",
                                                originX: ev.clientX,
                                                origStart: baseStartStr,
                                                origDue: t.dueDate,
                                                deltaDays: 0,
                                                moved: true,
                                              });
                                            }}
                                            title="Arraste para alterar Fim / Prazo"
                                            className="h-full w-2 shrink-0 cursor-ew-resize rounded-r-md hover:bg-black/25"
                                          />
                                        )}
                                      </div>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-[260px] space-y-1.5 rounded-lg border border-border bg-card p-2.5 text-xs text-card-foreground shadow-lg">
                                      <p className="font-semibold leading-snug text-foreground">{t.title}</p>
                                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                        <StatusBadge status={t.status} />
                                        <span>· {ownerNames}</span>
                                      </div>
                                      <p className="font-mono text-[11px] text-muted-foreground">
                                        {fmtDate(effStartStr)} → {fmtDate(effDueStr)}
                                        {(t.excludedDays?.length ?? 0) > 0 ? ` (${t.excludedDays!.length}d cortado)` : ""}
                                      </p>
                                    </TooltipContent>
                                  </Tooltip>
                                );
                              })}
                            </div>
                          </div>

                          {/* Checklist inline expandida ao clicar lateralmente no documento */}
                          {isExpanded && !sidebarHidden && (
                            <div className="flex bg-muted/25">
                              <div
                                style={{ width: sideW }}
                                className="sticky left-0 z-20 shrink-0 border-r border-t border-border bg-card/95 p-3"
                              >
                                <div className="mb-2 flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    Checks do documento (sincronizado com o Kanban)
                                  </span>
                                  <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setDetail(t)}>
                                    Abrir card completo
                                  </Button>
                                </div>
                                <ChecklistEditor task={t} />
                              </div>
                              <div className="flex-1 border-t border-border" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {live.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Nenhum documento para os filtros selecionados.</p>}
        </>
      )}
      <TaskViewDialog task={detail} onClose={() => setDetail(null)} onEdit={onEdit} />
      <ImportEmissionsDialog
        open={importEmissionsOpen}
        onClose={() => setImportEmissionsOpen(false)}
        existingEmissions={emissions}
        onImport={upsertBatch}
        onImportedWeeks={(weeks) => {
          if (weeks.length > 0) setSelectedWeek(weeks[0]!);
          setSubView("emissions");
        }}
      />
    </section>
  );
}

export function PersonalTimeline({ me, onEdit }: { me: string; onEdit: (task: Task) => void }) {
  const { tasks, stages } = useTasks();
  const today = useToday();
  const [detail, setDetail] = useState<Task | null>(null);
  const activeTasks = tasks.filter((t) => !t.deletedAt && !t.completedAt && !t.isLatestCompleted);
  const deliveries = today ? personalDeliveries(activeTasks, me, today) : [];
  const weeks = [...new Set(deliveries.map((task) => dateKey(weekStart(parseISO(task.dueDate)))))];
  return (
    <section aria-label="Meu Cronograma de Entregas">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <CalendarDays className="size-4" />Meu Cronograma de Entregas
        </h3>
        <span className="text-xs text-muted-foreground">Próximos 30 dias · {deliveries.length} entregas</span>
      </div>
      {weeks.map((week) => (
        <div key={week} className="mb-4">
          <p className="mb-2 text-xs font-semibold text-muted-foreground">Semana de {format(parseISO(week), "dd MMM", { locale: ptBR })}</p>
          <div className="ml-2 space-y-2 border-l-2 border-border pl-4">
            {deliveries.filter((task) => dateKey(weekStart(parseISO(task.dueDate))) === week).map((task) => {
              const alert = today ? deliveryAlert(task, today) : false;
              const st = getStatusStyle(task.status, stages);
              const customColor = !STATUS_STYLE[task.status] ? getStageColor(task.status, stages) : undefined;
              return (
                <div key={task.id} className={cn("relative flex flex-wrap items-center gap-3 border-b border-border py-3", alert && "border-status-rework/40")}>
                  <span
                    className={cn("absolute -left-[23px] top-5 size-3 rounded-full border-2 border-background", alert ? "bg-status-rework" : !customColor && st.dot)}
                    style={!alert && customColor ? { backgroundColor: customColor } : undefined}
                  />
                  <div className={cn("w-14 shrink-0 text-sm font-bold", alert ? "text-status-rework" : "text-foreground")}>
                    {fmtDate(task.dueDate).slice(0, 5)}
                    <p className="text-[10px] font-normal capitalize text-muted-foreground">{format(parseISO(task.dueDate), "EEE", { locale: ptBR })}</p>
                  </div>
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words text-sm font-semibold">{task.title}</p>
                    <p className="text-xs text-muted-foreground">{task.projectCode} · [{task.docType}]</p>
                    {alert && (
                      <p className="mt-1 flex items-center gap-1 text-xs font-medium text-status-rework">
                        <AlertTriangle className="size-3" />
                        {task.qualityRework ? "Retrabalho Qualidade" : task.dueDate === dateKey(today ?? new Date()) ? "Entrega hoje" : "Vence em menos de 7 dias"}
                      </p>
                    )}
                  </div>
                  <StatusBadge status={task.status} />
                  <Button size="sm" variant="outline" onClick={() => setDetail(task)}>Ver detalhes<ChevronRight /></Button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {today && deliveries.length === 0 && <p className="border-y border-border py-6 text-center text-sm text-muted-foreground">Nenhuma entrega atribuída a você nos próximos 30 dias.</p>}
      <TaskViewDialog task={detail} onClose={() => setDetail(null)} onEdit={onEdit} />
    </section>
  );
}
