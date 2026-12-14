import type { ChecklistItem, Priority, RevisionSnapshot } from "./tasks";

export interface ImportRowLike {
  rowKey: string;
  selected: boolean;
  plannerTaskId?: string | undefined;
  title: string;
  docType: string;
  sandechCode?: string | undefined;
  clientCode?: string | undefined;
  gedeUrl: string;
  folderPath?: string | undefined;
  inferredProjectCode?: string | undefined;
  inferredCompany?: string | undefined;
  status: string;
  priority: Priority;
  assigneeNames: string[];
  startDate?: string | undefined;
  dueDate: string;
  notes?: string | undefined;
  checklist: ChecklistItem[];
  subtags: string[];
  revision?: string | undefined;
  qualityRework?: number | undefined;
  qualityReworkNote?: string | undefined;
  completedAt?: string | undefined;
}

// Only explicit terminal revision markers may be removed; never trim sequence digits.
const REV_SUFFIX_REGEX = /(?:_([0-9A-Z]{1,2})\b|\bREV\.?\s*([0-9A-Z]{1,2})\b)\s*$/i;

export function extractRevisionFromText(text: string): { base: string; rev?: string } {
  const trimmed = text.trim();
  const match = trimmed.match(REV_SUFFIX_REGEX);
  if (!match || match.index === undefined) return { base: trimmed };
  const rev = (match[1] ?? match[2] ?? "").toUpperCase();
  const base = trimmed.slice(0, match.index).replace(/\s+[-–—]\s*$/, "").trim();
  return { base, rev };
}

function normalizeTextKey(s: string): string {
  return s.trim().replace(/\s+/g, " ").toUpperCase();
}

function normalizeCodeKey(s: string): string {
  return s.replace(/\s+/g, "").toUpperCase();
}

// Read a complete token, including every final sequence digit, not a title prefix.
function technicalCodeInTitle(title: string): string | undefined {
  return title.match(/(?:^|[^A-Z0-9])([A-Z][A-Z0-9]*(?:-[A-Z0-9.]+)*-\d{3,5}(?:_[0-9A-Z]{1,2}\b)?)(?=$|[^A-Z0-9_])/i)?.[1];
}

type DocumentIdentity = Pick<ImportRowLike, "inferredCompany" | "inferredProjectCode" | "sandechCode" | "clientCode" | "title">;

function documentCode(row: DocumentIdentity): string | undefined {
  const code = row.sandechCode?.trim() || row.clientCode?.trim() || technicalCodeInTitle(row.title);
  return code ? normalizeCodeKey(extractRevisionFromText(code).base) : undefined;
}

function explicitRowRevision(row: Pick<ImportRowLike, "revision" | "sandechCode" | "clientCode" | "title">): string | undefined {
  if (row.revision?.trim()) return row.revision.trim().replace(/^REV\.?\s*/i, "").toUpperCase();
  for (const text of [row.sandechCode, row.clientCode, technicalCodeInTitle(row.title), row.title]) {
    if (text) {
      const revision = extractRevisionFromText(text).rev;
      if (revision) return revision;
    }
  }
  return undefined;
}

export function resolveRowRevision(row: Pick<ImportRowLike, "revision" | "sandechCode" | "clientCode" | "title">): string {
  return explicitRowRevision(row) ?? "0";
}

export function getDocumentBaseKey(row: DocumentIdentity, fallbackProjectCode = "", fallbackCompany = ""): string {
  const company = normalizeCodeKey(row.inferredCompany || fallbackCompany);
  const project = normalizeCodeKey(row.inferredProjectCode || fallbackProjectCode || "IMP");
  const code = documentCode(row);
  return JSON.stringify([company, project, code ? "code" : "title", code ?? normalizeTextKey(extractRevisionFromText(row.title).base)]);
}

