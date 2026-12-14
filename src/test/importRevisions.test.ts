import { describe, expect, it } from "vitest";
import {
  classifyImportedRow,
  compareRevisions,
  extractRevisionFromText,
  groupImportRowsByRevision,
  isSameImportedDocument,
  type ImportRowLike,
} from "@/lib/importRevisions";

const makeRow = (overrides: Partial<ImportRowLike>): ImportRowLike => ({
  rowKey: Math.random().toString(36).slice(2),
  selected: true,
  title: "Memorial Descritivo",
  docType: "MD",
  gedeUrl: "https://ged.example.com/doc",
  status: "Elaboração",
  priority: "Média",
  assigneeNames: [],
  dueDate: "2026-12-10",
  checklist: [],
  subtags: [],
  ...overrides,
});

describe("importRevisions", () => {
  it("normalizes revision suffixes from codes and titles", () => {
    expect(extractRevisionFromText("PRJ-MD-001_0")).toEqual({ base: "PRJ-MD-001", rev: "0" });
    expect(extractRevisionFromText("PRJ-MD-001_B")).toEqual({ base: "PRJ-MD-001", rev: "B" });
    expect(extractRevisionFromText("Memorial Descritivo - Rev. A")).toEqual({ base: "Memorial Descritivo", rev: "A" });
    expect(extractRevisionFromText("Folha de Dados REV C")).toEqual({ base: "Folha de Dados", rev: "C" });
    expect(extractRevisionFromText("Especificação Técnica (Rev.0)")).toEqual({ base: "Especificação Técnica (Rev.0)" });
  });

  it("orders engineering revisions correctly (0 < 1 < 2 and A < B < C)", () => {
    expect(compareRevisions("0", "1")).toBeLessThan(0);
    expect(compareRevisions("1", "2")).toBeLessThan(0);
    expect(compareRevisions("A", "B")).toBeLessThan(0);
    expect(compareRevisions("B", "C")).toBeLessThan(0);
    expect(compareRevisions("0", "A")).toBeLessThan(0);
    expect(compareRevisions("C", "A")).toBeGreaterThan(0);
  });

  it("groups multiple revisions of the same document and keeps the latest active", () => {
    const rows: ImportRowLike[] = [
      makeRow({
        rowKey: "r1",
        sandechCode: "SND-001_0",
        title: "Memorial - Rev 0",
        status: "Aprovado",
        gedeUrl: "https://ged/rev0",
        folderPath: "\\\\srv\\rev0",
        dueDate: "2026-10-01",
      }),
      makeRow({
        rowKey: "r2",
        sandechCode: "SND-001_B",
        title: "Memorial - Rev B",
        status: "Em Aprovação",
        gedeUrl: "https://ged/revB",
        folderPath: "\\\\srv\\revB",
        dueDate: "2026-12-15",
      }),
      makeRow({
        rowKey: "r3",
        sandechCode: "SND-001_A",
        title: "Memorial - Rev A",
        status: "Qualidade",
        gedeUrl: "https://ged/revA",
        folderPath: "\\\\srv\\revA",
        dueDate: "2026-11-05",
      }),
      makeRow({
        rowKey: "r4",
        sandechCode: "SND-002_0",
        title: "Outro Documento",
        status: "Elaboração",
      }),
    ];

    const res = groupImportRowsByRevision(rows, "PRJ-1");
    expect(res.uniqueCount).toBe(2);
    expect(res.groupedRevisionsCount).toBe(2);

    const groupedDoc = res.groups.find((g) => g.latest.sandechCode === "SND-001_B");
    expect(groupedDoc).toBeDefined();
    if (!groupedDoc) throw new Error("Missing revision group");
    expect(groupedDoc.latestRevision).toBe("B");
    expect(groupedDoc.latest.status).toBe("Em Aprovação");
    expect(groupedDoc.olderRevisions.map((o) => o.rev)).toEqual(["0", "A"]);
    expect(groupedDoc.olderRevisions[0]?.row.gedeUrl).toBe("https://ged/rev0");
    expect(groupedDoc.olderRevisions[1]?.row.folderPath).toBe("\\\\srv\\revA");
  });

  it("recognizes the same document by Planner ID or revision-independent SANDECH code", () => {
    const existing = {
      plannerTaskId: "planner-123",
      projectCode: "PRJ-1420",
      sandechCode: "SND-1420-MD-001_0",
      title: "Título antigo",
    };
    expect(isSameImportedDocument(makeRow({ plannerTaskId: "planner-123", inferredProjectCode: "PRJ-1420", sandechCode: "SND-1420-MD-001_0", title: "Outro título" }), existing)).toBe(true);
    expect(isSameImportedDocument(makeRow({ inferredProjectCode: "PRJ-1420", sandechCode: "SND-1420-MD-001_A", title: "Título atualizado" }), existing)).toBe(true);
    expect(isSameImportedDocument(makeRow({ sandechCode: "SND-1420-MD-999_A", title: "Título atualizado" }), existing)).toBe(false);
  });

  it("does not merge an uncoded row into a coded document by title alone", () => {
    const existing = { projectCode: "PRJ-1420", sandechCode: "SND-1420-MD-001", title: "Memorial Descritivo" };
    expect(isSameImportedDocument(makeRow({ inferredProjectCode: "PRJ-1420" }), existing)).toBe(false);
    expect(isSameImportedDocument(makeRow({ inferredProjectCode: "PRJ-1502" }), existing)).toBe(false);
  });

  it("keeps complete sequences 0012 and 0014 separate even when titles and Planner IDs are identical", () => {
    const first = makeRow({ sandechCode: "DE-BRK-22.140-542-0012_0", inferredProjectCode: "22.140", plannerTaskId: "same" });
    const second = makeRow({ sandechCode: "DE-BRK-22.140-542-0014_A", inferredProjectCode: "22.140", plannerTaskId: "same" });
    expect(groupImportRowsByRevision([first, second]).uniqueCount).toBe(2);
    expect(isSameImportedDocument(second, { ...first, projectCode: "22.140" })).toBe(false);
  });

  it.each(["001", "0001", "0014", "00005"])("preserves every digit in sequence %s", (sequence) => {
    expect(extractRevisionFromText(`DE-BRK-22.140-542-${sequence}_A`)).toEqual({ base: `DE-BRK-22.140-542-${sequence}`, rev: "A" });
  });

  it.each(["_0", "_A", "_AB", "_12", " REV. B", " REV C"])("removes only the explicit suffix %s", (suffix) => {
    expect(extractRevisionFromText(`DE-BRK-22.140-542-0012${suffix}`).base).toBe("DE-BRK-22.140-542-0012");
  });

  it.each(["-0012", "_ABC", "_123", "_A texto", " REV. ABC"])("does not trim document digits or invalid suffix %s", (suffix) => {
    const text = `DE-BRK-22.140-542${suffix}`;
    expect(extractRevisionFromText(text)).toEqual({ base: text });
  });

  it("separates disciplines, projects and companies with the same sequence", () => {
    const common = { inferredCompany: "PRIO", inferredProjectCode: "22.140" };
    const rows = [
      makeRow({ ...common, sandechCode: "DE-BRK-22.140-542-0001_0" }),
      makeRow({ ...common, sandechCode: "MD-BRK-22.140-542-0001_A" }),
      makeRow({ ...common, inferredProjectCode: "22.141", sandechCode: "DE-BRK-22.140-542-0001_A" }),
      makeRow({ ...common, inferredCompany: "PETROBRAS", sandechCode: "DE-BRK-22.140-542-0001_A" }),
    ];
    expect(groupImportRowsByRevision(rows).uniqueCount).toBe(4);
    for (const row of rows.slice(1)) expect(isSameImportedDocument(row, { ...rows[0], title: "Memorial Descritivo", projectCode: "22.140" })).toBe(false);
  });

  it("normalizes company, project and full SANDECH code to uppercase without spaces", () => {
    const rows = [
      makeRow({ inferredCompany: " Prio ", inferredProjectCode: " 22.140 ", sandechCode: "de-brk-22.140-542-0013_0" }),
      makeRow({ inferredCompany: "PRIO", inferredProjectCode: "22.140", sandechCode: "DE-BRK-22.140-542-0013_A" }),
      makeRow({ inferredCompany: "PR IO", inferredProjectCode: "22.140", sandechCode: "DE-BRK-22.140-542-0013_B" }),
    ];
    const result = groupImportRowsByRevision(rows);
    expect(result.uniqueCount).toBe(1);
    expect(result.groups[0]?.baseCode).toBe("DE-BRK-22.140-542-0013");
    expect(result.groups[0]?.olderRevisions.map((r) => r.rev)).toEqual(["0", "A"]);
    expect(result.groups[0]?.latestRevision).toBe("B");
  });

  it("extracts full codes in titles without partial-prefix matching", () => {
    const rows = [
      makeRow({ title: "[DE] DE-BRK-22.140-542-0012_0 Planta" }),
      makeRow({ title: "[DE] DE-BRK-22.140-542-0012_A Planta atualizada" }),
      makeRow({ title: "[DE] DE-BRK-22.140-542-0014_A Planta" }),
    ];
    expect(groupImportRowsByRevision(rows, "22.140").uniqueCount).toBe(2);
  });

  it("keeps uncoded titles independent without distinct explicit revisions", () => {
    const rows = [makeRow({ title: "Levantamento de Campo" }), makeRow({ title: "Levantamento de Campo" }), makeRow({ title: "Reunião" }), makeRow({ title: "Reunião" })];
    expect(groupImportRowsByRevision(rows, "22.140").uniqueCount).toBe(4);
    expect(groupImportRowsByRevision([makeRow({ title: "Reunião", revision: "A" }), makeRow({ title: "Reunião", revision: "A" })]).uniqueCount).toBe(2);
  });

  it("groups only identical normalized uncoded titles with different explicit revisions in one project", () => {
    const rows = [makeRow({ title: "Levantamento de Campo REV. 0" }), makeRow({ title: " levantamento de campo REV. A " }), makeRow({ title: "Levantamento de Campo Norte REV. B" }), makeRow({ title: "Levantamento de Campo REV. B", inferredProjectCode: "OTHER" })];
    expect(groupImportRowsByRevision(rows, "22.140").uniqueCount).toBe(3);
    expect(groupImportRowsByRevision(rows, "22.140").groupedRevisionsCount).toBe(1);
  });

  it("classifies reimported rows into new, update, or unchanged idempotently", () => {
    const existing = [
      {
        id: "t1",
        projectCode: "PRJ-1",
        sandechCode: "DE-PRJ-0001_A",
        title: "Arranjo Geral",
        revision: "A",
        status: "Elaboração",
        priority: "Média" as const,
        dueDate: "2026-12-10",
        assignees: ["p1"],
        gedeUrl: "https://ged/doc1",
        folderPath: "\\\\srv\\doc1",
        notes: "Nota inicial",
        checklist: [{ id: "c1", text: "Check 1", done: false }],
      },
    ];

    const identical = makeRow({
      inferredProjectCode: "PRJ-1",
      sandechCode: "DE-PRJ-0001_A",
      title: "Arranjo Geral",
      revision: "A",
      status: "Elaboração",
      priority: "Média",
      dueDate: "2026-12-10",
      gedeUrl: "https://ged/doc1",
      folderPath: "\\\\srv\\doc1",
      notes: "Nota inicial",
      checklist: [{ id: "c99", text: "Check 1", done: false }],
    });
    expect(classifyImportedRow(identical, existing, "PRJ-1", ["p1"]).status).toBe("unchanged");

    const modified = { ...identical, status: "Verificação" };
    expect(classifyImportedRow(modified, existing, "PRJ-1", ["p1"]).status).toBe("update");

    const brandNew = makeRow({
      inferredProjectCode: "PRJ-1",
      sandechCode: "DE-PRJ-0002_0",
      title: "Outro Desenho",
    });
    expect(classifyImportedRow(brandNew, existing, "PRJ-1", ["p1"]).status).toBe("new");
  });
});
