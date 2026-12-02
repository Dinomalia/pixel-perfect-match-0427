export function parseImportedProject(value: string): { projectCode?: string | undefined; projectName?: string | undefined } {
  const clean = value.trim();
  if (!clean) return {};
  const match = clean.match(/^(.+?)\s+(?:—|·|-)\s+(.+)$/);
  const projectCode = (match?.[1] ?? clean).trim().toUpperCase();
  const projectName = (match?.[2] ?? clean).trim();
  return {
    projectCode: projectCode || undefined,
    projectName: projectName || undefined,
  };
}
