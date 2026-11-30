import { useState, type FormEvent } from "react";
import { Briefcase, Check, FolderKanban, Layers, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { revOf, useTasks, type Task } from "@/lib/tasks";
import { DocTypeBadge, StatusBadge } from "./Shared";

export function ProjectsView({ onEdit }: { onEdit: (t: Task) => void }) {
  const {
    companies, parentProjects, projectPhases, tasks,
    addParentProject, updateProject, deleteProject, addPhase, renamePhase, deletePhase,
  } = useTasks();

  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [projCode, setProjCode] = useState("");
  const [projName, setProjName] = useState("");
  const [newPhaseByProj, setNewPhaseByProj] = useState<Record<string, string>>({});
  const [editingPhaseId, setEditingPhaseId] = useState<string | null>(null);
  const [editingPhaseName, setEditingPhaseName] = useState("");
  const [editingProjCode, setEditingProjCode] = useState<string | null>(null);
  const [editCodeVal, setEditCodeVal] = useState("");
  const [editNameVal, setEditNameVal] = useState("");

  const handleCreateProject = (e: FormEvent) => {
    e.preventDefault();
    const cid = companyId || companies[0]?.id;
    const code = projCode.trim().toUpperCase();
    const name = projName.trim();
    if (!cid || !code || !name) {
      toast.error("Informe empresa, código e nome do projeto");
      return;
    }
    addParentProject({ code, name, companyId: cid });
    setProjCode("");
    setProjName("");
    toast.success(`Projeto ${code} criado!`);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-card p-5 shadow-card">
        <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
          <FolderKanban className="h-5 w-5 text-primary" />
          Novo Projeto Mãe
        </h2>
        <form onSubmit={handleCreateProject} className="grid gap-3 sm:grid-cols-[200px_160px_1fr_auto] sm:items-end">
          <div className="space-y-1">
            <Label>Empresa / Cliente</Label>
            <Select value={companyId} onValueChange={setCompanyId}>
              <SelectTrigger><SelectValue placeholder="Empresa" /></SelectTrigger>
              <SelectContent>{companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Código</Label>
            <Input placeholder="PRJ-1600" value={projCode} onChange={(e) => setProjCode(e.target.value)} maxLength={30} />
          </div>
          <div className="space-y-1">
            <Label>Nome do Projeto</Label>
            <Input placeholder="Ex.: Adequação Hot Oil" value={projName} onChange={(e) => setProjName(e.target.value)} maxLength={100} />
          </div>
          <Button type="submit"><Plus className="mr-1.5 h-4 w-4" />Cadastrar</Button>
        </form>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {parentProjects.map((pp) => {
          const comp = companies.find((c) => c.id === pp.companyId);
          const phases = projectPhases.filter((ph) => ph.parentProjectId === pp.id);
          const projDocs = tasks.filter((t) => !t.deletedAt && t.projectCode === pp.code);
          const isEditingProj = editingProjCode === pp.code;

          return (
            <section key={pp.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-start justify-between gap-2">
                {isEditingProj ? (
                  <div className="flex flex-1 flex-wrap items-center gap-1.5">
                    <Input className="h-8 w-28 text-xs uppercase" value={editCodeVal} onChange={(e) => setEditCodeVal(e.target.value)} maxLength={30} />
                    <Input className="h-8 min-w-[140px] flex-1 text-xs" value={editNameVal} onChange={(e) => setEditNameVal(e.target.value)} maxLength={100} />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-emerald-600"
                      onClick={() => {
                        if (!editCodeVal.trim() || !editNameVal.trim()) return;
                        updateProject(pp.code, editCodeVal, editNameVal);
                        setEditingProjCode(null);
                        toast.success("Projeto atualizado!");
                      }}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditingProjCode(null)}><X className="h-4 w-4" /></Button>
                  </div>
                ) : (
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{comp?.name ?? "—"}</p>
                    <h3 className="flex items-center gap-2 text-base font-bold">
                      <Briefcase className="h-4 w-4 shrink-0 text-primary" />
                      <span className="font-mono text-primary">{pp.code}</span>
                      <span className="truncate">{pp.name}</span>
                    </h3>
                  </div>
                )}
                {!isEditingProj && (
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{projDocs.length} doc(s)</span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      title="Editar projeto"
                      onClick={() => { setEditingProjCode(pp.code); setEditCodeVal(pp.code); setEditNameVal(pp.name); }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    {parentProjects.length > 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive"
                        title="Excluir projeto"
                        onClick={() => {
                          if (window.confirm(`Deseja excluir o projeto "${pp.code} · ${pp.name}"?`)) {
                            deleteProject(pp.code);
                            toast.success("Projeto excluído");
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-border pt-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Layers className="h-3.5 w-3.5" />Fases ({phases.length})
                </p>
                {phases.map((ph) => {
                  const phaseDocs = projDocs.filter((d) => d.phaseId === ph.id);
                  return (
                    <div key={ph.id} className="rounded-lg border border-border bg-muted/30 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        {editingPhaseId === ph.id ? (
                          <div className="flex flex-1 items-center gap-1.5">
                            <Input className="h-7 flex-1 text-xs" value={editingPhaseName} onChange={(e) => setEditingPhaseName(e.target.value)} maxLength={80} />
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 text-emerald-600"
                              onClick={() => {
                                if (editingPhaseName.trim()) renamePhase(ph.id, editingPhaseName);
                                setEditingPhaseId(null);
                              }}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                            <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditingPhaseId(null)}><X className="h-3.5 w-3.5" /></Button>
                          </div>
                        ) : (
                          <>
                            <span className="text-sm font-medium">{ph.name} <span className="text-xs text-muted-foreground">({phaseDocs.length})</span></span>
                            <div className="flex items-center gap-1">
                              <Button type="button" size="icon" variant="ghost" className="h-6 w-6" onClick={() => { setEditingPhaseId(ph.id); setEditingPhaseName(ph.name); }}><Pencil className="h-3 w-3" /></Button>
                              <Button type="button" size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={() => { if (window.confirm(`Excluir fase "${ph.name}"?`)) deletePhase(ph.id); }}><Trash2 className="h-3 w-3" /></Button>
                            </div>
                          </>
                        )}
                      </div>
                      {phaseDocs.length > 0 && (
                        <ul className="mt-2 space-y-1 border-t border-border/60 pt-2">
                          {phaseDocs.map((d) => (
                            <li key={d.id}>
                              <button
                                type="button"
                                onClick={() => onEdit(d)}
                                className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-card"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <DocTypeBadge type={d.docType} />
                                  <span className="truncate font-medium">{d.title}</span>
                                  <span className="text-[10px] text-muted-foreground">Rev. {revOf(d)}</span>
                                </span>
                                <StatusBadge status={d.status} />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
                <div className="flex gap-2">
                  <Input
                    className="h-8 text-xs"
                    placeholder="Nova fase (ex.: Projeto Básico, FEED)"
                    value={newPhaseByProj[pp.id] ?? ""}
                    onChange={(e) => setNewPhaseByProj((prev) => ({ ...prev, [pp.id]: e.target.value }))}
                    maxLength={80}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs"
                    onClick={() => {
                      const val = (newPhaseByProj[pp.id] ?? "").trim();
                      if (!val) return;
                      addPhase(pp.id, val);
                      setNewPhaseByProj((prev) => ({ ...prev, [pp.id]: "" }));
                      toast.success(`Fase "${val}" adicionada!`);
                    }}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />Fase
                  </Button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
