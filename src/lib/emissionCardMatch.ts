import { extractRevisionFromText } from "./importRevisions";

/** Card fields that may carry a SANDECH document code. */
export interface MatchableCard {
  id: string;
  title: string;
  sandechCode?: string | undefined;
  clientCode?: string | undefined;
  folderPath?: string | undefined;
  deletedAt?: string | undefined;
  history?: Array<{ title?: string | undefined; sandechCode?: string | undefined }> | undefined;
}

const FILE_EXTENSION = /\.(docx?|xlsx?|xlsm|dwg|dxf|pdf|zip|rvt|nwd|pptx?)$/i;

function cleanToken(token: string): string {
  return token.trim().replace(FILE_EXTENSION, "").replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9_]+$/g, "").toUpperCase();
}

function isDocumentCode(token: string): boolean {
  return /^[A-Z]{1,5}-[A-Z0-9._-]+$/.test(token) && (token.match(/-/g)?.length ?? 0) >= 3 && /\d/.test(token);
}

/** Finds every SANDECH-style document code (e.g. MD-BRK-22.140-549-0021_0) inside free text. */
export function extractDocumentCodes(text: string | undefined): string[] {
  if (!text) return [];
  const codes: string[] = [];
  for (const raw of text.split(/[\s\\/|,;()[\]]+/)) {
    const token = cleanToken(raw);
    if (token && isDocumentCode(token) && !codes.includes(token)) codes.push(token);
  }
  return codes;
}

export function documentCodeBase(code: string): string {
  return extractRevisionFromText(cleanToken(code)).base.toUpperCase();
}

export interface EmissionCardIndex<T extends MatchableCard> {
  exact: Map<string, T>;
  base: Map<string, T>;
}

/**
 * Indexes cards by document code. Explicit code fields win over codes found in the
 * title, which win over the folder name, so a card is never claimed by a passing mention.
 */
export function buildEmissionCardIndex<T extends MatchableCard>(cards: T[]): EmissionCardIndex<T> {
  const exact = new Map<string, T>();
  const base = new Map<string, T>();
  const active = cards.filter((c) => !c.deletedAt);
  const tiers: Array<(c: T) => string[]> = [
    (c) => [c.sandechCode, c.clientCode].flatMap((v) => extractDocumentCodes(v)),
    (c) => extractDocumentCodes(c.title),
    (c) => (c.history ?? []).flatMap((h) => [...extractDocumentCodes(h.sandechCode), ...extractDocumentCodes(h.title)]),
    (c) => extractDocumentCodes(c.folderPath?.split(/[\\/]/).filter(Boolean).pop()),
  ];
  for (const codesOf of tiers) {
    for (const card of active) {
      for (const code of codesOf(card)) {
        if (!exact.has(code)) exact.set(code, card);
        const b = documentCodeBase(code);
        if (b && !base.has(b)) base.set(b, card);
      }
    }
  }
  return { exact, base };
}

/** Same revision first, then the same document in another revision. */
export function findCardForEmission<T extends MatchableCard>(index: EmissionCardIndex<T>, sandechCode: string): T | undefined {
  const code = cleanToken(sandechCode);
  if (!code) return undefined;
  return index.exact.get(code) ?? index.base.get(documentCodeBase(code));
}
