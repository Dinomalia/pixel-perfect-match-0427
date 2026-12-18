import { createContext, useContext, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from "react";
import { toast } from "sonner";
import { loadCloudState, saveCloudState, saveCloudStateKeepalive, type ActiveTimerState, type CloudPlannerPayload } from "./cloudStorage";
import type { PlannedEmission, PlannedEmissionInput } from "./plannedEmissions";
import type { MentionNotification, TaskComment } from "./taskChat";
import { compareRevisions, extractRevisionFromText, isSameImportedDocument } from "./importRevisions";
import { mergeCloudPayload } from "./mergeState";

export const STATUSES = ["Elaboração", "Verificação", "Em Aprovação", "Qualidade", "Aprovado"] as const;
export type Status = string;
export const PRIORITIES = ["Baixa", "Média", "Alta", "Crítica"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type Stage = { id: string; name: string; color: string; orderIndex: number };
export const DEFAULT_STAGES: Stage[] = [
  { id: "st-elaboracao", name: "Elaboração", color: "#eab308", orderIndex: 0 },
  { id: "st-verificacao", name: "Verificação", color: "#f97316", orderIndex: 1 },
  { id: "st-aprovacao", name: "Em Aprovação", color: "#06b6d4", orderIndex: 2 },
  { id: "st-qualidade", name: "Qualidade", color: "#3b82f6", orderIndex: 3 },
  { id: "st-aprovado", name: "Aprovado", color: "#22c55e", orderIndex: 4 },
];

const CORE_STAGE_ORDER = new Map<string, number>([
  ["elaboração", 0],
  ["verificação", 1],
  ["em aprovação", 2],
  ["qualidade", 3],
  ["aprovado", 4],
]);

const DISALLOWED_STAGES = new Set([
  "hold",
  "retrabalho",
  "concluída",
  "concluida",
  "concluído",
  "concluido",
  "em andamento",
  "não iniciado",
  "nao iniciado",
  "não iniciada",
  "nao iniciada",
]);

function normalizeStages(list: Stage[]): Stage[] {
  const withoutDisallowed = list.filter((s) => !DISALLOWED_STAGES.has(s.name.trim().toLowerCase()));
  if (withoutDisallowed.length === 0) return DEFAULT_STAGES;
  return [...withoutDisallowed]
    .sort((a, b) => {
      const oa = CORE_STAGE_ORDER.get(a.name.trim().toLowerCase());
      const ob = CORE_STAGE_ORDER.get(b.name.trim().toLowerCase());
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      return a.orderIndex - b.orderIndex;
    })
    .map((s, idx) => ({
      ...s,
      color: s.name.trim().toLowerCase() === "verificação" && s.color.toLowerCase() === "#8b5cf6" ? "#f97316" : s.color,
      orderIndex: idx,
    }));
}

function migrateHoldTasks(list: Task[]): Task[] {
  return list.map((t) => {
    const history = t.history?.map((h) => {
      const hs = h.status.trim().toLowerCase();
      const statusFixed = hs === "hold" || hs === "retrabalho" ? "Elaboração" : h.status;
      const completedAt = h.completedAt ?? (!h.reopened ? (h.archivedAt ? `${h.archivedAt.slice(0, 10)}T12:00:00.000Z` : new Date().toISOString()) : undefined);
      return { ...h, status: statusFixed, completedAt };
    });
    const st = t.status.trim().toLowerCase();
    if (st !== "hold" && st !== "retrabalho") {
      return history ? { ...t, history } : t;
    }
    const tag = st === "hold" ? "HOLD" : "Retrabalho";
    const prev = t.subtags ?? [];
    const subtags = prev.some((x) => x.toLowerCase() === tag.toLowerCase()) ? prev : [tag, ...prev];
    return { ...t, status: "Elaboração", subtags, ...(history ? { history } : {}) };
  });
}

function ensureCoreSubtags(tags: string[]): string[] {
  const out = [...tags];
  for (const req of ["HOLD", "Retrabalho"]) {
    if (!out.some((x) => x.toLowerCase() === req.toLowerCase())) out.push(req);
  }
  return out;
}

export const DEFAULT_SUBTAG_COLORS: Record<string, string> = {
  hold: "#d97706",
  retrabalho: "#f97316",
};

export function getSubtagColor(tag: string, subtagColors?: Record<string, string>): string {
  const key = tag.trim().toLowerCase();
  return subtagColors?.[key] ?? DEFAULT_SUBTAG_COLORS[key] ?? "#3b82f6";
}

export type DocType = { code: string; label: string };
export const DEFAULT_DOC_TYPES: DocType[] = [
  { code: "FD", label: "Folha de Dados" },
  { code: "MD", label: "Memorial Descritivo" },
  { code: "ET", label: "Especificação Técnica" },
  { code: "MC", label: "Memória de Cálculo" },
  { code: "DE", label: "Desenho de Engenharia" },
  { code: "LD", label: "Lista de Documentos" },
];

export type Company = { id: string; name: string };
export type ParentProject = { id: string; code: string; name: string; companyId: string };
export type ProjectPhase = { id: string; parentProjectId: string; name: string; orderIndex: number };
export type Project = { code: string; name: string; companyId: string; parentProjectId?: string; phaseId?: string };
export type Person = { id: string; name: string; email: string; role: string; color?: string | undefined };

export const PERSON_COLOR_PALETTE = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#dc2626",
  "#4f46e5",
  "#0d9488",
  "#6b1d2f",
  "#ff1493",
];

export function defaultPersonColor(name: string, index = 0): string {
  if (name.toLowerCase().includes("lucas")) return "#ff1493";
  return PERSON_COLOR_PALETTE[index % (PERSON_COLOR_PALETTE.length - 1)]!;
}

export function normalizePeople(list: Person[]): Person[] {
  return list.map((p, idx) => ({
    ...p,
    color: p.color || defaultPersonColor(p.name, idx),
  }));
}

export function canClearKanban(person: Pick<Person, "name"> | undefined): boolean {
  if (!person) return false;
  const normalizedName = person.name
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("pt-BR");
  return normalizedName === "paulo victor veiga" || normalizedName === "paulo victor veiga marques graca";
}

export function getPersonColor(personOrId: Person | string | undefined, allPeople?: Person[]): string {
  if (!personOrId) return "#94a3b8";
  const p = typeof personOrId === "string"
    ? (allPeople ?? peopleState).find((x) => x.id === personOrId)
    : personOrId;
  if (!p) return "#94a3b8";
  if (p.color) return p.color;
  const idx = (allPeople ?? peopleState).findIndex((x) => x.id === p.id);
  return defaultPersonColor(p.name, idx >= 0 ? idx : 0);
}
export type ChecklistItem = { id: string; text: string; done: boolean };
export type TimeLog = {
  id: string;
  taskId: string;
  personId?: string | undefined;
  workDate: string;
  hours: number;
  notes?: string | undefined;
  taskTitle?: string | undefined;
  projectCode?: string | undefined;
  sandechCode?: string | undefined;
  entryType?: string | undefined;
  customTitle?: string | undefined;
  projectLabel?: string | undefined;
};
export type StageEvent = {
  id: string;
  stage: string;
  assignees: string[];
  at: string;
  by?: string | undefined;
};
export type AssignmentNotification = {
  id: string;
  taskId: string;
  taskTitle: string;
  projectCode: string;
  toPersonId: string;
  fromPersonId: string;
  fromPersonName: string;
  action?: "assigned" | "removed" | undefined;
  createdAt: string;
  read?: boolean | undefined;
};

export type RevisionSnapshot = {
  rev: string;
  status: Status;
  assignees: string[];
  gedeUrl: string;
  dueDate: string;
  note: string;
  archivedAt: string;
  title?: string | undefined;
  projectCode?: string | undefined;
  phaseId?: string | undefined;
  docType?: string;
  priority?: Priority;
  folderPath?: string | undefined;
  sandechCode?: string | undefined;
  clientCode?: string | undefined;
  qualityRework?: number | undefined;
  qualityReworkNote?: string | undefined;
  qualityReworkAt?: string | undefined;
  checklist?: ChecklistItem[] | undefined;
  showChecklistOnCard?: boolean | undefined;
  subtags?: string[] | undefined;
  completedAt?: string | undefined;
  reopened?: boolean | undefined;
};

export type Task = {
  id: string;
  title: string;
  projectCode: string;
  phaseId?: string | undefined;
  docType: string;
  gedeUrl: string;
  assignees: string[];
  startDate?: string | undefined;
  dueDate: string;
  status: Status;
  priority: Priority;
  notes: string;
  sandechCode?: string | undefined;
  clientCode?: string | undefined;
  plannerTaskId?: string | undefined;
  revision?: string;
  activeRevisionId?: string;
  history?: RevisionSnapshot[] | undefined;
  deletedAt?: string | undefined;
  completedAt?: string | undefined;
  qualityRework?: number | undefined;
  qualityReworkNote?: string | undefined;
  qualityReworkAt?: string | undefined;
  folderPath?: string | undefined;
  checklist?: ChecklistItem[] | undefined;
  showChecklistOnCard?: boolean | undefined;
  subtags?: string[] | undefined;
  personalOrder?: number | undefined;
  reopened?: boolean | undefined;
  stageHistory?: StageEvent[] | undefined;
  lastElaborators?: string[] | undefined;
  plannedDays?: string[] | undefined;
  excludedDays?: string[] | undefined;
  isLatestCompleted?: boolean | undefined;
  primaryStatus?: Status | undefined;
  primaryAssignees?: string[] | undefined;
  primaryProjectCode?: string | undefined;
  latestRevision?: string | undefined;
};

export type TrashRevision = { id: string; taskId: string; taskTitle: string; snap: RevisionSnapshot; wasCurrent: boolean; deletedAt: string };
export type TrashItem = { kind: "card"; id: string; title: string; rev: string; status: Status; deletedAt: string } | ({ kind: "revision" } & TrashRevision);
export type NewRevisionInput = { rev: string; status: Status; title?: string; gedeUrl: string; folderPath?: string; note: string; dueDate: string };

export const isNetPath = (v: string) => /^([a-zA-Z]:[\\/]|\\\\)/.test(v.trim());
export const revOf = (t: Task) => t.revision || "0";

export function snapshotOf(t: Task, archivedAt: string): RevisionSnapshot {
  return {
    rev: revOf(t),
    status: t.status,
    assignees: [...t.assignees],
    gedeUrl: t.gedeUrl,
    dueDate: t.dueDate,
    note: t.notes,
    archivedAt,
    title: t.title,
    projectCode: t.projectCode,
    phaseId: t.phaseId,
    docType: t.docType,
    priority: t.priority,
    folderPath: t.folderPath,
    sandechCode: t.sandechCode,
    clientCode: t.clientCode,
    qualityRework: t.qualityRework,
    qualityReworkNote: t.qualityReworkNote,
    checklist: t.checklist?.map((c) => ({ ...c })),
    showChecklistOnCard: t.showChecklistOnCard,
    completedAt: t.completedAt,
    reopened: t.reopened,
  };
}

function applySnapshot(t: Task, s: RevisionSnapshot): Task {
  return {
    ...t,
    revision: s.rev,
    status: s.status,
    assignees: [...s.assignees],
    gedeUrl: s.gedeUrl,
    dueDate: s.dueDate,
    notes: s.note,
    title: s.title ?? t.title,
    projectCode: s.projectCode ?? t.projectCode,
    phaseId: s.phaseId ?? t.phaseId,
    docType: s.docType ?? t.docType,
    priority: s.priority ?? t.priority,
    folderPath: s.folderPath,
    sandechCode: s.sandechCode ?? t.sandechCode,
    clientCode: s.clientCode ?? t.clientCode,
    qualityRework: s.qualityRework,
    qualityReworkNote: s.qualityReworkNote,
    checklist: s.checklist?.map((c) => ({ ...c })),
    showChecklistOnCard: s.showChecklistOnCard,
    completedAt: s.completedAt,
    reopened: s.reopened,
  };
}

function applyStageTransition(prev: Task | undefined, next: Task, actorName?: string): Task {
  const isElab = next.status.trim().toLowerCase() === "elaboração";
  const isQualidade = next.status.trim().toLowerCase() === "qualidade";
  const prevElab =
    prev?.lastElaborators?.length
      ? prev.lastElaborators
      : prev?.stageHistory?.slice().reverse().find((e) => e.stage.trim().toLowerCase() === "elaboração")?.assignees ??
        (prev && prev.status.trim().toLowerCase() === "elaboração" ? prev.assignees : []);

  let finalAssignees = [...next.assignees];
  if (prev && prev.status !== next.status && isQualidade && prevElab.length > 0) {
    finalAssignees = [...prevElab];
  }

  const lastElaborators =
    isElab && finalAssignees.length > 0
      ? [...finalAssignees]
      : next.lastElaborators ?? (prevElab.length > 0 ? [...prevElab] : undefined);

  const stageChanged = !prev || prev.status !== next.status;
  const assigneesChanged =
    !prev ||
    prev.assignees.length !== finalAssignees.length ||
    prev.assignees.some((id, i) => id !== finalAssignees[i]);

  const baseHistory = next.stageHistory ?? prev?.stageHistory ?? [];
  const stageHistory: StageEvent[] =
    stageChanged || assigneesChanged
      ? [
          ...baseHistory,
          {
            id: `se${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            stage: next.status,
            assignees: [...finalAssignees],
            at: new Date().toISOString(),
            ...(actorName ? { by: actorName } : {}),
          },
        ]
      : baseHistory;

  return {
    ...next,
    assignees: finalAssignees,
    lastElaborators,
    stageHistory,
  };
}

export function selectRevision(t: Task, rev?: string): Task {
  const latestDone = Boolean(t.completedAt);
  const latestRev = revOf(t);
  const baseMeta = {
    primaryStatus: t.status,
    primaryAssignees: t.assignees,
    primaryProjectCode: t.projectCode,
    latestRevision: latestRev,
  };
  const selected = t.history?.find((h) => h.rev === rev);
  if (!selected || rev === latestRev) return { ...t, ...baseMeta, activeRevisionId: latestRev, isLatestCompleted: latestDone };
  return {
    ...applySnapshot(t, selected),
    ...baseMeta,
    activeRevisionId: selected.rev,
    isLatestCompleted: latestDone,
    history: [...(t.history ?? []).filter((h) => h.rev !== selected.rev), snapshotOf(t, "")],
  };
}

export function updateRevision(t: Task, edited: Task): Task {
  const rev = edited.activeRevisionId ?? revOf(edited);
  const {
    activeRevisionId: _active,
    isLatestCompleted: _latest,
    primaryStatus: _ps,
    primaryAssignees: _pa,
    primaryProjectCode: _pp,
    latestRevision: _lr,
    ...data
  } = edited;
  if (rev === revOf(t)) {
    return { ...data, revision: revOf(t), history: t.history, deletedAt: t.deletedAt };
  }
  if (!t.history?.some((h) => h.rev === rev)) return t;
  return { ...t, history: t.history.map((h) => h.rev === rev ? { ...snapshotOf(edited, h.archivedAt), rev } : h) };
}

// Import canonical revisions without allowing an older spreadsheet to replace the latest.
function mergeImportedRevisions(existing: Task, incoming: Task): Task {
  const { activeRevisionId: _active, isLatestCompleted: _latest, ...canonical } = incoming;
  let result = existing;
  for (const snapshot of canonical.history ?? []) {
    if (snapshot.rev === revOf(result)) continue;
    const prior = result.history?.find((h) => h.rev === snapshot.rev);
    if (prior === snapshot) continue;
    if (prior) {
      result = updateRevision(result, applySnapshot(result, snapshot));
    } else {
      result = { ...result, history: [...(result.history ?? []), snapshot] };
    }
  }
  const revision = revOf(canonical);
  if (revision === revOf(result) || result.history?.some((h) => h.rev === revision)) {
    return updateRevision(result, { ...canonical, id: result.id });
  }
  if (compareRevisions(revision, revOf(result)) > 0) {
    return { ...canonical, id: result.id, history: [...(result.history ?? []), snapshotOf(result, new Date().toISOString())], deletedAt: result.deletedAt };
  }
  return { ...result, history: [...(result.history ?? []), snapshotOf(canonical, new Date().toISOString())] };
}

export const nextRev = (r: string) => {
  const v = r.trim().toUpperCase();
  if (/^\d+$/.test(v)) return String(Number(v) + 1);
  if (/^[A-Z]$/.test(v)) return v === "Z" ? "0" : String.fromCharCode(v.charCodeAt(0) + 1);
  return v + "1";
};

export const STATUS_STYLE: Record<string, { badge: string; dot: string; chart: string; border: string }> = {
  Elaboração: { badge: "bg-status-draft/15 text-status-draft-foreground border-status-draft/40", dot: "bg-status-draft", chart: "var(--status-draft)", border: "border-l-status-draft" },
  Verificação: { badge: "bg-status-verify/15 text-status-verify border-status-verify/40", dot: "bg-status-verify", chart: "var(--status-verify)", border: "border-l-status-verify" },
  Qualidade: { badge: "bg-status-quality/15 text-status-quality border-status-quality/40", dot: "bg-status-quality", chart: "var(--status-quality)", border: "border-l-status-quality" },
  Retrabalho: { badge: "bg-status-rework/15 text-status-rework border-status-rework/40", dot: "bg-status-rework", chart: "var(--status-rework)", border: "border-l-status-rework" },
  "Em Aprovação": { badge: "bg-status-pending/15 text-status-pending border-status-pending/40", dot: "bg-status-pending", chart: "var(--status-pending)", border: "border-l-status-pending" },
  Aprovado: { badge: "bg-status-approved/15 text-status-approved border-status-approved/40", dot: "bg-status-approved", chart: "var(--status-approved)", border: "border-l-status-approved" },
  Hold: { badge: "bg-status-hold/15 text-status-hold border-status-hold/40", dot: "bg-status-hold", chart: "var(--status-hold)", border: "border-l-status-hold" },
};

const DEFAULT_FALLBACK_STYLE = { badge: "bg-muted text-foreground border-border", dot: "bg-primary", chart: "#3b82f6", border: "border-l-primary" };

export function getStatusStyle(status: string, stages?: Stage[]) {
  if (STATUS_STYLE[status]) return STATUS_STYLE[status];
  const st = stages?.find((s) => s.name === status);
  return { ...DEFAULT_FALLBACK_STYLE, chart: st?.color ?? DEFAULT_FALLBACK_STYLE.chart };
}

export function getStageColor(status: string, stages?: Stage[]) {
  return stages?.find((s) => s.name === status)?.color ?? DEFAULT_STAGES.find((s) => s.name === status)?.color ?? "#3b82f6";
}

export const PRIORITY_STYLE: Record<Priority, string> = {
  Baixa: "bg-muted text-muted-foreground border-border",
  Média: "bg-status-quality/10 text-status-quality border-status-quality/30",
  Alta: "bg-status-rework/10 text-status-rework border-status-rework/30",
  Crítica: "bg-destructive text-destructive-foreground border-destructive",
};

export const PEOPLE: Person[] = [
  { id: "p1", name: "Ana Souza", role: "Engenheira de Processos", email: "ana.souza@exemplo.com" },
  { id: "p2", name: "Bruno Lima", role: "Engenheiro Mecânico", email: "bruno.lima@exemplo.com" },
  { id: "p3", name: "Carla Mendes", role: "Projetista Sênior", email: "carla.mendes@exemplo.com" },
  { id: "p4", name: "Diego Rocha", role: "Engenheiro de Instrumentação", email: "diego.rocha@exemplo.com" },
  { id: "p5", name: "Elisa Martins", role: "Coordenadora de Projetos", email: "elisa.martins@exemplo.com" },
];

const SEED_COMPANIES: Company[] = [
  { id: "c1", name: "Cliente Alpha" },
  { id: "c2", name: "Cliente Beta" },
  { id: "c3", name: "Cliente Gamma" },
];

const SEED_PROJECTS: Project[] = [
  { code: "PRJ-1420", name: "Adequação de Compressores", companyId: "c1", parentProjectId: "pp1", phaseId: "ph1" },
  { code: "PRJ-1388", name: "Modernização de Utilidades", companyId: "c2", parentProjectId: "pp2", phaseId: "ph3" },
  { code: "PRJ-1502", name: "Sistema de Injeção de Água", companyId: "c3", parentProjectId: "pp3", phaseId: "ph4" },
];

const SEED_PARENT_PROJECTS: ParentProject[] = [
  { id: "pp1", code: "PRJ-1420", name: "Adequação de Compressores", companyId: "c1" },
  { id: "pp2", code: "PRJ-1388", name: "Modernização de Utilidades", companyId: "c2" },
  { id: "pp3", code: "PRJ-1502", name: "Sistema de Injeção de Água", companyId: "c3" },
];

const SEED_PHASES: ProjectPhase[] = [
  { id: "ph1", parentProjectId: "pp1", name: "Projeto Básico", orderIndex: 0 },
  { id: "ph2", parentProjectId: "pp1", name: "Projeto Detalhado", orderIndex: 1 },
  { id: "ph3", parentProjectId: "pp2", name: "FEED", orderIndex: 0 },
  { id: "ph4", parentProjectId: "pp3", name: "Projeto Detalhado", orderIndex: 0 },
];

const t = (id: string, docType: string, title: string, projectCode: string, phaseId: string, assignees: string[], dueDate: string, status: Status, priority: Priority, notes = "", sandechCode = "", clientCode = ""): Task => ({
  id, docType, title, projectCode, phaseId, assignees, dueDate, status, priority, notes, sandechCode, clientCode,
  gedeUrl: `https://gede.exemplo.com/docs/${projectCode}/${id}`,
});

const SEED_TASKS_BASE: Task[] = [
  t("t1", "MD", "Memorial descritivo de instrumentação", "PRJ-1420", "ph1", ["p1"], "2026-10-15", "Elaboração", "Alta", "Revisar premissas do cliente.", "SND-1420-MD-001", "CLI-MD-101"),
  t("t2", "DE", "Fluxograma de engenharia (P&ID)", "PRJ-1420", "ph1", ["p2", "p1"], "2026-10-20", "Qualidade", "Crítica", "", "SND-1420-DE-002", "CLI-DE-202"),
  t("t3", "FD", "Folha de dados do compressor K-101", "PRJ-1420", "ph2", ["p3"], "2026-10-10", "Aprovado", "Média", "", "SND-1420-FD-003"),
  t("t4", "MC", "Memória de cálculo de válvulas de alívio", "PRJ-1420", "ph2", ["p4"], "2026-10-12", "Retrabalho", "Alta", "Atender comentários do DCC.", "SND-1420-MC-004"),
  t("t5", "ET", "Especificação técnica de bombas", "PRJ-1388", "ph3", ["p5"], "2026-10-18", "Em Aprovação", "Média", "", "SND-1388-ET-001"),
  t("t6", "LD", "Lista de linhas", "PRJ-1388", "ph3", ["p1", "p5"], "2026-10-09", "Aprovado", "Alta"),
  t("t7", "MC", "Cálculo hidráulico da rede", "PRJ-1388", "ph3", ["p2"], "2026-10-25", "Qualidade", "Média"),
  t("t8", "DE", "Arranjo de tubulação", "PRJ-1388", "ph3", ["p3"], "2026-10-14", "Retrabalho", "Crítica", "Interferência com estrutura."),
  t("t9", "FD", "Folha de dados de trocadores", "PRJ-1388", "ph3", ["p4"], "2026-10-05", "Em Aprovação", "Baixa"),
  t("t10", "ET", "Especificação de painéis elétricos", "PRJ-1502", "ph4", ["p2"], "2026-10-30", "Elaboração", "Alta"),
  t("t11", "MD", "Memorial descritivo do sistema", "PRJ-1502", "ph4", ["p3", "p4"], "2026-11-05", "Elaboração", "Crítica"),
  t("t12", "LD", "Lista de documentos do projeto", "PRJ-1502", "ph4", ["p5"], "2026-10-22", "Em Aprovação", "Média"),
  t("t13", "FD", "Folha de dados de filtros", "PRJ-1502", "ph4", ["p1"], "2026-10-08", "Aprovado", "Alta"),
  t("t14", "DE", "Diagrama unifilar", "PRJ-1502", "ph4", ["p4"], "2026-10-19", "Qualidade", "Média"),
];

const SEED_TASKS: Task[] = SEED_TASKS_BASE.map((x) => {
  if (x.id === "t8") return { ...x, qualityRework: 1 };
  if (x.id === "t2") return {
    ...x, folderPath: "\\\\servidor\\projetos\\PRJ-1420\\PID", qualityRework: 1, revision: "B", history: [
      { rev: "0", status: "Aprovado", assignees: ["p2"], gedeUrl: `${x.gedeUrl}/rev0`, dueDate: "2026-08-10", note: "Emissão inicial.", archivedAt: "2026-08-12", title: x.title },
      { rev: "A", status: "Retrabalho", assignees: ["p2", "p1"], gedeUrl: `${x.gedeUrl}/revA`, dueDate: "2026-09-15", note: "Inclusão de novas linhas de utilidades.", archivedAt: "2026-09-20", title: x.title },
    ]
  };
  if (x.id === "t4") return {
    ...x, revision: "1", history: [
      { rev: "0", status: "Em Aprovação", assignees: ["p4"], gedeUrl: `${x.gedeUrl}/rev0`, dueDate: "2026-09-01", note: "Emissão para comentários.", archivedAt: "2026-09-05", title: x.title },
    ]
  };
  return x;
});

type Filters = { search: string; company: string; project: string; phase: string; person: string; docType: string; qualityOnly?: boolean; reworkOnly?: boolean };

type Ctx = {
  tasks: Task[];
  allTasks: Task[];
  companies: Company[];
  projects: Project[];
  parentProjects: ParentProject[];
  projectPhases: ProjectPhase[];
  stages: Stage[];
  timeLogs: TimeLog[];
  assignmentNotifications: AssignmentNotification[];
  markAssignmentRead: (id: string) => void;
  clearAssignmentNotifications: (personId: string) => void;
  docTypes: string[];
  addDocType: (code: string, label: string) => void;
  updateDocType: (oldCode: string, newCode: string, newLabel: string) => void;
  deleteDocType: (code: string) => void;
  filtered: Task[];
  filters: Filters;
  setFilters: (f: Partial<Filters>) => void;
  upsertTask: (task: Task) => void;
  upsertManyTasks: (incoming: Task[]) => void;
  deduplicateTasks: () => number;
  clearKanban: () => void;
  deleteTask: (id: string) => void;
  deleteRevision: (taskId: string, rev: string | null) => void;
  trash: TrashItem[];
  restore: (item: TrashItem) => void;
  purge: (item: TrashItem) => void;
  purgeAll: () => void;
  undo: () => string | null;
  canUndo: boolean;
  moveTask: (id: string, status: Status) => void;
  toggleCompleteTask: (id: string) => void;
  reorderPersonalTasks: (orderedIds: string[]) => void;
  newRevision: (id: string, input: NewRevisionInput) => void;
  swapRevision: (id: string, rev: string) => void;
  toggleQualityRework: (id: string) => void;
  updateChecklist: (id: string, fn: (t: Task) => Partial<Pick<Task, "checklist" | "showChecklistOnCard">>) => void;
  addProject: (p: Project) => void;
  updateProject: (oldCode: string, newCode: string, newName: string) => void;
  deleteProject: (code: string) => void;
  addParentProject: (p: Omit<ParentProject, "id">) => ParentProject;
  addPhase: (parentProjectId: string, name: string) => ProjectPhase;
  renamePhase: (phaseId: string, name: string) => void;
  deletePhase: (phaseId: string) => void;
  phaseOf: (phaseId?: string) => ProjectPhase | undefined;
  addStage: (name: string, color: string) => Stage;
  updateStage: (id: string, patch: Partial<Pick<Stage, "name" | "color">>) => void;
  deleteStage: (id: string) => void;
  availableSubtags: string[];
  subtagColors: Record<string, string>;
  setSubtagColor: (tag: string, color: string) => void;
  addSubtag: (name: string) => string;
  deleteSubtag: (tag: string) => void;
  toggleTaskSubtag: (taskId: string, tag: string) => void;
  plannedEmissions: PlannedEmission[];
  upsertPlannedEmissionsList: (items: PlannedEmissionInput[]) => void;
  deletePlannedEmissionsWeekCloud: (weekNumber: number) => void;
  taskComments: TaskComment[];
  addTaskCommentCloud: (comment: TaskComment, newNotifications: MentionNotification[]) => void;
  deleteTaskCommentCloud: (commentId: string) => void;
  mentionNotifications: MentionNotification[];
  markMentionNotificationReadCloud: (notificationId: string) => void;
  markAllMentionNotificationsReadCloud: (recipientId: string) => void;
  addTimeLog: (log: Omit<TimeLog, "id">) => TimeLog;
  updateTimeLog: (id: string, patch: Partial<Pick<TimeLog, "hours" | "workDate" | "notes" | "entryType" | "customTitle" | "projectLabel">>) => void;
  deleteTimeLog: (id: string) => void;
  activeTimer: { taskId: string; startedAt: number; personId?: string | undefined } | null;
  startTimer: (taskId: string) => void;
  stopTimer: (personId?: string) => TimeLog | null;
  cancelTimer: () => void;
  addCompany: (name: string) => string;
  renameCompany: (id: string, name: string) => void;
  deleteCompany: (id: string) => void;
  companyOf: (projectCode: string) => Company | undefined;
  people: Person[];
  addPerson: (name: string, role: string, color?: string) => Person;
  updatePerson: (id: string, patch: Partial<Omit<Person, "id">>) => void;
  deletePerson: (id: string) => void;
  cloudSyncing: boolean;
};

const TIMER_STORAGE_KEY = "projecthub-timer-v1";
const OPEN_TABS_KEY = "projecthub-open-tabs-v1";
const ME_STORAGE_KEY = "projecthub-me-v1";

export function currentActorId(): string {
  if (typeof window === "undefined") return "default";
  try {
    return sessionStorage.getItem(ME_STORAGE_KEY) || localStorage.getItem(ME_STORAGE_KEY) || "default";
  } catch {
    return "default";
  }
}

function readLocalTimer(): ActiveTimerState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveTimerState;
    if (!parsed?.taskId || typeof parsed.startedAt !== "number") return null;
    const actor = currentActorId();
    if (parsed.personId && actor !== "default" && parsed.personId !== actor) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalTimer(timer: ActiveTimerState | null): void {
  if (typeof window === "undefined") return;
  try {
    if (timer) localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer));
    else localStorage.removeItem(TIMER_STORAGE_KEY);
  } catch {}
}
const g = globalThis as unknown as { __tasksCtx?: Context<Ctx | null> };
const TasksContext = g.__tasksCtx ?? (g.__tasksCtx = createContext<Ctx | null>(null));

