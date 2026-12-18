import { describe, expect, it } from "vitest";
import { isQualityRework, type Task, type TimeLog } from "@/lib/tasks";
import { isSoleSelfUnassign } from "@/components/planner/Shared";
import {
  buildWeeklyTimeSummary,
  CORPORATIVO_TASK_ID,
  LIVRE_TASK_ID,
  parseDecimalHours,
} from "@/lib/timeSummary";

const WEEK_DAYS = [
  "2026-12-07",
  "2026-12-08",
  "2026-12-09",
  "2026-12-10",
  "2026-12-11",
  "2026-12-12",
  "2026-12-13",
];

function makeTask(partial: Partial<Task> & { id: string; title: string }): Task {
  return {
    projectCode: "PRJ-1",
    docType: "MD",
    gedeUrl: "",
    assignees: ["p1"],
    dueDate: "2026-12-20",
    status: "Elaboração",
    priority: "Média",
    notes: "",
    ...partial,
  };
}

describe("Resumo da Semana grouping & arbitrary time logs", () => {
  it("consolidates identical documents across days, merges generic vs specific projects, and keeps distinct codes separate", () => {
    const logs: TimeLog[] = [
      // Exemplo 1: BANCO DE DADOS / SANDECH-MECÂNICA (Quarta 1h + Sexta 6h = 7h em 1 linha)
      {
        id: "l1",
        taskId: CORPORATIVO_TASK_ID,
        personId: "p1",
        workDate: "2026-12-11",
        hours: 6,
        customTitle: "BANCO DE DADOS",
        entryType: "Corporativo",
        projectLabel: "SANDECH-MECÂNICA",
      },
      {
        id: "l2",
        taskId: LIVRE_TASK_ID,
        personId: "p1",
        workDate: "2026-12-09",
        hours: 1,
        customTitle: "Banco de Dados",
        entryType: "Corporativo",
        projectLabel: "SANDECH-MECÂNICA",
      },
      // Exemplo 2: Data book - GA-203G com GM (Seg 2.5h, Ter 2h) + GM-76695 ATUAL DOC SGE (Qua 2h) = 6.5h em 1 linha
      {
        id: "l3",
        taskId: LIVRE_TASK_ID,
        personId: "p1",
        workDate: "2026-12-07",
        hours: 2.5,
        customTitle: "Data book - GA-203G",
        entryType: "Coordenação",
        projectLabel: "GM",
      },
      {
        id: "l4",
        taskId: LIVRE_TASK_ID,
        personId: "p1",
        workDate: "2026-12-08",
        hours: 2,
        customTitle: "Data book - GA-203G",
        entryType: "Coordenação",
        projectLabel: "GM",
      },
      {
        id: "l5",
        taskId: LIVRE_TASK_ID,
        personId: "p1",
        workDate: "2026-12-09",
        hours: 2,
        customTitle: "Data book - GA-203G",
        entryType: "Coordenação",
        projectLabel: "GM-76695 ATUAL DOC SGE",
      },
      // Exemplo 3: Código diferente deve continuar em linha separada (2h)
      {
        id: "l6",
        taskId: LIVRE_TASK_ID,
        personId: "p1",
        workDate: "2026-12-10",
        hours: 2,
        customTitle: "Data Book GA-203E e GA-203F",
        entryType: "Coordenação",
        projectLabel: "GM",
      },
    ];

    const summary = buildWeeklyTimeSummary(logs, [], WEEK_DAYS);
    expect(summary.rows).toHaveLength(3);
    expect(summary.grandTotal).toBe(15.5);

    const banco = summary.rows[0]!;
    expect(banco.docName.toUpperCase()).toBe("BANCO DE DADOS");
    expect(banco.byDay["2026-12-09"]).toBe(1);
    expect(banco.byDay["2026-12-11"]).toBe(6);
    expect(banco.total).toBe(7);

    const ga203g = summary.rows[1]!;
    expect(ga203g.docName).toBe("Data book - GA-203G");
    expect(ga203g.projectLabel).toBe("GM-76695 ATUAL DOC SGE");
    expect(ga203g.byDay["2026-12-07"]).toBe(2.5);
    expect(ga203g.byDay["2026-12-08"]).toBe(2);
    expect(ga203g.byDay["2026-12-09"]).toBe(2);
    expect(ga203g.total).toBe(6.5);

    const ga203ef = summary.rows[2]!;
    expect(ga203ef.docName).toBe("Data Book GA-203E e GA-203F");
    expect(ga203ef.total).toBe(2);
  });

  it("groups Kanban card logs strictly by taskId even across timer and manual entries", () => {
    const task = makeTask({ id: "t-42", title: "Memorial de Cálculo", projectCode: "BRK-100" });
    const logs: TimeLog[] = [
      { id: "a", taskId: "t-42", personId: "p1", workDate: "2026-12-07", hours: 1.5, notes: "Manual" },
      { id: "b", taskId: "t-42", personId: "p1", workDate: "2026-12-08", hours: 2.25, notes: "Cronômetro" },
      { id: "c", taskId: "t-42", personId: "p1", workDate: "2026-12-08", hours: 0.75, notes: "Ajuste" },
    ];

    const summary = buildWeeklyTimeSummary(logs, [task], WEEK_DAYS);
    expect(summary.rows).toHaveLength(1);
    expect(summary.rows[0]!.byDay["2026-12-07"]).toBe(1.5);
    expect(summary.rows[0]!.byDay["2026-12-08"]).toBe(3);
    expect(summary.rows[0]!.logsByDay["2026-12-08"]).toHaveLength(2);
    expect(summary.rows[0]!.total).toBe(4.5);
  });

  it("parses comma and dot decimal hours", () => {
    expect(parseDecimalHours("1,5")).toBe(1.5);
    expect(parseDecimalHours("2.25")).toBe(2.25);
    expect(Number.isNaN(parseDecimalHours(""))).toBe(true);
  });
});

describe("Sole-assignee unassign rule & Quality Rework separation", () => {
  it("triggers confirmation only when active user removes self as sole assignee leaving empty", () => {
    expect(isSoleSelfUnassign(["p1"], [], "p1")).toBe(true);
    // Replacing self directly with p2 does not move to Desalocados
    expect(isSoleSelfUnassign(["p1"], ["p2"], "p1")).toBe(false);
    // Adding co-assignee does not trigger
    expect(isSoleSelfUnassign(["p1"], ["p1", "p2"], "p1")).toBe(false);
    // Removing another collaborator when you are not sole self
    expect(isSoleSelfUnassign(["p2"], [], "p1")).toBe(false);
  });

  it("counts Retrabalho Qualidade exclusively when qualityRework > 0 and ignores generic Retrabalho tag/status", () => {
    const genericTagTask = makeTask({ id: "t1", title: "Generic Tag", subtags: ["Retrabalho"] });
    const genericStatusTask = makeTask({ id: "t2", title: "Generic Status", status: "Retrabalho" });
    const qualityTask = makeTask({ id: "t3", title: "Quality Rework", qualityRework: 1 });

    expect(isQualityRework(genericTagTask)).toBe(false);
    expect(isQualityRework(genericStatusTask)).toBe(false);
    expect(isQualityRework(qualityTask)).toBe(true);
  });
});
