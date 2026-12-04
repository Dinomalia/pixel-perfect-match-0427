import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Eye, EyeOff, KanbanSquare, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { verifyPlannerPassword } from "@/lib/api/planner.functions";

const AUTH_KEY = "projecthub-auth-v2";
let memoryPassword: string | null = null;

// Project records never belong in persistent browser storage.
export function clearLegacyPlannerCache(): void {
  if (typeof window === "undefined") return;
  for (const key of [AUTH_KEY, "projecthub-auth-v1", "planner-bi-v2", "projecthub-timer-v1"]) {
    try { localStorage.removeItem(key); } catch {}
  }
}

export async function restoreAuthentication(): Promise<boolean> {
  clearLegacyPlannerCache();
  if (typeof window === "undefined") return false;
  let candidate: string | null = null;
  try { candidate = sessionStorage.getItem(AUTH_KEY); } catch {}
  if (!candidate) return false;
  try {
    const result = await verifyPlannerPassword({ data: { password: candidate } });
    if (result.ok) {
      memoryPassword = candidate;
      return true;
    }
  } catch { /* Fail closed when verification is unavailable. */ }
  clearAuthentication();
  return false;
}

export function isAuthenticated(): boolean {
  return typeof window !== "undefined" && memoryPassword !== null;
}

export function getSessionPassword(): string | null {
  return typeof window === "undefined" ? null : memoryPassword;
}

export function clearAuthentication(): void {
  memoryPassword = null;
  clearLegacyPlannerCache();
  try {
    sessionStorage.removeItem(AUTH_KEY);
    sessionStorage.removeItem("projecthub-me-v1");
  } catch {}
}

export function LoginScreen({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [slowLoading, setSlowLoading] = useState(false);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (!loading) {
      setSlowLoading(false);
      return;
    }
    const id = window.setTimeout(() => setSlowLoading(true), 2000);
    return () => window.clearTimeout(id);
  }, [loading]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading || accepted) return;
    const clean = password.trim();
    if (!clean) {
      setError("Informe a senha.");
      return;
    }
    setLoading(true);
    setError("");
    let ok = false;
    try {
      const res = await verifyPlannerPassword({ data: { password: clean } });
      ok = Boolean(res?.ok);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Não foi possível verificar a senha. Tente novamente.");
      setLoading(false);
      return;
    }
    if (ok) {
      memoryPassword = clean;
      try {
        sessionStorage.setItem(AUTH_KEY, clean);
      } catch {}
      setLoading(false);
      setAccepted(true);
      window.setTimeout(() => onSuccess(), 450);
      return;
    }
    setLoading(false);
    setError("Senha incorreta. Tente novamente.");
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm overflow-hidden rounded-xl border border-border bg-card shadow-lg">
        <div className="bg-navy px-6 py-5 text-navy-foreground">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-navy-foreground/10">
              <KanbanSquare className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold leading-tight">ProjectHub</h1>
              <p className="text-xs opacity-75">Gestão de tarefas e projetos</p>
            </div>
          </div>
        </div>
        {accepted ? (
          <div className="flex flex-col items-center justify-center space-y-3 p-8 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-full bg-emerald-500/15 text-emerald-600">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground">Senha confirmada!</h2>
              <p className="text-xs text-muted-foreground">Deu certo! Estamos carregando seu painel...</p>
            </div>
            <div className="flex items-center gap-2 pt-1 text-xs font-medium text-primary">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Preparando workspace...</span>
            </div>
          </div>
        ) : (
        <form onSubmit={submit} action="javascript:void(0)" className="space-y-4 p-6">
          <div className="space-y-1">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Lock className="h-4 w-4 text-muted-foreground" />
              Acesso restrito
            </h2>
            <p className="text-xs text-muted-foreground">Informe a senha para acessar o painel.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="login-password">Senha</Label>
            <div className="relative">
              <Input
                id="login-password"
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError("");
                }}
                placeholder="Digite a senha"
                autoFocus
                disabled={loading || accepted}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Ocultar senha" : "Mostrar senha"}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
              >
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {error && <p className="text-xs font-medium text-destructive">{error}</p>}
            {loading && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                {slowLoading ? "Servidor acordando, aguarde alguns segundos..." : "Verificando senha no servidor..."}
              </p>
            )}
            {accepted && (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Senha aceita! Carregando painel...
              </p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={loading || accepted}>
            {accepted ? (
              <><CheckCircle2 className="mr-2 h-4 w-4" />Senha aceita! Entrando...</>
            ) : loading ? (
              <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Verificando...</>
            ) : (
              "Entrar"
            )}
          </Button>
        </form>
        )}
      </div>
    </div>
  );
}
