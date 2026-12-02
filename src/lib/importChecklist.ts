import type { ChecklistItem } from "./tasks";

export function normalizeImportHeader(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

const EMBEDDED_CHECKLIST_REGEX = /(?:^|\s*\|\s*)checklist\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\)\s*:\s*([^|]*)/gi;

export function readImportedDocumentFields(headers: string[], cells: string[]): { notes: string | undefined; checklist: ChecklistItem[] } {
  const get = (...aliases: string[]) => {
    for (const alias of aliases) {
      const index = headers.findIndex((header) => normalizeImportHeader(header) === normalizeImportHeader(alias));
      const value = index >= 0 ? cells[index]?.trim() : undefined;
      if (value) return value;
    }
    return "";
  };

  const rawNotes = get("Observações", "Descrição", "Notas", "Notes", "Description");
  const embeddedItems: string[] = [];
  let embeddedCount = "";
  const cleanedNotes = rawNotes.replace(EMBEDDED_CHECKLIST_REGEX, (_match, completed: string, total: string, items: string) => {
    embeddedCount = `${completed}/${total}`;
    if (items.trim()) embeddedItems.push(items.trim());
    return "";
  }).trim();

  const raw = get("Itens da lista de verificação", "Checklist", "Lista de verificação", "Checklist Items");
  const count = (get("Itens concluídos da lista de verificação", "Completed Checklist Items") || embeddedCount).match(/^(\d+)\s*\/\s*(\d+)$/);
  const done = Boolean(count && Number(count[1]) > 0 && Number(count[1]) === Number(count[2]));
  const texts = raw.split(";").map((text) => text.trim()).filter(Boolean);
  const seen = new Set(texts.map(normalizeImportHeader));
  for (const text of embeddedItems.join(";").split(";").map((item) => item.trim()).filter(Boolean)) {
    const key = normalizeImportHeader(text);
    if (seen.has(key)) continue;
    seen.add(key);
    texts.push(text);
  }
  const checklist = texts
    .map((text) => ({ id: crypto.randomUUID(), text, done }));

  return { notes: rawNotes ? cleanedNotes : undefined, checklist };
}
