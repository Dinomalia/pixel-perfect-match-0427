import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { assignEmissionWeek, getEmissionWeek, getEmissionWeekFromDateKey, parseEmissionDate, parseEmissionsWorkbook } from "@/lib/emissionsParser";

describe("emissionsParser", () => {
  it("defaults to the current Monday–Friday week and allows another week to be selected", () => {
    expect(getEmissionWeek(new Date("2026-12-02T12:00:00"))).toEqual({
      weekNumber: 49,
      startDate: "2026-11-30",
      endDate: "2026-12-04",
    });
    expect(getEmissionWeekFromDateKey("2026-12-09")).toEqual({
      weekNumber: 50,
      startDate: "2026-12-07",
      endDate: "2026-12-11",
    });
  });

  it("keeps an identified document even when its week and both dates are blank", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Nº SANDECH", "Título", "Data Previsão", "Data Emissão", "Nº Semana"],
      ["MD-SEM-PERIODO_A", "Documento ainda sem período", "", "", ""],
    ]), "Emissões");
    const result = parseEmissionsWorkbook(wb);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      sandech_code: "MD-SEM-PERIODO_A",
      forecast_date: "",
      emission_date: null,
      week_number: getEmissionWeek().weekNumber,
    });
  });
  it("keeps all four weekly documents, including the GED emission without a forecast", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Nº SANDECH", "Título", "Data Previsão", "Data Emissão", "Nº Semana", "Situação"],
      ["FE-BRK-22.140-349-0009_A", "TROCADOR DE CALOR EA-288 - FOLHA DE DADOS", "", "02/12/2026", 48, "Emitidos Fora Previsto"],
      ["RL-BRK-22.140-549-0013_A", "RELATÓRIO DE LEVANTAMENTO DE CAMPO - CALDEIRARIA", "04/12/2026", "30/11/2026", 48, "Emitidos no Prazo"],
      ["MD-BRK-22.140-549-0013_A", "MEMORIAL DESCRITIVO - DEMOLIÇÃO FILTRO FD-1007 (A-1000)", "03/12/2026", "", 48, "Não Emitido"],
      ["MD-BRK-22.140-549-0021_0", "MEMORIAL DESCRITIVO DE PROJETO", "03/12/2026", "", 48, "Não Emitido"],
    ]), "Emissões");
    const result = parseEmissionsWorkbook(wb);
    expect(result.items).toHaveLength(4);
    expect(result.weeks).toEqual([48]);
    expect(assignEmissionWeek(result.items, 49).map((item) => item.week_number)).toEqual([49, 49, 49, 49]);
    expect(result.items[0]).toMatchObject({
      sandech_code: "FE-BRK-22.140-349-0009_A",
      forecast_date: "",
      emission_date: "2026-12-02",
      emission_status: "Emitidos Fora Previsto",
      week_number: 48,
    });
  });

  it("keeps a pending document with an explicit week even without either date", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Nº SANDECH", "Título", "Data Previsão", "Nº Semana"],
      ["MD-001_A", "Memorial", "", 48],
    ]), "Emissões");
    expect(parseEmissionsWorkbook(wb).items[0]).toMatchObject({
      forecast_date: "", emission_date: null, week_number: 48,
    });
  });

  it("uses the emission date for the week only when forecast and week are absent", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Nº SANDECH", "Título", "Data Previsão", "Data Emissão"],
      ["FE-001_A", "Folha", "", "02/12/2026"],
      ["FE-002_A", "Sem período", "", ""],
    ]), "Emissões");
    const result = parseEmissionsWorkbook(wb);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ forecast_date: "", week_number: 49 });
    expect(result.items[1]).toMatchObject({
      sandech_code: "FE-002_A",
      week_number: getEmissionWeek().weekNumber,
    });
  });

  it("keeps a listed document whose SANDECH number is still blank", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Nº SANDECH", "Título", "Data Previsão", "Nº Semana"],
      ["MD-001_A", "Memorial", "03/12/2026", 48],
      ["", "Lista de materiais sem número", "04/12/2026", 48],
      ["", "", "", ""],
    ]), "Emissões");
    const result = parseEmissionsWorkbook(wb);
    expect(result.items).toHaveLength(2);
    expect(result.items[1]).toMatchObject({ sandech_code: "Lista de materiais sem número", title: "Lista de materiais sem número" });
  });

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
