import type { ChecklistItem } from "./tasks";

export function normalizeImportHeader(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function readImportedDocumentFields(headers: string[], cells: string[]): { notes: string | undefined; checklist: ChecklistItem[] } {
  const get = (...aliases: string[]) => {
    for (const alias of aliases) {
      const index = headers.findIndex((header) => normalizeImportHeader(header) === normalizeImportHeader(alias));
      const value = index >= 0 ? cells[index]?.trim() : undefined;
      if (value) return value;
    }
    return "";
  };
  const notes = get("Observações", "Descrição", "Notas", "Notes", "Description") || undefined;
  const raw = get("Itens da lista de verificação", "Checklist", "Lista de verificação", "Checklist Items");
  const count = get("Itens concluídos da lista de verificação", "Completed Checklist Items").match(/^(\d+)\s*\/\s*(\d+)$/);
  const done = Boolean(count && Number(count[1]) > 0 && Number(count[1]) === Number(count[2]));
  const checklist = raw.split(";").map((text) => text.trim()).filter(Boolean)
    .map((text) => ({ id: crypto.randomUUID(), text, done }));
  return { notes, checklist };
}