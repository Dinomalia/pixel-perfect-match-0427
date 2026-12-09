import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { CheckCircle2, FileSpreadsheet, Loader2, RefreshCw, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { assignEmissionWeek, getEmissionWeek, getEmissionWeekFromDateKey, parseEmissionsWorkbook, type ParsedEmissionsResult } from "@/lib/emissionsParser";
import type { PlannedEmission, PlannedEmissionInput } from "@/lib/plannedEmissions";
import { buildEmissionCardIndex, findCardForEmission } from "@/lib/emissionCardMatch";
import { useTasks } from "@/lib/tasks";

export function ImportEmissionsDialog({
  open,
  onClose,
  existingEmissions,
  onImport,
  onImportedWeeks,
}: {
  open: boolean;
  onClose: () => void;
  existingEmissions: PlannedEmission[];
  onImport: (items: PlannedEmissionInput[]) => Promise<void>;
  onImportedWeeks?: (weeks: number[]) => void;
}) {
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedEmissionsResult | null>(null);
  const [onlyMecanica, setOnlyMecanica] = useState(true);
  const [saving, setSaving] = useState(false);
  const [weekStartDate, setWeekStartDate] = useState(() => getEmissionWeek().startDate);
  const { tasks } = useTasks();
  const cardIndex = useMemo(() => buildEmissionCardIndex(tasks), [tasks]);

  useEffect(() => {
    if (open) setWeekStartDate(getEmissionWeek().startDate);
  }, [open]);

  const isMecanica = (d?: string | null) =>
    (d ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .includes("mecanica");

  const hasMecanica = useMemo(
    () => (parsed?.items ?? []).some((item) => isMecanica(item.discipline)),
    [parsed],
  );

  const selectedWeek = getEmissionWeekFromDateKey(weekStartDate) ?? getEmissionWeek();
  const filteredParsedItems = useMemo(() => {
    const items = parsed?.items ?? [];
    if (!onlyMecanica || !hasMecanica) return items;
    return items.filter((item) => isMecanica(item.discipline));
  }, [parsed, onlyMecanica, hasMecanica]);

  const importItems = useMemo(
    () => assignEmissionWeek(filteredParsedItems, selectedWeek.weekNumber),
    [filteredParsedItems, selectedWeek.weekNumber],
  );

  const existingKeys = useMemo(
    () => new Set(existingEmissions.map((e) => `${e.sandech_code.toUpperCase()}::${e.week_number}`)),
    [existingEmissions],
  );

  const summary = useMemo(() => {
    if (!parsed) return { total: 0, toInsert: 0, toUpdate: 0, withCard: 0 };
    let toUpdate = 0;
    let withCard = 0;
    for (const item of importItems) {
      if (findCardForEmission(cardIndex, item.sandech_code)) withCard++;
      if (existingKeys.has(`${item.sandech_code.toUpperCase()}::${item.week_number}`)) {
        toUpdate++;
      }
    }
    return {
      total: importItems.length,
      toInsert: importItems.length - toUpdate,
      toUpdate,
      withCard,
    };
  }, [parsed, importItems, existingKeys, cardIndex]);

  const handleFile = async (file: File) => {
    try {
      setFileName(file.name);
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: false });
      const res = parseEmissionsWorkbook(wb);
      if (res.items.length === 0) {
        toast.error("Nenhum registro válido encontrado na aba de Emissões.");
        setParsed(null);
        return;
      }
      setParsed(res);
      const hasMec = res.items.some((item) => isMecanica(item.discipline));
      setOnlyMecanica(hasMec);
      const mecCount = hasMec ? res.items.filter((item) => isMecanica(item.discipline)).length : res.items.length;
      toast.success(
        hasMec
          ? `${res.items.length} documento(s) lido(s) da aba "${res.sheetName}" (${mecCount} de Mecânica)`
          : `${res.items.length} documento(s) lido(s) da aba "${res.sheetName}"`,
      );
    } catch (err) {
      setParsed(null);
      toast.error(err instanceof Error ? err.message : "Falha ao ler a planilha de emissões.");
    }
  };

  const handleConfirm = async () => {
    if (!parsed || importItems.length === 0 || saving) return;
    setSaving(true);
    try {
      await onImport(importItems);
      onImportedWeeks?.([selectedWeek.weekNumber]);
      toast.success(
        `Emissões importadas: ${summary.toInsert} novo(s) e ${summary.toUpdate} atualizado(s)!`,
      );
      setParsed(null);
      setFileName("");
      onClose();
    } catch {
      toast.error("Erro ao importar emissões.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-primary" />
            Importar Previsão de Emissões SANDECH (.xlsx)
          </DialogTitle>
          <DialogDescription>
            Compatível com planilhas do GED (<code>emissoes_YYYY-MM-DD.xlsx</code>). Ignora a aba &ldquo;Leia antes&rdquo; e atualiza registros existentes por <b>Nº SANDECH + Semana</b>.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-muted/30 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="emissions-week-start">Início da semana (segunda-feira)</Label>
              <Input
                id="emissions-week-start"
                type="date"
                value={weekStartDate}
                onChange={(e) => {
                  const next = getEmissionWeekFromDateKey(e.target.value);
                  if (next) setWeekStartDate(next.startDate);
                }}
                className="w-44"
              />
            </div>
            <div className="min-w-56 flex-1 pb-0.5">
              <p className="text-sm font-semibold">
                Semana {selectedWeek.weekNumber} · {selectedWeek.startDate.split("-").reverse().join("/")} a {selectedWeek.endDate.split("-").reverse().join("/")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Segunda a sexta. A semana escolhida será aplicada a todos os documentos importados.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 p-4">
            <Label htmlFor="emissions-xlsx" className="cursor-pointer">
              <span className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                <Upload className="h-4 w-4" />Selecionar planilha .xlsx
              </span>
              <Input
                id="emissions-xlsx"
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                  e.target.value = "";
                }}
              />
            </Label>
            <span className="text-sm text-muted-foreground">{fileName || "Nenhum arquivo selecionado"}</span>
            {parsed && (
              <span className="ml-auto rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                Aba: &ldquo;{parsed.sheetName}&rdquo;
              </span>
            )}
          </div>

          {parsed && (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">Documentos encontrados</p>
                  <p className="mt-1 text-xl font-bold">{summary.total}</p>
                </div>
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">Semana selecionada</p>
                  <p className="mt-1 text-xl font-bold">S{selectedWeek.weekNumber}</p>
                </div>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />Novos (inserir)
                  </p>
                  <p className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-300">{summary.toInsert}</p>
                </div>
                <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3">
                  <p className="flex items-center gap-1 text-xs text-blue-700 dark:text-blue-300">
                    <RefreshCw className="h-3.5 w-3.5" />Existentes (atualizar)
                  </p>
                  <p className="mt-1 text-xl font-bold text-blue-700 dark:text-blue-300">{summary.toUpdate}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {onlyMecanica && hasMecanica
                    ? `Mostrando apenas Mecânica: ${summary.total} de ${parsed.items.length} linha(s) serão importadas · ${summary.withCard} reconhecida(s) em cards do Kanban.`
                    : `Todas as ${summary.total} linhas de documentos da planilha serão importadas · ${summary.withCard} reconhecida(s) em cards do Kanban.`}
                </p>
                {hasMecanica && (
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium">
                    <Checkbox
                      checked={onlyMecanica}
                      onCheckedChange={(v) => setOnlyMecanica(Boolean(v))}
                    />
                    Focar apenas em Mecânica
                  </label>
                )}
              </div>

              <div className="max-h-64 overflow-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-muted/95 font-semibold">
                    <tr>
                      <th className="p-2">Semana</th>
                      <th className="p-2">Nº SANDECH</th>
                      <th className="p-2">Título</th>
                      <th className="p-2">Disciplina</th>
                      <th className="p-2">Projeto</th>
                      <th className="p-2">Previsão</th>
                      <th className="p-2">Situação</th>
                      <th className="p-2">Card no Kanban</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {importItems.map((item) => (
                      <tr key={`${item.sandech_code}::${item.week_number}`} className="hover:bg-muted/30">
                        <td className="p-2 font-mono font-semibold">S{item.week_number}</td>
                        <td className="p-2 font-mono text-[11px]">{item.sandech_code}</td>
                        <td className="max-w-[220px] truncate p-2 font-medium">{item.title}</td>
                        <td className="p-2 text-muted-foreground">{item.discipline || "—"}</td>
                        <td className="p-2 text-muted-foreground">{item.project_name}</td>
                         <td className="p-2 font-mono">{item.forecast_date ? item.forecast_date.split("-").reverse().join("/") : "Sem previsão"}</td>
                        <td className="p-2">{item.emission_status}</td>
                        <td className="max-w-[180px] p-2">
                          {(() => {
                            const card = findCardForEmission(cardIndex, item.sandech_code);
                            return card ? (
                              <span className="block truncate text-emerald-700 dark:text-emerald-300" title={card.title}>✓ {card.title}</span>
                            ) : (
                              <span className="text-muted-foreground">Sem card</span>
                            );
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button type="button" onClick={() => void handleConfirm()} disabled={!parsed || importItems.length === 0 || saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Confirmar importação ({summary.total})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
