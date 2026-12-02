import { describe, expect, it } from "vitest";
import { parseImportedProject } from "@/lib/importProject";

describe("Imported project mapping", () => {
  it("preserves hyphens and numeric segments in the project code", () => {
    expect(parseImportedProject("PR-BRK-22.140-100-0396-7000076695 — PR-BRK-22.140-100-0396-7000076695")).toEqual({
      projectCode: "PR-BRK-22.140-100-0396-7000076695",
      projectName: "PR-BRK-22.140-100-0396-7000076695",
    });
  });

  it("separates the project name at the first spaced delimiter", () => {
    expect(parseImportedProject("PRJ-1420 — Adequação de Compressores")).toEqual({
      projectCode: "PRJ-1420",
      projectName: "Adequação de Compressores",
    });
    expect(parseImportedProject("PRJ-1420 - Adequação de Compressores")).toEqual({
      projectCode: "PRJ-1420",
      projectName: "Adequação de Compressores",
    });
  });
});
