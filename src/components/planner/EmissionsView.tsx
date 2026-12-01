import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calendar, Check, CheckCircle2, Clock, Percent, Search, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { Task } from "@/lib/tasks";
import type { PlannedEmission } from "@/lib/plannedEmissions";

const CHECKED_STORAGE_KEY = "projecthub-emissions-checked-v1";

function loadCheckedMap(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CHECKED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function saveCheckedMap(map: Record<string, boolean>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CHECKED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

function isOnTimeStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s.includes("no prazo") || s.includes("em dia");
}

function isLateStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s.includes("com atraso") || s.includes("atrasad");
}

function isNotEmittedStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s.includes("não emitido") || s.includes("nao emitido") || s.includes("pendente");
}

export function EmissionsView({
  emissions,
  loading,
  selectedWeek,
  onSelectWeek,
  onDeleteWeek,
  onOpenImport,
}: {
  emissions: PlannedEmission[];
  loading: boolean;
  selectedWeek: number | null;
  onSelectWeek: (week: number | null) => void;
  onDeleteWeek: (week: number) => Promise<void>;
  onOpenImport: () => void;
  onOpenTask?: (task: Task) => void;
}) {
  const [search, setSearch] = useState("");
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(loadCheckedMap);

  const availableWeeks = useMemo(
    () => Array.from(new Set(emissions.map((e) => e.week_number))).sort((a, b) => b - a),
    [emissions],
  );

  useEffect(() => {
    if (availableWeeks.length === 0) {
      if (selectedWeek !== null) onSelectWeek(null);
      return;
    }
    if (selectedWeek === null || !availableWeeks.includes(selectedWeek)) {
      onSelectWeek(availableWeeks[0]!);
    }
  }, [availableWeeks, selectedWeek, onSelectWeek]);

  const weekItems = useMemo(
    () => (selectedWeek === null ? [] : emissions.filter((e) => e.week_number === selectedWeek)),
    [emissions, selectedWeek],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return weekItems;
    return weekItems.filter((e) => `${e.sandech_code} ${e.title}`.toLowerCase().includes(q));
  }, [weekItems, search]);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const kpis = useMemo(() => {
    const total = filteredItems.length;
    const onTime = filteredItems.filter((e) => isOnTimeStatus(e.emission_status)).length;
    const late = filteredItems.filter((e) => isLateStatus(e.emission_status)).length;
    const pendingItems = filteredItems.filter((e) => isNotEmittedStatus(e.emission_status));
    const pendingOverdue = pendingItems.some((e) => e.forecast_date < todayIso);
    const adherence = total > 0 ? Math.round((onTime / total) * 100) : 0;
    return { total, onTime, late, pending: pendingItems.length, pendingOverdue, adherence };
  }, [filteredItems, todayIso]);

  const toggleCheck = (e: PlannedEmission) => {
    const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
    setCheckedMap((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveCheckedMap(next);
      return next;
    });
  };

  if (loading && emissions.length === 0) {
    return <p className="py-8 text-sm text-muted-foreground">Carregando previsão de emissões…</p>;
  }

  if (availableWeeks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card p-10 text-center shadow-card">
        <Calendar className="h-10 w-10 text-muted-foreground/60" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold">Nenhuma previsão de emissões importada</h3>
          <p className="text-sm text-muted-foreground">
            Importe a planilha semanal do GED (<code>emissoes_YYYY-MM-DD.xlsx</code>) para acompanhar a aderência das emissões.
          </p>
        </div>
        <Button type="button" onClick={onOpenImport}>
          <Upload className="mr-1.5 h-4 w-4" />Importar Emissões (.xlsx)
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-card">
        <Select value={selectedWeek !== null ? String(selectedWeek) : ""} onValueChange={(v) => onSelectWeek(Number(v))}>
          <SelectTrigger className="w-36 font-semibold" aria-label="Semana">
            <SelectValue placeholder="Semana" />
          </SelectTrigger>
          <SelectContent>
            {availableWeeks.map((w) => (
              <SelectItem key={w} value={String(w)}>Semana {w}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Buscar Nº SANDECH ou Título..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {selectedWeek !== null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => {
              if (window.confirm(`Deseja excluir todos os ${weekItems.length} registros da Semana ${selectedWeek}?`)) {
                void onDeleteWeek(selectedWeek).then(() => toast.success(`Semana ${selectedWeek} excluída.`));
              }
            }}
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />Excluir Semana {selectedWeek}
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Total Previsto na Semana</span>
            <Calendar className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold">{kpis.total}</p>
        </div>

        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <span>Emitidos no Prazo</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700 dark:text-emerald-300">{kpis.onTime}</p>
        </div>

        <div
          className={cn(
            "rounded-xl border p-4 shadow-card",
            kpis.pendingOverdue && kpis.pending > 0
              ? "border-destructive/40 bg-destructive/5"
              : "border-amber-500/30 bg-amber-500/5",
          )}
        >
          <div
            className={cn(
              "flex items-center justify-between text-xs font-medium",
              kpis.pendingOverdue && kpis.pending > 0
                ? "text-destructive"
                : "text-amber-700 dark:text-amber-300",
            )}
          >
            <span>Não Emitidos / Pendentes</span>
            <Clock className="h-4 w-4" />
          </div>
          <p
            className={cn(
              "mt-2 text-2xl font-bold",
              kpis.pendingOverdue && kpis.pending > 0
                ? "text-destructive"
                : "text-amber-700 dark:text-amber-300",
            )}
          >
            {kpis.pending}
          </p>
        </div>

        <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-medium text-destructive">
            <span>Emitidos com Atraso</span>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <p className="mt-2 text-2xl font-bold text-destructive">{kpis.late}</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>% de Aderência</span>
            <Percent className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold text-primary">{kpis.adherence}%</p>
        </div>
      </div>

      {/* Lista simplificada: apenas Documento + botão Check */}
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <div className="divide-y divide-border">
          {filteredItems.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              Nenhum documento encontrado para os filtros selecionados.
            </p>
          ) : (
            filteredItems.map((e) => {
              const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
              const checked = Boolean(checkedMap[key]);
              return (
                <div
                  key={e.id}
                  className={cn(
                    "flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-muted/30",
                    checked && "bg-emerald-500/5",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm font-medium text-foreground", checked && "line-through opacity-70")}>
                      <span className="mr-2 font-mono text-xs font-semibold text-primary">{e.sandech_code}</span>
                      {e.title}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={checked ? "default" : "outline"}
                    onClick={() => toggleCheck(e)}
                    aria-label={checked ? `Desmarcar ${e.sandech_code}` : `Marcar ${e.sandech_code}`}
                    className={cn(
                      "h-8 shrink-0 gap-1.5",
                      checked && "bg-emerald-600 text-white hover:bg-emerald-700",
                    )}
                  >
                    <Check className="h-4 w-4" />
                    <span>{checked ? "Checado" : "Check"}</span>
                  </Button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
