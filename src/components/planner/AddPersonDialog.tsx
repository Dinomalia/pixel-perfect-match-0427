import { useState } from "react";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { defaultPersonColor, getPersonColor, initials, PERSON_COLOR_PALETTE, useTasks } from "@/lib/tasks";

export function AddPersonDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const { people, addPerson, updatePerson, deletePerson } = useTasks();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [color, setColor] = useState("#2563eb");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editColor, setEditColor] = useState("#2563eb");

  const close = () => {
    setName("");
    setRole("");
    setColor("#2563eb");
    setEditingId(null);
    onClose();
  };

  const save = () => {
    if (!name.trim()) return;
    const p = addPerson(name, role, color);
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
            <span
              style={{ backgroundColor: color }}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-sm font-semibold text-white shadow-xs"
            >
              {name.trim() ? initials(name) : "?"}
            </span>
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="np-name">Nome completo</Label>
              <Input
                id="np-name"
                autoFocus
                placeholder="Carlos Rocha"
                value={name}
                maxLength={80}
                onChange={(e) => {
                  const v = e.target.value;
                  setName(v);
                  if (v.toLowerCase().includes("lucas")) setColor("#ff1493");
                }}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="np-role">Cargo / Disciplina</Label>
            <Input id="np-role" placeholder="Engenheiro de Tubulação" value={role} maxLength={80} onChange={(e) => setRole(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="np-color">Cor no Cronograma</Label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="np-color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-8 w-10 cursor-pointer rounded border border-input bg-background p-0.5"
              />
              {PERSON_COLOR_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: c }}
                  className={`h-6 w-6 rounded-full border-2 transition ${color.toLowerCase() === c.toLowerCase() ? "scale-110 border-foreground" : "border-transparent"}`}
                  title={c === "#ff1493" ? "Rosa choque" : c}
                />
              ))}
            </div>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={close}>Cancelar</Button><Button type="submit" disabled={!name.trim()}>Salvar</Button></DialogFooter>
        </form>
        {people.length > 0 && (
          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Colaboradores cadastrados ({people.length})</p>
            <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
              {people.map((p) => {
                const pColor = getPersonColor(p, people);
                const isEditing = editingId === p.id;
                return (
                  <div key={p.id} className="rounded-md border border-border bg-muted/30 px-2.5 py-1.5 text-xs">
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="color"
                            value={editColor}
                            onChange={(e) => setEditColor(e.target.value)}
                            aria-label="Cor do colaborador"
                            className="h-7 w-8 shrink-0 cursor-pointer rounded border border-input bg-background p-0.5"
                          />
                          <Input className="h-7 flex-1 text-xs" value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Nome" />
                          <Input className="h-7 w-28 text-xs" value={editRole} onChange={(e) => setEditRole(e.target.value)} placeholder="Cargo" />
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-emerald-600"
                            aria-label="Salvar colaborador"
                            onClick={() => {
                              if (!editName.trim()) return;
                              updatePerson(p.id, { name: editName.trim(), role: editRole.trim(), color: editColor });
                              setEditingId(null);
                              toast.success("Colaborador atualizado!");
                            }}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </Button>
                          <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Cancelar" onClick={() => setEditingId(null)}>
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span style={{ backgroundColor: pColor }} className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white">
                            {initials(p.name)}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{p.name}</p>
                            <p className="truncate text-[10px] text-muted-foreground">{p.role}</p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6 text-muted-foreground hover:text-foreground"
                            aria-label={`Editar ${p.name}`}
                            onClick={() => {
                              setEditingId(p.id);
                              setEditName(p.name);
                              setEditRole(p.role);
                              setEditColor(p.color || defaultPersonColor(p.name));
                            }}
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                          {people.length > 1 && (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6 text-muted-foreground hover:text-destructive"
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
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
