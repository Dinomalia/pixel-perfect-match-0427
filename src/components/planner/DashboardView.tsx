import { useMemo, useState } from "react";
import { AlertTriangle, Calendar, CheckCircle2, Clock, FolderKanban, ListTodo, ShieldAlert } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { daysUntil, fmtDate, getStageColor, isOverdue, revOf, useTasks } from "@/lib/tasks";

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

export function DashboardView() {
  const { filtered, projects, stages, companyOf } = useTasks();
  const [period, setPeriod] = useState<PeriodFilter>("total");

  const periodDocs = useMemo(() => {
    const activeOnly = filtered.filter((t) => !t.completedAt);
    if (period === "total") return activeOnly;
    const maxDays = period === "7d" ? 7 : period === "15d" ? 15 : 30;
    return activeOnly.filter((t) => {
      if (!t.dueDate) return false;
      return Math.abs(daysUntil(t.dueDate)) <= maxDays;
    });
  }, [filtered, period]);

  const totalDocs = periodDocs.length;
  const approvedDocs = periodDocs.filter((t) => t.status === "Aprovado").length;
  const overdueDocs = periodDocs.filter(isOverdue);
  const reworkDocs = periodDocs.filter((t) => t.qualityRework || t.status === "Retrabalho");
  const activeProjects = new Set(periodDocs.map((t) => t.projectCode)).size;
  const approvalPct = totalDocs ? Math.round((approvedDocs / totalDocs) * 100) : 0;

  const stageSummary = stages.map((s) => {
    const count = periodDocs.filter((t) => t.status === s.name).length;
    const pct = totalDocs ? Math.round((count / totalDocs) * 100) : 0;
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

  const attentionDocs = periodDocs
    .filter((t) => isOverdue(t) || t.qualityRework || t.status === "Retrabalho")
    .slice(0, 10);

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
          sub={reworkDocs.length > 0 ? `${reworkDocs.length} em retrabalho` : "Sem retrabalhos"}
          icon={AlertTriangle}
          alert={overdueDocs.length > 0}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Documentos por etapa">
          {totalDocs === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum documento nos filtros atuais.</p>
          ) : (
            <div className="space-y-3">
              {stageSummary.map((s) => (
                <div key={s.id} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                      {s.name}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      <strong className="text-foreground">{s.count}</strong> ({s.pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full transition-all" style={{ width: `${s.pct}%`, backgroundColor: s.color }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Documentos em Andamento do Projeto">
          {ongoingByProject.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum documento em andamento no período.</p>
          ) : (
            <div className="max-h-[420px] space-y-4 overflow-y-auto pr-1">
              {ongoingByProject.map((p) => (
                <div key={p.code} className="rounded-lg border border-border bg-muted/20 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        <span className="font-mono text-xs text-primary">{p.code}</span> · {p.name}
                      </p>
                      <p className="text-xs text-muted-foreground">{p.company}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                      {p.docs.length} ativo{p.docs.length > 1 ? "s" : ""}
                    </span>
                  </div>
                  <ul className="divide-y divide-border/70">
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
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title={`Pontos de atenção (${attentionDocs.length})`}>
        {attentionDocs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum documento atrasado ou em retrabalho.</p>
        ) : (
          <div className="divide-y divide-border">
            {attentionDocs.map((t) => {
              const late = isOverdue(t);
              return (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {t.sandechCode ? <span className="mr-2 font-mono text-xs text-primary">{t.sandechCode}</span> : null}
                      {t.title}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t.projectCode} · {t.status}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    {(t.qualityRework || t.status === "Retrabalho") && (
                      <span className="inline-flex items-center gap-1 rounded bg-status-rework/15 px-2 py-0.5 font-medium text-status-rework">
                        <ShieldAlert className="h-3 w-3" />Retrabalho
                      </span>
                    )}
                    {late && (
                      <span className="inline-flex items-center gap-1 rounded bg-destructive/10 px-2 py-0.5 font-medium text-destructive">
                        <Clock className="h-3 w-3" />Prazo: {fmtDate(t.dueDate)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
