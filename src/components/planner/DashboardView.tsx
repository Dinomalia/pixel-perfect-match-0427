import { AlertTriangle, CheckCircle2, Clock, FolderKanban, ListTodo, ShieldAlert } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { fmtDate, getStageColor, isOverdue, useTasks } from "@/lib/tasks";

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

  const totalDocs = filtered.length;
  const approvedDocs = filtered.filter((t) => t.status === "Aprovado").length;
  const overdueDocs = filtered.filter(isOverdue);
  const reworkDocs = filtered.filter((t) => t.qualityRework || t.status === "Retrabalho");
  const activeProjects = new Set(filtered.map((t) => t.projectCode)).size;
  const approvalPct = totalDocs ? Math.round((approvedDocs / totalDocs) * 100) : 0;

  const stageSummary = stages.map((s) => {
    const count = filtered.filter((t) => t.status === s.name).length;
    const pct = totalDocs ? Math.round((count / totalDocs) * 100) : 0;
    return { ...s, count, pct, color: getStageColor(s.name, stages) };
  });

  const projectSummary = projects
    .map((p) => {
      const docs = filtered.filter((t) => t.projectCode === p.code);
      if (docs.length === 0) return null;
      const done = docs.filter((t) => t.status === "Aprovado").length;
      const late = docs.filter(isOverdue).length;
      const pct = Math.round((done / docs.length) * 100);
      return {
        code: p.code,
        name: p.name,
        company: companyOf(p.code)?.name ?? "—",
        total: docs.length,
        done,
        late,
        pct,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.late - a.late || a.pct - b.pct);

  const attentionDocs = filtered
    .filter((t) => isOverdue(t) || t.qualityRework || t.status === "Retrabalho")
    .slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Projetos ativos" value={activeProjects} icon={FolderKanban} />
        <Kpi label="Documentos" value={totalDocs} sub={`${approvedDocs} aprovado(s) (${approvalPct}%)`} icon={ListTodo} />
        <Kpi label="Taxa de aprovação" value={`${approvalPct}%`} sub={`${totalDocs - approvedDocs} em andamento`} icon={CheckCircle2} />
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

        <Panel title="Andamento dos projetos">
          {projectSummary.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum projeto com documentos.</p>
          ) : (
            <div className="divide-y divide-border">
              {projectSummary.map((p) => (
                <div key={p.code} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        <span className="font-mono text-xs font-semibold text-primary">{p.code}</span> · {p.name}
                      </p>
                      <p className="text-xs text-muted-foreground">{p.company}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-xs">
                      {p.late > 0 && (
                        <span className="rounded bg-destructive/10 px-1.5 py-0.5 font-semibold text-destructive">
                          {p.late} atrasado{p.late > 1 ? "s" : ""}
                        </span>
                      )}
                      <span className="font-mono text-muted-foreground">
                        {p.done}/{p.total}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Progress value={p.pct} className="h-2" />
                    <span className="w-9 text-right text-xs font-semibold">{p.pct}%</span>
                  </div>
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
