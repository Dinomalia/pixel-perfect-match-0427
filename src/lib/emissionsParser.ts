import * as XLSX from "xlsx";
import type { PlannedEmissionInput } from "./plannedEmissions";

export function normHeader(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[º°]/g, "o")
    .replace(/\s+/g, " ");
}

/**
 * Parses DD/MM/YYYY, YYYY-MM-DD, or Excel numeric serial dates without timezone -1 day shift.
 */
export function parseEmissionDate(val: unknown): string {
  if (val === undefined || val === null || val === "") return "";
  if (typeof val === "number" && Number.isFinite(val)) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${String(parsed.y).padStart(4, "0")}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = val.getUTCMonth() + 1;
    const d = val.getUTCDate();
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const s = String(val).trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (br?.[1] && br[2] && br[3]) {
    return `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`;
  }
  return "";
}

function isoWeekNumber(isoDate: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return 1;
  const [y, m, d] = isoDate.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return 1;
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export interface EmissionWeek {
  weekNumber: number;
  startDate: string;
  endDate: string;
}

/** Returns the Monday–Friday period and ISO week containing the supplied date. */
export function getEmissionWeek(date = new Date()): EmissionWeek {
  const monday = new Date(date);
  monday.setHours(12, 0, 0, 0);
  const weekday = monday.getDay() || 7;
  monday.setDate(monday.getDate() - weekday + 1);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const startDate = localDateKey(monday);
  return { weekNumber: isoWeekNumber(startDate), startDate, endDate: localDateKey(friday) };
}

export function getEmissionWeekFromDateKey(value: string): EmissionWeek | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : getEmissionWeek(date);
}

export function assignEmissionWeek(items: PlannedEmissionInput[], weekNumber: number): PlannedEmissionInput[] {
  return items.map((item) => ({ ...item, week_number: weekNumber }));
}

function findHeaderRowIndex(rows: unknown[][]): { headerIndex: number; headers: string[] } | null {
  const limit = Math.min(12, rows.length);
  for (let i = 0; i < limit; i++) {
    const cells = (rows[i] ?? []).map((c) => String(c ?? "").trim());
    const normalized = cells.map(normHeader);
    const hasSandech = normalized.some((h) => h.includes("sandech"));
    const hasForecast = normalized.some(
      (h) => h.includes("data previsao") || h === "previsao" || h === "data de emissao" || h === "data emissao",
    );
    const hasTitle = normalized.some(
      (h) => h === "titulo" || h.includes("titulo") || h === "documento" || h.includes("documento"),
    );
    if (hasSandech && (hasForecast || hasTitle)) {
      return { headerIndex: i, headers: cells };
    }
  }
  return null;
}