export function isSameImportedDocument(
  row: DocumentIdentity & Pick<ImportRowLike, "plannerTaskId" | "revision">,
  task: { plannerTaskId?: string | undefined; projectCode: string; inferredCompany?: string | undefined; sandechCode?: string | undefined; clientCode?: string | undefined; title: string; revision?: string | undefined },
  fallbackProjectCode = "",
): boolean {
  const existing = { ...task, inferredProjectCode: task.projectCode };
  const incomingCode = documentCode(row);
  const existingCode = documentCode(existing);
  // Conflicting full codes always win over Planner IDs or identical display titles.
  if (incomingCode && existingCode && incomingCode !== existingCode) return false;
  const project = normalizeCodeKey(row.inferredProjectCode || fallbackProjectCode);
  if (project !== normalizeCodeKey(task.projectCode)) return false;
  if (row.inferredCompany && task.inferredCompany && normalizeCodeKey(row.inferredCompany) !== normalizeCodeKey(task.inferredCompany)) return false;
  if (incomingCode || existingCode) return Boolean(incomingCode && existingCode && incomingCode === existingCode);
  if (row.plannerTaskId?.trim() && row.plannerTaskId.trim() === task.plannerTaskId?.trim()) return true;
  const incomingRev = explicitRowRevision(row);
  const existingRev = explicitRowRevision(task);
  return Boolean(incomingRev && existingRev && incomingRev !== existingRev &&
    normalizeTextKey(extractRevisionFromText(row.title).base) === normalizeTextKey(extractRevisionFromText(task.title).base));
}

/**
 * Compares two engineering revision identifiers.
 * Returns < 0 if `a` is older than `b`, > 0 if `a` is newer than `b`, 0 if equal.
 * Standard engineering order: numeric (0 < 1 < 2 ...) and letters (A < B < C ...).
 */
export function compareRevisions(aRev: string, bRev: string): number {
  const a = aRev.trim().toUpperCase();
  const b = bRev.trim().toUpperCase();
  if (a === b) return 0;

  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);
  if (aNum && bNum) return Number(a) - Number(b);

  const aAlpha = /^[A-Z]+$/.test(a);
  const bAlpha = /^[A-Z]+$/.test(b);
  if (aAlpha && bAlpha) {
    if (a.length !== b.length) return a.length - b.length;
    return a.localeCompare(b);
  }

  // If one is numeric and the other is alphabetic, treat numeric preliminary (0,1,2) as earlier than issued letters (A,B,C),
  // unless numeric is compared in reverse — standard engineering: 0 < 1 < A < B < C.
  if (aNum && bAlpha) return -1;
  if (aAlpha && bNum) return 1;

  return a.localeCompare(b, undefined, { numeric: true });
}

export function compareImportRevisionRows(a: ImportRowLike, b: ImportRowLike): number {
  const revCmp = compareRevisions(resolveRowRevision(a), resolveRowRevision(b));
  if (revCmp !== 0) return revCmp;
  const dateA = (a.completedAt ?? a.dueDate ?? a.startDate ?? "").slice(0, 10);
  const dateB = (b.completedAt ?? b.dueDate ?? b.startDate ?? "").slice(0, 10);
  return dateA.localeCompare(dateB);
}

export interface GroupedImportDocument<T extends ImportRowLike = ImportRowLike> {
  baseKey: string;
  baseCode: string;
  latest: T;
  latestRevision: string;
  olderRevisions: Array<{ row: T; rev: string }>;
}

export function groupImportRowsByRevision<T extends ImportRowLike>(
  rows: T[],
  fallbackProjectCode = "",
  fallbackCompany = "",
): {
  groups: GroupedImportDocument<T>[];
  uniqueCount: number;
  groupedRevisionsCount: number;
} {
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const key = getDocumentBaseKey(row, fallbackProjectCode, fallbackCompany);
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }

  const groups: GroupedImportDocument<T>[] = [];
  let groupedRevisionsCount = 0;

  for (const [baseKey, list] of buckets.entries()) {
    const explicitRevisions = list.map(explicitRowRevision);
    // Uncoded rows only form a stack when every row explicitly names a distinct revision.
    if (!documentCode(list[0] ?? { title: "" }) &&
        (explicitRevisions.some((rev) => !rev) || new Set(explicitRevisions).size !== list.length)) {
      for (const row of list) groups.push({ baseKey: `${baseKey}::${row.rowKey}`, baseCode: extractRevisionFromText(row.title).base, latest: row, latestRevision: resolveRowRevision(row), olderRevisions: [] });
      continue;
    }
    const sorted = [...list].sort(compareImportRevisionRows);
    const latest = sorted.at(-1);
    if (!latest) continue;
    const older = sorted.slice(0, -1).map((row) => ({
      row,
      rev: resolveRowRevision(row),
    }));
    groupedRevisionsCount += older.length;
    groups.push({
      baseKey,
      baseCode: documentCode(latest) ?? extractRevisionFromText(latest.title).base,
      latest,
      latestRevision: resolveRowRevision(latest),
      olderRevisions: older,
    });
  }

  return {
    groups,
    uniqueCount: groups.length,
    groupedRevisionsCount,
  };
}

