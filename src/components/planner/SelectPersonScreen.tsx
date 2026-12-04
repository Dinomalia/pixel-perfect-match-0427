import { useState, type FormEvent } from "react";
import { ArrowRight, KanbanSquare, Loader2, LogOut, Trash2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getPersonColor, initials, PERSON_COLOR_PALETTE, useTasks } from "@/lib/tasks";

export function SelectPersonScreen({
  onSelect,
  onLogout,
}: {
  onSelect: (personId: string) => void;
  onLogout?: (() => void) | undefined;
}) {
  const { people, addPerson, deletePerson, cloudSyncing } = useTasks();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [color, setColor] = useState("#2563eb");

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    const r = role.trim() || "Colaborador";
    if (!n) {
      toast.error("Informe o nome do colaborador");
      return;
    }
    const created = addPerson(n, r, color);
    toast.success(`${created.name} adicionado!`);
    onSelect(created.id);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-card shadow-lg">
        <div className="flex items-center justify-between bg-navy px-6 py-5 text-navy-foreground">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-navy-foreground/10">
              <KanbanSquare className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold leading-tight">ProjectHub</h1>
              <p className="text-xs opacity-75">Selecione seu perfil para continuar</p>
            </div>
          </div>
          {onLogout && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onLogout}
              title="Voltar para o login"
              aria-label="Voltar para o login"
              className="text-navy-foreground/80 hover:bg-navy-foreground/10 hover:text-navy-foreground"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          )}
        </div>

        <div className="space-y-4 p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Users className="h-4 w-4 text-primary" />
                Quem está acessando?
              </h2>
              {cloudSyncing && (
                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin text-primary" />
                  Sincronizando equipe da nuvem...
                </p>
              )}
            </div>
            <Button
              type="button"
              variant={adding ? "secondary" : "outline"}
              size="sm"
              className="h-8 text-xs"
              onClick={() => setAdding((v) => !v)}
            >
              <UserPlus className="mr-1.5 h-3.5 w-3.5" />
              {adding ? "Voltar à lista" : "Novo colaborador"}
            </Button>
          </div>

          {cloudSyncing ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <p className="text-xs font-medium text-muted-foreground">Carregando colaboradores...</p>
            </div>
          ) : adding ? (
            <form onSubmit={handleCreate} className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
              <div className="space-y-1.5">
                <Label htmlFor="new-person-name">Nome completo</Label>
                <Input
                  id="new-person-name"
                  placeholder="Ex.: João Silva"
                  value={name}
                  onChange={(e) => {
                    const v = e.target.value;
                    setName(v);
                    if (v.toLowerCase().includes("lucas")) setColor("#ff1493");
                  }}
                  autoFocus
                  maxLength={80}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-person-role">Cargo / Função</Label>
                <Input
                  id="new-person-role"
                  placeholder="Ex.: Engenheiro Mecânico"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  maxLength={80}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-person-color">Cor no Cronograma</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="new-person-color"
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
                      className={`h-5 w-5 rounded-full border-2 transition ${color.toLowerCase() === c.toLowerCase() ? "scale-110 border-foreground" : "border-transparent"}`}
                    />
                  ))}
                </div>
              </div>
              <Button type="submit" className="w-full">
                Adicionar e entrar
              </Button>
            </form>
          ) : (
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {people.map((p) => (
                <div
                  key={p.id}
                  className="flex w-full items-center gap-2 rounded-lg border border-border bg-card pr-2 transition hover:border-primary/50 hover:bg-accent"
                >
                  <button
                    type="button"
                    onClick={() => onSelect(p.id)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        style={{ backgroundColor: getPersonColor(p, people) }}
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
                      >
                        {initials(p.name)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{p.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{p.role}</p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                  {people.length > 1 && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                      title={`Excluir ${p.name}`}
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
          )}
        </div>
      </div>
    </div>
  );
}
