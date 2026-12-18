import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, Calendar, CheckCircle2, ChevronDown, ChevronRight, FolderKanban, ListTodo } from "lucide-react";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { daysUntil, fmtDate, getStageColor, isOverdue, isQualityRework, revOf, useTasks, type Task } from "@/lib/tasks";
import { TaskViewDialog } from "./TaskViewDialog";

const hasQualityRework = isQualityRework;

function docMonthKey(t: Task): string {
  const raw = (t.qualityReworkAt || t.dueDate || t.completedAt || t.startDate || "").slice(0, 7);
  return /^\d{4}-\d{2}$/.test(raw) ? raw : "sem-data";
}

function formatMonthLabel(key: string): string {
  if (key === "sem-data") return "Sem data";
  try {
    return format(parseISO(`${key}-01`), "MMM/yyyy", { locale: ptBR });
  } catch {
    return key;
  }
}

type PeriodFilter = "total" | "7d" | "15d" | "30d";

function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  alert,
}: {
  label: string;
  value: string | number;
  sub?: string | undefined;
  icon: typeof ListTodo;
  alert?: boolean;
}) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-5 shadow-card", alert && "border-destructive/40 bg-destructive/5")}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <Icon className={cn("h-5 w-5 text-primary", alert && "text-destructive")} />
      </div>
      <p className={cn("mt-2 text-3xl font-bold tracking-tight", alert && "text-destructive")}>{value}</p>
      {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-card">
      <h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function DashboardView({ onEdit }: { onEdit?: (t: Task) => void }) {
  const { tasks, projects, parentProjects, stages, companyOf } = useTasks();
  const [period, setPeriod] = useState<PeriodFilter>("total");
  const [parentFilter, setParentFilter] = useState<string>("all");
  const [reworkMonth, setReworkMonth] = useState<string>("all");
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [detail, setDetail] = useState<Task | null>(null);

  const periodDocs = useMemo(() => {
    const activeOnly = tasks.filter((t) => !t.completedAt && !t.deletedAt);
    if (period === "total") return activeOnly;
    const maxDays = period === "7d" ? 7 : period === "15d" ? 15 : 30;
    return activeOnly.filter((t) => {
      if (!t.dueDate) return false;
      return Math.abs(daysUntil(t.dueDate)) <= maxDays;
    });
  }, [tasks, period]);

  const totalDocs = periodDocs.length;
  const approvedDocs = periodDocs.filter((t) => t.status === "Aprovado").length;
  const overdueDocs = periodDocs.filter(isOverdue);
  const reworkDocs = periodDocs.filter(hasQualityRework);

  // Quality Rework Index across ALL documents regardless of project, divided by month
  const { availableMonths, reworkByMonth, monthAllDocs, monthReworkDocs, totalReworkOccurrences, reworkPct } = useMemo(() => {
    const monthMap = new Map<string, { month: string; label: string; totalDocs: number; reworkDocs: number; occurrences: number }>();
    for (const t of tasks) {
      const m = docMonthKey(t);
      const entry = monthMap.get(m) ?? { month: m, label: formatMonthLabel(m), totalDocs: 0, reworkDocs: 0, occurrences: 0 };
      entry.totalDocs += 1;
      if (hasQualityRework(t)) {
        entry.reworkDocs += 1;
        entry.occurrences += Math.max(1, t.qualityRework ?? 1);
      }
      monthMap.set(m, entry);
    }

    const sortedMonths = Array.from(monthMap.values()).sort((a, b) => {
      if (a.month === "sem-data") return 1;
      if (b.month === "sem-data") return -1;
      return a.month.localeCompare(b.month);
    });

    const scopedAll = reworkMonth === "all" ? tasks : tasks.filter((t) => docMonthKey(t) === reworkMonth);
    const scopedRework = scopedAll.filter(hasQualityRework);
    const occurrences = scopedRework.reduce((acc, t) => acc + Math.max(1, t.qualityRework ?? 1), 0);
    const pct = scopedAll.length ? Math.round((scopedRework.length / scopedAll.length) * 100) : 0;

    return {
      availableMonths: sortedMonths.map((m) => ({ key: m.month, label: m.label })),
      reworkByMonth: sortedMonths,
      monthAllDocs: scopedAll,
      monthReworkDocs: scopedRework,
      totalReworkOccurrences: occurrences,
      reworkPct: pct,
    };
  }, [tasks, reworkMonth]);
  const activeProjects = new Set(periodDocs.map((t) => t.projectCode)).size;
  const approvalPct = totalDocs ? Math.round((approvedDocs / totalDocs) * 100) : 0;

  const stageDocs = useMemo(
    () => (parentFilter === "all" ? periodDocs : periodDocs.filter((t) => t.projectCode === parentFilter)),
    [periodDocs, parentFilter],
  );
  const stageTotal = stageDocs.length;

  const stageSummary = stages.map((s) => {
    const count = stageDocs.filter((t) => t.status === s.name).length;
    const pct = stageTotal ? Math.round((count / stageTotal) * 100) : 0;
    return { ...s, count, pct, color: getStageColor(s.name, stages) };
  });

  // Exclusively non-completed documents per project, clean view without status dots
  const ongoingByProject = useMemo(() => {
    return projects
      .map((p) => {
        const activeDocs = periodDocs
          .filter((t) => t.projectCode === p.code && !t.completedAt)
          .sort((a, b) => (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31"));
        if (activeDocs.length === 0) return null;
        return {
          code: p.code,
          name: p.name,
          company: companyOf(p.code)?.name ?? "—",
          docs: activeDocs,
          lateCount: activeDocs.filter(isOverdue).length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.lateCount - a.lateCount || b.docs.length - a.docs.length);
  }, [projects, periodDocs, companyOf]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-card">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Calendar className="h-4 w-4 text-primary" />
          <span>Período de análise</span>
        </div>
        <Tabs value={period} onValueChange={(v) => setPeriod(v as PeriodFilter)}>
          <TabsList>
            <TabsTrigger value="total">Total</TabsTrigger>
            <TabsTrigger value="7d">Semana</TabsTrigger>
            <TabsTrigger value="15d">15 dias</TabsTrigger>
            <TabsTrigger value="30d">Mês</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Projetos ativos" value={activeProjects} icon={FolderKanban} />
        <Kpi label="Documentos em aberto" value={totalDocs} sub={`${approvedDocs} aprovado(s) (${approvalPct}%)`} icon={ListTodo} />
        <Kpi label="Taxa de aprovação" value={`${approvalPct}%`} sub={`${Math.max(0, totalDocs - approvedDocs)} em andamento`} icon={CheckCircle2} />
        <Kpi
          label="Atrasados"
          value={overdueDocs.length}
          sub={reworkDocs.length > 0 ? `${reworkDocs.length} em retrabalho qualidade` : "Sem retrabalho qualidade"}
          icon={AlertTriangle}
          alert={overdueDocs.length > 0}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-card p-5 shadow-card">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Documentos por etapa</h3>
            <Select value={parentFilter} onValueChange={setParentFilter}>
              <SelectTrigger className="h-8 w-52 text-xs font-medium" aria-label="Filtrar por Projeto">
                <SelectValue placeholder="Todos os Projetos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os Projetos</SelectItem>
                {parentProjects.map((pp) => (
                  <SelectItem key={pp.id} value={pp.code}>{pp.code} · {pp.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {stageTotal === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum documento nos filtros atuais.</p>
          ) : (
            <div className="grid items-center gap-4 sm:grid-cols-[220px_1fr]">
              <div className="relative h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stageSummary.filter((s) => s.count > 0)}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={2}
                    >
                      {stageSummary
                        .filter((s) => s.count > 0)
                        .map((s) => (
                          <Cell key={s.id} fill={s.color} />
                        ))}
                    </Pie>
                    <Tooltip formatter={(value: number, name: string) => [`${value} doc(s)`, name]} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold leading-none text-foreground">{stageTotal}</span>
                  <span className="mt-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">docs</span>
                </div>
              </div>
              <div className="space-y-2">
                {stageSummary.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 font-medium">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                      <span className="truncate">{s.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-muted-foreground">
                      <strong className="text-foreground">{s.count}</strong> ({s.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <Panel title="Documentos em Andamento do Projeto">
          {ongoingByProject.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum documento em andamento no período.</p>
          ) : (
            <div className="max-h-[420px] space-y-4 overflow-y-auto pr-1">
              {ongoingByProject.map((p) => {
                const isCollapsed = Boolean(collapsedProjects[p.code]);
                return (
                <div key={p.code} className="rounded-lg border border-border bg-muted/20 p-3">
                  <button
                    type="button"
                    onClick={() => setCollapsedProjects((prev) => ({ ...prev, [p.code]: !isCollapsed }))}
                    aria-expanded={!isCollapsed}
                    className="flex w-full items-center justify-between gap-2 text-left transition hover:opacity-80"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          <span className="font-mono text-xs text-primary">{p.code}</span> · {p.name}
                        </p>
                        <p className="text-xs text-muted-foreground">{p.company}</p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                      {p.docs.length} ativo{p.docs.length > 1 ? "s" : ""}
                    </span>
                  </button>
                  {!isCollapsed && (
                  <ul className="mt-2 divide-y divide-border/70 border-t border-border/50 pt-1">
                    {p.docs.map((doc) => (
                      <li key={doc.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">
                            {doc.sandechCode ? <span className="mr-1.5 font-mono text-[11px] text-primary">{doc.sandechCode}</span> : null}
                            {doc.title}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            Rev. {revOf(doc)} · {doc.status}
                          </p>
                        </div>
                        <span className={cn("shrink-0 font-mono text-[11px]", isOverdue(doc) ? "font-semibold text-destructive" : "text-muted-foreground")}>
                          {doc.dueDate ? fmtDate(doc.dueDate) : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <section className="rounded-xl border border-border bg-card p-5 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Índice de Retrabalho Qualidade · Todos os Documentos ({monthReworkDocs.length})
            </h3>
            <p className="text-xs text-muted-foreground">
              Consolidado geral independente de projeto · {monthAllDocs.length} documento(s) analisado(s)
            </p>
          </div>
          <Select value={reworkMonth} onValueChange={setReworkMonth}>
            <SelectTrigger className="h-8 w-44 text-xs font-medium" aria-label="Selecionar mês">
              <SelectValue placeholder="Todos os meses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os meses</SelectItem>
              {availableMonths.map((m) => (
                <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {tasks.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum documento cadastrado no sistema.</p>
        ) : (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 p-3.5">
                <p className="text-xs font-medium text-orange-700 dark:text-orange-300">Documentos em Retrabalho</p>
                <p className="mt-1 text-2xl font-bold text-orange-700 dark:text-orange-300">{monthReworkDocs.length}</p>
              </div>
              <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 p-3.5">
                <p className="text-xs font-medium text-orange-700 dark:text-orange-300">Total de Ocorrências</p>
                <p className="mt-1 text-2xl font-bold text-orange-700 dark:text-orange-300">{totalReworkOccurrences}</p>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3.5" title="Considera apenas cards marcados como Retrabalho Qualidade">
                <p className="text-xs font-medium text-muted-foreground">Índice de Retrabalho (%)</p>
                <p className="mt-1 text-2xl font-bold text-foreground">{reworkPct}%</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">Considera apenas cards marcados como Retrabalho Qualidade</p>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ocorrências por Mês</p>
                <div className="h-56 w-full rounded-lg border border-border bg-muted/10 p-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={reworkByMonth} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip
                        formatter={(value: number, name: string) => [
                          value,
                          name === "occurrences" ? "Ocorrências" : "Documentos",
                        ]}
                      />
                      <Bar dataKey="occurrences" radius={[6, 6, 0, 0]}>
                        {reworkByMonth.map((entry) => (
                          <Cell
                            key={entry.month}
                            fill={reworkMonth === "all" || reworkMonth === entry.month ? "#ea580c" : "#fdba74"}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Documentos Marcados ({monthReworkDocs.length})
                </p>
                {monthReworkDocs.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                    Nenhum documento marcado como Retrabalho Qualidade neste mês.
                  </p>
                ) : (
                  <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border px-1">
                    {monthReworkDocs.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDetail(t)}
                        className="flex w-full items-start justify-between gap-2 rounded-md px-2 py-2 text-left text-xs transition hover:bg-muted/60"
                        title="Clique para ver o motivo completo e detalhes do documento"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-foreground">
                            {t.sandechCode ? <span className="mr-1.5 font-mono text-primary">{t.sandechCode}</span> : null}
                            {t.title}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {t.projectCode}{t.qualityReworkAt ? ` · ${fmtDate(t.qualityReworkAt)}` : ""} · {t.qualityReworkNote?.trim() ? t.qualityReworkNote : "Sem motivo especificado"}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-orange-500/15 px-2 py-0.5 font-mono font-semibold text-orange-700 dark:text-orange-300">
                          {Math.max(1, t.qualityRework ?? 1)}x
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
      <TaskViewDialog task={detail} onClose={() => setDetail(null)} onEdit={onEdit ?? (() => {})} />
    </div>
  );
}
