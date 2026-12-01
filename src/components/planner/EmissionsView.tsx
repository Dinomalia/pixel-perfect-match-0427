import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calendar, Check, CheckCircle2, Clock, ExternalLink, KanbanSquare, Link2, Percent, Search, Trash2, Unlink, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { extractRevisionFromText } from "@/lib/importRevisions";
import { useTasks, type Task } from "@/lib/tasks";
import type { PlannedEmission } from "@/lib/plannedEmissions";

const CHECKED_STORAGE_KEY = "projecthub-emissions-checked-v1";
const LINKED_CARD_STORAGE_KEY = "projecthub-emissions-linked-cards-v1";

function loadMap(key: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

type CheckedMap = Record<string, string | boolean>;

function loadCheckedMap(): CheckedMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CHECKED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CheckedMap) : {};
  } catch {
    return {};
  }
}

function getCheckedDate(val: string | boolean | undefined, fallbackDate: string): string | null {
  if (!val) return null;
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val)) return val.slice(0, 10);
  return fallbackDate;
}

function saveStorage(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

function normCode(s: string): string {
  return extractRevisionFromText(s).base.trim().toUpperCase();
}

function LinkCardPopover({
  tasks,
  onSelect,
}: {
  tasks: Task[];
  onSelect: (task: Task) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const matches = useMemo(() => {
    const term = q.trim().toLowerCase();
    const active = tasks.filter((t) => !t.deletedAt);
    if (!term) return active.slice(0, 20);
    return active
      .filter((t) => `${t.sandechCode ?? ""} ${t.title} ${t.projectCode}`.toLowerCase().includes(term))
      .slice(0, 20);
  }, [tasks, q]);

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
          <Link2 className="h-3.5 w-3.5" />
          <span>Vincular Card</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-2">
        <div className="space-y-2">
          <Input
            placeholder="Buscar card por código ou título..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-8 text-xs"
            autoFocus
          />
          <div className="max-h-56 divide-y divide-border overflow-y-auto">
            {matches.length === 0 ? (
              <p className="p-3 text-center text-xs text-muted-foreground">Nenhum card encontrado.</p>
            ) : (
              matches.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onSelect(t);
                    setOpen(false);
                    setQ("");
                  }}
                  className="flex w-full flex-col gap-0.5 px-2 py-2 text-left text-xs transition hover:bg-accent"
                >
                  <span className="truncate font-medium text-foreground">{t.title}</span>
                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                    {t.sandechCode ? `${t.sandechCode} · ` : ""}{t.projectCode} · {t.status}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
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
  const [search, setSearch] = useState("");
  const [checkedMap, setCheckedMap] = useState<CheckedMap>(loadCheckedMap);
  const [linkedCards, setLinkedCards] = useState<Record<string, string>>(() => loadMap(LINKED_CARD_STORAGE_KEY));

  useEffect(() => {
    const sync = () => setCheckedMap(loadCheckedMap());
    window.addEventListener("projecthub-emissions-check-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("projecthub-emissions-check-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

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

  const taskLookup = useMemo(() => {
    const byId = new Map<string, Task>();
    const exact = new Map<string, Task>();
    const base = new Map<string, Task>();
    for (const t of tasks) {
      if (t.deletedAt) continue;
      byId.set(t.id, t);
      if (!t.sandechCode) continue;
      exact.set(t.sandechCode.trim().toUpperCase(), t);
      const b = normCode(t.sandechCode);
      if (b && !base.has(b)) base.set(b, t);
    }
    return { byId, exact, base };
  }, [tasks]);

  const getLinkedTask = (e: PlannedEmission): { task: Task | undefined; isManual: boolean } => {
    const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
    const manualId = linkedCards[key];
    if (manualId) {
      const manualTask = taskLookup.byId.get(manualId);
      if (manualTask) return { task: manualTask, isManual: true };
    }
    const upper = e.sandech_code.trim().toUpperCase();
    const autoTask = taskLookup.exact.get(upper) ?? taskLookup.base.get(normCode(e.sandech_code));
    return { task: autoTask, isManual: false };
  };

  const kpis = useMemo(() => {
    const total = filteredItems.length;
    let onTime = 0;
    let late = 0;
    let pending = 0;
    let pendingOverdue = false;

    for (const e of filteredItems) {
      const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
      const { task: linkedTask } = getLinkedTask(e);
      const deadline = linkedTask?.dueDate || e.forecast_date;
      const checkedDate = getCheckedDate(checkedMap[key], e.emission_date || todayIso);

      if (checkedDate) {
        if (deadline && checkedDate > deadline) {
          late += 1;
        } else {
          onTime += 1;
        }
      } else {
        pending += 1;
        if (deadline && deadline < todayIso) {
          pendingOverdue = true;
        }
      }
    }

    return { total, onTime, late, pending, pendingOverdue };
  }, [filteredItems, checkedMap, linkedCards, taskLookup, todayIso]);

  const linkCard = (e: PlannedEmission, task: Task) => {
    const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
    setLinkedCards((prev) => {
      const next = { ...prev, [key]: task.id };
      saveStorage(LINKED_CARD_STORAGE_KEY, next);
      return next;
    });
    toast.success(`Card "${task.title}" vinculado!`);
  };

  const unlinkCard = (e: PlannedEmission) => {
    const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
    setLinkedCards((prev) => {
      const next = { ...prev };
      delete next[key];
      saveStorage(LINKED_CARD_STORAGE_KEY, next);
      return next;
    });
  };

  const toggleCheck = (e: PlannedEmission) => {
    const key = `${e.sandech_code.toUpperCase()}::${e.week_number}`;
    setCheckedMap((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = new Date().toISOString().slice(0, 10);
      }
      saveStorage(CHECKED_STORAGE_KEY, next);
      window.dispatchEvent(new Event("projecthub-emissions-check-changed"));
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

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
      </div>

      {/* Lista simplificada: Documento + Link GED + Vincular/Abrir Card + Check */}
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
              const { task: linkedTask, isManual } = getLinkedTask(e);
              const gedUrl = e.ged_link || linkedTask?.gedeUrl || "";

              return (
                <div
                  key={e.id}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-muted/30",
                    checked && "bg-emerald-500/5",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm font-medium text-foreground", checked && "line-through opacity-70")}>
                      <span className="mr-2 font-mono text-xs font-semibold text-primary">{e.sandech_code}</span>
                      {e.title}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {gedUrl && (
                      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" asChild>
                        <a href={gedUrl} target="_blank" rel="noopener noreferrer" title="Abrir Link GED">
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>GED</span>
                        </a>
                      </Button>
                    )}

                    {linkedTask ? (
                      <div className="inline-flex items-center">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => onOpenTask(linkedTask)}
                          className={cn("h-8 gap-1.5 text-xs", isManual && "rounded-r-none border-r-0")}
                          title={`Abrir card: ${linkedTask.title}`}
                        >
                          <KanbanSquare className="h-3.5 w-3.5 text-primary" />
                          <span>Abrir Card</span>
                        </Button>
                        {isManual && (
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            onClick={() => unlinkCard(e)}
                            className="h-8 w-7 rounded-l-none text-muted-foreground hover:text-destructive"
                            title="Desvincular card"
                            aria-label="Desvincular card"
                          >
                            <Unlink className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    ) : (
                      <LinkCardPopover tasks={tasks} onSelect={(t) => linkCard(e, t)} />
                    )}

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
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
