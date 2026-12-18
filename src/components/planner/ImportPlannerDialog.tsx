import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { AlertCircle, CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTasks, type ChecklistItem, type Priority, type RevisionSnapshot, type Task } from "@/lib/tasks";
import { classifyImportedRow, groupImportRowsByRevision, isSameImportedDocument, toRevisionSnapshot } from "@/lib/importRevisions";
import { readImportedDocumentFields } from "@/lib/importChecklist";
import { parseImportedProject } from "@/lib/importProject";

interface ParsedRow {
  rowKey: string;
  selected: boolean;
  plannerTaskId?: string | undefined;
  title: string;
  docType: string;
  sandechCode?: string | undefined;
  clientCode?: string | undefined;
  gedeUrl: string;
  folderPath?: string | undefined;
  categoryRaw: string;
  inferredCompany?: string | undefined;
  inferredProjectCode?: string | undefined;
  inferredProjectName?: string | undefined;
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
  isDuplicate: boolean;
}

const KNOWN_DISCIPLINES = [
  "ADF", "FD", "DE", "MD", "ET", "RM", "LI", "RL", "FE", "MC", "PATEC",
  "Documento", "Estudo", "Modelagem 3D", "Reunião", "Card Padrão",
];

const STAGE_LABEL_MAP: Record<string, string> = {
  "elaboração": "Elaboração",
  "elaboracao": "Elaboração",
  "verificação": "Verificação",
  "verificacao": "Verificação",
  "qualidade": "Qualidade",
  "aprovação": "Em Aprovação",
  "aprovacao": "Em Aprovação",
  "em aprovação": "Em Aprovação",
  "em aprovacao": "Em Aprovação",
  "aprovado": "Aprovado",
};

