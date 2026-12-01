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

  it.each(["1/1", "9/9"])("marks all imported items complete only for %s", (count) => {
    expect(readImportedDocumentFields(["Checklist", "Itens concluídos da lista de verificação"], ["Tags;Desenho", count]).checklist.map((item) => item.done)).toEqual([true, true]);
  });

  it.each(["8/9", "0/0", "0/1", "", "9/8", "1/1 extra"])("keeps every item pending for %s", (count) => {
    expect(readImportedDocumentFields(["Checklist", "Itens concluídos da lista de verificação"], ["Tags;Desenho", count]).checklist.map((item) => item.done)).toEqual([false, false]);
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
    const stored = JSON.parse(localStorage.getItem("planner-bi-v2") ?? "{}") as { tasks?: Task[] };
    expect(stored.tasks?.find((task) => task.id === "t2")?.checklist).toEqual(fields.checklist);
  });
});