import { describe, expect, it } from "vitest";
import {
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
    expect(extractRevisionFromText("Especificação Técnica (Rev.0)")).toEqual({ base: "Especificação Técnica", rev: "0" });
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
    expect(groupedDoc!.latestRevision).toBe("B");
    expect(groupedDoc!.latest.status).toBe("Em Aprovação");
    expect(groupedDoc!.olderRevisions.map((o) => o.rev)).toEqual(["0", "A"]);
    expect(groupedDoc!.olderRevisions[0]!.row.gedeUrl).toBe("https://ged/rev0");
    expect(groupedDoc!.olderRevisions[1]!.row.folderPath).toBe("\\\\srv\\revA");
  });

  it("recognizes the same document by Planner ID or revision-independent SANDECH code", () => {
    const existing = {
      plannerTaskId: "planner-123",
      projectCode: "PRJ-1420",
      sandechCode: "SND-1420-MD-001_0",
      title: "Título antigo",
    };
    expect(isSameImportedDocument(makeRow({ plannerTaskId: "planner-123", title: "Outro título" }), existing)).toBe(true);
    expect(isSameImportedDocument(makeRow({ sandechCode: "SND-1420-MD-001_A", title: "Título atualizado" }), existing)).toBe(true);
    expect(isSameImportedDocument(makeRow({ sandechCode: "SND-1420-MD-999_A", title: "Título atualizado" }), existing)).toBe(false);
  });

  it("matches exported rows without document-code columns to the existing project and title", () => {
    const existing = { projectCode: "PRJ-1420", sandechCode: "SND-1420-MD-001", title: "Memorial Descritivo" };
    expect(isSameImportedDocument(makeRow({ inferredProjectCode: "PRJ-1420" }), existing)).toBe(true);
    expect(isSameImportedDocument(makeRow({ inferredProjectCode: "PRJ-1502" }), existing)).toBe(false);
  });
});
