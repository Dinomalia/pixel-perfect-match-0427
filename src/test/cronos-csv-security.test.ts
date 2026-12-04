import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const app: { UI: object; CONFIG: object; Engine: object; Tabela?: { escapeCSVCell: (value: unknown) => string } } = { UI: {}, CONFIG: {}, Engine: {} };
runInNewContext(readFileSync("public/cronos/js/table.js", "utf8"), { window: { APP: app } });
function cell(value: unknown): string {
  if (!app.Tabela) throw new Error("CRONOS table not initialized");
  return app.Tabela.escapeCSVCell(value);
}

describe("CRONOS CSV formula neutralization", () => {
  it.each(["=1+1", "+SUM(A1:A2)", "-1+1", "@SUM(A1:A2)", " \t=1+1", "\r\n@SUM(A1:A2)", "\u0000=1+1"])("exports %j as inert text", (value) => {
    expect(cell(value)).toBe(`"'${value}"`);
  });
  it("quotes separators, newlines and embedded quotes without changing ordinary project values", () => {
    expect(cell('PRIO; "Projeto"\nDocumento')).toBe('"PRIO; ""Projeto""\nDocumento"');
    expect(cell("PRJ-1420-DE-001")).toBe('"PRJ-1420-DE-001"');
    expect(cell(12)).toBe('"12"');
    expect(cell(null)).toBe('""');
  });
  it("neutralizes external-link formulas while preserving CSV quoting", () => {
    expect(cell('=HYPERLINK("https://example.com","click")')).toBe('"\'=HYPERLINK(""https://example.com"",""click"")"');
  });
});