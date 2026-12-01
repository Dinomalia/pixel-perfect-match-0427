import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseEmissionDate, parseEmissionsWorkbook } from "@/lib/emissionsParser";

describe("emissionsParser", () => {
  it("parses DD/MM/YYYY and Excel serial dates without -1 day timezone shift", () => {
    expect(parseEmissionDate("01/12/2026")).toBe("2026-12-01");
    expect(parseEmissionDate("5/3/2026")).toBe("2026-03-05");
    expect(parseEmissionDate("2026-11-28")).toBe("2026-11-28");
    // Excel serial 46000 = 2025-12-09
    const serial = 46000;
    const parsed = XLSX.SSF.parse_date_code(serial);
    const expected = `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    expect(parseEmissionDate(serial)).toBe(expected);
  });

  it("ignores 'Leia antes' sheet, reads 'Emissões' sheet, and maps all 13 columns", () => {
    const wb = XLSX.utils.book_new();
    const readmeSheet = XLSX.utils.aoa_to_sheet([["Instruções de uso do relatório GED"]]);
    XLSX.utils.book_append_sheet(wb, readmeSheet, "Leia antes");

    const dataSheet = XLSX.utils.aoa_to_sheet([
      [
        "Projeto",
        "Coordenador",
        "Nº SANDECH",
        "GRD de Envio",
        "Título",
        "Disciplina",
        "Situação GED",
        "Situação",
        "Data Previsão",
        "Data Emissão",
        "Δ Dias (Emis−Prev)",
        "Nº Semana",
        "Link GED",
      ],
      [
        "BRK-22.140",
        "Maria Silva",
        "MD-BRK-22.140-549-0013_A",
        "GRD-001",
        "Memorial Descritivo",
        "MD",
        "Emitido",
        "Emitidos no Prazo",
        "01/12/2026",
        "30/11/2026",
        -1,
        49,
        "https://ged.example.com/doc/13",
      ],
      [
        "BRK-22.140",
        "João Souza",
        "FD-BRK-22.140-549-0014_0",
        "",
        "Folha de Dados Bomba",
        "FD",
        "Em Elaboração",
        "Não Emitido",
        "02/12/2026",
        "",
        "",
        49,
        "",
      ],
    ]);
    XLSX.utils.book_append_sheet(wb, dataSheet, "Emissões");

    const res = parseEmissionsWorkbook(wb);
    expect(res.sheetName).toBe("Emissões");
    expect(res.weeks).toEqual([49]);
    expect(res.items).toHaveLength(2);

    expect(res.items[0]).toEqual({
      project_name: "BRK-22.140",
      coordinator: "Maria Silva",
      sandech_code: "MD-BRK-22.140-549-0013_A",
      grd_code: "GRD-001",
      title: "Memorial Descritivo",
      discipline: "MD",
      ged_status: "Emitido",
      emission_status: "Emitidos no Prazo",
      forecast_date: "2026-12-01",
      emission_date: "2026-11-30",
      delta_days: -1,
      week_number: 49,
      ged_link: "https://ged.example.com/doc/13",
    });

    expect(res.items[1]?.emission_date).toBeNull();
    expect(res.items[1]?.delta_days).toBeNull();
    expect(res.items[1]?.grd_code).toBeNull();
  });
});
