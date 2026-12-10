import { randomUUID } from "node:crypto";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readImportedDocumentFields } from "@/lib/importChecklist";
import { TasksProvider, useTasks, type Task } from "@/lib/tasks";
import { saveCloudState } from "@/lib/cloudStorage";

vi.mock("@/lib/cloudStorage", () => ({
  loadCloudState: vi.fn(async () => ({ data: null, error: null })),
  saveCloudState: vi.fn(async () => ({ error: null })),
}));
vi.stubGlobal("crypto", { randomUUID });
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

describe("Imported descriptions and checklists", () => {
  it.each(["Observações", "Observacoes", "Descrição", "Descricao", "Notas", "Notes"])("reads %s regardless of case and keeps the full description", (header) => {
    const notes = "Cliente: PRIO\nDescrição completa\nZ:\\Projetos";
    expect(readImportedDocumentFields([header.toUpperCase()], [notes]).notes).toBe(notes);
  });

  it.each(["Itens da lista de verificação", "Checklist", "Lista de verificação", "Checklist Items"])("reads %s as structured items and ignores empty segments", (header) => {
    const { checklist } = readImportedDocumentFields([header.toUpperCase()], [" Conferir tags ; ; Revisar desenho; "]);
    expect(checklist.map(({ text, done }) => ({ text, done }))).toEqual([
      { text: "Conferir tags", done: false }, { text: "Revisar desenho", done: false },
    ]);
    expect(new Set(checklist.map((item) => item.id)).size).toBe(2);
    for (const item of checklist) expect(item.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("moves an embedded Planner checklist out of the description without duplicating the dedicated item", () => {
    const notes = "Link da pasta do arquivo (caso tenha): | Solicitações e premissas de projeto. | ORIGEM ET Compressor, referência. | Checklist (0/1): Atender Comentários PRIO 11/2026";
    const fields = readImportedDocumentFields(
      ["Observações", "Itens da lista de verificação", "Itens concluídos da lista de verificação"],
      [notes, "Atender Comentários PRIO 11/2026", "0/1"],
    );
    expect(fields.notes).toBe("Link da pasta do arquivo (caso tenha): | Solicitações e premissas de projeto. | ORIGEM ET Compressor, referência.");
    expect(fields.checklist.map(({ text, done }) => ({ text, done }))).toEqual([
      { text: "Atender Comentários PRIO 11/2026", done: false },
    ]);
  });

  it("reads an embedded checklist when the dedicated spreadsheet column is empty", () => {
    const fields = readImportedDocumentFields(
      ["Descrição", "Itens da lista de verificação"],
      ["Premissas do projeto | Checklist (1/1): Conferir tags; Revisar desenho", ""],
    );
    expect(fields.notes).toBe("Premissas do projeto");
    expect(fields.checklist.map(({ text, done }) => ({ text, done }))).toEqual([
      { text: "Conferir tags", done: true },
      { text: "Revisar desenho", done: true },
    ]);
  });

  it("allows a cleaned empty description to replace a stale imported description", () => {
    expect(readImportedDocumentFields(["Observações"], ["Checklist (0/1): Atender comentários"]).notes).toBe("");
  });

  it("preserves repeated entries in the dedicated checklist column", () => {
    expect(readImportedDocumentFields(["Itens da lista de verificação"], ["Conferir tags;Conferir tags"]).checklist.map((item) => item.text)).toEqual(["Conferir tags", "Conferir tags"]);
  });

  it.each(["1/1", "9/9"])("marks all imported items complete only for %s", (count) => {
    expect(readImportedDocumentFields(["Checklist", "Itens concluídos da lista de verificação"], ["Tags;Desenho", count]).checklist.map((item) => item.done)).toEqual([true, true]);
  });

  it.each(["8/9", "0/0", "0/1", "", "9/8", "1/1 extra"])("keeps every item pending for %s", (count) => {
    expect(readImportedDocumentFields(["Checklist", "Itens concluídos da lista de verificação"], ["Tags;Desenho", count]).checklist.map((item) => item.done)).toEqual([false, false]);
  });

  it("updates the same card on reimport instead of creating a duplicate", async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(saveCloudState).toHaveBeenCalled());
    const original = result.current.tasks.find((task) => task.id === "t1");
    if (!original) throw new Error("Missing task fixture");
    const first: Task = {
      ...original,
      id: "imported-card",
      plannerTaskId: undefined,
      title: "Documento antes da revisão",
      sandechCode: "SND-IMPORT-001_0",
      notes: "Descrição antiga",
      checklist: [],
      history: undefined,
    };
    const reimported: Task = {
      ...first,
      id: "new-id-that-must-not-be-created",
      title: "Documento depois da revisão",
      sandechCode: "SND-IMPORT-001_A",
      notes: "Descrição atualizada",
      checklist: [{ id: randomUUID(), text: "Atender Comentários PRIO 11/2026", done: false }],
    };
    act(() => result.current.upsertManyTasks([first]));
    act(() => result.current.upsertManyTasks([reimported]));
    const matches = result.current.tasks.filter((task) => task.sandechCode?.startsWith("SND-IMPORT-001"));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.id).toBe("imported-card");
    expect(matches[0]?.notes).toBe("Descrição atualizada");
    expect(matches[0]?.checklist?.map((item) => item.text)).toEqual(["Atender Comentários PRIO 11/2026"]);
  });

  it("sends imported notes/checklist in the cloud payload and preserves historical versions in a batch", async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(saveCloudState).toHaveBeenCalled());
    const original = result.current.tasks.find((task) => task.id === "t2");
    if (!original) throw new Error("Missing revision fixture");
    const fields = readImportedDocumentFields(["Observacoes", "Checklist", "Itens concluídos da lista de verificação"], ["Importação completa", "Tags;Desenho", "1/1"]);
    const incoming: Task = { ...original, ...fields, notes: fields.notes ?? "", showChecklistOnCard: true };
    act(() => result.current.upsertManyTasks([incoming]));
    await waitFor(() => {
      const payload = vi.mocked(saveCloudState).mock.calls.at(-1)?.[0];
      const saved = (payload?.tasks as Task[] | undefined)?.find((task) => task.id === "t2");
      expect(saved?.notes).toBe("Importação completa");
      expect(saved?.checklist).toEqual(fields.checklist);
      expect(saved?.history).toEqual(original.history);
    });
    expect(localStorage.getItem("planner-bi-v2")).toBeNull();
  });

  it("keeps similar coded documents and uncoded repeated titles separate during batch saves", async () => {
    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(saveCloudState).toHaveBeenCalled());
    const original = result.current.tasks.find((task) => task.id === "t1");
    if (!original) throw new Error("Missing task fixture");
    const common = { ...original, title: "Mesmo título", history: undefined, plannerTaskId: undefined, clientCode: undefined, revision: "0" };
    const items: Task[] = [
      { ...common, id: "strict-12", sandechCode: "DE-BRK-22.140-542-0012_0" },
      { ...common, id: "strict-14", sandechCode: "DE-BRK-22.140-542-0014_A", revision: "A" },
      { ...common, id: "strict-md", sandechCode: "MD-BRK-22.140-542-0012_0" },
      { ...common, id: "strict-plain-1", title: "Reunião independente", sandechCode: undefined },
      { ...common, id: "strict-plain-2", title: "Reunião independente", sandechCode: undefined },
    ];
    act(() => result.current.upsertManyTasks(items));
    expect(result.current.tasks.filter((task) => task.id.startsWith("strict-"))).toHaveLength(5);
    act(() => result.current.upsertManyTasks([{ ...items[0], ...common, id: "ignored-new-id", sandechCode: "DE-BRK-22.140-542-0012_B", revision: "B" }]));
    expect(result.current.tasks.filter((task) => task.id.startsWith("strict-"))).toHaveLength(5);
    expect(result.current.tasks.find((task) => task.id === "strict-12")?.revision).toBe("B");
    expect(result.current.tasks.find((task) => task.id === "strict-12")?.history?.map((h) => h.rev)).toEqual(["0"]);
    act(() => result.current.upsertManyTasks([{ ...common, id: "ignored-older-id", sandechCode: "DE-BRK-22.140-542-0012_A", revision: "A", notes: "Older import" }]));
    expect(result.current.tasks.find((task) => task.id === "strict-12")?.revision).toBe("B");
    expect(result.current.tasks.find((task) => task.id === "strict-12")?.history?.find((h) => h.rev === "A")?.note).toBe("Older import");
  });

});