import { useCallback, useEffect, useRef, useState } from "react";
import { brush, clearTintInRect, removeColor, type FillMode, type Rect, type RGB } from "@/lib/limpa-pdf/pixel-tools";
import type { RasterPage } from "@/lib/limpa-pdf/pdf-raster";
import type { PdfObjectItem } from "@/lib/limpa-pdf/watermark";

type Tool = "picker" | "rect" | "brush";
const MAX_HISTORY = 25;
const clone = (i: ImageData) => new ImageData(new Uint8ClampedArray(i.data), i.width, i.height);

export function InteractiveEditor({
  sharedFile,
  onSharedFileChange,
  onClearShared,
}: {
  sharedFile?: File | null;
  onSharedFileChange?: (f: File) => void;
  onClearShared?: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<RasterPage[]>([]);
  const [pdfObjects, setPdfObjects] = useState<PdfObjectItem[]>([]);
  const [selectedObjIds, setSelectedObjIds] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [tool, setTool] = useState<Tool>("picker");
  const [tol, setTol] = useState(15);
  const [size, setSize] = useState(12);
  const [fill, setFill] = useState<FillMode>("white");
  const [picked, setPicked] = useState<RGB | null>(null);
  const [busy, setBusy] = useState("");
  const [, force] = useState(0);
  const [sel, setSel] = useState<Rect | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const painting = useRef(false);
  const loadedFileRef = useRef<File | null>(null);
  const page = pages[idx]!;

  useEffect(() => {
    const clearMem = () => {
      loadedFileRef.current = null;
      setFile(null);
      setPages([]);
      setPdfObjects([]);
      setSelectedObjIds([]);
      setPicked(null);
      setSel(null);
      if (inputRef.current) inputRef.current.value = "";
    };
    window.addEventListener("pagehide", clearMem);
    return () => {
      window.removeEventListener("pagehide", clearMem);
      clearMem();
    };
  }, []);

  const draw = useCallback(() => {
    const downloadWithoutObjects = async () => {
    if (!file || selectedObjIds.length === 0) return;
    setBusy("Removendo objetos selecionados…");
    try {
      const { removeSelectedPdfObjects } = await import("@/lib/limpa-pdf/watermark");
      const bytes = await removeSelectedPdfObjects(await file.arrayBuffer(), selectedObjIds);
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name.replace(/\.pdf$/i, "") + "-sem-objetos.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } finally {
      setBusy("");
    }
  };

  const c = canvasRef.current;
    if (!c || !page) return;
    if (c.width !== page.current.width) c.width = page.current.width;
    if (c.height !== page.current.height) c.height = page.current.height;
    c.getContext("2d")!.putImageData(page.current, 0, 0);
  }, [page]);
  useEffect(draw, [draw]);

  const snapshot = () => {
    page.history.push(clone(page.current));
    if (page.history.length > MAX_HISTORY) page.history.shift();
  };
  const commit = () => {
    draw();
    force((n) => n + 1);
  };
  const undo = useCallback(() => {
    const prev = page?.history.pop();
    if (!prev) return;
    page.current = prev;
    commit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, draw]);
  const resetPage = () => {
    if (!page) return;
    snapshot();
    page.current = clone(page.original);
    commit();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  const load = useCallback(async (f?: File | null, notifyParent = true) => {
    if (!f) return;
    loadedFileRef.current = f;
    setFile(f);
    if (notifyParent) onSharedFileChange?.(f);
    setPages([]);
    setPdfObjects([]);
    setSelectedObjIds([]);
    setIdx(0);
    setPicked(null);
    setBusy("Renderizando páginas…");
    try {
      const buf = await f.arrayBuffer();
      const [{ renderPdf }, { inspectPdfObjects }] = await Promise.all([
        import("@/lib/limpa-pdf/pdf-raster"),
        import("@/lib/limpa-pdf/watermark"),
      ]);
      const [rendered, objs] = await Promise.all([renderPdf(buf.slice(0)), inspectPdfObjects(buf.slice(0))]);
      setPages(rendered);
      setPdfObjects(objs);
    } catch (e) {
      console.error(e);
      alert("Não foi possível abrir este PDF.");
    } finally {
      setBusy("");
    }
  }, [onSharedFileChange]);

  useEffect(() => {
    if (sharedFile && sharedFile !== loadedFileRef.current) {
      void load(sharedFile, false);
    } else if (sharedFile === null && loadedFileRef.current !== null) {
      loadedFileRef.current = null;
      setFile(null);
      setPages([]);
      setPdfObjects([]);
      setSelectedObjIds([]);
    }
  }, [sharedFile, load]);

  const pos = (e: React.PointerEvent) => {
    const c = canvasRef.current!;
    const b = c.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * c.width, y: ((e.clientY - b.top) / b.height) * c.height };
  };

  const applyColor = (target: RGB, t = tol) => {
    snapshot();
    removeColor(page.current, target, t, fill);
    commit();
  };

  const onDown = (e: React.PointerEvent) => {
    if (!page) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = pos(e);
    if (tool === "picker") {
      const i = (Math.floor(p.y) * page.current.width + Math.floor(p.x)) * 4;
      const d = page.current.data;
      const c: RGB = [d[i]!, d[i + 1]!, d[i + 2]!];
      setPicked(c);
      applyColor(c);
    } else if (tool === "rect") {
      drag.current = p;
      setSel({ x: p.x, y: p.y, w: 0, h: 0 });
    } else {
      snapshot();
      painting.current = true;
      brush(page.current, p.x, p.y, size * (page.current.width / canvasRef.current!.getBoundingClientRect().width) / 2, fill);
      draw();
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!page) return;
    const p = pos(e);
    if (tool === "rect" && drag.current) {
      const s = drag.current;
      setSel({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
    } else if (tool === "brush" && painting.current) {
      brush(page.current, p.x, p.y, size * (page.current.width / canvasRef.current!.getBoundingClientRect().width) / 2, fill);
      draw();
    }
  };
  const onUp = () => {
    if (tool === "rect" && drag.current && sel && sel.w > 3 && sel.h > 3) {
      snapshot();
      if (picked) removeColor(page.current, picked, tol, fill, sel);
      else clearTintInRect(page.current, sel, fill);
      commit();
    }
    drag.current = null;
    setSel(null);
    if (painting.current) commit();
    painting.current = false;
  };

  const download = async () => {
    if (!file) return;
    setBusy("Gerando PDF…");
    try {
      const { exportPdf } = await import("@/lib/limpa-pdf/pdf-raster");
      const blob = await exportPdf(pages);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name.replace(/\.pdf$/i, "") + "-limpo.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } finally {
      setBusy("");
    }
  };

  const downloadWithoutObjects = async () => {
    if (!file || selectedObjIds.length === 0) return;
    setBusy("Removendo objetos selecionados…");
    try {
      const { removeSelectedPdfObjects } = await import("@/lib/limpa-pdf/watermark");
      const bytes = await removeSelectedPdfObjects(await file.arrayBuffer(), selectedObjIds);
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name.replace(/\.pdf$/i, "") + "-sem-objetos.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } finally {
      setBusy("");
    }
  };

  const c = canvasRef.current;
  const scale = c ? c.getBoundingClientRect().width / c.width : 0;
  const btn = (on: boolean) => `rounded-lg border px-3 py-2 text-left text-sm transition-colors ${on ? "border-primary bg-accent text-foreground" : "border-input text-foreground hover:bg-muted"}`;

  if (!pages.length)
    return (
      <section className="mx-auto max-w-lg rounded-2xl border bg-card p-6 shadow-card">
        <button type="button" onClick={() => inputRef.current?.click()} disabled={!!busy} className="flex w-full flex-col items-center rounded-xl border-2 border-dashed border-input px-4 py-8 hover:border-primary/60 hover:bg-muted">
          <span className="font-medium text-foreground">{busy || "Selecione um PDF para editar"}</span>
          <span className="mt-1 text-xs text-muted-foreground">As páginas viram imagem para edição com o mouse</span>
        </button>
        <input ref={inputRef} type="file" accept=".pdf,application/pdf" className="hidden" onChange={(e) => load(e.target.files?.[0])} />
      </section>
    );

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <aside className="space-y-5 self-start rounded-2xl border bg-card p-4 shadow-card lg:sticky lg:top-4">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ferramenta</p>
          <button type="button" className={btn(tool === "picker") + " w-full"} onClick={() => setTool("picker")}>Conta-Gotas (Selecionar Cor da Marca)</button>
          <button type="button" className={btn(tool === "rect") + " w-full"} onClick={() => setTool("rect")}>Seleção em Retângulo (Limpar Área)</button>
          <button type="button" className={btn(tool === "brush") + " w-full"} onClick={() => setTool("brush")}>Pincel Camuflador</button>
        </div>

        <label className="block text-sm text-foreground">
          Tolerância de Cor: <b>{tol}</b>
          <input type="range" min={1} max={40} value={tol} onChange={(e) => setTol(+e.target.value)} className="mt-1 w-full accent-primary" />
        </label>
        {picked && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="h-5 w-5 rounded border" style={{ background: `rgb(${picked.join(",")})` }} />
            RGB {picked.join(", ")}
            <button type="button" className="ml-auto underline" onClick={() => applyColor(picked)}>reaplicar</button>
            <button type="button" className="underline" onClick={() => setPicked(null)}>limpar</button>
          </div>
        )}
        {tool === "rect" && <p className="text-xs text-muted-foreground">{picked ? "Remove a cor capturada só dentro da caixa." : "Sem cor capturada: remove todos os tons coloridos claros da caixa."}</p>}

        <label className="block text-sm text-foreground">
          Tamanho do pincel: <b>{size}px</b>
          <input type="range" min={2} max={30} value={size} onChange={(e) => setSize(+e.target.value)} className="mt-1 w-full accent-primary" />
        </label>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Substituir por</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btn(fill === "white")} onClick={() => setFill("white")}>Branco Puro<span className="block text-xs text-muted-foreground">Folhas de dados</span></button>
            <button type="button" className={btn(fill === "paper")} onClick={() => setFill("paper")}>Cor do Papel<span className="block text-xs text-muted-foreground">Plantas antigas</span></button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!page?.history.length} onClick={undo} className="rounded-lg border border-input px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-40">Desfazer (Ctrl+Z)</button>
          <button type="button" onClick={resetPage} className="rounded-lg border border-input px-3 py-2 text-sm text-foreground hover:bg-muted">Resetar Página</button>
        </div>

        <button type="button" onClick={download} disabled={!!busy} className="w-full rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-card hover:opacity-90 disabled:opacity-50">
          {busy || "Baixar PDF Limpo (Canvas)"}
        </button>
        {pdfObjects.length > 0 && (
          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Objetos do PDF ({pdfObjects.length})</p>
            <p className="text-[11px] text-muted-foreground">Selecione camadas/objetos (ex.: marca d&apos;água) para excluir preservando comentários:</p>
            <div className="max-h-40 space-y-1 overflow-y-auto pr-1 text-xs">
              {pdfObjects.map((obj) => {
                const checked = selectedObjIds.includes(obj.id);
                return (
                  <label key={obj.id} className="flex cursor-pointer items-start gap-2 rounded border border-border/70 bg-muted/30 px-2 py-1.5 hover:bg-muted/60">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedObjIds((prev) => (e.target.checked ? [...prev, obj.id] : prev.filter((x) => x !== obj.id)))
                      }
                      className="mt-0.5 accent-primary"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">{obj.label}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">{obj.detail}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              disabled={!selectedObjIds.length || !!busy}
              onClick={downloadWithoutObjects}
              className="w-full rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-40"
            >
              Excluir Objetos Selecionados ({selectedObjIds.length})
            </button>
          </div>
        )}
        <button type="button" onClick={() => { setPages([]); setFile(null); setPdfObjects([]); setSelectedObjIds([]); loadedFileRef.current = null; onClearShared?.(); }} className="w-full rounded-lg border border-input px-4 py-2 text-sm text-foreground hover:bg-muted">Processar outro arquivo</button>
      </aside>

      <div className="min-w-0 space-y-2">
        <div className="flex items-center justify-between rounded-lg border bg-card px-3 py-2 text-sm text-foreground">
          <button type="button" disabled={idx === 0} onClick={() => setIdx(idx - 1)} className="disabled:opacity-30">‹ Anterior</button>
          <span>Página {idx + 1} de {pages.length}</span>
          <button type="button" disabled={idx >= pages.length - 1} onClick={() => setIdx(idx + 1)} className="disabled:opacity-30">Próxima ›</button>
        </div>
        <div className="relative overflow-hidden rounded-xl border bg-card">
          <canvas
            ref={canvasRef}
            aria-label="Página do PDF"
            className={`block h-auto w-full touch-none ${tool === "brush" ? "cursor-cell" : "cursor-crosshair"}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
          />
          {sel && scale > 0 && (
            <div className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary/10" style={{ left: sel.x * scale, top: sel.y * scale, width: sel.w * scale, height: sel.h * scale }} />
          )}
        </div>
      </div>
    </div>
  );
}
