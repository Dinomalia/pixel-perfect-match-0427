import { describe, expect, it } from "vitest";
import { buildEmissionCardIndex, extractDocumentCodes, findCardForEmission, type MatchableCard } from "@/lib/emissionCardMatch";

const cards: MatchableCard[] = [
  { id: "md21", title: "MD-BRK-22.140-549-0021_0 - MEMORIAL DESCRITO DE PROJETO" },
  { id: "md09", title: "MD-BRK-22.140-349-0009_0 - Estaticos" },
  { id: "de13", title: "DE-BRK-22.140-549-0013_A - ARRANJO GERAL" },
  { id: "lm0", title: "LM-BRK-22.140-549-0005_0 - LISTA DE MATERIAIS" },
  { id: "lmA", title: "LM-BRK-22.140-549-0005_A - LISTA DE MATERIAIS" },
  {
    id: "folder",
    title: "Folha de dados do trocador",
    folderPath: "Z:\\2-Projetos\\BRASKEM\\PR-BRK-22.140-100-0245-2501283 Mitig CB903\\Mecânica\\FD-BRK-22.140-349-0077_0",
  },
  { id: "gone", title: "RL-BRK-22.140-549-0099_0 - Removido", deletedAt: "2026-12-01" },
];
const index = buildEmissionCardIndex(cards);

describe("weekly emission card recognition", () => {
  it("recognizes a card whose document code is only in the title", () => {
    expect(findCardForEmission(index, "MD-BRK-22.140-549-0021_0")?.id).toBe("md21");
  });

  it("recognizes the same document in a newer revision", () => {
    expect(findCardForEmission(index, "MD-BRK-22.140-549-0021_A")?.id).toBe("md21");
  });

  it("prefers the card with the exact revision when several revisions exist", () => {
    expect(findCardForEmission(index, "LM-BRK-22.140-549-0005_A")?.id).toBe("lmA");
    expect(findCardForEmission(index, "LM-BRK-22.140-549-0005_0")?.id).toBe("lm0");
  });

  it("never matches a different document type with the same number", () => {
    expect(findCardForEmission(index, "FE-BRK-22.140-349-0009_A")).toBeUndefined();
    expect(findCardForEmission(index, "MD-BRK-22.140-549-0013_A")).toBeUndefined();
  });

  it("recognizes a card by the document folder name and ignores deleted cards", () => {
    expect(findCardForEmission(index, "FD-BRK-22.140-349-0077_0")?.id).toBe("folder");
    expect(findCardForEmission(index, "RL-BRK-22.140-549-0099_0")).toBeUndefined();
  });

  it("does not treat a project code as a document code of the same project", () => {
    expect(extractDocumentCodes("MD-BRK-22.140-549-0021_0.docx")).toEqual(["MD-BRK-22.140-549-0021_0"]);
    expect(findCardForEmission(index, "PR-BRK-22.140-100-0245")).toBeUndefined();
  });
});
