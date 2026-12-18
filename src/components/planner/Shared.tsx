import { useState } from "react";
import { AlertTriangle, CalendarDays, ChevronDown, ExternalLink, FolderOpen, Search, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { PRIORITIES, PRIORITY_STYLE, STATUS_STYLE, currentActorId, daysUntil, fmtDate, getPersonColor, getStageColor, getStatusStyle, initials, isNetPath, personById, useTasks, type Priority, type Status, type Task } from "@/lib/tasks";

export function StatusBadge({ status }: { status: Status }) {
  const { stages } = useTasks();
  const st = getStatusStyle(status, stages);
  const customColor = !STATUS_STYLE[status] ? getStageColor(status, stages) : undefined;
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", st.badge)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", !customColor && st.dot)} style={customColor ? { backgroundColor: customColor } : undefined} />
      {status}
    </Badge>
  );
}

export function PriorityBadge({ priority, task }: { priority: Priority; task?: Task }) {
  const { upsertTask } = useTasks();
  if (!task) {
    return <Badge variant="outline" className={cn("font-medium", PRIORITY_STYLE[priority])}>{priority}</Badge>;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <button type="button" title="Alterar prioridade" className="rounded-full transition hover:opacity-80">
          <Badge variant="outline" className={cn("cursor-pointer gap-1 font-medium", PRIORITY_STYLE[priority])}>
            {priority}
            <ChevronDown className="h-2.5 w-2.5 opacity-70" />
          </Badge>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        {PRIORITIES.map((p) => (
          <DropdownMenuItem
            key={p}
            onSelect={(e) => {
              e.stopPropagation();
              upsertTask({ ...task, priority: p });
            }}
          >
            <Badge variant="outline" className={cn("font-medium", PRIORITY_STYLE[p])}>{p}</Badge>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Avatars({ ids, size = "sm" }: { ids: string[]; size?: "sm" | "md" }) {
  return (
    <div className="flex -space-x-2">
      {ids.map((id) => {
        const p = personById(id);
        if (!p) return null;
        return (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <span
                style={{ backgroundColor: getPersonColor(p) }}
                className={cn("grid shrink-0 place-items-center rounded-full border-2 border-card font-semibold text-white", size === "sm" ? "h-7 w-7 text-[10px]" : "h-8 w-8 text-xs")}
              >
                {initials(p.name)}
              </span>
            </TooltipTrigger>
            <TooltipContent><p className="font-medium">{p.name}</p><p className="text-xs opacity-80">{p.role}</p><p className="text-xs opacity-60">{p.email}</p></TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

export function isSoleSelfUnassign(prevAssignees: string[], nextAssignees: string[], actorId: string): boolean {
  return (
    Boolean(actorId && actorId !== "default") &&
    prevAssignees.length === 1 &&
    prevAssignees[0] === actorId &&
    nextAssignees.length === 0
  );
}

export function UnassignConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent onClick={(e) => e.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Remover sua atribuição do card?</AlertDialogTitle>
          <AlertDialogDescription>
            Você é o único responsável por este card. Ao se retirar sem atribuir outra pessoa, o card ficará sem responsável e será movido automaticamente para{" "}
            <strong>Desalocados</strong>. Deseja continuar?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Confirmar e mover para Desalocados</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AssigneePicker({ task }: { task: Task }) {
  const { people, upsertTask } = useTasks();
  const [query, setQuery] = useState("");
  const [popOpen, setPopOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const assigned = task.assignees.map((id) => personById(id)).filter((p) => !!p);
  const filteredPeople = query.trim()
    ? people.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()))
    : people;
  return (
    <>
    <Popover open={popOpen} onOpenChange={(o) => { setPopOpen(o); if (!o) setQuery(""); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          title="Alterar responsáveis"
          aria-label="Alterar responsáveis"
          className="flex -space-x-2 rounded-full transition hover:opacity-85"
        >
          {assigned.length > 0 ? (
            assigned.map((p) => (
              <span
                key={p!.id}
                style={{ backgroundColor: getPersonColor(p!) }}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-card text-[10px] font-semibold text-white"
              >
                {initials(p!.name)}
              </span>
            ))
          ) : (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-dashed border-border bg-muted text-muted-foreground">
              <UserPlus className="h-3.5 w-3.5" />
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2 p-2" onClick={(e) => e.stopPropagation()}>
        <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Responsáveis</p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar colaborador..."
            className="h-7 pl-7 text-xs"
          />
        </div>
        <div className="max-h-52 space-y-0.5 overflow-y-auto">
          {filteredPeople.map((p) => {
            const checked = task.assignees.includes(p.id);
            return (
              <label
                key={p.id}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-muted/60"
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={(c) => {
                    const next = c
                      ? [...task.assignees, p.id]
                      : task.assignees.filter((id) => id !== p.id);
                    if (isSoleSelfUnassign(task.assignees, next, currentActorId())) {
                      setConfirmOpen(true);
                      return;
                    }
                    upsertTask({ ...task, assignees: next });
                  }}
                />
                <span style={{ backgroundColor: getPersonColor(p, people) }} className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-semibold text-white">
                  {initials(p.name)}
                </span>
                <span className="truncate">{p.name}</span>
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
    <UnassignConfirmDialog
      open={confirmOpen}
      onOpenChange={setConfirmOpen}
      onConfirm={() => {
        upsertTask({ ...task, assignees: [] });
        setConfirmOpen(false);
        setPopOpen(false);
        toast.success("Você saiu do card — ele foi movido para Desalocados.");
      }}
    />
    </>
  );
}

export async function copyPath(v: string, msg = "Caminho copiado!") {
  try { await navigator.clipboard.writeText(v); toast.success(msg); } catch { toast.error("Não foi possível copiar"); }
}

export function FolderCopy({ path }: { path?: string | undefined }) {
  if (!path) return null;
  return (
    <button type="button" title={`Copiar caminho da pasta: ${path}`} aria-label="Copiar caminho da pasta" onClick={(e) => { e.stopPropagation(); copyPath(path); }}
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-accent"><FolderOpen className="h-3 w-3" />Pasta</button>
  );
}

export function GedeLink({ url }: { url: string }) {
  if (!url) return null;
  if (isNetPath(url)) return <FolderCopy path={url} />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-accent">
      <ExternalLink className="h-3 w-3" /> GED
    </a>
  );
}

export function DocTypeBadge({ type }: { type: string }) {
  return <span className="inline-flex items-center rounded bg-navy px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-navy-foreground">[{type || "—"}]</span>;
}

export function StatusSelect({ task }: { task: Task }) {
  const { moveTask, stages } = useTasks();
  const curStyle = getStatusStyle(task.status, stages);
  const curCustom = !STATUS_STYLE[task.status] ? getStageColor(task.status, stages) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <button type="button" className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium transition hover:opacity-80", curStyle.badge)}>
          <span className={cn("h-1.5 w-1.5 rounded-full", !curCustom && curStyle.dot)} style={curCustom ? { backgroundColor: curCustom } : undefined} />
          {task.status}<ChevronDown className="h-3 w-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent onClick={(e) => e.stopPropagation()}>
        {stages.map((s) => {
          const st = getStatusStyle(s.name, stages);
          const custom = !STATUS_STYLE[s.name] ? s.color : undefined;
          return (
            <DropdownMenuItem key={s.id} onSelect={(e) => { e.stopPropagation(); moveTask(task.id, s.name); }} className="gap-2">
              <span className={cn("h-2 w-2 rounded-full", !custom && st.dot)} style={custom ? { backgroundColor: custom } : undefined} />{s.name}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DueDate({ task }: { task: Task }) {
  const { upsertTask } = useTasks();
  const [open, setOpen] = useState(false);
  const hasDate = Boolean(task.dueDate?.trim());
  const d = hasDate ? daysUntil(task.dueDate) : Infinity;
  const late = hasDate && task.status !== "Aprovado" && d < 0;
  const soon = hasDate && task.status !== "Aprovado" && d >= 0 && d <= 7;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          title={late ? `Atrasado ${-d} dia(s) · Clique para alterar` : soon ? `Vence em ${d} dia(s) · Clique para alterar` : "Clique para definir ou remover prazo"}
          className={cn(
            "inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs transition hover:bg-accent",
            late ? "font-semibold text-destructive" : soon ? "font-medium text-status-draft-foreground" : "text-muted-foreground",
          )}
        >
          {late ? <AlertTriangle className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
          {hasDate ? fmtDate(task.dueDate) : "Sem prazo"}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 space-y-2 p-2.5" onClick={(e) => e.stopPropagation()}>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Prazo do documento</p>
        <Input
          type="date"
          value={task.dueDate || ""}
          onChange={(e) => {
            upsertTask({ ...task, dueDate: e.target.value });
            setOpen(false);
          }}
          className="h-8 text-xs"
        />
        {hasDate && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 w-full justify-start text-xs text-muted-foreground hover:text-destructive"
            onClick={() => {
              upsertTask({ ...task, dueDate: "" });
              setOpen(false);
            }}
          >
            <X className="mr-1.5 h-3.5 w-3.5" />Remover data (Sem prazo)
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
