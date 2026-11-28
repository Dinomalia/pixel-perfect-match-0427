import { useMemo, useState } from "react";
import { CheckCircle2, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fmtDate, revOf, useTasks, type Task } from "@/lib/tasks";
import { DocTypeBadge } from "./Shared";

export function CompletedTasksDialog({
  open,
  onClose,
  onEdit,
}: {
  open: boolean;
  onClose: () => void;
  onEdit: (t: Task) => void;
}) {
  const { filtered, companyOf, toggleCompleteTask } = useTasks();
  const [search, setSearch] = useState("");

  const completed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return filtered
      .filter((t) => !!t.completedAt)
      .filter((t) => !q || `${t.title} ${t.projectCode} ${t.sandechCode ?? ""} ${t.clientCode ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  }, [filtered, search]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            Documentos Concluídos ({completed.length})
          </DialogTitle>
          <DialogDescription>
            Cards concluídos ficam arquivados aqui para manter o quadro limpo. Você pode reabrir qualquer documento a qualquer momento.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Filtrar concluídos por título, projeto ou código SANDECH..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-border">
          {completed.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">Nenhum documento concluído.</p>
          ) : (
            <ul className="divide-y divide-border">
              {completed.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 hover:bg-muted/30">
                  <div className="min-w-0 flex-1 cursor-pointer" onClick={() => { onClose(); onEdit(t); }}>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="font-semibold uppercase">{companyOf(t.projectCode)?.name} · {t.projectCode}</span>
                      <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground">Rev. {revOf(t)}</span>
                      <DocTypeBadge type={t.docType} />
                      {t.sandechCode && <span className="font-mono">{t.sandechCode}</span>}
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold">{t.title}</p>
                    <p className="text-xs text-muted-foreground">
                      Concluído em {fmtDate((t.completedAt ?? "").slice(0, 10))}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      toggleCompleteTask(t.id);
                      toast.success("Documento reaberto e movido de volta ao quadro");
                    }}
                  >
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" />Reabrir
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