export function TasksProvider({ children }: { children: ReactNode }) {
  const [allTasks, setTasks] = useState<Task[]>(SEED_TASKS);
  const [activeRevisions, setActiveRevisions] = useState<Record<string, string>>({});
  const [revTrash, setRevTrash] = useState<TrashRevision[]>([]);
  const [undoStack, setUndoStack] = useState<TrashItem[]>([]);
  const [actionHistory, setActionHistory] = useState<{ label: string; prevTasks: Task[] }[]>([]);
  const pushActionUndo = (label: string, snapshot: Task[]) => {
    setActionHistory((prev) => [...prev.slice(-39), { label, prevTasks: snapshot }]);
  };
  const tasks = useMemo(() => allTasks.filter((t) => !t.deletedAt).map((t) => selectRevision(t, activeRevisions[t.id])), [allTasks, activeRevisions]);
  const [projects, setProjects] = useState<Project[]>(SEED_PROJECTS);
  const [parentProjects, setParentProjects] = useState<ParentProject[]>(SEED_PARENT_PROJECTS);
  const [projectPhases, setProjectPhases] = useState<ProjectPhase[]>(SEED_PHASES);
  const [stages, setStages] = useState<Stage[]>(DEFAULT_STAGES);
  const [availableSubtags, setAvailableSubtags] = useState<string[]>(["HOLD", "Retrabalho"]);
  const [subtagColors, setSubtagColors] = useState<Record<string, string>>(DEFAULT_SUBTAG_COLORS);
  const [plannedEmissions, setPlannedEmissions] = useState<PlannedEmission[]>([]);
  const [taskComments, setTaskComments] = useState<TaskComment[]>([]);
  const [mentionNotifications, setMentionNotifications] = useState<MentionNotification[]>([]);
  const [timeLogs, setTimeLogs] = useState<TimeLog[]>([]);
  const [assignmentNotifications, setAssignmentNotifications] = useState<AssignmentNotification[]>([]);
  const [activeTimer, setActiveTimerState] = useState<ActiveTimerState | null>(() => readLocalTimer());
  const [activeTimersMap, setActiveTimersMap] = useState<Record<string, ActiveTimerState>>({});
  const setActiveTimer = (next: ActiveTimerState | null, extraClearId?: string) => {
    markLocalDirty();
    setActiveTimerState(next);
    writeLocalTimer(next);
    const actor = currentActorId();
    setActiveTimersMap((prev) => {
      const copy = { ...prev };
      if (next) copy[actor] = next;
      else {
        delete copy[actor];
        if (extraClearId) delete copy[extraClearId];
      }
      return copy;
    });
  };
  const [companies, setCompanies] = useState<Company[]>(SEED_COMPANIES);
  const [people, setPeople] = useState<Person[]>(PEOPLE);
  registerPeople(people);
  const [customDocTypes, setCustomDocTypes] = useState<DocType[]>([]);
  const [hiddenDocTypes, setHiddenDocTypes] = useState<string[]>([]);
  registerDocTypes(customDocTypes);
  const [loaded, setLoaded] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(true);
  const cloudReady = useRef(false);
  const skipNextCloudSave = useRef(false);
  const pendingSave = useRef(false);
  const hasUnsavedChangesRef = useRef(false);
  const inFlightSaves = useRef(0);
  const lastLocalEditAt = useRef(0);
  const lastCloudJson = useRef("");
  const lastAppliedRemoteJson = useRef("");
  const cloudBaseRef = useRef<CloudPlannerPayload | null>(null);
  const applyRemoteRef = useRef<((d: CloudPlannerPayload) => void) | null>(null);
  const retrySaveTimerRef = useRef<number | null>(null);
  const recoveredTimerKeysRef = useRef<Set<string>>(new Set());
  const markLocalDirty = () => {
    hasUnsavedChangesRef.current = true;
    lastLocalEditAt.current = Date.now();
    pendingSave.current = true;
  };
  const [filters, setF] = useState<Filters>({ search: "", company: "all", project: "all", phase: "all", person: "all", docType: "all" });

  useEffect(() => {
    const initial = {
      tasks: SEED_TASKS,
      projects: SEED_PROJECTS,
      parentProjects: SEED_PARENT_PROJECTS,
      projectPhases: SEED_PHASES,
      stages: DEFAULT_STAGES,
      availableSubtags: ["HOLD", "Retrabalho"],
      subtagColors: { ...DEFAULT_SUBTAG_COLORS } as Record<string, string>,
      plannedEmissions: [] as PlannedEmission[],
      taskComments: [] as TaskComment[],
      mentionNotifications: [] as MentionNotification[],
      timeLogs: [] as TimeLog[],
      assignmentNotifications: [] as AssignmentNotification[],
      companies: SEED_COMPANIES,
      revTrash: [] as TrashRevision[],
      people: PEOPLE,
      customDocTypes: [] as DocType[],
      hiddenDocTypes: [] as string[],
    };
    setLoaded(true);

    const applyRemote = (data: CloudPlannerPayload) => {
      skipNextCloudSave.current = true;
      if (Array.isArray(data.tasks)) setTasks(migrateHoldTasks(data.tasks as Task[]));
      if (Array.isArray(data.projects)) setProjects(data.projects as Project[]);
      if (Array.isArray(data.parentProjects)) setParentProjects(data.parentProjects as ParentProject[]);
      if (Array.isArray(data.projectPhases)) setProjectPhases(data.projectPhases as ProjectPhase[]);
      if (Array.isArray(data.stages) && data.stages.length > 0) setStages(normalizeStages(data.stages as Stage[]));
      if (Array.isArray(data.availableSubtags) && data.availableSubtags.length > 0) setAvailableSubtags(ensureCoreSubtags(data.availableSubtags as string[]));
      if (data.subtagColors && typeof data.subtagColors === "object") setSubtagColors({ ...DEFAULT_SUBTAG_COLORS, ...(data.subtagColors as Record<string, string>) });
      if (Array.isArray(data.plannedEmissions)) setPlannedEmissions(data.plannedEmissions as PlannedEmission[]);
      if (Array.isArray(data.taskComments)) setTaskComments(data.taskComments as TaskComment[]);
      if (Array.isArray(data.mentionNotifications)) setMentionNotifications(data.mentionNotifications as MentionNotification[]);
      if (Array.isArray(data.timeLogs)) setTimeLogs(data.timeLogs as TimeLog[]);
      if (data.activeTimers && typeof data.activeTimers === "object") {
        const remoteMap = data.activeTimers;
        const actor = currentActorId();
        const remoteTimer = remoteMap[actor] ?? null;
        const localTimerNow = readLocalTimer();
        const sameAsLiveLocal = Boolean(
          localTimerNow &&
          remoteTimer &&
          localTimerNow.taskId === remoteTimer.taskId &&
          localTimerNow.startedAt === remoteTimer.startedAt,
        );
        // Se o timer remoto ficou órfão (> 45s sem heartbeat e NÃO está rodando localmente nesta aba),
        // recupera no máximo UMA vez e remove definitivamente do mapa.
        if (remoteTimer && !sameAsLiveLocal && remoteTimer.lastSeenAt && Date.now() - remoteTimer.lastSeenAt > 45_000) {
          const cleanedMap = { ...remoteMap };
          delete cleanedMap[actor];
          setActiveTimersMap(cleanedMap);

          const recoveredId = `tl-auto-${actor}-${remoteTimer.startedAt}`;
          const timerKey = `${actor}::${remoteTimer.taskId}::${remoteTimer.startedAt}::${remoteTimer.lastSeenAt}`;
          let alreadyPersistedInLocal = recoveredTimerKeysRef.current.has(timerKey);
          if (!alreadyPersistedInLocal && typeof window !== "undefined") {
            try {
              const rawRec = localStorage.getItem("projecthub-recovered-timers-v1");
              const arr = rawRec ? (JSON.parse(rawRec) as string[]) : [];
              if (arr.includes(timerKey)) alreadyPersistedInLocal = true;
            } catch {}
          }
          const remoteLogs = (Array.isArray(data.timeLogs) ? data.timeLogs : []) as TimeLog[];
          const alreadyInLogs = remoteLogs.some((l) => l.id === recoveredId);

          if (!alreadyPersistedInLocal && !alreadyInLogs) {
            recoveredTimerKeysRef.current.add(timerKey);
            if (typeof window !== "undefined") {
              try {
                const rawRec = localStorage.getItem("projecthub-recovered-timers-v1");
                const arr = rawRec ? (JSON.parse(rawRec) as string[]) : [];
                if (!arr.includes(timerKey)) {
                  localStorage.setItem("projecthub-recovered-timers-v1", JSON.stringify([...arr.slice(-49), timerKey]));
                }
              } catch {}
            }
            const endMs = remoteTimer.lastSeenAt;
            const elapsedMs = Math.max(0, endMs - remoteTimer.startedAt) + (remoteTimer.accumulatedSeconds ?? 0) * 1000;
            if (elapsedMs >= 60_000) {
              const hours = Math.max(0.01, Math.round((elapsedMs / 3600000) * 100) / 100);
              const d = new Date(endMs);
              const workDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
              const refTask = (data.tasks as Task[] | undefined)?.find((x) => x.id === remoteTimer.taskId);
              const recovered: TimeLog = {
                id: recoveredId,
                taskId: remoteTimer.taskId,
                personId: actor !== "default" ? actor : remoteTimer.personId,
                workDate,
                hours,
                notes: "Cronômetro automático (recuperado ao reabrir)",
                taskTitle: refTask?.title,
                projectCode: refTask?.projectCode,
                sandechCode: refTask?.sandechCode,
              };
              setTimeLogs((ls) => (ls.some((x) => x.id === recoveredId) ? ls : [recovered, ...ls]));
            }
          }
          setActiveTimerState(null);
          writeLocalTimer(null);
          // Força salvar na nuvem para limpar o activeTimers órfão no banco
          skipNextCloudSave.current = false;
          markLocalDirty();
        } else {
          setActiveTimersMap(remoteMap);
          setActiveTimerState(remoteTimer);
          writeLocalTimer(remoteTimer);
        }
      }
      if (Array.isArray(data.assignmentNotifications)) setAssignmentNotifications(data.assignmentNotifications as AssignmentNotification[]);
      if (Array.isArray(data.companies)) setCompanies(data.companies as Company[]);
      if (Array.isArray(data.revTrash)) setRevTrash(data.revTrash as TrashRevision[]);
      if (Array.isArray(data.people)) setPeople(normalizePeople(data.people as Person[]));
      if (Array.isArray(data.customDocTypes)) setCustomDocTypes(data.customDocTypes as DocType[]);
      if (Array.isArray(data.hiddenDocTypes)) setHiddenDocTypes(data.hiddenDocTypes as string[]);
    };

    let cancelled = false;
    applyRemoteRef.current = applyRemote;
    loadCloudState().then(({ data, error }) => {
      if (cancelled) return;
      setCloudSyncing(false);
      if (error) return;
      if (data && (Array.isArray(data.tasks) || Array.isArray(data.projects) || Array.isArray(data.companies))) {
        lastCloudJson.current = JSON.stringify(data);
        cloudBaseRef.current = data;
        applyRemote(data);
        cloudReady.current = true;
      } else {
        cloudReady.current = true;
        lastCloudJson.current = JSON.stringify(initial);
        cloudBaseRef.current = initial as CloudPlannerPayload;
        void saveCloudState(initial);
      }
    });

    const syncFromCloud = () => {
      if (
        !cloudReady.current ||
        hasUnsavedChangesRef.current ||
        pendingSave.current ||
        inFlightSaves.current > 0 ||
        Date.now() - lastLocalEditAt.current < 5000 ||
        cancelled
      ) return;
      void loadCloudState().then(({ data, error }) => {
        if (
          cancelled ||
          error ||
          !data ||
          hasUnsavedChangesRef.current ||
          pendingSave.current ||
          inFlightSaves.current > 0 ||
          Date.now() - lastLocalEditAt.current < 5000
        ) return;
        const serialized = JSON.stringify(data);
        if (serialized === lastCloudJson.current) return;
        lastCloudJson.current = serialized;
        lastAppliedRemoteJson.current = serialized;
        cloudBaseRef.current = data;
        applyRemote(data);
      });
    };

    const pollId = window.setInterval(syncFromCloud, 5000);
    const onFocus = () => syncFromCloud();
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncFromCloud();
    };
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel("projecthub-sync");
      bc.onmessage = (ev) => {
        if (
          hasUnsavedChangesRef.current ||
          pendingSave.current ||
          inFlightSaves.current > 0 ||
          Date.now() - lastLocalEditAt.current < 5000
        ) return;
        if (ev.data && typeof ev.data === "object") {
          lastAppliedRemoteJson.current = JSON.stringify(ev.data);
          cloudBaseRef.current = ev.data as CloudPlannerPayload;
          applyRemote(ev.data as CloudPlannerPayload);
        }
      };
    } catch {}
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === TIMER_STORAGE_KEY) {
        setActiveTimerState(readLocalTimer());
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibility);

    // Supabase Realtime para atualizações instantâneas entre usuários e janelas
    let rtUnsub: (() => void) | null = null;
    void import("@/integrations/supabase/client").then(({ supabase }) => {
      if (cancelled) return;
      try {
        const ch = supabase
          .channel("projecthub-realtime")
          .on("postgres_changes", { event: "*", schema: "public", table: "planner_state" }, () => syncFromCloud())
          .on("postgres_changes", { event: "*", schema: "public", table: "task_comments" }, () => syncFromCloud())
          .on("postgres_changes", { event: "*", schema: "public", table: "task_mention_notifications" }, () => syncFromCloud())
          .subscribe();
        rtUnsub = () => { void supabase.removeChannel(ch); };
      } catch {}
    }).catch(() => {});

    return () => {
      cancelled = true;
      window.clearInterval(pollId);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibility);
      try { bc?.close(); } catch {}
      try { rtUnsub?.(); } catch {}
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const payload = { tasks: allTasks, projects, parentProjects, projectPhases, stages, availableSubtags, subtagColors, plannedEmissions, taskComments, mentionNotifications, timeLogs, activeTimers: activeTimersMap, assignmentNotifications, companies, revTrash, people, customDocTypes, hiddenDocTypes };
    if (!cloudReady.current) return;
    const serialized = JSON.stringify(payload);
    if (skipNextCloudSave.current) {
      skipNextCloudSave.current = false;
      if (!hasUnsavedChangesRef.current) {
        lastCloudJson.current = serialized;
        return;
      }
    }
    if (serialized === lastCloudJson.current && !hasUnsavedChangesRef.current) {
      return;
    }
    hasUnsavedChangesRef.current = true;
    pendingSave.current = true;
    lastLocalEditAt.current = Date.now();
    if (retrySaveTimerRef.current !== null) {
      window.clearTimeout(retrySaveTimerRef.current);
      retrySaveTimerRef.current = null;
    }

    const executeSave = async () => {
      pendingSave.current = false;
      const editSnapshotAt = lastLocalEditAt.current;
      inFlightSaves.current += 1;
      const scheduleRetry = (msg: string) => {
        hasUnsavedChangesRef.current = true;
        toast.error(msg);
        retrySaveTimerRef.current = window.setTimeout(() => {
          retrySaveTimerRef.current = null;
          void executeSave();
        }, 2000);
      };
      try {
        // Merge de 3 vias: aplica SOMENTE o que esta sessão alterou por cima da versão atual da nuvem,
        // para não apagar edições feitas por colegas (ou outras abas) desde o último carregamento.
        const { data: remote, error: loadErr } = await loadCloudState();
        if (loadErr) {
          scheduleRetry("Não foi possível confirmar a versão da nuvem. Tentando salvar novamente...");
          return;
        }
        const toSave = mergeCloudPayload(cloudBaseRef.current, payload, remote);
        const { error } = await saveCloudState(toSave);
        if (error) {
          scheduleRetry("Falha ao sincronizar alterações com a nuvem. Tentando novamente...");
          return;
        }
        cloudBaseRef.current = toSave;
        const mergedJson = JSON.stringify(toSave);
        lastCloudJson.current = mergedJson;
        try {
          const bc = new BroadcastChannel("projecthub-sync");
          bc.postMessage(toSave);
          bc.close();
        } catch {}
        if (lastLocalEditAt.current <= editSnapshotAt) {
          hasUnsavedChangesRef.current = false;
          // Traz para a tela o que colegas alteraram e foi mesclado ao salvar.
          if (mergedJson !== serialized) applyRemoteRef.current?.(toSave);
        }
      } finally {
        inFlightSaves.current = Math.max(0, inFlightSaves.current - 1);
      }
    };

    const timer = setTimeout(() => { void executeSave(); }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [allTasks, projects, parentProjects, projectPhases, stages, availableSubtags, subtagColors, plannedEmissions, taskComments, mentionNotifications, timeLogs, activeTimersMap, assignmentNotifications, companies, revTrash, people, customDocTypes, hiddenDocTypes, loaded]);

  // Controle de abas abertas + heartbeat + auto-parar/salvar ao fechar a última janela
  const latestStateRef = useRef({
    allTasks, projects, parentProjects, projectPhases, stages, availableSubtags, subtagColors,
    plannedEmissions, taskComments, mentionNotifications, timeLogs, activeTimersMap,
    assignmentNotifications, companies, revTrash, people, customDocTypes, hiddenDocTypes, activeTimer,
  });
  latestStateRef.current = {
    allTasks, projects, parentProjects, projectPhases, stages, availableSubtags, subtagColors,
    plannedEmissions, taskComments, mentionNotifications, timeLogs, activeTimersMap,
    assignmentNotifications, companies, revTrash, people, customDocTypes, hiddenDocTypes, activeTimer,
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let finalizedOnClose = false;

    const touchTab = () => {
      try {
        const raw = localStorage.getItem(OPEN_TABS_KEY);
        const tabs = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        const nowTs = Date.now();
        for (const [k, ts] of Object.entries(tabs)) {
          if (nowTs - ts > 18_000) delete tabs[k];
        }
        tabs[tabId] = nowTs;
        localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(tabs));
      } catch {}
    };

    touchTab();
    const tabBeat = window.setInterval(touchTab, 5000);

    const timerBeat = window.setInterval(() => {
      const cur = latestStateRef.current.activeTimer;
      if (!cur) return;
      const updated = { ...cur, lastSeenAt: Date.now() };
      writeLocalTimer(updated);
      const actor = currentActorId();
      setActiveTimersMap((prev) => ({ ...prev, [actor]: updated }));
    }, 10_000);

    const handleClose = () => {
      if (finalizedOnClose) return;
      finalizedOnClose = true;
      let otherTabsOpen = false;
      try {
        const raw = localStorage.getItem(OPEN_TABS_KEY);
        const tabs = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        delete tabs[tabId];
        const nowTs = Date.now();
        otherTabsOpen = Object.values(tabs).some((ts) => nowTs - ts < 18_000);
        localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(tabs));
      } catch {}

      const snap = latestStateRef.current;
      const curTimer = snap.activeTimer;
      if (!otherTabsOpen && curTimer) {
        const elapsedMs = Math.max(0, Date.now() - curTimer.startedAt) + (curTimer.accumulatedSeconds ?? 0) * 1000;
        const actor = currentActorId();
        let nextLogs = snap.timeLogs;
        if (elapsedMs >= 1000) {
          const hours = Math.max(0.01, Math.round((elapsedMs / 3600000) * 100) / 100);
          const d = new Date();
          const workDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          const refTask = snap.allTasks.find((t) => t.id === curTimer.taskId);
          const created: TimeLog = {
            id: `tl${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            taskId: curTimer.taskId,
            personId: actor !== "default" ? actor : curTimer.personId,
            workDate,
            hours,
            notes: "Cronômetro automático (salvo ao fechar)",
            taskTitle: refTask?.title,
            projectCode: refTask?.projectCode,
            sandechCode: refTask?.sandechCode,
          };
          nextLogs = [created, ...snap.timeLogs];
        }
        writeLocalTimer(null);
        const nextTimers = { ...snap.activeTimersMap };
        delete nextTimers[actor];
        saveCloudStateKeepalive({
          tasks: snap.allTasks,
          projects: snap.projects,
          parentProjects: snap.parentProjects,
          projectPhases: snap.projectPhases,
          stages: snap.stages,
          availableSubtags: snap.availableSubtags,
          subtagColors: snap.subtagColors,
          plannedEmissions: snap.plannedEmissions,
          taskComments: snap.taskComments,
          mentionNotifications: snap.mentionNotifications,
          timeLogs: nextLogs,
          activeTimers: nextTimers,
          assignmentNotifications: snap.assignmentNotifications,
          companies: snap.companies,
          revTrash: snap.revTrash,
          people: snap.people,
          customDocTypes: snap.customDocTypes,
          hiddenDocTypes: snap.hiddenDocTypes,
        });
      } else if (hasUnsavedChangesRef.current || pendingSave.current) {
        saveCloudStateKeepalive({
          tasks: snap.allTasks,
          projects: snap.projects,
          parentProjects: snap.parentProjects,
          projectPhases: snap.projectPhases,
          stages: snap.stages,
          availableSubtags: snap.availableSubtags,
          subtagColors: snap.subtagColors,
          plannedEmissions: snap.plannedEmissions,
          taskComments: snap.taskComments,
          mentionNotifications: snap.mentionNotifications,
          timeLogs: snap.timeLogs,
          activeTimers: snap.activeTimersMap,
          assignmentNotifications: snap.assignmentNotifications,
          companies: snap.companies,
          revTrash: snap.revTrash,
          people: snap.people,
          customDocTypes: snap.customDocTypes,
          hiddenDocTypes: snap.hiddenDocTypes,
        });
        hasUnsavedChangesRef.current = false;
        pendingSave.current = false;
      }
    };

    window.addEventListener("pagehide", handleClose);
    window.addEventListener("beforeunload", handleClose);
    return () => {
      window.clearInterval(tabBeat);
      window.clearInterval(timerBeat);
      window.removeEventListener("pagehide", handleClose);
      window.removeEventListener("beforeunload", handleClose);
      try {
        const raw = localStorage.getItem(OPEN_TABS_KEY);
        const tabs = raw ? (JSON.parse(raw) as Record<string, number>) : {};
        delete tabs[tabId];
        localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(tabs));
      } catch {}
    };
  }, []);

  const companyOf = (code: string) => {
    const p = projects.find((x) => x.code === code) ?? parentProjects.find((x) => x.code === code);
    return companies.find((c) => c.id === p?.companyId);
  };

  const phaseOf = (phaseId?: string) => projectPhases.find((ph) => ph.id === phaseId);

  const docTypes = useMemo(() => {
    const hidden = new Set(hiddenDocTypes);
    const s = new Set(DEFAULT_DOC_TYPES.map((d) => d.code).filter((c) => !hidden.has(c)));
    customDocTypes.forEach((d) => { if (!hidden.has(d.code)) s.add(d.code); });
    tasks.forEach((t) => { if (t.docType && !hidden.has(t.docType)) s.add(t.docType); });
    return [...s];
  }, [tasks, customDocTypes, hiddenDocTypes]);

  const filtered = useMemo(() => {
    const q = filters.search.toLowerCase().trim();
    return tasks.filter((t) => {
      const proj = projects.find((p) => p.code === t.projectCode);
      if (filters.company !== "all" && proj?.companyId !== filters.company) return false;
      if (filters.project !== "all" && t.projectCode !== filters.project) return false;
      if (filters.phase !== "all" && t.phaseId !== filters.phase) return false;
      if (filters.person !== "all" && !t.assignees.includes(filters.person)) return false;
      if (filters.docType !== "all" && t.docType !== filters.docType) return false;
      if (filters.qualityOnly && !isQualityRework(t)) return false;
      if (filters.reworkOnly && !(t.status === "Retrabalho" || t.subtags?.some((s) => s.trim().toLowerCase() === "retrabalho"))) return false;
      if (!q) return true;
      const comp = companies.find((c) => c.id === proj?.companyId)?.name ?? "";
      const names = t.assignees.map((a) => personById(a)?.name ?? "").join(" ");
      const phaseName = projectPhases.find((ph) => ph.id === t.phaseId)?.name ?? "";
      return `${t.title} ${t.docType} ${t.projectCode} ${proj?.name ?? ""} ${phaseName} ${comp} ${names} ${t.notes} ${t.sandechCode ?? ""} ${t.clientCode ?? ""}`.toLowerCase().includes(q);
    });
  }, [tasks, filters, projects, companies, projectPhases]);

  const now = () => new Date().toISOString();
  const trash: TrashItem[] = [
    ...allTasks.flatMap((t) => t.deletedAt ? [{ kind: "card" as const, id: t.id, title: t.title, rev: revOf(t), status: t.status, deletedAt: t.deletedAt }] : []),
    ...revTrash.map((r) => ({ kind: "revision" as const, ...r })),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));

  const restore = (item: TrashItem) => {
    setUndoStack((u) => u.filter((x) => x.id !== item.id));
    if (item.kind === "card") { setTasks((ts) => ts.map((x) => (x.id === item.id ? { ...x, deletedAt: undefined } : x))); return; }
    setRevTrash((r) => r.filter((x) => x.id !== item.id));
    setTasks((ts) => ts.map((x) => {
      if (x.id !== item.taskId) return x;
      if (item.wasCurrent) {
        const cur = snapshotOf(x, now().slice(0, 10));
        const s = item.snap;
        return { ...applySnapshot(x, s), history: [...(x.history ?? []), cur] };
      }
      return { ...x, history: [...(x.history ?? []), item.snap].sort((a, b) => a.archivedAt.localeCompare(b.archivedAt)) };
    }));
  };

  const undoRef = useRef<() => string | null>(() => null);
  const value: Ctx & { _undoImpl: () => string | null } = {
    allTasks,
    trash, restore,
    purge: (item) => item.kind === "card" ? setTasks((ts) => ts.filter((x) => x.id !== item.id)) : setRevTrash((r) => r.filter((x) => x.id !== item.id)),
    purgeAll: () => {
      setTasks((ts) => ts.filter((x) => !x.deletedAt));
      setRevTrash([]);
      setUndoStack([]);
      setActionHistory([]);
    },
    canUndo: actionHistory.length > 0 || undoStack.length > 0,
    undo: () => undoRef.current(),
    _undoImpl: () => {
      if (actionHistory.length > 0) {
        const lastAction = actionHistory[actionHistory.length - 1]!;
        setActionHistory((h) => h.slice(0, -1));
        setTasks(lastAction.prevTasks);
        return lastAction.label;
      }
      const last = undoStack[undoStack.length - 1];
      if (last && trash.some((x) => x.id === last.id)) {
        restore(last);
        return "Exclusão";
      }
      setUndoStack((u) => u.slice(0, -1));
      return null;
    },
    deleteRevision: (taskId, rev) => {
      const x = allTasks.find((t) => t.id === taskId);
      if (!x) return;
      const hist = x.history ?? [];
      const targetRev = rev ?? activeRevisions[taskId] ?? revOf(x);
      const id = `r${Date.now()}`;
      let entry: TrashRevision;
      if (targetRev === revOf(x)) {
        const prev = hist[hist.length - 1];
        if (!prev) return;
        entry = { id, taskId, taskTitle: x.title, wasCurrent: true, deletedAt: now(), snap: snapshotOf(x, now().slice(0, 10)) };
        setTasks((ts) => ts.map((t) => t.id === taskId ? { ...applySnapshot(t, prev), history: hist.slice(0, -1) } : t));
      } else {
        const snap = hist.find((h) => h.rev === targetRev);
        if (!snap) return;
        entry = { id, taskId, taskTitle: x.title, wasCurrent: false, deletedAt: now(), snap };
        setTasks((ts) => ts.map((t) => t.id === taskId ? { ...t, history: hist.filter((h) => h !== snap) } : t));
      }
      setRevTrash((r) => [...r, entry]);
      setActiveRevisions((a) => { const next = { ...a }; delete next[taskId]; return next; });
      setUndoStack((u) => [...u, { kind: "revision", ...entry }]);
    },
    tasks, projects, parentProjects, projectPhases, stages, timeLogs, assignmentNotifications,
    markAssignmentRead: (id) => setAssignmentNotifications((ns) => ns.map((n) => (n.id === id ? { ...n, read: true } : n))),
    clearAssignmentNotifications: (personId) => setAssignmentNotifications((ns) => ns.map((n) => (n.toPersonId === personId ? { ...n, read: true } : n))),
    companies, docTypes, filtered, filters, companyOf, phaseOf,
    addDocType: (code, label) => {
      const c = code.trim().toUpperCase(); const l = label.trim();
      if (!c || !l) return;
      setHiddenDocTypes((hs) => hs.filter((x) => x !== c));
      setCustomDocTypes((ds) => [...ds.filter((d) => d.code !== c), { code: c, label: l }]);
    },
    updateDocType: (oldCode, newCode, newLabel) => {
      const oldC = oldCode.trim();
      const c = newCode.trim().toUpperCase();
      const l = newLabel.trim();
      if (!oldC || !c || !l) return;
      setHiddenDocTypes((hs) => {
        const filteredHs = hs.filter((x) => x !== c);
        return oldC !== c && DEFAULT_DOC_TYPES.some((d) => d.code === oldC) && !filteredHs.includes(oldC)
          ? [...filteredHs, oldC]
          : filteredHs;
      });
      setCustomDocTypes((ds) => [...ds.filter((d) => d.code !== oldC && d.code !== c), { code: c, label: l }]);
      if (oldC !== c) {
        setTasks((ts) => ts.map((t) => (t.docType === oldC ? { ...t, docType: c } : t)));
      }
    },
    deleteDocType: (code) => {
      const target = code.trim();
      if (!target) return;
      const fallback = docTypes.find((d) => d !== target) ?? "Card Padrão";
      setCustomDocTypes((ds) => ds.filter((d) => d.code !== target));
      setHiddenDocTypes((hs) => (hs.includes(target) ? hs : [...hs, target]));
      setTasks((ts) => ts.map((t) => (t.docType === target ? { ...t, docType: fallback } : t)));
    },
    setFilters: (f) => setF((p) => ({ ...p, ...f })),
    upsertTask: (task) => {
      const prev = allTasks.find((x) => x.id === task.id);
      const prevAssignees = prev?.assignees ?? [];
      const added = task.assignees.filter((id) => !prevAssignees.includes(id));
      const removed = prev ? prevAssignees.filter((id) => !task.assignees.includes(id)) : [];
      if (added.length > 0 || removed.length > 0) {
        let actorId = "";
        try { actorId = sessionStorage.getItem("projecthub-me-v1") ?? ""; } catch {}
        const actorName = people.find((p) => p.id === actorId)?.name ?? "Colaborador";
        const createdAt = new Date().toISOString();
        const newNotifs: AssignmentNotification[] = [
          ...added.map((toId) => ({
            id: `an-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            taskId: task.id,
            taskTitle: task.title,
            projectCode: task.projectCode,
            toPersonId: toId,
            fromPersonId: actorId,
            fromPersonName: actorName,
            action: "assigned" as const,
            createdAt,
          })),
          ...removed.map((toId) => ({
            id: `an-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            taskId: task.id,
            taskTitle: task.title,
            projectCode: task.projectCode,
            toPersonId: toId,
            fromPersonId: actorId,
            fromPersonName: actorName,
            action: "removed" as const,
            createdAt,
          })),
        ];
        setAssignmentNotifications((ns) => [...newNotifs, ...ns].slice(0, 150));
      }
      const wasAprovado = prev?.status.trim().toLowerCase() === "aprovado";
      const isAprovado = task.status.trim().toLowerCase() === "aprovado";
      const normalizedTask: Task = isAprovado
        ? { ...task, completedAt: task.completedAt ?? new Date().toISOString(), reopened: undefined }
        : wasAprovado
          ? { ...task, completedAt: undefined, reopened: true }
          : task;
      let actorId = "";
      try { actorId = sessionStorage.getItem("projecthub-me-v1") ?? ""; } catch {}
      const actorName = people.find((p) => p.id === actorId)?.name;
      const withHistory = applyStageTransition(prev, normalizedTask, actorName);
      pushActionUndo(prev ? `Edição de "${withHistory.title}"` : `Criação de "${withHistory.title}"`, allTasks);
      markLocalDirty();
      setTasks((ts) => (ts.some((x) => x.id === withHistory.id) ? ts.map((x) => (x.id === withHistory.id ? updateRevision(x, withHistory) : x)) : [...ts, withHistory]));
    },
    upsertManyTasks: (incoming) => {
      markLocalDirty();
      setTasks((ts) => {
        const next = [...ts];
        for (const item of incoming) {
          const idx = next.findIndex((x) =>
            !x.deletedAt && (x.id === item.id || isSameImportedDocument(
              { ...item, inferredCompany: companies.find((c) => c.id === parentProjects.find((p) => p.code === item.projectCode)?.companyId)?.name },
              { ...x, inferredCompany: companies.find((c) => c.id === parentProjects.find((p) => p.code === x.projectCode)?.companyId)?.name },
              item.projectCode,
            )),
          );
          const existing = next[idx];
          if (existing) next[idx] = mergeImportedRevisions(existing, { ...existing, ...item, id: existing.id });
          else next.push(item);
        }
        return next;
      });
    },
    deduplicateTasks: () => {
      const seenPlanner = new Set<string>();
      const seenDocKey = new Set<string>();
      const dupIds = new Set<string>();
      for (const t of allTasks) {
        if (t.deletedAt) continue;
        const proj = t.projectCode.trim().toUpperCase();
        const docKey = t.sandechCode?.trim()
          ? `${proj}::code::${extractRevisionFromText(t.sandechCode).base.replace(/\s+/g, "").toUpperCase()}`
          : `${proj}::title::${t.title.trim().toLowerCase()}`;
        const dupByPlanner = t.plannerTaskId ? seenPlanner.has(t.plannerTaskId) : false;
        const dupByDocKey = seenDocKey.has(docKey);
        if (dupByPlanner || dupByDocKey) {
          dupIds.add(t.id);
        } else {
          if (t.plannerTaskId) seenPlanner.add(t.plannerTaskId);
          seenDocKey.add(docKey);
        }
      }
      if (dupIds.size > 0) {
        const d = now();
        setTasks((ts) => ts.map((t) => (dupIds.has(t.id) ? { ...t, deletedAt: d } : t)));
      }
      return dupIds.size;
    },
    clearKanban: () => {
      if (tasks.length === 0) return;
      pushActionUndo("Exclusão de todos os cards do Kanban", allTasks);
      const d = now();
      setTasks((ts) => ts.map((t) => (t.deletedAt ? t : { ...t, deletedAt: d })));
    },
    deleteTask: (id) => {
      const x = allTasks.find((t) => t.id === id);
      if (!x) return;
      const d = now();
      pushActionUndo(`Exclusão de "${x.title}"`, allTasks);
      setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, deletedAt: d } : t)));
      setUndoStack((u) => [...u, { kind: "card", id, title: x.title, rev: revOf(x), status: x.status, deletedAt: d }]);
    },
    moveTask: (id, status) => {
      const target = allTasks.find((t) => t.id === id);
      if (target) pushActionUndo(`Mover "${target.title}" para ${status}`, allTasks);
      setTasks((ts) => ts.map((x) => {
        if (x.id !== id) return x;
        const selected = selectRevision(x, activeRevisions[id]);
        const wasAprovado = selected.status.trim().toLowerCase() === "aprovado";
        const isAprovado = status.trim().toLowerCase() === "aprovado";
        let actorId = "";
        try { actorId = sessionStorage.getItem("projecthub-me-v1") ?? ""; } catch {}
        const actorName = people.find((p) => p.id === actorId)?.name;
        const updated = applyStageTransition(
          selected,
          {
            ...selected,
            status,
            completedAt: isAprovado
              ? (selected.completedAt ?? new Date().toISOString())
              : wasAprovado
                ? undefined
                : selected.completedAt,
            reopened: isAprovado ? undefined : wasAprovado ? true : selected.reopened,
          },
          actorName,
        );
        return updateRevision(x, updated);
      }));
    },
    reorderPersonalTasks: (orderedIds) => {
      lastLocalEditAt.current = Date.now();
      pendingSave.current = true;
      pushActionUndo("Reordenar cards", allTasks);
      const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]));
      setTasks((ts) => ts.map((t) => (orderMap.has(t.id) ? { ...t, personalOrder: orderMap.get(t.id) } : t)));
    },
    toggleCompleteTask: (id) => {
      const target = allTasks.find((t) => t.id === id);
      if (target) pushActionUndo(`Conclusão de "${target.title}"`, allTasks);
      setTasks((ts) => ts.map((x) => {
        if (x.id !== id) return x;
        const selected = selectRevision(x, activeRevisions[id]);
        const nextCompletedAt = selected.completedAt ? undefined : new Date().toISOString();
        return updateRevision(x, {
          ...selected,
          completedAt: nextCompletedAt,
          reopened: nextCompletedAt ? undefined : true,
          status: nextCompletedAt ? "Aprovado" : selected.status,
        });
      }));
    },
    newRevision: (id, i) => {
      const existing = allTasks.find((x) => x.id === id);
      if (!existing || i.rev === revOf(existing) || existing.history?.some((h) => h.rev === i.rev)) return;
      setActiveRevisions((a) => ({ ...a, [id]: i.rev }));
      setTasks((ts) => ts.map((x) => {
        if (x.id !== id) return x;
        if (i.rev === revOf(x) || x.history?.some((h) => h.rev === i.rev)) return x;
        const todayIso = new Date().toISOString();
        const snap: RevisionSnapshot = {
          ...snapshotOf(x, todayIso.slice(0, 10)),
          completedAt: x.completedAt ?? todayIso,
        };
        return {
          ...x,
          revision: i.rev,
          status: i.status,
          title: i.title?.trim() ? i.title.trim() : x.title,
          gedeUrl: i.gedeUrl,
          folderPath: i.folderPath !== undefined ? i.folderPath : x.folderPath,
          dueDate: i.dueDate,
          notes: i.note,
          checklist: [],
          completedAt: undefined,
          history: [...(x.history ?? []), snap],
        };
      }));
    },
    swapRevision: (id, rev) => {
      const task = allTasks.find((x) => x.id === id);
      if (!task || (rev !== revOf(task) && !task.history?.some((h) => h.rev === rev))) return;
      setActiveRevisions((a) => ({ ...a, [id]: rev }));
    },
    toggleQualityRework: (id) => {
      markLocalDirty();
      setTasks((ts) => ts.map((x) => {
        if (x.id !== id) return x;
        const selected = selectRevision(x, activeRevisions[id]);
        const nextRework = selected.qualityRework ? 0 : 1;
        return updateRevision(x, {
          ...selected,
          qualityRework: nextRework,
          qualityReworkAt: nextRework > 0 ? (selected.qualityReworkAt || new Date().toISOString().slice(0, 10)) : undefined,
        });
      }));
    },
    updateChecklist: (id, fn) => {
      const target = allTasks.find((t) => t.id === id);
      if (target) pushActionUndo(`Checklist de "${target.title}"`, allTasks);
      markLocalDirty();
      setTasks((ts) => ts.map((x) => {
        if (x.id !== id) return x;
        const selected = selectRevision(x, activeRevisions[id]);
        return updateRevision(x, { ...selected, ...fn(selected) });
      }));
    },
    addProject: (p) => {
      const cleanCode = p.code.trim().toUpperCase();
      const cleanName = p.name.trim().replace(new RegExp(`^${cleanCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[·—-]\\s*`, "i"), "").trim() || cleanCode;
      setProjects((ps) => (ps.some((x) => x.code.toUpperCase() === cleanCode) ? ps : [...ps, { ...p, code: cleanCode, name: cleanName }]));
      setParentProjects((pps) => (pps.some((x) => x.code.toUpperCase() === cleanCode) ? pps : [...pps, { id: `pp${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, code: cleanCode, name: cleanName, companyId: p.companyId }]));
    },
    updateProject: (oldCode, newCode, newName) => {
      const oldC = oldCode.trim().toUpperCase();
      const nextC = newCode.trim().toUpperCase();
      const nextN = newName.trim().replace(new RegExp(`^${nextC.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[·—-]\\s*`, "i"), "").trim() || nextC;
      if (!oldC || !nextC || !nextN) return;
      setProjects((ps) => ps.map((p) => (p.code.toUpperCase() === oldC ? { ...p, code: nextC, name: nextN } : p)));
      setParentProjects((pps) => pps.map((p) => (p.code.toUpperCase() === oldC ? { ...p, code: nextC, name: nextN } : p)));
      if (oldC !== nextC) {
        setTasks((ts) => ts.map((t) => (t.projectCode.toUpperCase() === oldC ? { ...t, projectCode: nextC } : t)));
      }
    },
    deleteProject: (code) => {
      const target = code.trim().toUpperCase();
      const fallback = projects.find((p) => p.code.toUpperCase() !== target)?.code ?? "";
      setProjects((ps) => ps.filter((p) => p.code.toUpperCase() !== target));
      setParentProjects((pps) => pps.filter((p) => p.code.toUpperCase() !== target));
      if (fallback) {
        setTasks((ts) => ts.map((t) => (t.projectCode.toUpperCase() === target ? { ...t, projectCode: fallback, phaseId: undefined } : t)));
      }
    },
    addParentProject: (p) => {
      const existing = parentProjects.find((x) => x.code.toLowerCase() === p.code.trim().toLowerCase());
      if (existing) return existing;
      const created: ParentProject = { id: `pp${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, code: p.code.trim().toUpperCase(), name: p.name.trim(), companyId: p.companyId };
      setParentProjects((ps) => (ps.some((x) => x.code === created.code) ? ps : [...ps, created]));
      setProjects((ps) => (ps.some((x) => x.code === created.code) ? ps : [...ps, { code: created.code, name: created.name, companyId: created.companyId, parentProjectId: created.id }]));
      return created;
    },
    addPhase: (parentProjectId, name) => {
      const clean = name.trim();
      const existing = projectPhases.find((ph) => ph.parentProjectId === parentProjectId && ph.name.toLowerCase() === clean.toLowerCase());
      if (existing) return existing;
      const created: ProjectPhase = {
        id: `ph${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        parentProjectId,
        name: clean,
        orderIndex: projectPhases.filter((ph) => ph.parentProjectId === parentProjectId).length,
      };
      setProjectPhases((phs) => [...phs, created]);
      return created;
    },
    renamePhase: (phaseId, name) => {
      const clean = name.trim();
      if (!clean) return;
      setProjectPhases((phs) => phs.map((ph) => (ph.id === phaseId ? { ...ph, name: clean } : ph)));
    },
    deletePhase: (phaseId) => {
      setProjectPhases((phs) => phs.filter((ph) => ph.id !== phaseId));
      setTasks((ts) => ts.map((t) => (t.phaseId === phaseId ? { ...t, phaseId: undefined } : t)));
    },
    addStage: (name, color) => {
      const clean = name.trim();
      const existing = stages.find((s) => s.name.toLowerCase() === clean.toLowerCase());
      if (existing) return existing;
      const created: Stage = { id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, name: clean, color, orderIndex: stages.length };
      setStages((ss) => [...ss, created]);
      return created;
    },
    updateStage: (id, patch) => {
      const old = stages.find((s) => s.id === id);
      if (!old) return;
      const nextName = patch.name?.trim();
      setStages((ss) => ss.map((s) => (s.id === id ? { ...s, ...patch, name: nextName || s.name } : s)));
      if (nextName && nextName !== old.name) {
        setTasks((ts) => ts.map((t) => (t.status === old.name ? { ...t, status: nextName } : t)));
      }
    },
    deleteStage: (id) => {
      const target = stages.find((s) => s.id === id);
      if (!target || stages.length <= 1) return;
      const fallback = stages.find((s) => s.id !== id)?.name ?? "Elaboração";
      setStages((ss) => ss.filter((s) => s.id !== id));
      setTasks((ts) => ts.map((t) => (t.status === target.name ? { ...t, status: fallback } : t)));
    },
    availableSubtags,
    subtagColors,
    setSubtagColor: (tag, color) => {
      const key = tag.trim().toLowerCase();
      if (!key) return;
      setSubtagColors((prev) => ({ ...prev, [key]: color }));
    },
    addSubtag: (name) => {
      const clean = name.trim();
      if (!clean) return "";
      const existing = availableSubtags.find((s) => s.toLowerCase() === clean.toLowerCase());
      if (existing) return existing;
      setAvailableSubtags((prev) => (prev.some((s) => s.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean]));
      return clean;
    },
    deleteSubtag: (tag) => {
      const lower = tag.trim().toLowerCase();
      setAvailableSubtags((prev) => prev.filter((s) => s.toLowerCase() !== lower));
      setTasks((ts) => ts.map((t) => (t.subtags?.some((s) => s.toLowerCase() === lower) ? { ...t, subtags: t.subtags.filter((s) => s.toLowerCase() !== lower) } : t)));
    },
    toggleTaskSubtag: (taskId, tag) => {
      setTasks((ts) =>
        ts.map((t) => {
          if (t.id !== taskId) return t;
          const prev = t.subtags ?? [];
          const has = prev.some((s) => s.toLowerCase() === tag.toLowerCase());
          const next = has ? prev.filter((s) => s.toLowerCase() !== tag.toLowerCase()) : [...prev, tag];
          return { ...t, subtags: next };
        }),
      );
    },
    plannedEmissions,
    upsertPlannedEmissionsList: (items) => {
      if (items.length === 0) return;
      const nowIso = new Date().toISOString();
      const normKey = (code: string, title: string, week: number) =>
        `${(code || title).trim().toUpperCase()}::${week}`;
      setPlannedEmissions((prev) => {
        const map = new Map<string, PlannedEmission>();
        for (const row of prev) {
          map.set(normKey(row.sandech_code, row.title, row.week_number), row);
        }
        for (const item of items) {
          const key = normKey(item.sandech_code, item.title, item.week_number);
          const existing = map.get(key);
          if (!existing) {
            map.set(key, {
              ...item,
              sandech_code: item.sandech_code.trim(),
              id: `em-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              imported_at: nowIso,
            });
          } else {
            map.set(key, {
              ...existing,
              project_name: item.project_name || existing.project_name,
              coordinator: item.coordinator || existing.coordinator,
              sandech_code: item.sandech_code.trim() || existing.sandech_code,
              grd_code: item.grd_code || existing.grd_code,
              title: item.title || existing.title,
              discipline: item.discipline || existing.discipline,
              ged_status: item.ged_status && item.ged_status !== "-" ? item.ged_status : existing.ged_status,
              emission_status:
                item.emission_status && item.emission_status !== "Não Emitido"
                  ? item.emission_status
                  : existing.emission_status,
              forecast_date: item.forecast_date || existing.forecast_date,
              emission_date: item.emission_date || existing.emission_date,
              delta_days: item.delta_days ?? existing.delta_days,
              ged_link: item.ged_link || existing.ged_link,
              imported_at: nowIso,
            });
          }
        }
        return Array.from(map.values()).sort(
          (a, b) => b.week_number - a.week_number || a.forecast_date.localeCompare(b.forecast_date),
        );
      });
    },
    deletePlannedEmissionsWeekCloud: (weekNumber) => {
      setPlannedEmissions((prev) => prev.filter((e) => e.week_number !== weekNumber));
    },
    taskComments,
    addTaskCommentCloud: (comment, newNotifications) => {
      setTaskComments((prev) => (prev.some((c) => c.id === comment.id) ? prev : [...prev, comment]));
      if (newNotifications.length > 0) {
        setMentionNotifications((prev) => [...newNotifications, ...prev].slice(0, 200));
      }
    },
    deleteTaskCommentCloud: (commentId) => {
      setTaskComments((prev) => prev.filter((c) => c.id !== commentId));
    },
    mentionNotifications,
    markMentionNotificationReadCloud: (notificationId) => {
      setMentionNotifications((prev) => prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n)));
    },
    markAllMentionNotificationsReadCloud: (recipientId) => {
      setMentionNotifications((prev) => prev.map((n) => (n.recipient_id === recipientId ? { ...n, is_read: true } : n)));
    },
    addTimeLog: (log) => {
      markLocalDirty();
      const refTask = allTasks.find((t) => t.id === log.taskId);
      const roundedHours = Math.max(0.01, Math.round(log.hours * 100) / 100);
      const nowD = new Date();
      const localDate = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, "0")}-${String(nowD.getDate()).padStart(2, "0")}`;
      const created: TimeLog = {
        ...log,
        taskId: log.taskId.trim(),
        personId: log.personId?.trim() || undefined,
        workDate: (log.workDate || localDate).slice(0, 10),
        hours: roundedHours,
        taskTitle: log.taskTitle ?? refTask?.title,
        projectCode: log.projectCode ?? refTask?.projectCode,
        sandechCode: log.sandechCode ?? refTask?.sandechCode,
        id: `tl${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      setTimeLogs((ls) => [created, ...ls]);
      return created;
    },
    updateTimeLog: (id, patch) => {
      markLocalDirty();
      setTimeLogs((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch, ...(patch.hours !== undefined ? { hours: Math.max(0.01, Math.round(patch.hours * 100) / 100) } : {}) } : l)));
    },
    deleteTimeLog: (id) => {
      markLocalDirty();
      setTimeLogs((ls) => ls.filter((l) => l.id !== id));
    },
    activeTimer,
    startTimer: (taskId) => {
      const actor = currentActorId();
      const next: ActiveTimerState = {
        taskId,
        personId: actor !== "default" ? actor : undefined,
        startedAt: Date.now(),
        accumulatedSeconds: 0,
        isRunning: true,
        lastSeenAt: Date.now(),
      };
      setActiveTimer(next);
    },
    stopTimer: (personId) => {
      if (!activeTimer) return null;
      markLocalDirty();
      const elapsedMs = Math.max(0, Date.now() - activeTimer.startedAt) + (activeTimer.accumulatedSeconds ?? 0) * 1000;
      const hours = Math.max(0.01, Math.round((elapsedMs / 3600000) * 100) / 100);
      const d = new Date();
      const workDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const refTask = allTasks.find((t) => t.id === activeTimer.taskId);
      const actor = currentActorId();
      const resolvedPerson = (personId && personId !== "default" ? personId : undefined) ?? (actor !== "default" ? actor : activeTimer.personId);
      const created: TimeLog = {
        id: `tl${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        taskId: activeTimer.taskId,
        personId: resolvedPerson,
        workDate,
        hours,
        notes: "Cronômetro automático",
        taskTitle: refTask?.title,
        projectCode: refTask?.projectCode,
        sandechCode: refTask?.sandechCode,
      };
      setTimeLogs((ls) => [created, ...ls]);
      setActiveTimer(null, resolvedPerson);
      return created;
    },
    cancelTimer: () => setActiveTimer(null, activeTimer?.personId),
    addCompany: (name) => {
      const existing = companies.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (existing) return existing.id;
      const id = `c${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setCompanies((cs) => (cs.some((c) => c.name.toLowerCase() === name.toLowerCase()) ? cs : [...cs, { id, name }]));
      return id;
    },
    renameCompany: (id, name) => {
      const clean = name.trim();
      if (!clean) return;
      setCompanies((cs) => cs.map((c) => (c.id === id ? { ...c, name: clean } : c)));
    },
    deleteCompany: (id) => {
      const fallbackId = companies.find((c) => c.id !== id)?.id;
      setCompanies((cs) => cs.filter((c) => c.id !== id));
      if (fallbackId) {
        setProjects((ps) => ps.map((p) => (p.companyId === id ? { ...p, companyId: fallbackId } : p)));
        setParentProjects((pps) => pps.map((p) => (p.companyId === id ? { ...p, companyId: fallbackId } : p)));
      }
    },
    people,
    cloudSyncing,
    addPerson: (name, role, color) => {
      const cleanName = name.trim();
      const p: Person = {
        id: `p${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        role: role.trim(),
        email: "",
        color: color || defaultPersonColor(cleanName, people.length),
      };
      setPeople((ps) => (ps.some((x) => x.name.toLowerCase() === p.name.toLowerCase()) ? ps : [...ps, p]));
      return p;
    },
    updatePerson: (id, patch) => {
      setPeople((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    },
    deletePerson: (id) => {
      setPeople((ps) => ps.filter((p) => p.id !== id));
      setTasks((ts) => ts.map((t) => (t.assignees.includes(id) ? { ...t, assignees: t.assignees.filter((a) => a !== id) } : t)));
    },
  };
  undoRef.current = value._undoImpl;
  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>;
}

export function useTasks() {
  const c = useContext(TasksContext);
  if (!c) throw new Error("useTasks outside provider");
  return c;
}

let peopleState = PEOPLE;
export const registerPeople = (ps: Person[]) => { peopleState = ps; };
export const personById = (id: string) => peopleState.find((p) => p.id === id);
export const initials = (name: string) => { const w = name.trim().split(/\s+/).filter(Boolean); return ((w[0]?.[0] ?? "") + (w.length > 1 ? (w[w.length - 1]?.[0] ?? "") : "")).toUpperCase(); };
export const fmtDate = (d: string) => (d ? d.split("-").reverse().join("/") : "—");
let customDocTypesState: DocType[] = [];
export const registerDocTypes = (ds: DocType[]) => { customDocTypesState = ds; };
export const docLabel = (code: string) => customDocTypesState.find((d) => d.code === code)?.label ?? DEFAULT_DOC_TYPES.find((d) => d.code === code)?.label ?? "Tipo customizado";

export const daysUntil = (d: string) => {
  if (!d) return Infinity;
  const parts = d.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return Infinity;
  const target = new Date(parts[0]!, parts[1]! - 1, parts[2]!);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - t.getTime()) / 86400000);
};
export const isOverdue = (t: { dueDate: string; status: Status; completedAt?: string | undefined }) => !t.completedAt && t.status !== "Aprovado" && daysUntil(t.dueDate) < 0;

export const isTaskHold = (t: { status: Status; subtags?: string[] | undefined }) =>
  t.status.trim().toLowerCase() === "hold" ||
  (t.subtags ?? []).some((s) => s.trim().toUpperCase() === "HOLD");

export const isQualityRework = (t: { qualityRework?: number | undefined }) =>
  Boolean(t.qualityRework && t.qualityRework > 0);

export function formatProjectLine(code?: string | null, name?: string | null): string {
  const c = (code ?? "").trim();
  const n = (name ?? "").trim();
  if (!c && !n) return "";
  if (!n) return c;
  if (!c) return n;
  const cl = c.toLowerCase();
  const nl = n.toLowerCase();
  if (cl === nl || nl.startsWith(cl) || nl.includes(cl)) return n;
  if (cl.includes(nl)) return c;
  return `${c} · ${n}`;
}

export function formatCompanyProject(company?: string | null, code?: string | null, name?: string | null): string {
  const proj = formatProjectLine(code, name) || (code ?? "").trim();
  const comp = (company ?? "").trim();
  if (!comp) return proj;
  const cl = comp.toLowerCase();
  const pl = proj.toLowerCase();
  if (!proj) return comp;
  if (/^pr-/i.test(comp) || cl === pl || pl.startsWith(cl) || pl.includes(cl)) return proj;
  return `${comp} • ${proj}`;
}
