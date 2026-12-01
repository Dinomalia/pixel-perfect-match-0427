import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calendar, CheckCircle2, Clock, ExternalLink, KanbanSquare, Percent, Search, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { extractRevisionFromText } from "@/lib/importRevisions";
import { fmtDate, useTasks, type Task } from "@/lib/tasks";
import type { PlannedEmission } from "@/lib/plannedEmissions";

function normCode(s: string): string {
  return extractRevisionFromText(s).base.trim().toUpperCase();
}

function formatIsoDate(iso: string | null): string {
  if (!iso) return "—";
  return fmtDate(iso);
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
  onOpenTask,
}: {
  emissions: PlannedEmission[];
  loading: boolean;
  selectedWeek: number | null;
  onSelectWeek: (week: number | null) => void;
  onDeleteWeek: (week: number) => Promise<void>;
  onOpenImport: () => void;
  onOpenTask: (task: Task) => void;
}) {
  const { tasks } = useTasks();
  const [projectFilter, setProjectFilter] = useState("all");
  const [coordinatorFilter, setCoordinatorFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");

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

  const projects = useMemo(
    () => Array.from(new Set(weekItems.map((e) => e.project_name).filter(Boolean))).sort(),
    [weekItems],
  );
  const coordinators = useMemo(
    () => Array.from(new Set(weekItems.map((e) => e.coordinator).filter(Boolean))).sort(),
    [weekItems],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return weekItems.filter((e) => {
      if (projectFilter !== "all" && e.project_name !== projectFilter) return false;
      if (coordinatorFilter !== "all" && e.coordinator !== coordinatorFilter) return false;
      if (statusFilter !== "all" && e.emission_status !== statusFilter) return false;
      if (q && !`${e.sandech_code} ${e.title}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [weekItems, projectFilter, coordinatorFilter, statusFilter, search]);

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

  // Map Kanban tasks by exact sandechCode and normalized base code
  const taskByCode = useMemo(() => {
    const exact = new Map<string, Task>();
    const base = new Map<string, Task>();
    for (const t of tasks) {
      if (!t.sandechCode) continue;
      exact.set(t.sandechCode.trim().toUpperCase(), t);
      const b = normCode(t.sandechCode);
      if (b && !base.has(b)) base.set(b, t);
    }
    return { exact, base };
  }, [tasks]);

  const findMatchingTask = (sandechCode: string): Task | undefined => {
    const upper = sandechCode.trim().toUpperCase();
    return taskByCode.exact.get(upper) ?? taskByCode.base.get(normCode(sandechCode));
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
      {/* Filtros rápidos + Gestão da semana */}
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

        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger className="w-48" aria-label="Projeto">
            <SelectValue placeholder="Todos os Projetos" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os Projetos</SelectItem>
            {projects.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
          </SelectContent>
        </Select>

        <Select value={coordinatorFilter} onValueChange={setCoordinatorFilter}>
          <SelectTrigger className="w-44" aria-label="Coordenador">
            <SelectValue placeholder="Coordenador" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos Coordenadores</SelectItem>
            {coordinators.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44" aria-label="Situação">
            <SelectValue placeholder="Situação" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as Situações</SelectItem>
            <SelectItem value="Emitidos no Prazo">Emitidos no Prazo</SelectItem>
            <SelectItem value="Emitidos com Atraso">Emitidos com Atraso</SelectItem>
            <SelectItem value="Não Emitido">Não Emitido</SelectItem>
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

      {/* 5 Cards de Resumo (KPIs) */}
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

      {/* Tabela de Acompanhamento */}
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/60 font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3">Nº SANDECH</th>
                <th className="p-3">Título</th>
                <th className="p-3">Projeto</th>
                <th className="p-3">Coordenador</th>
                <th className="p-3">Situação GED</th>
                <th className="p-3">Situação</th>
                <th className="p-3">Previsão</th>
                <th className="p-3">Emissão</th>
                <th className="p-3 text-right">Δ Dias</th>
                <th className="p-3">GRD</th>
                <th className="p-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={11} className="p-8 text-center text-sm text-muted-foreground">
                    Nenhum documento encontrado para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredItems.map((e) => {
                  const matchedTask = findMatchingTask(e.sandech_code);
                  const onTime = isOnTimeStatus(e.emission_status);
                  const late = isLateStatus(e.emission_status);
                  const notEmitted = isNotEmittedStatus(e.emission_status);
                  const overduePending = notEmitted && e.forecast_date < todayIso;

                  return (
                    <tr key={e.id} className="hover:bg-muted/30">
                      <td className="whitespace-nowrap p-3 font-mono font-semibold text-foreground">{e.sandech_code}</td>
                      <td className="max-w-[240px] truncate p-3 font-medium" title={e.title}>{e.title}</td>
                      <td className="whitespace-nowrap p-3 text-muted-foreground">{e.project_name}</td>
                      <td className="whitespace-nowrap p-3 text-muted-foreground">{e.coordinator || "—"}</td>
                      <td className="whitespace-nowrap p-3">{e.ged_status || "—"}</td>
                      <td className="whitespace-nowrap p-3">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
                            onTime
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : late || overduePending
                                ? "bg-destructive/15 text-destructive"
                                : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                          )}
                        >
                          {e.emission_status}
                        </span>
                      </td>
                      <td className="whitespace-nowrap p-3 font-mono">{formatIsoDate(e.forecast_date)}</td>
                      <td className="whitespace-nowrap p-3 font-mono">{formatIsoDate(e.emission_date)}</td>
                      <td
                        className={cn(
                          "whitespace-nowrap p-3 text-right font-mono font-semibold",
                          e.delta_days === null
                            ? "text-muted-foreground"
                            : e.delta_days <= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-destructive",
                        )}
                      >
                        {e.delta_days === null ? "—" : e.delta_days > 0 ? `+${e.delta_days}` : e.delta_days}
                      </td>
                      <td className="whitespace-nowrap p-3 font-mono text-muted-foreground">{e.grd_code || "—"}</td>
                      <td className="whitespace-nowrap p-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {matchedTask && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-[11px]"
                              onClick={() => onOpenTask(matchedTask)}
                              title="Abrir card correspondente no Kanban"
                            >
                              <KanbanSquare className="h-3 w-3 text-primary" />Abrir Card
                            </Button>
                          )}
                          {e.ged_link && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-[11px]"
                              asChild
                            >
                              <a href={e.ged_link} target="_blank" rel="noopener noreferrer">
                                <ExternalLink className="h-3 w-3" />GED
                              </a>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
