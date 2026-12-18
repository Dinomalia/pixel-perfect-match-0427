import type { Project, Task, TimeLog } from "./tasks";

export const OUTRO_TASK_ID = "__OUTRO__";
export const CORPORATIVO_TASK_ID = "__CORPORATIVO__";
export const LIVRE_TASK_ID = "__LIVRE__";

export const FREE_ENTRY_TYPE_SUGGESTIONS = [
  "Corporativo",
  "Coordenação",
  "Reunião",
  "Administrativo",
  "Treinamento",
  "Estudo",
  "Suporte",
] as const;

export function isFreeLogId(id?: string): boolean {
  return !id || id === CORPORATIVO_TASK_ID || id === OUTRO_TASK_ID || id === LIVRE_TASK_ID;
}

export function roundHours(h: number): number {
  return Number((Math.round(h * 100) / 100).toFixed(2));
}

export function parseDecimalHours(raw: string): number {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? roundHours(n) : NaN;
}

/** Normalizes text for resilient grouping across accents, spacing and extra hyphens while preserving alphanumeric identifiers. */
export function normalizeGroupText(value?: string): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[-–—_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isCompatibleProject(a: string, b: string): boolean {
  if (a === b) return true;
  if (!a || !b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (longer.startsWith(`${shorter} `)) return true;
  // Treat single short generic tag/prefix (e.g. "gm") as compatible when the other starts with it + separator
  if (!shorter.includes(" ") && longer.startsWith(shorter)) return true;
  return false;
}

export interface WeeklyDocRow {
  key: string;
  taskId: string;
  isFree: boolean;
  docName: string;
  subtitle: string;
  entryType?: string | undefined;
  projectLabel?: string | undefined;
  task?: Task | undefined;
  total: number;
  allLogs: TimeLog[];
  byDay: Record<string, number>;
  logsByDay: Record<string, TimeLog[]>;
}

export interface BuildWeeklySummaryResult {
  rows: WeeklyDocRow[];
  grandTotal: number;
  byDayTotals: Record<string, number>;
  byTypeTotals: Array<{ type: string; hours: number }>;
}

interface FreeBucket {
  normTitle: string;
  normProj: string;
  docName: string;
  entryType?: string | undefined;
  projectLabel?: string | undefined;
  logs: TimeLog[];
}

function resolveFreeLogMeta(log: TimeLog): {
  docName: string;
  entryType?: string | undefined;
  projectLabel?: string | undefined;
} {
  const rawTitle = (log.customTitle ?? "").trim();
  const fallbackTaskTitle =
    log.taskTitle && log.taskTitle !== "Corporativo" && log.taskTitle !== "Outro"
      ? log.taskTitle.trim()
      : "";
  const docName =
    rawTitle ||
    fallbackTaskTitle ||
    (log.notes ?? "").trim() ||
    (log.entryType ?? "").trim() ||
    (log.taskId === CORPORATIVO_TASK_ID ? "Corporativo" : "Apontamento livre");

  const entryType =
    (log.entryType ?? "").trim() ||
    (log.taskId === CORPORATIVO_TASK_ID ? "Corporativo" : log.taskId === OUTRO_TASK_ID ? "Outro" : "Atividade livre");

  const rawProj = (log.projectLabel ?? "").trim();
  const fallbackProj =
    log.projectCode && log.projectCode !== "CORP" && log.projectCode !== "LIVRE"
      ? log.projectCode.trim()
      : "";
  const projectLabel = rawProj || fallbackProj || undefined;

  return { docName, entryType, projectLabel };
}

export function buildWeeklyTimeSummary(
  weekLogs: TimeLog[],
  allTasks: Task[],
  weekDayIsos: string[],
): BuildWeeklySummaryResult {
  const taskMap = new Map(allTasks.map((t) => [t.id, t]));
  const dayIsos = weekDayIsos;

  const byTaskId = new Map<string, TimeLog[]>();
  const freeBuckets: FreeBucket[] = [];

  for (const log of weekLogs) {
    if (!isFreeLogId(log.taskId)) {
      const key = `task:${log.taskId}`;
      const list = byTaskId.get(key) ?? [];
      list.push(log);
      byTaskId.set(key, list);
      continue;
    }

    const meta = resolveFreeLogMeta(log);
    const normTitle = normalizeGroupText(meta.docName);
    const normProj = normalizeGroupText(meta.projectLabel);

    const existing = freeBuckets.find(
      (b) => b.normTitle === normTitle && isCompatibleProject(b.normProj, normProj),
    );
    if (existing) {
      existing.logs.push(log);
      if (meta.projectLabel && (!existing.projectLabel || meta.projectLabel.length > existing.projectLabel.length)) {
        existing.projectLabel = meta.projectLabel;
        existing.normProj = normProj;
      }
      if (!existing.entryType && meta.entryType) {
        existing.entryType = meta.entryType;
      }
    } else {
      freeBuckets.push({
        normTitle,
        normProj,
        docName: meta.docName,
        entryType: meta.entryType,
        projectLabel: meta.projectLabel,
        logs: [log],
      });
    }
  }

  const makeDayMaps = (logs: TimeLog[]) => {
    const byDay: Record<string, number> = {};
    const logsByDay: Record<string, TimeLog[]> = {};
    for (const iso of dayIsos) {
      byDay[iso] = 0;
      logsByDay[iso] = [];
    }
    let total = 0;
    for (const l of logs) {
      byDay[l.workDate] = roundHours((byDay[l.workDate] ?? 0) + l.hours);
      logsByDay[l.workDate] = [...(logsByDay[l.workDate] ?? []), l];
      total = roundHours(total + l.hours);
    }
    return { byDay, logsByDay, total };
  };

  const rows: WeeklyDocRow[] = [];

  for (const [key, logs] of byTaskId.entries()) {
    const sample = logs[0]!;
    const task = taskMap.get(sample.taskId);
    const docName = task?.title ?? sample.taskTitle ?? "Documento removido";
    const projectLabel = task?.projectCode ?? sample.projectCode ?? "";
    const entryType = task?.docType ?? "Card";
    const { byDay, logsByDay, total } = makeDayMaps(logs);
    rows.push({
      key,
      taskId: sample.taskId,
      isFree: false,
      docName,
      subtitle: projectLabel,
      entryType,
      projectLabel,
      task,
      total,
      allLogs: logs,
      byDay,
      logsByDay,
    });
  }

  freeBuckets.forEach((b, idx) => {
    const { byDay, logsByDay, total } = makeDayMaps(b.logs);
    const typeUpper = b.entryType ? b.entryType.toUpperCase() : "ATIVIDADE LIVRE";
    const subtitle = b.projectLabel
      ? `${typeUpper} · ${b.projectLabel}`
      : typeUpper;
    rows.push({
      key: `free:${b.normTitle}:${b.normProj || idx}`,
      taskId: b.logs[0]?.taskId || LIVRE_TASK_ID,
      isFree: true,
      docName: b.docName,
      subtitle,
      entryType: b.entryType,
      projectLabel: b.projectLabel,
      total,
      allLogs: b.logs,
      byDay,
      logsByDay,
    });
  });

  rows.sort((a, b) => b.total - a.total || a.docName.localeCompare(b.docName, "pt-BR"));

  const byDayTotals: Record<string, number> = {};
  for (const iso of dayIsos) byDayTotals[iso] = 0;
  let grandTotal = 0;

  const typeMap = new Map<string, number>();
  for (const log of weekLogs) {
    byDayTotals[log.workDate] = roundHours((byDayTotals[log.workDate] ?? 0) + log.hours);
    grandTotal = roundHours(grandTotal + log.hours);

    let typeLabel = "Documentos (Kanban)";
    if (isFreeLogId(log.taskId)) {
      const meta = resolveFreeLogMeta(log);
      typeLabel = meta.entryType || "Atividade livre";
    } else {
      const task = taskMap.get(log.taskId);
      if (task?.docType) typeLabel = `Card · ${task.docType}`;
    }
    typeMap.set(typeLabel, roundHours((typeMap.get(typeLabel) ?? 0) + log.hours));
  }

  const byTypeTotals = Array.from(typeMap.entries())
    .map(([type, hours]) => ({ type, hours }))
    .sort((a, b) => b.hours - a.hours);

  return { rows, grandTotal, byDayTotals, byTypeTotals };
}

export interface ActivitySuggestion {
  label: string;
  entryType: string;
  projectLabel?: string | undefined;
  taskId?: string | undefined;
}

export function buildFreeActivitySuggestions(
  timeLogs: TimeLog[],
  tasks: Task[],
  projects: Project[],
): ActivitySuggestion[] {
  const seen = new Map<string, ActivitySuggestion>();

  for (const log of timeLogs) {
    if (!isFreeLogId(log.taskId)) continue;
    const meta = resolveFreeLogMeta(log);
    const key = `${normalizeGroupText(meta.docName)}::${normalizeGroupText(meta.projectLabel)}`;
    if (!seen.has(key)) {
      seen.set(key, {
        label: meta.docName,
        entryType: meta.entryType || "Atividade livre",
        projectLabel: meta.projectLabel,
      });
    }
  }

  for (const t of tasks) {
    const key = `${normalizeGroupText(t.title)}::${normalizeGroupText(t.projectCode)}`;
    if (!seen.has(key)) {
      seen.set(key, {
        label: t.title,
        entryType: t.docType || "Card",
        projectLabel: projects.find((p) => p.code === t.projectCode)?.name ?? t.projectCode,
        taskId: t.id,
      });
    }
  }

  return Array.from(seen.values());
}
