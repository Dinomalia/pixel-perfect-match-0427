import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { initials, useTasks } from "@/lib/tasks";

export function AddPersonDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const { people, addPerson, deletePerson } = useTasks();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const close = () => { setName(""); setRole(""); onClose(); };
  const save = () => {
    if (!name.trim()) return;
    const p = addPerson(name, role);
    onAdded(p.id);
    toast.success(`${p.name} adicionado(a)`);
    close();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Adicionar colaborador</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{name.trim() ? initials(name) : "?"}</span>
            <div className="flex-1 space-y-1.5"><Label htmlFor="np-name">Nome completo</Label><Input id="np-name" autoFocus placeholder="Carlos Rocha" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="np-role">Cargo / Disciplina</Label><Input id="np-role" placeholder="Engenheiro de Tubulação" value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} /></div>
          <DialogFooter><Button type="button" variant="outline" onClick={close}>Cancelar</Button><Button type="submit" disabled={!name.trim()}>Salvar</Button></DialogFooter>
        </form>
        {people.length > 0 && (
          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Colaboradores cadastrados ({people.length})</p>
            <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
              {people.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-1.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">{initials(p.name)}</span>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="truncate text-[10px] text-muted-foreground">{p.role}</p>
                    </div>
                  </div>
                  {people.length > 1 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Excluir ${p.name}`}
                      onClick={() => {
                        if (window.confirm(`Deseja excluir o colaborador "${p.name}"?`)) {
                          deletePerson(p.id);
                          toast.success(`${p.name} removido(a)`);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