function parseDeltaDays(val: unknown): number | null {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val * 100) / 100;
  const n = Number(String(val).trim().replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export interface ParsedEmissionsResult {
  sheetName: string;
  items: PlannedEmissionInput[];
  weeks: number[];
}

export function parseEmissionsWorkbook(wb: XLSX.WorkBook): ParsedEmissionsResult {
  const candidates = wb.SheetNames.filter((name) => normHeader(name) !== "leia antes");
  const ordered = [
    ...candidates.filter((name) => normHeader(name) === "emissoes"),
    ...candidates.filter((name) => normHeader(name) !== "emissoes"),
  ];

  let chosenSheetName = "";
  let headerIndex = -1;
  let headers: string[] = [];
  let matrix: unknown[][] = [];

  for (const name of ordered) {
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
    const found = findHeaderRowIndex(rows);
    if (found) {
      chosenSheetName = name;
      headerIndex = found.headerIndex;
      headers = found.headers;
      matrix = rows;
      break;
    }
  }

  if (!chosenSheetName || headerIndex < 0) {
    throw new Error("Nenhuma aba com cabeçalhos de Emissões (Nº SANDECH / Data Previsão) foi encontrada.");
  }

  const sheet = wb.Sheets[chosenSheetName];
  if (!sheet) throw new Error("A aba de Emissões não foi encontrada.");
  const colIdx = (predicates: Array<(h: string) => boolean>): number => {
    const normList = headers.map(normHeader);
    for (const pred of predicates) {
      const idx = normList.findIndex(pred);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const cProject = colIdx([(h) => h === "projeto", (h) => h.includes("projeto")]);
  const cCoordinator = colIdx([(h) => h === "coordenador", (h) => h.includes("coordenador")]);
  const cSandech = colIdx([(h) => h.includes("sandech")]);
  const cGrd = colIdx([(h) => h.includes("grd")]);
  const cTitle = colIdx([
    (h) => h === "titulo",
    (h) => h.includes("titulo"),
    (h) => h === "documento",
    (h) => h.includes("documento"),
    (h) => h === "descricao",
  ]);
  const cDiscipline = colIdx([(h) => h === "disciplina", (h) => h.includes("disciplina")]);
  const cGedStatus = colIdx([
    (h) => h === "situacao ged",
    (h) => h.includes("situacao ged"),
    (h) => h === "revisao atual",
    (h) => h.includes("revisao"),
  ]);
  const cEmissionStatus = colIdx([
    (h) => h === "situacao",
    (h) => h.includes("situacao") && !h.includes("ged"),
    (h) => h === "obs",
    (h) => h.includes("observ"),
  ]);
  const cForecastDate = colIdx([
    (h) => h === "data previsao",
    (h) => h.includes("previsao"),
  ]);
  const cEmissionDate = colIdx([
    (h) => h === "data de emissao",
    (h) => h === "data emissao",
    (h) => h.includes("emissao") && !h.includes("situacao"),
  ]);
  const cDelta = colIdx([(h) => h.includes("dias"), (h) => h.includes("delta"), (h) => h.includes("emis") && h.includes("prev")]);
  const cWeek = colIdx([(h) => h.includes("semana")]);
  const cGedLink = colIdx([(h) => h.includes("link ged"), (h) => h.includes("link")]);

  const items: PlannedEmissionInput[] = [];
  const dedupMap = new Map<string, PlannedEmissionInput>();

  for (let r = headerIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const cellStr = (idx: number) => (idx >= 0 ? String(row[idx] ?? "").trim() : "");
    const title = cellStr(cTitle);
    // A document still without a SANDECH number is kept, identified by its GRD or title.
    const sandechCode = cellStr(cSandech) || cellStr(cGrd) || title;
    if (!sandechCode) continue;

    const forecastDateRaw = cForecastDate >= 0 ? parseEmissionDate(row[cForecastDate]) : "";
    const emissionDateRaw = cEmissionDate >= 0 ? parseEmissionDate(row[cEmissionDate]) : "";
    // In Sprint spreadsheets there is only "Data de emissão" (planned emission date for the sprint),
    // so when there is no dedicated "Data Previsão" column, treat it as forecast_date and leave emission_date null.
    const isSprintFormat = cForecastDate < 0 && cEmissionDate >= 0;
    const forecastDate = isSprintFormat ? emissionDateRaw : forecastDateRaw;
    const emissionDate = isSprintFormat ? null : (emissionDateRaw || null);
    const weekRaw = cWeek >= 0 ? Number(String(row[cWeek] ?? "").replace(/[^\d]/g, "")) : 0;
    const hasWeek = Number.isFinite(weekRaw) && weekRaw > 0;
    // Keep every identified GED document. The import dialog supplies the chosen week,
    // so missing dates or a missing source week must never make a document disappear.
    const weekNumber = hasWeek
      ? Math.trunc(weekRaw)
      : forecastDate || emissionDateRaw
        ? isoWeekNumber(forecastDate || emissionDateRaw)
        : getEmissionWeek().weekNumber;

    let gedLink = cellStr(cGedLink);
    if (cGedLink >= 0) {
      const cellAddress = XLSX.utils.encode_cell({ r, c: cGedLink });
      const cellObj = sheet[cellAddress] as XLSX.CellObject | undefined;
      if (cellObj?.l?.Target) {
        gedLink = cellObj.l.Target.trim();
      }
    }

    const item: PlannedEmissionInput = {
      project_name: cellStr(cProject) || "Sem Projeto",
      coordinator: cellStr(cCoordinator),
      sandech_code: sandechCode,
      grd_code: cellStr(cGrd) || null,
      title: title || sandechCode,
      discipline: cellStr(cDiscipline),
      ged_status: cellStr(cGedStatus),
      emission_status: cellStr(cEmissionStatus) || (emissionDate ? "Emitido" : "Não Emitido"),
      forecast_date: forecastDate,
      emission_date: emissionDate,
      delta_days: cDelta >= 0 ? parseDeltaDays(row[cDelta]) : null,
      week_number: weekNumber,
      ged_link: gedLink && /^https?:\/\//i.test(gedLink) ? gedLink : gedLink || null,
    };

    dedupMap.set(`${item.sandech_code.toUpperCase()}::${item.week_number}`, item);
  }

  for (const v of dedupMap.values()) items.push(v);
  const weeks = Array.from(new Set(items.map((i) => i.week_number))).sort((a, b) => b - a);
  return { sheetName: chosenSheetName, items, weeks };
}
