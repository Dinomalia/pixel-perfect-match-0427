import { useEffect, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { toastDeleted } from "./Trash";
import { Check, Copy, MessageSquare, Pencil, Plus, ShieldAlert, Tag, Trash2, X } from "lucide-react";
import { copyPath, UnassignConfirmDialog, isSoleSelfUnassign } from "./Shared";
import { ChecklistEditor } from "./Checklist";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { PRIORITIES, currentActorId, docLabel, getPersonColor, getSubtagColor, initials, isNetPath, useTasks, type Status, type Task } from "@/lib/tasks";
import { useTaskCommentCounts } from "@/lib/taskChat";
import { TaskChatPanel } from "./TaskChatPanel";
import { cn } from "@/lib/utils";

const schema = z.object({
  title: z.string().trim().min(1, "Informe o título").max(150),
  docType: z.string().trim().min(1, "Selecione o tipo de documento").max(10, "Tipo com até 10 caracteres"),
  gedeUrl: z.string().trim().max(500).refine((v) => !v || isNetPath(v) || /^https?:\/\//i.test(v), "Link GED inválido (use http(s):// ou caminho de rede)"),
  assignees: z.array(z.string()),
  dueDate: z.string(),
  notes: z.string().max(2000),
});

const NEW = "__new__";
const NONE = "__none__";

function parseProjectInput(raw: string): { code: string; name: string } {
  const clean = raw.trim();
  if (!clean) return { code: "", name: "" };
  const sep = clean.match(/^([^\s·—-]+(?:-[^\s·—-]+)*)\s*[·—-]\s+(.+)$/);
  if (sep) {
    return { code: sep[1]!.trim().toUpperCase().slice(0, 40), name: sep[2]!.trim().slice(0, 120) };
  }
  const codePrefix = clean.match(/^([A-Za-z0-9._-]*\d[A-Za-z0-9._-]{1,19})\s+(.+)$/);
  if (codePrefix) {
    return { code: codePrefix[1]!.trim().toUpperCase().slice(0, 40), name: codePrefix[2]!.trim().slice(0, 120) };
  }
  // Nome só com letras/espaços: gera código curto automático e preserva o nome completo
  const generatedCode = clean
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || clean.toUpperCase().slice(0, 32);
  return { code: generatedCode, name: clean.slice(0, 120) };
}

export function TaskDialog({ open, onOpenChange, task, defaultStatus, initialChatOpen, currentPersonId }: { open: boolean; onOpenChange: (o: boolean) => void; task?: Task | null; defaultStatus?: Status; initialChatOpen?: boolean; currentPersonId?: string }) {
  const { people, projects, parentProjects, projectPhases, stages, companies, docTypes, availableSubtags, subtagColors, setSubtagColor, addSubtag, deleteSubtag, addDocType, updateDocType, deleteDocType, upsertTask, addProject, addParentProject, updateProject, deleteProject, addPhase, renamePhase, deletePhase, addCompany, renameCompany, deleteCompany, deleteTask, undo, companyOf, filters } = useTasks();
  const commentCounts = useTaskCommentCounts();
  const [chatOpen, setChatOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"details" | "chat">("details");
  const blank = (): Task => ({
    id: "", title: "", projectCode: "", phaseId: "", docType: "", gedeUrl: "", assignees: [],
    startDate: "", dueDate: "", status: defaultStatus ?? (stages[0]?.name ?? "Elaboração"), priority: "Média", notes: "", sandechCode: "", clientCode: "", subtags: [],
  });
  const [form, setForm] = useState<Task>(blank);
  const [initialSnapshot, setInitialSnapshot] = useState("");
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [newCompany, setNewCompany] = useState("");
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhaseName, setNewPhaseName] = useState("");
  const [editingPhaseName, setEditingPhaseName] = useState("");
  const [renamingPhase, setRenamingPhase] = useState(false);
  const [customType, setCustomType] = useState("");
  const [customTypeName, setCustomTypeName] = useState("");
  const [editingDocType, setEditingDocType] = useState(false);
  const [editTypeCode, setEditTypeCode] = useState("");
  const [editTypeName, setEditTypeName] = useState("");
  const [editingCompany, setEditingCompany] = useState(false);
  const [editCompanyName, setEditCompanyName] = useState("");
  const [editingProject, setEditingProject] = useState(false);
  const [editProjCode, setEditProjCode] = useState("");
  const [editProjName, setEditProjName] = useState("");
  const [newSubtag, setNewSubtag] = useState("");
  const [unassignConfirmOpen, setUnassignConfirmOpen] = useState(false);
  const [unassignConfirmed, setUnassignConfirmed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const f = task ? { ...task } : blank();
    const cid = task ? companyOf(task.projectCode)?.id ?? companies[0]?.id ?? "" : filters.company !== "all" ? filters.company : companies[0]?.id ?? "";
    if (!task) {
      const proj = filters.project !== "all" ? filters.project : projects.find((p) => p.companyId === cid)?.code ?? "";
      f.projectCode = proj;
      if (filters.phase !== "all") f.phaseId = filters.phase;
    }
    setForm(f); setCompanyId(cid); setNewCompany(""); setNewCode(""); setNewName(""); setNewPhaseName(""); setRenamingPhase(false); setEditingPhaseName(""); setCustomType(""); setCustomTypeName(""); setNewSubtag(""); setConfirmDiscardOpen(false); setUnassignConfirmOpen(false); setUnassignConfirmed(false);
    setChatOpen(Boolean(initialChatOpen && f.id));
    setMobileTab(initialChatOpen && f.id ? "chat" : "details");
    setInitialSnapshot(JSON.stringify({ f, cid }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task, defaultStatus, initialChatOpen]);

  const isDirty = Boolean(
    initialSnapshot &&
    (JSON.stringify({ f: form, cid: companyId }) !== initialSnapshot ||
      newCompany.trim() !== "" ||
      newCode.trim() !== "" ||
      newPhaseName.trim() !== "" ||
      customType.trim() !== "" ||
      customTypeName.trim() !== ""),
  );

  const attemptClose = () => {
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onOpenChange(false);
  };

  const set = <K extends keyof Task>(k: K, v: Task[K]) => setForm((f) => ({ ...f, [k]: v }));
  const companyProjects = projects.filter((p) => p.companyId === companyId);
  const selectedParent = parentProjects.find((pp) => pp.code === form.projectCode);
  const availablePhases = selectedParent ? projectPhases.filter((ph) => ph.parentProjectId === selectedParent.id) : [];

  const save = () => {
    let cid = companyId;
    if (cid === NEW) {
      const n = newCompany.trim();
      if (!n || n.length > 80) { toast.error("Informe o nome da nova empresa"); return; }
      cid = addCompany(n);
    }
    if (!cid) { toast.error("Selecione a empresa"); return; }
    let code = form.projectCode;
    let createdParentId: string | undefined;
    if (code === NEW || cid !== companyId) {
      const parsed = parseProjectInput(newCode);
      if (!parsed.code || !parsed.name) { toast.error("Informe o projeto"); return; }
      createdParentId = addParentProject({ code: parsed.code, name: parsed.name, companyId: cid }).id;
      addProject({ code: parsed.code, name: parsed.name, companyId: cid });
      code = parsed.code;
    }
    if (!code) { toast.error("Selecione o projeto"); return; }

    let phaseId = form.phaseId && form.phaseId !== NONE ? form.phaseId : undefined;
    if (form.phaseId === NEW) {
      const targetParentId = createdParentId ?? parentProjects.find((x) => x.code === code)?.id;
      const pn = newPhaseName.trim() || `Fase ${availablePhases.length + 1}`;
      if (targetParentId) phaseId = addPhase(targetParentId, pn).id;
    } else if (renamingPhase && phaseId && editingPhaseName.trim()) {
      renamePhase(phaseId, editingPhaseName.trim());
    }

    const isNewType = form.docType === NEW;
    const docType = isNewType ? customType.trim().toUpperCase() : form.docType;
    if (isNewType && !customTypeName.trim()) { toast.error("Informe o nome do novo tipo"); return; }
    const r = schema.safeParse({ ...form, docType });
    if (!r.success) { toast.error(r.error.issues[0]?.message ?? "Dados inválidos"); return; }
    if (isNewType) addDocType(docType, customTypeName);
    const actorId = currentActorId();
    if (!unassignConfirmed && task && isSoleSelfUnassign(task.assignees, r.data.assignees, actorId)) {
      setUnassignConfirmOpen(true);
      return;
    }
    const hasRework = (form.qualityRework ?? 0) > 0;
    const qualityReworkAt = hasRework ? (form.qualityReworkAt || new Date().toISOString().slice(0, 10)) : undefined;
    upsertTask({
      ...form,
      ...r.data,
      projectCode: code,
      phaseId,
      sandechCode: form.sandechCode?.trim() || undefined,
      clientCode: form.clientCode?.trim() || undefined,
      qualityReworkAt,
      subtags: form.subtags ?? [],
      id: form.id || `t${Date.now()}`,
    });
    toast.success(form.id ? "Documento atualizado" : "Documento criado");
    onOpenChange(false);
  };

  const showNewProject = form.projectCode === NEW || companyId === NEW;
  const chatCount = form.id ? (commentCounts[form.id] ?? 0) : 0;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) attemptClose(); else onOpenChange(true); }}>
      <DialogContent className={cn("max-h-[90vh] overflow-hidden p-0", chatOpen && form.id ? "sm:max-w-5xl" : "sm:max-w-3xl")}>
        <div className={cn("flex max-h-[90vh] flex-col", chatOpen && form.id && "lg:grid lg:grid-cols-[1fr_360px]")}>
          <div className={cn("flex max-h-[90vh] flex-col overflow-y-auto p-6", chatOpen && form.id && mobileTab === "chat" && "hidden lg:flex")}>
            <DialogHeader className="flex flex-row items-center justify-between gap-2 pr-8">
              <DialogTitle>{form.id ? "Editar documento" : "Novo documento"}</DialogTitle>
              {form.id && (
                <Button
                  type="button"
                  size="sm"
                  variant={chatOpen ? "default" : "outline"}
                  className="h-8 gap-1.5"
                  onClick={() => {
                    const next = !chatOpen;
                    setChatOpen(next);
                    if (next) setMobileTab("chat");
                  }}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Chat</span>
                  <span className={cn("rounded-full px-1.5 py-0.2 text-[10px] font-bold", chatOpen ? "bg-primary-foreground/20 text-primary-foreground" : "bg-primary/15 text-primary")}>
                    {chatCount}
                  </span>
                </Button>
              )}
            </DialogHeader>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label>1. Empresa / Cliente</Label>
                <div className="flex min-w-0 items-center gap-1.5">
                  <Select value={companyId} onValueChange={(v) => { setCompanyId(v); setEditingCompany(false); set("projectCode", projects.find((p) => p.companyId === v)?.code ?? (v === NEW ? NEW : "")); set("phaseId", ""); }}>
                    <SelectTrigger className="min-w-0 flex-1 [&>span]:truncate"><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      {companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                      <SelectItem value={NEW}>+ Nova empresa</SelectItem>
                    </SelectContent>
                  </Select>
                  {companyId && companyId !== NEW && (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-9 w-9 shrink-0"
                        title="Editar empresa"
                        aria-label="Editar empresa"
                        onClick={() => {
                          const cur = companies.find((c) => c.id === companyId);
                          setEditCompanyName(cur?.name ?? "");
                          setEditingCompany((v) => !v);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {companies.length > 1 && (
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-9 w-9 shrink-0 text-destructive hover:text-destructive"
                          title="Excluir empresa"
                          aria-label="Excluir empresa"
                          onClick={() => {
                            const cur = companies.find((c) => c.id === companyId);
                            if (window.confirm(`Deseja excluir a empresa "${cur?.name}"?`)) {
                              const removed = companyId;
                              const next = companies.find((c) => c.id !== removed)?.id ?? "";
                              deleteCompany(removed);
                              setCompanyId(next);
                              setEditingCompany(false);
                              toast.success("Empresa excluída");
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </>
                  )}
                </div>
                {editingCompany && companyId && companyId !== NEW && (
                  <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/30 p-2">
                    <Input
                      className="h-8 flex-1 text-xs"
                      placeholder="Nome da empresa"
                      value={editCompanyName}
                      onChange={(e) => setEditCompanyName(e.target.value)}
                      maxLength={80}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-emerald-600"
                      aria-label="Salvar empresa"
                      onClick={() => {
                        if (!editCompanyName.trim()) { toast.error("Informe o nome da empresa"); return; }
                        renameCompany(companyId, editCompanyName);
                        setEditingCompany(false);
                        toast.success("Empresa atualizada!");
                      }}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancelar edição da empresa" onClick={() => setEditingCompany(false)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label>2. Projeto</Label>
                <div className="flex min-w-0 items-center gap-1.5">
                  <Select value={companyId === NEW ? NEW : form.projectCode} onValueChange={(v) => { set("projectCode", v); set("phaseId", ""); setRenamingPhase(false); setEditingProject(false); }} disabled={companyId === NEW}>
                    <SelectTrigger className="min-w-0 flex-1 [&>span]:truncate"><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      {companyProjects.map((p) => <SelectItem key={p.code} value={p.code}>{p.code} · {p.name}</SelectItem>)}
                      <SelectItem value={NEW}>+ Novo projeto</SelectItem>
                    </SelectContent>
                  </Select>
                  {companyId !== NEW && form.projectCode && form.projectCode !== NEW && (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-9 w-9 shrink-0"
                        title="Editar projeto"
                        aria-label="Editar projeto"
                        onClick={() => {
                          const cur = projects.find((p) => p.code === form.projectCode);
                          setEditProjCode(cur ? (cur.code.toUpperCase() === cur.name.toUpperCase() ? cur.code : `${cur.code} - ${cur.name}`) : form.projectCode);
                          setEditingProject((v) => !v);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {projects.length > 1 && (
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-9 w-9 shrink-0 text-destructive hover:text-destructive"
                          title="Excluir projeto"
                          aria-label="Excluir projeto"
                          onClick={() => {
                            if (window.confirm(`Deseja excluir o projeto "${form.projectCode}"?`)) {
                              const removed = form.projectCode;
                              const next = projects.find((p) => p.code !== removed)?.code ?? "";
                              deleteProject(removed);
                              set("projectCode", next);
                              setEditingProject(false);
                              toast.success("Projeto excluído");
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </>
                  )}
                </div>
                {editingProject && form.projectCode && form.projectCode !== NEW && (
                  <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/30 p-2">
                    <Input
                      className="h-8 flex-1 text-xs"
                      placeholder="Ex.: PRJ-1600 - Nome do projeto"
                      value={editProjCode}
                      onChange={(e) => setEditProjCode(e.target.value)}
                      maxLength={120}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-emerald-600"
                      aria-label="Salvar projeto"
                      onClick={() => {
                        const parsed = parseProjectInput(editProjCode);
                        if (!parsed.code) { toast.error("Informe o projeto"); return; }
                        updateProject(form.projectCode, parsed.code, parsed.name);
                        set("projectCode", parsed.code);
                        setEditingProject(false);
                        toast.success("Projeto atualizado!");
                      }}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancelar edição do projeto" onClick={() => setEditingProject(false)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              {companyId === NEW && <div className="sm:col-span-2 space-y-1.5"><Label>Nome da nova empresa</Label><Input value={newCompany} onChange={(e) => setNewCompany(e.target.value)} maxLength={80} /></div>}
              {showNewProject && (
                <div className="sm:col-span-2 space-y-1.5">
                  <Label>Projeto (código e nome juntos)</Label>
                  <Input placeholder="Ex.: PRJ-1600 - Adequação de Compressores" value={newCode} onChange={(e) => setNewCode(e.target.value)} maxLength={120} />
                </div>
              )}
              <div className="sm:col-span-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Fase / Parte do Projeto (opcional)</Label>
                  {form.phaseId && form.phaseId !== NEW && form.phaseId !== NONE && (
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline"
                      onClick={() => {
                        const cur = availablePhases.find((p) => p.id === form.phaseId);
                        setEditingPhaseName(cur?.name ?? "");
                        setRenamingPhase((r) => !r);
                      }}
                    >
                      {renamingPhase ? "Cancelar renomeação" : "Renomear fase selecionada"}
                    </button>
                  )}
                </div>
                <div className="flex min-w-0 items-center gap-1.5">
                  <Select value={form.phaseId || NONE} onValueChange={(v) => { set("phaseId", v === NONE ? "" : v); setRenamingPhase(false); }}>
                    <SelectTrigger className="min-w-0 flex-1 [&>span]:truncate"><SelectValue placeholder="Selecione a fase" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Sem fase definida</SelectItem>
                      {availablePhases.map((ph) => <SelectItem key={ph.id} value={ph.id}>{ph.name}</SelectItem>)}
                      <SelectItem value={NEW}>+ Nova fase (ex: Projeto Básico, FEED)</SelectItem>
                    </SelectContent>
                  </Select>
                  {form.phaseId && form.phaseId !== NEW && form.phaseId !== NONE && (
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      className="h-9 w-9 shrink-0 text-destructive hover:text-destructive"
                      title="Excluir fase"
                      aria-label="Excluir fase"
                      onClick={() => {
                        const cur = availablePhases.find((p) => p.id === form.phaseId);
                        if (window.confirm(`Deseja excluir a fase "${cur?.name}"?`)) {
                          deletePhase(form.phaseId!);
                          set("phaseId", "");
                          setRenamingPhase(false);
                          toast.success("Fase excluída");
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
                {form.phaseId === NEW && (
                  <Input placeholder="Nome da nova fase (opcional, ex: Projeto Detalhado)" value={newPhaseName} onChange={(e) => setNewPhaseName(e.target.value)} maxLength={80} />
                )}
                {renamingPhase && form.phaseId && form.phaseId !== NEW && (
                  <Input placeholder="Novo nome da fase" value={editingPhaseName} onChange={(e) => setEditingPhaseName(e.target.value)} maxLength={80} />
                )}
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label>3. Tipo de documento</Label>
                <div className="flex min-w-0 items-center gap-1.5">
                  <Select value={form.docType} onValueChange={(v) => { set("docType", v); setEditingDocType(false); }}>
                    <SelectTrigger className="min-w-0 flex-1 [&>span]:truncate"><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      {docTypes.map((d) => <SelectItem key={d} value={d}>{d} — {docLabel(d)}</SelectItem>)}
                      <SelectItem value={NEW}>+ Tipo customizado</SelectItem>
                    </SelectContent>
                  </Select>
                  {form.docType && form.docType !== NEW && (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        className="h-9 w-9 shrink-0"
                        title="Editar tipo de documento"
                        aria-label="Editar tipo de documento"
                        onClick={() => {
                          setEditTypeCode(form.docType);
                          setEditTypeName(docLabel(form.docType));
                          setEditingDocType((v) => !v);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {docTypes.length > 1 && (
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-9 w-9 shrink-0 text-destructive hover:text-destructive"
                          title="Excluir tipo de documento"
                          aria-label="Excluir tipo de documento"
                          onClick={() => {
                            if (window.confirm(`Deseja excluir o tipo "${form.docType} — ${docLabel(form.docType)}"?`)) {
                              const removed = form.docType;
                              const next = docTypes.find((d) => d !== removed) ?? "";
                              deleteDocType(removed);
                              set("docType", next);
                              setEditingDocType(false);
                              toast.success(`Tipo ${removed} excluído`);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </>
                  )}
                </div>
                {editingDocType && form.docType && form.docType !== NEW && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-muted/30 p-2">
                    <Input
                      className="h-8 w-24 text-xs uppercase"
                      placeholder="Sigla"
                      value={editTypeCode}
                      onChange={(e) => setEditTypeCode(e.target.value)}
                      maxLength={10}
                    />
                    <Input
                      className="h-8 min-w-[140px] flex-1 text-xs"
                      placeholder="Nome do tipo"
                      value={editTypeName}
                      onChange={(e) => setEditTypeName(e.target.value)}
                      maxLength={60}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-emerald-600"
                      aria-label="Salvar tipo"
                      onClick={() => {
                        const c = editTypeCode.trim().toUpperCase();
                        const n = editTypeName.trim();
                        if (!c || !n) { toast.error("Informe sigla e nome do tipo"); return; }
                        updateDocType(form.docType, c, n);
                        set("docType", c);
                        setEditingDocType(false);
                        toast.success("Tipo de documento atualizado!");
                      }}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancelar edição do tipo" onClick={() => setEditingDocType(false)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              {form.docType === NEW ? (
                <>
                  <div className="space-y-1.5"><Label>Sigla do novo tipo</Label><Input placeholder="ex.: ADF" value={customType} onChange={(e) => setCustomType(e.target.value)} maxLength={10} /></div>
                  <div className="sm:col-span-2 space-y-1.5"><Label>Nome do novo tipo</Label><Input placeholder="ex.: Análise de Falhas" value={customTypeName} onChange={(e) => setCustomTypeName(e.target.value)} maxLength={60} /></div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5"><Label>Data de Início</Label><Input type="date" value={form.startDate ?? ""} onChange={(e) => set("startDate", e.target.value)} /></div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Prazo (opcional)</Label>
                      {form.dueDate && (
                        <button type="button" onClick={() => set("dueDate", "")} className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-destructive">
                          <X className="h-3 w-3" />Sem prazo
                        </button>
                      )}
                    </div>
                    <Input type="date" value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
                  </div>
                </div>
              )}
              <div className="sm:col-span-2 space-y-1.5"><Label>Título do documento</Label><Input value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={150} /></div>
              {form.docType === NEW && (
                <div className="sm:col-span-2 grid grid-cols-2 gap-2">
                  <div className="space-y-1.5"><Label>Data de Início</Label><Input type="date" value={form.startDate ?? ""} onChange={(e) => set("startDate", e.target.value)} /></div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Prazo (opcional)</Label>
                      {form.dueDate && (
                        <button type="button" onClick={() => set("dueDate", "")} className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-destructive">
                          <X className="h-3 w-3" />Sem prazo
                        </button>
                      )}
                    </div>
                    <Input type="date" value={form.dueDate} onChange={(e) => set("dueDate", e.target.value)} />
                  </div>
                </div>
              )}
              <div className="space-y-1.5"><Label>Código SANDECH</Label><Input placeholder="ex.: SND-1420-MD-001" value={form.sandechCode ?? ""} onChange={(e) => set("sandechCode", e.target.value)} maxLength={60} /></div>
              <div className="space-y-1.5"><Label>Código Cliente</Label><Input placeholder="ex.: CLI-MD-101" value={form.clientCode ?? ""} onChange={(e) => set("clientCode", e.target.value)} maxLength={60} /></div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={(v) => set("status", v as Status)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{stages.map((s) => <SelectItem key={s.id} value={s.name}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Prioridade</Label>
                <Select value={form.priority} onValueChange={(v) => set("priority", v as Task["priority"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{PRIORITIES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2 space-y-1.5"><Label>Link GED</Label><Input placeholder="https://... ou \\servidor\..." value={form.gedeUrl} onChange={(e) => set("gedeUrl", e.target.value)} /></div>
              <div className="sm:col-span-2 space-y-1.5"><Label>Caminho da pasta (rede)</Label><div className="flex gap-2"><Input className="font-mono text-xs" placeholder="\\servidor\projetos\..." value={form.folderPath ?? ""} onChange={(e) => set("folderPath", e.target.value)} /><Button type="button" variant="outline" size="icon" aria-label="Copiar caminho" disabled={!(form.folderPath || (isNetPath(form.gedeUrl) && form.gedeUrl))} onClick={() => copyPath(form.folderPath || form.gedeUrl)}><Copy className="h-4 w-4" /></Button></div></div>
              <div className="sm:col-span-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label>Colaboradores</Label>
                  {form.assignees.length === 0 && (
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      Desalocado / Sem responsável
                    </span>
                  )}
                </div>
                <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-2">
                  {people.map((p) => (
                    <label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={form.assignees.includes(p.id)}
                        onCheckedChange={(c) => {
                          const next = c ? [...form.assignees, p.id] : form.assignees.filter((x) => x !== p.id);
                          if (!c && isSoleSelfUnassign(form.assignees, next, currentActorId())) {
                            setUnassignConfirmOpen(true);
                            return;
                          }
                          setUnassignConfirmed(false);
                          set("assignees", next);
                        }}
                      />
                      <span style={{ backgroundColor: getPersonColor(p, people) }} className="grid h-6 w-6 place-items-center rounded-full text-[10px] font-semibold text-white">{initials(p.name)}</span>
                      <span className="min-w-0 truncate">{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-2 space-y-3 rounded-md border border-status-rework/50 bg-status-rework/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={(form.qualityRework ?? 0) > 0}
                    onClick={() => {
                      const active = (form.qualityRework ?? 0) > 0;
                      if (active) {
                        setForm((f) => ({ ...f, qualityRework: 0, qualityReworkAt: undefined }));
                      } else {
                        setForm((f) => ({ ...f, qualityRework: 1, qualityReworkAt: f.qualityReworkAt || new Date().toISOString().slice(0, 10) }));
                      }
                    }}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-semibold transition",
                      (form.qualityRework ?? 0) > 0
                        ? "border-status-rework bg-status-rework text-white shadow-xs"
                        : "border-status-rework/40 bg-background text-status-rework hover:bg-status-rework/10",
                    )}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Retrabalho Qualidade: {(form.qualityRework ?? 0) > 0 ? "Ativo" : "Inativo"}</span>
                  </button>
                  <span className="text-[11px] text-muted-foreground">Independente da subtag &quot;Retrabalho&quot; · Contabiliza no Índice de Retrabalho</span>
                </div>
                {(form.qualityRework ?? 0) > 0 && (
                  <div className="grid gap-3 sm:grid-cols-[120px_150px_1fr]">
                    <div className="space-y-1.5"><Label>Qtd. Ocorrências</Label><Input type="number" min={1} max={99} value={form.qualityRework ?? 1} onChange={(e) => { const v = Math.max(0, Math.min(99, Number(e.target.value) || 0)); set("qualityRework", v); if (v > 0 && !form.qualityReworkAt) set("qualityReworkAt", new Date().toISOString().slice(0, 10)); }} /></div>
                    <div className="space-y-1.5"><Label>Data do Retrabalho</Label><Input type="date" value={form.qualityReworkAt ?? ""} onChange={(e) => set("qualityReworkAt", e.target.value || undefined)} /></div>
                    <div className="space-y-1.5"><Label>Motivo do Retrabalho Qualidade</Label><Input value={form.qualityReworkNote ?? ""} onChange={(e) => set("qualityReworkNote", e.target.value)} maxLength={300} placeholder="Ex.: inconsistência de tag, norma não atendida" /></div>
                  </div>
                )}
              </div>
              <div className="sm:col-span-2 space-y-2">
                <Label className="flex items-center gap-1.5"><Tag className="h-3.5 w-3.5" />Subtags (ex.: HOLD)</Label>
                <div className="flex flex-wrap gap-1.5">
                  {availableSubtags.map((tag) => {
                    const active = (form.subtags ?? []).some((s) => s.toLowerCase() === tag.toLowerCase());
                    const color = getSubtagColor(tag, subtagColors);
                    return (
                      <span key={tag} className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/20 pr-1">
                        <button
                          type="button"
                          onClick={() => {
                            const prev = form.subtags ?? [];
                            set("subtags", active ? prev.filter((s) => s.toLowerCase() !== tag.toLowerCase()) : [...prev, tag]);
                          }}
                          style={active ? { borderColor: color, backgroundColor: `${color}24`, color } : undefined}
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-xs font-medium transition",
                            !active && "border-transparent text-muted-foreground hover:bg-accent",
                          )}
                        >
                          {tag}
                        </button>
                        <label
                          title={`Alterar cor da subtag ${tag}`}
                          className="relative inline-block h-3.5 w-3.5 shrink-0 cursor-pointer rounded-full border border-black/20 shadow-xs"
                          style={{ backgroundColor: color }}
                        >
                          <input
                            type="color"
                            value={color}
                            onChange={(e) => setSubtagColor(tag, e.target.value)}
                            aria-label={`Alterar cor da subtag ${tag}`}
                            className="sr-only"
                          />
                        </label>
                        {tag.toUpperCase() !== "HOLD" && tag.toLowerCase() !== "retrabalho" && (
                          <button
                            type="button"
                            title={`Excluir subtag ${tag}`}
                            aria-label={`Excluir subtag ${tag}`}
                            onClick={() => {
                              if (window.confirm(`Excluir a subtag "${tag}"?`)) {
                                deleteSubtag(tag);
                                set("subtags", (form.subtags ?? []).filter((s) => s.toLowerCase() !== tag.toLowerCase()));
                              }
                            }}
                            className="rounded-full p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Nova subtag (ex.: Aguardando Cliente)"
                    value={newSubtag}
                    onChange={(e) => setNewSubtag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const created = addSubtag(newSubtag);
                        if (created) {
                          const prev = form.subtags ?? [];
                          if (!prev.some((s) => s.toLowerCase() === created.toLowerCase())) set("subtags", [...prev, created]);
                          setNewSubtag("");
                        }
                      }
                    }}
                    maxLength={40}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const created = addSubtag(newSubtag);
                      if (!created) return;
                      const prev = form.subtags ?? [];
                      if (!prev.some((s) => s.toLowerCase() === created.toLowerCase())) set("subtags", [...prev, created]);
                      setNewSubtag("");
                    }}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />Criar subtag
                  </Button>
                </div>
              </div>
              <div className="sm:col-span-2 space-y-1.5"><Label>Descrição / Observações</Label><Textarea rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} maxLength={2000} /></div>
              <div className="border-t border-border pt-4 sm:col-span-2"><ChecklistEditor task={form} onUpdate={(patch) => setForm((previous) => ({ ...previous, ...patch }))} /></div>
            </div>
            <DialogFooter className="mt-4 gap-2">
              {form.id && <Button variant="outline" className="mr-auto text-destructive" onClick={() => { deleteTask(form.id); onOpenChange(false); toastDeleted("Documento movido para a Lixeira", undo); }}>Excluir</Button>}
              <Button variant="outline" onClick={attemptClose}>Cancelar</Button>
              <Button onClick={save}>Salvar</Button>
            </DialogFooter>
          </div>
          {chatOpen && form.id && (
            <div className="flex max-h-[90vh] flex-col border-t border-border lg:border-l lg:border-t-0">
              <div className="flex items-center gap-1 border-b border-border bg-muted/40 p-2 lg:hidden">
                <Button type="button" size="sm" variant={mobileTab === "details" ? "default" : "ghost"} className="h-7 flex-1 text-xs" onClick={() => setMobileTab("details")}>
                  Detalhes
                </Button>
                <Button type="button" size="sm" variant={mobileTab === "chat" ? "default" : "ghost"} className="h-7 flex-1 text-xs" onClick={() => setMobileTab("chat")}>
                  Chat ({chatCount})
                </Button>
              </div>
              <TaskChatPanel
                taskId={form.id}
                currentPersonId={currentPersonId}
                onClose={() => { setChatOpen(false); setMobileTab("details"); }}
                className={cn(mobileTab !== "chat" && "hidden lg:flex")}
              />
            </div>
          )}
        </div>
        {confirmDiscardOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl">
              <div className="space-y-1">
                <h3 className="text-base font-semibold">Alterações não salvas</h3>
                <p className="text-sm text-muted-foreground">Você fez alterações neste documento. Deseja salvar antes de sair?</p>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDiscardOpen(false)}>Continuar editando</Button>
                <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => { setConfirmDiscardOpen(false); onOpenChange(false); }}>Descartar</Button>
                <Button type="button" size="sm" onClick={() => { setConfirmDiscardOpen(false); save(); }}>Salvar alterações</Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
      <UnassignConfirmDialog
        open={unassignConfirmOpen}
        onOpenChange={setUnassignConfirmOpen}
        onConfirm={() => {
          setUnassignConfirmed(true);
          set("assignees", []);
          setUnassignConfirmOpen(false);
          toast.info("Você saiu do card — ele será movido para Desalocados ao salvar.");
        }}
      />
    </Dialog>
  );
}