function norm(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function parseExcelDate(val: unknown): string {
  if (val === undefined || val === null || val === "") return "";
  if (typeof val === "number") {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  const s = String(val).trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

function parsePriority(raw: string): Priority {
  const n = norm(raw);
  if (n.includes("urgente") || n.includes("urgent") || n.includes("critica")) return "Crítica";
  if (n.includes("importante") || n.includes("important") || n.includes("alta") || n.includes("high")) return "Alta";
  if (n.includes("baixa") || n.includes("low")) return "Baixa";
  return "Média";
}

const PROJECT_PREFIX_COMPANY: Record<string, string> = {
  "PR-BRK-": "BRASKEM",
  "PR-PRI-": "PRIO",
  "PR-CBE-": "COMBIO",
  "PR-ORG-": "ORIGEM",
  "PR-MOD-": "MODEC",
};

function companyFromProjectPrefix(value: string): string | undefined {
  const upper = value.trim().toUpperCase();
  for (const [prefix, company] of Object.entries(PROJECT_PREFIX_COMPANY)) {
    if (upper.startsWith(prefix)) return company;
  }
  return undefined;
}

function parseCategory(cat: string): { company?: string; projectCode?: string; projectName?: string } {
  const clean = cat.trim();
  if (!clean) return {};
  const prefixCompany = companyFromProjectPrefix(clean);
  if (prefixCompany) {
    return { company: prefixCompany, projectCode: clean.toUpperCase(), projectName: clean };
  }
  // Formato "EMPRESA - CODIGO Nome" (ou "EMPRESA · CODIGO Nome") onde EMPRESA não tem dígitos
  const mCompany = clean.match(/^([A-Za-zÀ-ÿ_]{2,})\s*[-·]\s*([A-Za-z0-9_.-]+)(?:\s+(.+))?$/);
  if (mCompany) {
    const first = mCompany[1]!;
    const second = mCompany[2]!;
    const rest = mCompany[3]?.trim();
    const company = first.toUpperCase();
    // Se second tem dígitos (ex: "PRIO - 24.332 Adequação" ou "PRIO - PRJ-1420"), é código do projeto
    if (/\d/.test(second)) {
      const projectCode = `${company}-${second.toUpperCase()}`;
      const projectName = rest ? `${second} ${rest}`.trim() : clean;
      return { company, projectCode, projectName };
    }
    // Ex: "PRIO - Adequação de Compressores" -> company=PRIO, projectName="Adequação de Compressores"
    const fullName = rest ? `${second} ${rest}`.trim() : second;
    return { company, projectCode: `${company}-${fullName.slice(0, 12).toUpperCase().replace(/\s+/g, "_")}`, projectName: fullName };
  }
  // Formato "CODIGO - Nome" onde CODIGO tem dígitos/pontos (ex: "24.332 - Adequação" ou "PRJ-1420 - Compressores")
  const mCode = clean.match(/^([A-Za-z0-9_.-]*\d[A-Za-z0-9_.-]*)\s*[-·]\s*(.+)$/);
  if (mCode) {
    return { projectCode: mCode[1]!.toUpperCase(), projectName: mCode[2]!.trim() || clean };
  }
  return { projectCode: clean.toUpperCase(), projectName: clean };
}

function parseLabels(raw: string): { docType?: string | undefined; stageName?: string | undefined; subtags: string[] } {
  const tokens = raw.split(/[;,]/).map((t) => t.trim()).filter(Boolean);
  let docType: string | undefined;
  let stageName: string | undefined;
  const subtags: string[] = [];

  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (lower === "hold") {
      if (!subtags.includes("HOLD")) subtags.push("HOLD");
      continue;
    }
    if (lower === "retrabalho") {
      if (!subtags.includes("Retrabalho")) subtags.push("Retrabalho");
      continue;
    }
    if (!stageName && STAGE_LABEL_MAP[lower]) {
      stageName = STAGE_LABEL_MAP[lower];
      continue;
    }
    if (!docType) {
      const matched = KNOWN_DISCIPLINES.find((d) => d.toLowerCase() === lower);
      if (matched) { docType = matched; continue; }
    }
  }
  return { docType, stageName, subtags };
}

function extractNotesFields(notes: string) {
  const sandechMatch = notes.match(/C[óo]digo\s+Sandech\s*:\s*([^\n\r]+)/i);
  const clientMatch = notes.match(/C[óo]digo\s+Cliente\s*:\s*([^\n\r]+)/i);
  const gedMatch =
    notes.match(/Link\s+do\s+GED\s*:\s*(https?:\/\/[^\s\n\r]+)/i) ??
    notes.match(/https?:\/\/[^\s\n\r]+/i);
  const folderMatch =
    notes.match(/(?:Link\s+da\s+pasta(?:\s+do\s+arquivo)?|Caminho(?:\s+da\s+pasta)?)\s*:\s*([^\n\r]+)/i) ??
    notes.match(/([A-Za-z]:\\[^\n\r]+|\\\\[^\s\n\r][^\n\r]*)/);

  return {
    sandechCode: sandechMatch?.[1]?.trim() || undefined,
    clientCode: clientMatch?.[1]?.trim() || undefined,
    gedeUrl: gedMatch?.[1]?.trim() ?? gedMatch?.[0]?.trim() ?? "",
    folderPath: folderMatch?.[1]?.trim() ?? folderMatch?.[0]?.trim() ?? undefined,
  };
}

type ImportFormat = "planner" | "kanban";

function findHeaderRow(rows: unknown[][]): { headerIndex: number; headers: string[]; format: ImportFormat } | null {
  const limit = Math.min(5, rows.length);
  for (let i = 0; i < limit; i++) {
    const row = rows[i] ?? [];
    const cells = row.map((c) => String(c ?? "").trim());
    const joined = cells.map(norm);
    if (
      joined.includes("identificacao da tarefa") ||
      joined.includes("id da tarefa") ||
      joined.includes("nome da tarefa") ||
      joined.includes("task id") ||
      joined.includes("task name")
    ) {
      return { headerIndex: i, headers: cells, format: "planner" };
    }
    const hasTitle = joined.includes("titulo") || joined.includes("title");
    const hasKanbanCols =
      joined.includes("empresa") ||
      joined.includes("projeto") ||
      joined.includes("prazo") ||
      joined.includes("colaboradores") ||
      joined.includes("revisao");
    if (hasTitle && hasKanbanCols) {
      return { headerIndex: i, headers: cells, format: "kanban" };
    }
  }
  return null;
}

function isStopRow(cells: string[]): boolean {
  const nonEmpty = cells.filter(Boolean);
  if (nonEmpty.length === 0) return false;
  const first = norm(nonEmpty[0] ?? "");
  return (
    first === "identificacao da tarefa" ||
    first === "id da meta" ||
    first === "id de bucket" ||
    first === "id do usuario" ||
    first === "goal id" ||
    first === "bucket id" ||
    first === "user id"
  );
}

export function ImportPlannerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    tasks, companies, parentProjects, projectPhases, people, stages,
    addCompany, addParentProject, addPerson, addStage, upsertManyTasks,
  } = useTasks();

  const [fileName, setFileName] = useState("");
  const [detectedInfo, setDetectedInfo] = useState<{ sheetName: string; format: ImportFormat } | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [targetCompanyId, setTargetCompanyId] = useState<string>(companies[0]?.id ?? "");
  const [targetProjectCode, setTargetProjectCode] = useState<string>(parentProjects[0]?.code ?? "");
  const [targetPhaseId, setTargetPhaseId] = useState<string>("none");
  const [autoFromCategory, setAutoFromCategory] = useState(true);
  const [updateDuplicates, setUpdateDuplicates] = useState(true);
  const [createMissingStages, setCreateMissingStages] = useState(true);

  const availableProjects = useMemo(
    () => parentProjects.filter((pp) => !targetCompanyId || pp.companyId === targetCompanyId),
    [parentProjects, targetCompanyId],
  );
  const selectedParent = parentProjects.find((pp) => pp.code === targetProjectCode);
  const availablePhases = useMemo(
    () => (selectedParent ? projectPhases.filter((ph) => ph.parentProjectId === selectedParent.id) : []),
    [projectPhases, selectedParent],
  );
  const companyForProject = (projectCode: string) => {
    const project = parentProjects.find((p) => p.code.toUpperCase() === projectCode.toUpperCase());
    return companies.find((c) => c.id === project?.companyId)?.name ?? "";
  };
  const withImportScope = (row: ParsedRow): ParsedRow => {
    const projectCode = (autoFromCategory ? row.inferredProjectCode : undefined) || targetProjectCode || "IMP";
    const company = (autoFromCategory ? row.inferredCompany : undefined) || companyForProject(projectCode) || companies.find((c) => c.id === targetCompanyId)?.name || "";
    return { ...row, inferredProjectCode: projectCode, inferredCompany: company };
  };
  const findExisting = (row: ParsedRow) => tasks.find((task) => isSameImportedDocument(
    withImportScope(row), { ...task, inferredCompany: companyForProject(task.projectCode) }, targetProjectCode,
  ));
  const selectedRows = rows.filter((r) => r.selected).map(withImportScope);
  const previewGrouping = groupImportRowsByRevision(selectedRows, targetProjectCode);

  const previewDiff = useMemo(() => {
    const personMap = new Map(people.map((p) => [p.name.toLowerCase(), p.id]));
    let newCount = 0;
    let updateCount = 0;
    let unchangedCount = 0;
    for (const group of previewGrouping.groups) {
      const r = group.latest;
      const resolvedProj = (r.inferredProjectCode || targetProjectCode || "IMP").toUpperCase();
      const assigneeIds = r.assigneeNames
        .map((n) => personMap.get(n.toLowerCase()))
        .filter((id): id is string => Boolean(id));
      const { status } = classifyImportedRow(r, tasks, resolvedProj, assigneeIds);
      if (status === "new") newCount++;
      else if (status === "update") updateCount++;
      else unchangedCount++;
    }
    return { newCount, updateCount, unchangedCount };
  }, [previewGrouping.groups, people, tasks, targetProjectCode]);

  const handleFile = async (file: File) => {
    setFileName(file.name);
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    if (wb.SheetNames.length === 0) {
      toast.error("Planilha vazia");
      return;
    }

    const orderedSheets = [
      ...wb.SheetNames.filter((s) => norm(s) === "dados consolidados"),
      ...wb.SheetNames.filter((s) => norm(s) === "kanban"),
      ...wb.SheetNames.filter((s) => norm(s) === "tarefas"),
      ...wb.SheetNames.filter((s) => {
        const n = norm(s);
        return n !== "dados consolidados" && n !== "kanban" && n !== "tarefas";
      }),
    ];

    let matrix: unknown[][] = [];
    let found: { headerIndex: number; headers: string[]; format: ImportFormat } | null = null;
    let foundSheet = "";
    for (const sName of orderedSheets) {
      const m = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sName]!, { header: 1, defval: "" });
      const f = findHeaderRow(m);
      if (f) {
        matrix = m;
        found = f;
        foundSheet = sName;
        break;
      }
    }

    if (!found) {
      setDetectedInfo(null);
      toast.error("Cabeçalho não encontrado em nenhuma aba (esperado formato Microsoft Planner ou Kanban exportado)");
      return;
    }
    setDetectedInfo({ sheetName: foundSheet, format: found.format });

    const colIdx = new Map<string, number>();
    found.headers.forEach((h, idx) => {
      const key = norm(h);
      if (key && !colIdx.has(key)) colIdx.set(key, idx);
    });

    const get = (cells: string[], ...names: string[]) => {
      for (const n of names) {
        const idx = colIdx.get(norm(n));
        if (idx !== undefined && cells[idx]) return cells[idx]!.trim();
      }
      return "";
    };

    const rawGet = (rawRow: unknown[], ...names: string[]): unknown => {
      for (const n of names) {
        const idx = colIdx.get(norm(n));
        if (idx !== undefined && rawRow[idx] !== undefined && rawRow[idx] !== "") return rawRow[idx];
      }
      return "";
    };

    const parsed: ParsedRow[] = [];
    for (let r = found.headerIndex + 1; r < matrix.length; r++) {
      const rawRow = matrix[r] ?? [];
      const cells = rawRow.map((c) => String(c ?? "").trim());
      if (cells.every((c) => !c)) continue;
      if (found.format === "planner" && isStopRow(cells)) break;
      const importedFields = readImportedDocumentFields(found.headers, cells);

      if (found.format === "kanban") {
        const titleRaw = get(cells, "Título", "Title", "Nome da tarefa");
        if (!titleRaw) continue;
        const empresaRaw = get(cells, "Empresa", "Cliente", "Company");
        const projetoRaw = get(cells, "Projeto", "Project");
        const tipoFull = get(cells, "Tipo", "Disciplina", "DocType");
        const tipoParts = tipoFull.split(/\s*[—-]\s*/);
        const tipoRaw = (tipoParts[0]?.trim() || "Card Padrão");
        const revisaoRaw = get(cells, "Revisão", "Rev", "Revision") || undefined;
        const statusRaw = get(cells, "Status", "Etapa");
        const priorityRaw = get(cells, "Prioridade", "Priority");
        const dueDate = parseExcelDate(rawGet(rawRow, "Prazo", "Due Date", "Data de conclusão")) || new Date().toISOString().slice(0, 10);
        const assignedRaw = get(cells, "Colaboradores", "Responsáveis", "Atribuído a");
        const reworkRaw = get(cells, "Retrabalho Qualidade");
        const genericReworkRaw = get(cells, "Retrabalho");
        const reworkNote = get(cells, "Motivo Retrabalho", "Motivos") || undefined;
        const gedeUrl = get(cells, "Link GED", "GED");
        const folderPath = get(cells, "Pasta de Rede", "Caminho da pasta", "Caminho") || undefined;
        const sandechCode = get(cells, "Código SANDECH", "Codigo SANDECH") || undefined;
        const clientCode = get(cells, "Código Cliente", "Codigo Cliente") || undefined;

        const parsedProject = parseImportedProject(projetoRaw);
        const inferredProjectCode = parsedProject.projectCode;
        const inferredProjectName = parsedProject.projectName;
        const kanbanSubtags = /^(sim|yes|true|1)$/i.test(genericReworkRaw) ? ["Retrabalho"] : [];
        const qualityRework = /^(sim|yes|true|1)$/i.test(reworkRaw) ? 1 : Number(reworkRaw) > 0 ? Number(reworkRaw) : undefined;

        const mappedStatus = STAGE_LABEL_MAP[norm(statusRaw)] ?? (statusRaw || "Elaboração");
        const concludedRaw = get(cells, "Concluído", "Concluida", "Concluido", "Completed");
        const isConcluded = concludedRaw
          ? /^(sim|s|yes|y|true|1|concluid)/i.test(norm(concludedRaw))
          : norm(mappedStatus) === "aprovado";
        const completedAt = isConcluded ? new Date().toISOString() : undefined;
        const assigneeNames = assignedRaw.split(/[;,]/).map((s) => s.trim()).filter(Boolean);

        const isDuplicate = tasks.some((t) => isSameImportedDocument({
          title: titleRaw,
          inferredProjectCode,
          inferredCompany: empresaRaw || companyForProject(inferredProjectCode || targetProjectCode),
          sandechCode,
          clientCode,
        }, { ...t, inferredCompany: companyForProject(t.projectCode) }, inferredProjectCode || targetProjectCode));

        parsed.push({
          rowKey: `kanban-${r}-${titleRaw}`,
          selected: true,
          title: titleRaw,
          docType: tipoRaw,
          sandechCode,
          clientCode,
          gedeUrl,
          folderPath,
          categoryRaw: `${empresaRaw}${projetoRaw ? ` · ${projetoRaw}` : ""}`,
          inferredCompany: companyFromProjectPrefix(empresaRaw) ?? (empresaRaw ? empresaRaw.toUpperCase() : undefined),
          inferredProjectCode,
          inferredProjectName,
          status: mappedStatus,
          priority: parsePriority(priorityRaw),
          assigneeNames,
          dueDate,
          ...importedFields,
          subtags: kanbanSubtags,
          revision: revisaoRaw,
          qualityRework,
          qualityReworkNote: reworkNote,
          completedAt,
          isDuplicate,
        });
        continue;
      }

      const titleRaw = get(cells, "Nome da tarefa", "Task Name", "Título", "Title");
      if (!titleRaw) continue;

      const labelsRaw = get(cells, "Rótulos", "Labels");
      if (labelsRaw.split(/[;,]/).some((lbl) => norm(lbl) === "card padrao")) continue;

      const plannerTaskId = get(cells, "Identificação da tarefa", "ID da tarefa", "Task ID") || undefined;
      // No Microsoft Planner, o projeto está sempre nos Buckets ("Nome do bucket" / "Bucket Name")
      const bucketRaw = get(cells, "Nome do bucket", "Bucket Name", "Bucket", "Nome do depósito");
      const categoryRaw = bucketRaw || get(cells, "Categoria");
      const statusRaw = get(cells, "Status", "Progresso", "Progress");
      const priorityRaw = get(cells, "Prioridade", "Priority");
      const assignedRaw = get(cells, "Atribuído a", "Assigned To");
      const notesRaw = importedFields.notes ?? "";

      const bracketMatch = titleRaw.match(/^\[([A-Za-z0-9_-]{2,8})\]\s*(.+)$/);
      const { docType: labelDocType, stageName, subtags } = parseLabels(labelsRaw);
      const docType = bracketMatch?.[1]?.toUpperCase() ?? labelDocType ?? "Card Padrão";
      const cleanTitle = (bracketMatch?.[2] ?? titleRaw).trim();

      const extracted = extractNotesFields(notesRaw);
      extracted.sandechCode = get(cells, "Código SANDECH", "Codigo SANDECH") || extracted.sandechCode;
      extracted.clientCode = get(cells, "Código Cliente", "Codigo Cliente") || extracted.clientCode;
      const catInfo = parseCategory(categoryRaw);

      let mappedStatus = "Elaboração";
      let completedAt: string | undefined;
      const sNorm = norm(statusRaw);
      if (sNorm.includes("concluid") || sNorm.includes("completed")) {
        mappedStatus = "Aprovado";
        const doneDate = parseExcelDate(rawGet(rawRow, "Data de Conclusão", "Completed Date"));
        completedAt = doneDate ? `${doneDate}T12:00:00.000Z` : new Date().toISOString();
      }
      else if (stageName) mappedStatus = stageName;
      else if (!bucketRaw && categoryRaw && !catInfo.company) {
        const existingStage = stages.find((s) => norm(s.name) === norm(categoryRaw));
        if (existingStage) mappedStatus = existingStage.name;
      }

      const assigneeNames = assignedRaw.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
      const isDuplicate = tasks.some((t) => isSameImportedDocument({
        plannerTaskId,
        title: cleanTitle,
        inferredProjectCode: catInfo.projectCode,
        inferredCompany: catInfo.company || companyForProject(catInfo.projectCode || targetProjectCode),
        sandechCode: extracted.sandechCode,
        clientCode: extracted.clientCode,
      }, { ...t, inferredCompany: companyForProject(t.projectCode) }, catInfo.projectCode || targetProjectCode));

      parsed.push({
        rowKey: `${r}-${plannerTaskId ?? cleanTitle}`,
        selected: true,
        plannerTaskId,
        title: cleanTitle,
        docType,
        sandechCode: extracted.sandechCode,
        clientCode: extracted.clientCode,
        gedeUrl: extracted.gedeUrl,
        folderPath: extracted.folderPath,
        categoryRaw,
        inferredCompany: catInfo.company,
        inferredProjectCode: catInfo.projectCode,
        inferredProjectName: catInfo.projectName,
        status: mappedStatus,
        priority: parsePriority(priorityRaw),
        assigneeNames,
        startDate: parseExcelDate(rawGet(rawRow, "Data de início", "Start Date")) || undefined,
        dueDate: parseExcelDate(rawGet(rawRow, "Data de conclusão", "Due Date")) || new Date().toISOString().slice(0, 10),
        ...importedFields,
        subtags,
        completedAt,
        isDuplicate,
      });
    }

    setRows(parsed);
    toast.success(`${parsed.length} tarefa(s) lida(s) da planilha`);
  };

  const handleImport = () => {
    const selected = selectedRows;
    if (selected.length === 0) {
      toast.error("Selecione ao menos uma tarefa");
      return;
    }

    const personMap = new Map(people.map((p) => [p.name.toLowerCase(), p.id]));
    const companyMap = new Map(companies.map((c) => [c.name.toLowerCase(), c.id]));
    const projectSet = new Set(parentProjects.map((p) => p.code.toUpperCase()));
    const stageSet = new Set(stages.map((s) => s.name.toLowerCase()));

    const resolveAssignees = (names: string[]) => {
      const ids: string[] = [];
      for (const name of names) {
        const key = name.toLowerCase();
        let pid = personMap.get(key);
        if (!pid) {
          const created = addPerson(name, "Colaborador");
          pid = created.id;
          personMap.set(key, pid);
        }
        ids.push(pid);
      }
      return ids;
    };

    const { groups, groupedRevisionsCount } = groupImportRowsByRevision(selected, targetProjectCode);
    const toUpsert: Task[] = [];
    let skippedDup = 0;
    let unchangedSkipped = 0;
    let updatedCount = 0;
    let insertedCount = 0;

    for (const group of groups) {
      const r = group.latest;
      const resolvedProj = (r.inferredProjectCode || targetProjectCode || "IMP").toUpperCase();
      const assigneeIds = resolveAssignees(r.assigneeNames);
      const classified = classifyImportedRow(r, tasks, resolvedProj, assigneeIds);
      const existing = (classified.existing ? tasks.find((t) => t.id === classified.existing!.id) : undefined) ?? findExisting(r);
      if (existing && !updateDuplicates) {
        skippedDup++;
        continue;
      }

      const hasOlderRevisions = group.olderRevisions.some(
        ({ rev }) => !(existing?.history ?? []).some((h) => h.rev.toUpperCase() === rev.toUpperCase()),
      );
      if (classified.status === "unchanged" && !hasOlderRevisions) {
        unchangedSkipped++;
        continue;
      }

      if (existing) updatedCount++;
      else insertedCount++;

      // Resolve project & company (priorizando o Bucket do Planner)
      let projectCode = targetProjectCode || "IMP";
      if (autoFromCategory && r.inferredProjectCode) {
        let cid = targetCompanyId || companies[0]?.id || "";
        if (r.inferredCompany) {
          const foundCid = companyMap.get(r.inferredCompany.toLowerCase());
          if (foundCid) cid = foundCid;
          else {
            cid = addCompany(r.inferredCompany);
            companyMap.set(r.inferredCompany.toLowerCase(), cid);
          }
        }
        const pCode = r.inferredProjectCode.toUpperCase();
        const existingParent = parentProjects.find(
          (pp) =>
            pp.code.toUpperCase() === pCode && pp.companyId === cid,
        );
        if (existingParent) {
          projectCode = existingParent.code;
        } else if (cid) {
          if (!projectSet.has(pCode)) {
            addParentProject({
              code: pCode,
              name: r.inferredProjectName || pCode,
              companyId: cid,
            });
            projectSet.add(pCode);
          }
          projectCode = pCode;
        }
      }

      // Resolve stage
      if (createMissingStages && !stageSet.has(r.status.toLowerCase())) {
        addStage(r.status, "#64748b");
        stageSet.add(r.status.toLowerCase());
      }

      // Resolve assignees (já resolvidos acima)
      const olderSnapshots: RevisionSnapshot[] = group.olderRevisions.map(({ row, rev }) => {
        if (createMissingStages && !stageSet.has(row.status.toLowerCase())) {
          addStage(row.status, "#64748b");
          stageSet.add(row.status.toLowerCase());
        }
        return toRevisionSnapshot(row, rev, resolveAssignees(row.assigneeNames));
      });

      const mergedHistory: RevisionSnapshot[] = [...(existing?.history ?? [])];
      for (const snap of olderSnapshots) {
        if (!mergedHistory.some((h) => h.rev.toUpperCase() === snap.rev.toUpperCase())) {
          mergedHistory.push(snap);
        }
      }

      const nextTask: Task = {
        id: existing?.id ?? `imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectCode,
        phaseId: targetPhaseId !== "none" ? targetPhaseId : existing?.phaseId,
        docType: r.docType,
        title: r.title,
        sandechCode: r.sandechCode ?? existing?.sandechCode,
        clientCode: r.clientCode ?? existing?.clientCode,
        plannerTaskId: r.plannerTaskId ?? existing?.plannerTaskId,
        gedeUrl: r.gedeUrl || existing?.gedeUrl || "",
        folderPath: r.folderPath ?? existing?.folderPath,
        status: r.status,
        priority: r.priority,
        assignees: assigneeIds.length > 0 ? assigneeIds : (existing?.assignees ?? []),
        startDate: r.startDate ?? existing?.startDate,
        dueDate: r.dueDate || existing?.dueDate || new Date().toISOString().slice(0, 10),
        revision: group.latestRevision || existing?.revision || "0",
        notes: r.notes ?? existing?.notes ?? "",
        qualityRework: r.qualityRework ?? existing?.qualityRework,
        qualityReworkNote: r.qualityReworkNote ?? existing?.qualityReworkNote,
        checklist: r.checklist.length > 0 ? r.checklist : existing?.checklist,
        showChecklistOnCard: r.checklist.length > 0 ? true : existing?.showChecklistOnCard,
        subtags: r.subtags.length > 0 ? r.subtags : existing?.subtags,
        completedAt: r.completedAt ?? existing?.completedAt,
        history: mergedHistory.length > 0 ? mergedHistory : undefined,
      };
      toUpsert.push(nextTask);
    }

    if (toUpsert.length > 0) upsertManyTasks(toUpsert);
    const ignoredTotal = skippedDup + unchangedSkipped;
    const revMsg = groupedRevisionsCount > 0 ? ` · ${groupedRevisionsCount} rev. no histórico` : "";
    const skipMsg = ignoredTotal > 0 ? ` · ${ignoredTotal} sem alterações/ignorado(s)` : "";
    toast.success(`${insertedCount} novo(s), ${updatedCount} atualizado(s)${revMsg}${skipMsg}`);
    onClose();
    setRows([]);
    setFileName("");
    setDetectedInfo(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="min-w-0 max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5 text-primary" />Importar Planilha do Microsoft Planner (.xlsx)</DialogTitle>
          <DialogDescription>Compatível com exportação direta do Microsoft Teams / Planner. Extrai categorias, rótulos, responsáveis, checklists, links GED e caminhos.</DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4 py-2">
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 p-4">
            <Label htmlFor="planner-xlsx" className="cursor-pointer">
              <span className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                <Upload className="h-4 w-4" />Selecionar arquivo .xlsx
              </span>
              <Input
                id="planner-xlsx"
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                }}
              />
            </Label>
            <span className="text-sm text-muted-foreground">{fileName || "Nenhum arquivo selecionado"}</span>
            {detectedInfo && (
              <span className="ml-auto rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                Aba: &ldquo;{detectedInfo.sheetName}&rdquo; · Formato: {detectedInfo.format === "planner" ? "Microsoft Planner" : "Kanban Exportado"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox checked={autoFromCategory} onCheckedChange={(c) => setAutoFromCategory(Boolean(c))} />
              Criar/vincular Projeto automaticamente pelos Buckets do Planner
            </label>
            <label className="flex items-center gap-2">
              <Checkbox checked={updateDuplicates} onCheckedChange={(c) => setUpdateDuplicates(Boolean(c))} />
              Atualizar cards existentes (sem duplicar)
            </label>
            <label className="flex items-center gap-2">
              <Checkbox checked={createMissingStages} onCheckedChange={(c) => setCreateMissingStages(Boolean(c))} />
              Criar etapas novas automaticamente
            </label>
          </div>

          {autoFromCategory ? (
            rows.length > 0 && (
              <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                Cada documento será vinculado ao seu respectivo projeto da planilha (
                <b className="text-foreground">
                  {new Set(rows.map((r) => r.inferredProjectCode).filter(Boolean)).size} projeto(s)
                </b>{" "}
                detectado(s) automaticamente).
              </p>
            )
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Empresa padrão</Label>
                <Select value={targetCompanyId} onValueChange={(v) => { setTargetCompanyId(v); setTargetProjectCode(""); setTargetPhaseId("none"); }}>
                  <SelectTrigger><SelectValue placeholder="Empresa" /></SelectTrigger>
                  <SelectContent>{companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Projeto padrão</Label>
                <Select value={targetProjectCode} onValueChange={(v) => { setTargetProjectCode(v); setTargetPhaseId("none"); }}>
                  <SelectTrigger><SelectValue placeholder="Projeto" /></SelectTrigger>
                  <SelectContent>{availableProjects.map((p) => <SelectItem key={p.id} value={p.code}>{p.code} · {p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Fase (opcional)</Label>
                <Select value={targetPhaseId} onValueChange={setTargetPhaseId}>
                  <SelectTrigger><SelectValue placeholder="Sem fase" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sem fase específica</SelectItem>
                    {availablePhases.map((ph) => <SelectItem key={ph.id} value={ph.id}>{ph.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {rows.length > 0 && (
            <div className="space-y-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Pré-visualização: <b className="text-foreground">{previewGrouping.uniqueCount}</b> documento(s) único(s) na seleção
                </span>
                {previewGrouping.groupedRevisionsCount > 0 && (
                  <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-semibold text-primary">
                    {previewGrouping.groupedRevisionsCount} revisão(ões) agrupada(s) automaticamente no histórico
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                  Novos cards a inserir: {previewDiff.newCount}
                </span>
                <span className="rounded bg-blue-500/15 px-2 py-0.5 font-semibold text-blue-700 dark:text-blue-300">
                  Com alterações (atualizar): {updateDuplicates ? previewDiff.updateCount : 0}
                </span>
                <span className="rounded bg-muted px-2 py-0.5 font-medium text-muted-foreground">
                  Sem alterações (ignorar): {previewDiff.unchangedCount + (updateDuplicates ? 0 : previewDiff.updateCount)}
                </span>
              </div>
            </div>
          )}

          {previewGrouping.groups.length > 0 && (
            <section aria-label="Grupos de revisões" className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">Código Base → Revisões que serão unidas</h3>
              <ul className="max-h-48 divide-y divide-border overflow-auto rounded-md border border-border text-xs">
                {previewGrouping.groups.map((group) => (
                  <li key={group.baseKey} className="space-y-1 px-3 py-2">
                    <span className="block text-muted-foreground">{group.latest.inferredCompany} · {group.latest.inferredProjectCode}</span>
                    <span className="break-words font-mono">{group.baseCode} → [{[...group.olderRevisions.map((r) => r.rev), group.latestRevision].join(", ")}]</span>
                    {group.olderRevisions.length === 0 && <span className="ml-2 text-muted-foreground">Card independente</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {rows.length > 0 && (
            <div className="min-w-0 max-w-full max-h-72 overflow-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <caption className="bg-background p-3 text-left font-medium text-foreground">
                  Detectados: {rows.filter((r) => r.notes?.trim()).length} descrição(ões) · {rows.reduce((total, r) => total + r.checklist.length, 0)} item(ns) de checklist
                  <span className="mt-1 block text-muted-foreground">
                    Selecionados: {rows.filter((r) => r.selected && r.notes?.trim()).length} descrição(ões) · {rows.filter((r) => r.selected).reduce((total, r) => total + r.checklist.length, 0)} item(ns) de checklist
                  </span>
                </caption>
                <thead className="sticky top-0 bg-muted/90 font-semibold">
                  <tr>
                    <th className="p-2 w-8">
                      <Checkbox
                        checked={rows.every((r) => r.selected)}
                        onCheckedChange={(c) => setRows((rs) => rs.map((r) => ({ ...r, selected: Boolean(c) })))}
                      />
                    </th>
                    <th className="p-2">Título</th>
                    <th className="p-2">Categoria / Projeto</th>
                    <th className="p-2">Disciplina</th>
                    <th className="p-2">Etapa</th>
                    <th className="p-2">Concluída?</th>
                    <th className="p-2">SANDECH</th>
                    <th className="p-2">Descrição / Observações</th>
                    <th className="p-2">Checklist</th>
                    <th className="p-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r, i) => (
                    <tr key={r.rowKey} className="hover:bg-muted/30">
                      <td className="p-2">
                        <Checkbox
                          checked={r.selected}
                          onCheckedChange={(c) => setRows((rs) => rs.map((x, idx) => (idx === i ? { ...x, selected: Boolean(c) } : x)))}
                        />
                      </td>
                      <td className="p-2 font-medium max-w-[240px] truncate">{r.title}</td>
                      <td className="p-2 text-muted-foreground">{r.inferredProjectCode ?? r.categoryRaw ?? "—"}</td>
                      <td className="p-2">{r.docType}</td>
                      <td className="p-2">{r.status}</td>
                      <td className="p-2">
                        <button
                          type="button"
                          onClick={() =>
                            setRows((rs) =>
                              rs.map((x, idx) =>
                                idx === i
                                  ? { ...x, completedAt: x.completedAt ? undefined : new Date().toISOString() }
                                  : x,
                              ),
                            )
                          }
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                            r.completedAt
                              ? "bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/25"
                              : "bg-muted text-muted-foreground hover:bg-muted/80"
                          }`}
                        >
                          {r.completedAt ? "Sim" : "Não"}
                        </button>
                      </td>
                      <td className="p-2 font-mono">{r.sandechCode ?? "—"}</td>
                      <td className="min-w-48 max-w-64 p-2"><span className="block max-h-24 overflow-auto whitespace-pre-wrap break-words">{r.notes ?? "—"}</span></td>
                      <td className="min-w-48 p-2">
                        <span>{r.checklist.length} item(ns) · {r.checklist.filter((item) => item.done).length} concluído(s)</span>
                        <ul className="mt-1 max-h-24 space-y-1 overflow-auto">
                          {r.checklist.map((item) => <li key={item.id} className="flex items-start gap-1.5"><Checkbox checked={item.done} disabled aria-label={item.text} /><span className="whitespace-pre-wrap break-words">{item.text}</span></li>)}
                        </ul>
                      </td>
                      <td className="p-2">
                        {findExisting(r) ? (
                          <span className="inline-flex items-center gap-1 text-amber-600"><AlertCircle className="h-3 w-3" />Será atualizado</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-600"><CheckCircle2 className="h-3 w-3" />Nova</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={handleImport} disabled={selectedRows.length === 0}>
            Importar {previewGrouping.uniqueCount} documento(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
