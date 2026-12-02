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

const REV_SUFFIX_REGEX =
  /(?:\s*[-–—_./]?\s*(?:\(\s*rev\.?\s*([A-Za-z0-9]{1,3})\s*\)|\[\s*rev\.?\s*([A-Za-z0-9]{1,3})\s*\]|\brev\.?\s*[-_.:]?\s*([A-Za-z0-9]{1,3})|_\s*([0-9]{1,2}|[A-Za-z])))\s*$/i;

export function extractRevisionFromText(text: string): { base: string; rev?: string } {
  const trimmed = text.trim();
  if (!trimmed) return { base: "" };
  const match = trimmed.match(REV_SUFFIX_REGEX);
  if (!match) return { base: trimmed };
  const revToken = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim().toUpperCase();
  const base = trimmed.slice(0, match.index).replace(/[\s\-–—_./]+$/, "").trim();
  return { base: base || trimmed, ...(revToken ? { rev: revToken } : {}) };
}

function normalizeTextKey(s: string): string {
  return s
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function resolveRowRevision(row: Pick<ImportRowLike, "revision" | "sandechCode" | "clientCode" | "title">): string {
  if (row.revision && row.revision.trim()) {
    return row.revision.trim().replace(/^rev\.?\s*/i, "").toUpperCase();
  }
  if (row.sandechCode) {
    const ext = extractRevisionFromText(row.sandechCode);
    if (ext.rev) return ext.rev;
  }
  if (row.clientCode) {
    const ext = extractRevisionFromText(row.clientCode);
    if (ext.rev) return ext.rev;
  }
  const fromTitle = extractRevisionFromText(row.title);
  return fromTitle.rev ?? "0";
}

export function getDocumentBaseKey(
  row: Pick<ImportRowLike, "inferredProjectCode" | "sandechCode" | "clientCode" | "title">,
  fallbackProjectCode = "",
): string {
  const proj = (row.inferredProjectCode || fallbackProjectCode || "IMP").trim().toUpperCase();
  if (row.sandechCode && row.sandechCode.trim()) {
    const { base } = extractRevisionFromText(row.sandechCode);
    return `${proj}::code::${normalizeTextKey(base)}`;
  }
  if (row.clientCode && row.clientCode.trim()) {
    const { base } = extractRevisionFromText(row.clientCode);
    return `${proj}::client::${normalizeTextKey(base)}`;
  }
  const { base } = extractRevisionFromText(row.title);
  return `${proj}::title::${normalizeTextKey(base)}`;
}

export function isSameImportedDocument(
  row: Pick<ImportRowLike, "plannerTaskId" | "inferredProjectCode" | "sandechCode" | "clientCode" | "title">,
  task: { plannerTaskId?: string | undefined; projectCode: string; sandechCode?: string | undefined; clientCode?: string | undefined; title: string },
  fallbackProjectCode = "",
): boolean {
  if (row.plannerTaskId?.trim() && row.plannerTaskId.trim() === task.plannerTaskId?.trim()) return true;

  if (row.sandechCode?.trim() && task.sandechCode?.trim()) {
    const incomingCode = normalizeTextKey(extractRevisionFromText(row.sandechCode).base);
    const existingCode = normalizeTextKey(extractRevisionFromText(task.sandechCode).base);
    if (incomingCode === existingCode) return true;
  }

  const projectCode = (row.inferredProjectCode || fallbackProjectCode).trim().toUpperCase();
  if (projectCode === task.projectCode.trim().toUpperCase() &&
      normalizeTextKey(extractRevisionFromText(row.title).base) === normalizeTextKey(extractRevisionFromText(task.title).base)) return true;

  return getDocumentBaseKey(row, fallbackProjectCode) === getDocumentBaseKey({
    inferredProjectCode: task.projectCode,
    sandechCode: task.sandechCode,
    clientCode: task.clientCode,
    title: task.title,
  }, fallbackProjectCode);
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
  latest: T;
  latestRevision: string;
  olderRevisions: Array<{ row: T; rev: string }>;
}

export function groupImportRowsByRevision<T extends ImportRowLike>(
  rows: T[],
  fallbackProjectCode = "",
): {
  groups: GroupedImportDocument<T>[];
  uniqueCount: number;
  groupedRevisionsCount: number;
} {
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const key = getDocumentBaseKey(row, fallbackProjectCode);
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }

  const groups: GroupedImportDocument<T>[] = [];
  let groupedRevisionsCount = 0;

  for (const [baseKey, list] of buckets.entries()) {
    const sorted = [...list].sort(compareImportRevisionRows);
    const latest = sorted[sorted.length - 1]!;
    const older = sorted.slice(0, -1).map((row) => ({
      row,
      rev: resolveRowRevision(row),
    }));
    groupedRevisionsCount += older.length;
    groups.push({
      baseKey,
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
