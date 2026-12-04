import { useRef, useState } from "react";
import type { CleanMode, CleanReport } from "@/lib/limpa-pdf/watermark";
import { InteractiveEditor } from "./InteractiveEditor";

function formatSize(n: number) {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function LimpaPdfApp() {
  const [tab, setTab] = useState<"structural" | "interactive">("structural");
  const [file, setFile] = useState<File | null>(null);
  const [origUrl, setOrigUrl] = useState<string | null>(null);
  const [result, setResult] = useState<{ url: string; size: number; report: CleanReport } | null>(null);
  const [mode, setMode] = useState<CleanMode>("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    if (origUrl) URL.revokeObjectURL(origUrl);
    if (result) URL.revokeObjectURL(result.url);
    setFile(null);
    setOrigUrl(null);
    setResult(null);
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const process = async (f: File, m: CleanMode) => {
    setBusy(true);
    setError("");
    try {
      const { cleanPdf } = await import("@/lib/limpa-pdf/watermark");
      const { bytes, report } = await cleanPdf(await f.arrayBuffer(), m);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      setResult((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { url, size: bytes.length, report };
      });
    } catch (e) {
      console.error(e);
      setError("Não foi possível processar este PDF.");
    } finally {
      setBusy(false);
    }
  };

  const pick = (f?: File | null) => {
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".pdf") && f.type !== "application/pdf") {
      setError("Envie apenas arquivos .pdf");
      return;
    }
    reset();
    setFile(f);
    setOrigUrl(URL.createObjectURL(f));
    void process(f, mode);
  };

  const changeMode = (m: CleanMode) => {
    setMode(m);
    if (file) void process(file, m);
  };

  const download = () => {
    if (!result || !file) return;
    const a = document.createElement("a");
    a.href = result.url;
    a.download = file.name.replace(/\.pdf$/i, "") + "-limpo.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const rep = result?.report;
  const nothing = rep && !rep.annotsRemoved && !rep.artifactsRemoved && !rep.formCallsRemoved && !rep.layersRemoved;

  return (
    <div className="mx-auto w-full max-w-6xl py-2">
      <header className="mb-6 text-center">
        <h2 className="text-3xl font-bold tracking-tight text-foreground">Limpa PDF</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Remove a marca d&apos;água direto no seu navegador. Nada é enviado a servidores.
        </p>
      </header>

      <div className="mx-auto mb-6 flex w-fit rounded-lg border bg-card p-1">
        {(
          [
            ["structural", "Limpeza Estrutural (1 clique)"],
            ["interactive", "Seleção Interativa"],
          ] as const
        ).map(([v, t]) => (
          <button
            key={v}
            type="button"
            onClick={() => setTab(v)}
            className={`rounded-md px-4 py-2 text-sm transition-colors ${tab === v ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "interactive" ? (
        <InteractiveEditor />
      ) : (
        <>
          <section className="mx-auto max-w-lg space-y-6 rounded-2xl border bg-card p-6 shadow-card">
            <div>
              <Step n={1} label="Arquivo PDF" />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  pick(e.dataTransfer.files?.[0]);
                }}
                className={`mt-3 flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
                  drag ? "border-primary bg-accent" : "border-input hover:border-primary/60 hover:bg-muted"
                }`}
              >
                {file ? (
                  <>
                    <span className="break-all font-medium text-foreground">{file.name}</span>
                    <span className="mt-1 text-xs text-muted-foreground">{formatSize(file.size)} · clique para trocar</span>
                  </>
                ) : (
                  <>
                    <span className="font-medium text-foreground">Arraste um PDF aqui</span>
                    <span className="mt-1 text-xs text-muted-foreground">ou clique para selecionar</span>
                  </>
                )}
              </button>
              <input ref={inputRef} type="file" accept=".pdf,application/pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            </div>

            <div>
              <Step n={2} label="Modo de Limpeza" />
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(
                  [
                    ["auto", "Automático", "Objetos / camadas"],
                    ["last-layer", "Última camada", "Remove a sobreposta"],
                  ] as const
                ).map(([v, t, d]) => (
                  <button
                    key={v}
                    type="button"
                    disabled={busy}
                    onClick={() => changeMode(v)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                      mode === v ? "border-primary bg-accent" : "border-input hover:bg-muted"
                    }`}
                  >
                    <span className="block text-sm font-medium text-foreground">{t}</span>
                    <span className="block text-xs text-muted-foreground">{d}</span>
                  </button>
                ))}
              </div>
              {rep && mode === "last-layer" && rep.maxStreams < 2 && (
                <p className="mt-2 text-xs text-muted-foreground">Este PDF tem só uma camada por página; nada foi removido neste modo.</p>
              )}
            </div>

            {(busy || result) && (
              <div>
                <Step n={3} label="Resultado" />
                {busy ? (
                  <p className="mt-3 text-sm text-muted-foreground">Processando…</p>
                ) : (
                  rep && (
                    <>
                      <p className="mt-3 text-xs text-muted-foreground">
                        {rep.pages} página(s) · {rep.annotsRemoved} anotação(ões) · {rep.artifactsRemoved} artefato(s) ·{" "}
                        {rep.formCallsRemoved} objeto(s) sobreposto(s) · {rep.layersRemoved} camada(s) removida(s) ·{" "}
                        {formatSize(result!.size)}
                      </p>
                      {nothing && (
                        <p className="mt-1 text-xs text-destructive">Nenhuma marca d&apos;água encontrada. Tente o modo &quot;Última camada&quot;.</p>
                      )}
                      <button
                        type="button"
                        onClick={download}
                        className="mt-3 w-full rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-card transition-opacity hover:opacity-90"
                      >
                        Baixar PDF Limpo
                      </button>
                    </>
                  )
                )}
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}

            {file && (
              <button
                type="button"
                onClick={reset}
                disabled={busy}
                className="w-full rounded-lg border border-input px-4 py-2.5 text-sm text-foreground transition-colors hover:bg-muted disabled:opacity-40"
              >
                Limpar / Processar outro arquivo
              </button>
            )}
          </section>

          {origUrl && (
            <section className="mt-8 grid gap-4 md:grid-cols-2">
              <Preview title="Original" url={origUrl} />
              <Preview title="Limpo" url={busy ? null : (result?.url ?? null)} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Preview({ title, url }: { title: string; url: string | null }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <p className="border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">{title}</p>
      {url ? (
        <iframe key={url} src={url} title={title} className="h-[75vh] w-full bg-background" />
      ) : (
        <div className="flex h-[75vh] items-center justify-center text-sm text-muted-foreground">Gerando…</div>
      )}
    </div>
  );
}

function Step({ n, label }: { n: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
        {n}
      </span>
      <span className="text-sm font-medium text-foreground">{label}</span>
    </div>
  );
}