export type ImportDiffStatus = "new" | "update" | "unchanged";

export interface ExistingTaskCompareLike {
  id: string;
  plannerTaskId?: string | undefined;
  projectCode: string;
  sandechCode?: string | undefined;
  clientCode?: string | undefined;
  title: string;
  revision?: string | undefined;
  status: string;
  completedAt?: string | undefined;
  priority: Priority;
  dueDate: string;
  assignees: string[];
  gedeUrl: string;
  folderPath?: string | undefined;
  notes?: string | undefined;
  checklist?: ChecklistItem[] | undefined;
}

export function hasImportedRowChanges(
  row: ImportRowLike,
  existing: ExistingTaskCompareLike,
  resolvedAssigneeIds: string[],
): boolean {
  const sameText = (a?: string | null, b?: string | null) => (a ?? "").trim() === (b ?? "").trim();
  if (!sameText(row.title, existing.title)) return true;
  if (!sameText(row.status, existing.status)) return true;
  if (Boolean(row.completedAt) !== Boolean(existing.completedAt)) return true;
  if (row.priority !== existing.priority) return true;
  if (!sameText(row.dueDate, existing.dueDate)) return true;
  if (!sameText(row.gedeUrl, existing.gedeUrl)) return true;
  if (!sameText(row.folderPath, existing.folderPath)) return true;
  if (!sameText(row.notes, existing.notes)) return true;

  const incAssignees = [...new Set(resolvedAssigneeIds)].sort().join(",");
  const extAssignees = [...new Set(existing.assignees)].sort().join(",");
  if (incAssignees !== extAssignees) return true;

  const normChecklist = (items?: ChecklistItem[]) =>
    (items ?? []).map((c) => `${c.text.trim()}::${c.done ? "1" : "0"}`).join("|");
  if (normChecklist(row.checklist) !== normChecklist(existing.checklist)) return true;

  return false;
}

export function classifyImportedRow(
  row: ImportRowLike,
  existingTasks: ExistingTaskCompareLike[],
  fallbackProjectCode: string,
  resolvedAssigneeIds: string[],
): { status: ImportDiffStatus; existing?: ExistingTaskCompareLike } {
  const rowRev = resolveRowRevision(row);
  const exactRevMatch = existingTasks.find((t) => {
    if (!isSameImportedDocument(row, t, fallbackProjectCode)) return false;
    const extRev = (t.revision ?? extractRevisionFromText(t.sandechCode ?? t.title).rev ?? "0").trim().toUpperCase();
    return extRev === rowRev;
  });
  const docMatch = exactRevMatch ?? existingTasks.find((t) => isSameImportedDocument(row, t, fallbackProjectCode));
  if (!docMatch) return { status: "new" };

  // Se for uma revisão diferente (ex.: nova revisão mais recente), precisa atualizar
  const extRev = (docMatch.revision ?? extractRevisionFromText(docMatch.sandechCode ?? docMatch.title).rev ?? "0").trim().toUpperCase();
  if (extRev !== rowRev) return { status: "update", existing: docMatch };

  return hasImportedRowChanges(row, docMatch, resolvedAssigneeIds)
    ? { status: "update", existing: docMatch }
    : { status: "unchanged", existing: docMatch };
}

export function toRevisionSnapshot(
  row: ImportRowLike,
  rev: string,
  assigneeIds: string[],
): RevisionSnapshot {
  const archivedDate = (row.completedAt ?? row.dueDate ?? "").slice(0, 10);
  return {
    rev,
    status: row.status,
    assignees: assigneeIds,
    gedeUrl: row.gedeUrl || "",
    dueDate: row.dueDate || new Date().toISOString().slice(0, 10),
    note: row.notes ?? "",
    archivedAt: archivedDate ? `${archivedDate}T12:00:00.000Z` : new Date().toISOString(),
    title: row.title,
    projectCode: row.inferredProjectCode,
    docType: row.docType,
    priority: row.priority,
    folderPath: row.folderPath,
    sandechCode: row.sandechCode,
    clientCode: row.clientCode,
    qualityRework: row.qualityRework,
    qualityReworkNote: row.qualityReworkNote,
    checklist: row.checklist.length > 0 ? row.checklist : undefined,
    subtags: row.subtags.length > 0 ? row.subtags : undefined,
    completedAt: row.completedAt,
  };
}
