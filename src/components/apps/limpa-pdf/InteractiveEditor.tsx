import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  brush,
  clearTintInRect,
  drawTextOnImg,
  fillRectArea,
  removeColor,
  type FillMode,
  type Rect,
  type RGB,
} from "@/lib/limpa-pdf/pixel-tools";
import type { RasterPage } from "@/lib/limpa-pdf/pdf-raster";
import type { PdfObjectItem } from "@/lib/limpa-pdf/watermark";

type Tool = "picker" | "rect" | "eraserRect" | "brush" | "eraserBrush" | "redact" | "text";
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
  const [totalPages, setTotalPages] = useState(0);
  const [currentPageNum, setCurrentPageNum] = useState(1);
  const [pageJumpInput, setPageJumpInput] = useState("1");
  const [renderedPages, setRenderedPages] = useState<Map<number, RasterPage>>(() => new Map());
  const [pdfObjects, setPdfObjects] = useState<PdfObjectItem[]>([]);
  const [objSearch, setObjSearch] = useState("");
  const [selectedObjIds, setSelectedObjIds] = useState<string[]>([]);

  const [tool, setTool] = useState<Tool>("picker");
  const [tol, setTol] = useState(15);
  const [size, setSize] = useState(14);
  const [fill, setFill] = useState<FillMode>("white");
  const [redactColor, setRedactColor] = useState<"fill" | "black">("fill");
  const [textValue, setTextValue] = useState("");
  const [textSize, setTextSize] = useState(28);
  const [textColor, setTextColor] = useState("#111827");
  const [zoomPct, setZoomPct] = useState(100);

  const [picked, setPicked] = useState<RGB | null>(null);
  const [busy, setBusy] = useState("");
  const [, force] = useState(0);
  const [sel, setSel] = useState<Rect | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const painting = useRef(false);
  const loadedFileRef = useRef<File | null>(null);

  const page = renderedPages.get(currentPageNum);

  useEffect(() => {
    const clearMem = () => {
      loadedFileRef.current = null;
      setFile(null);
      setTotalPages(0);
      setCurrentPageNum(1);
      setPageJumpInput("1");
      setRenderedPages(new Map());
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
    const c = canvasRef.current;
    if (!c || !page) return;
    if (c.width !== page.current.width) c.width = page.current.width;
    if (c.height !== page.current.height) c.height = page.current.height;
    c.getContext("2d")?.putImageData(page.current, 0, 0);
  }, [page]);
  useEffect(draw, [draw]);

  const snapshot = () => {
    if (!page) return;
    page.history.push(clone(page.current));
    if (page.history.length > MAX_HISTORY) page.history.shift();
    page.dirty = true;
  };
  const commit = () => {
    draw();
    force((n) => n + 1);
  };
  const undo = useCallback(() => {
    if (!page) return;
    const prev = page.history.pop();
    if (!prev) return;
    page.current = prev;
    if (page.history.length === 0) page.dirty = false;
    commit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, draw]);

  const resetPage = () => {
    if (!page) return;
    snapshot();
    page.current = clone(page.original);
    page.dirty = false;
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

  const ensurePagesRendered = useCallback(
    async (f: File, pageNums: number[], currentMap?: Map<number, RasterPage>) => {
      const baseMap = currentMap ?? renderedPages;
      const missing = pageNums.filter((n) => !baseMap.has(n));
      if (missing.length === 0) return baseMap;
      setBusy(`Renderizando página ${missing.join(", ")}…`);
      try {
        const { renderPdfPages } = await import("@/lib/limpa-pdf/pdf-raster");
        const rendered = await renderPdfPages(await f.arrayBuffer(), missing);
        const next = new Map(baseMap);
        rendered.forEach((v, k) => next.set(k, v));
        setRenderedPages(next);
        return next;
      } finally {
        setBusy("");
      }
    },
    [renderedPages],
  );

  const load = useCallback(
    async (f?: File | null, notifyParent = true, initialPage = 1) => {
      if (!f) return;
      loadedFileRef.current = f;
      setFile(f);
      if (notifyParent) onSharedFileChange?.(f);
      setRenderedPages(new Map());
      setPdfObjects([]);
      setSelectedObjIds([]);
      setCurrentPageNum(initialPage);
      setPageJumpInput(String(initialPage));
      setPicked(null);
      setBusy("Carregando PDF…");
      try {
        const buf = await f.arrayBuffer();
        const [{ getPdfPageCount, renderPdfPages }, { inspectPdfObjects }] = await Promise.all([
          import("@/lib/limpa-pdf/pdf-raster"),
          import("@/lib/limpa-pdf/watermark"),
        ]);
        const [count, objs] = await Promise.all([
          getPdfPageCount(buf.slice(0)),
          inspectPdfObjects(buf.slice(0)),
        ]);
        const target = Math.min(Math.max(1, initialPage), count);
        setTotalPages(count);
        setCurrentPageNum(target);
        setPageJumpInput(String(target));
        setPdfObjects(objs);
        const firstMap = await renderPdfPages(buf.slice(0), [target]);
        setRenderedPages(firstMap);
      } catch {
        toast.error("Não foi possível abrir este PDF.");
      } finally {
        setBusy("");
      }
    },
    [onSharedFileChange],
  );

  useEffect(() => {
    if (sharedFile && sharedFile !== loadedFileRef.current) {
      void load(sharedFile, false, 1);
    } else if (sharedFile === null && loadedFileRef.current !== null) {
      loadedFileRef.current = null;
      setFile(null);
      setTotalPages(0);
      setRenderedPages(new Map());
      setPdfObjects([]);
      setSelectedObjIds([]);
    }
  }, [sharedFile, load]);

  const goToPage = async (targetNum: number) => {
    if (!file || totalPages <= 0) return;
    const clamped = Math.min(Math.max(1, Math.trunc(targetNum)), totalPages);
    setCurrentPageNum(clamped);
    setPageJumpInput(String(clamped));
    if (!renderedPages.has(clamped)) {
      await ensurePagesRendered(file, [clamped]);
    }
  };

  const pos = (e: React.PointerEvent) => {
    const c = canvasRef.current!;
    const b = c.getBoundingClientRect();
    return { x: ((e.clientX - b.left) / b.width) * c.width, y: ((e.clientY - b.top) / b.height) * c.height };
  };

  const applyColor = (target: RGB, t = tol) => {
    if (!page) return;
    snapshot();
    removeColor(page.current, target, t, fill);
    commit();
  };

  const isRectTool = tool === "rect" || tool === "eraserRect" || tool === "redact";
  const isBrushTool = tool === "brush" || tool === "eraserBrush";

  const onDown = (e: React.PointerEvent) => {
    if (!page) return;
    const p = pos(e);
    if (tool === "text") {
      if (!textValue.trim()) {
        toast.info("Digite o texto na barra lateral antes de clicar na página.");
        return;
      }
      snapshot();
      drawTextOnImg(page.current, p.x, p.y, textValue, textSize, textColor);
      commit();
      return;
    }

    (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === "picker") {
      const i = (Math.floor(p.y) * page.current.width + Math.floor(p.x)) * 4;
      const d = page.current.data;
      const c: RGB = [d[i]!, d[i + 1]!, d[i + 2]!];
      setPicked(c);
      applyColor(c);
    } else if (isRectTool) {
      drag.current = p;
      setSel({ x: p.x, y: p.y, w: 0, h: 0 });
    } else if (isBrushTool) {
      snapshot();
      painting.current = true;
      const radius = (size * (page.current.width / canvasRef.current!.getBoundingClientRect().width)) / 2;
      brush(page.current, p.x, p.y, radius, fill, tool === "eraserBrush");
      draw();
    }
  };

  const onMove = (e: React.PointerEvent) => {
    if (!page) return;
    const p = pos(e);
    if (isRectTool && drag.current) {
      const s = drag.current;
      setSel({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
    } else if (isBrushTool && painting.current) {
      const radius = (size * (page.current.width / canvasRef.current!.getBoundingClientRect().width)) / 2;
      brush(page.current, p.x, p.y, radius, fill, tool === "eraserBrush");
      draw();
    }
  };

  const onUp = () => {
    if (page && isRectTool && drag.current && sel && sel.w > 3 && sel.h > 3) {
      snapshot();
      if (tool === "rect") {
        if (picked) removeColor(page.current, picked, tol, fill, sel);
        else clearTintInRect(page.current, sel, fill);
      } else if (tool === "eraserRect") {
        fillRectArea(page.current, sel, fill);
      } else if (tool === "redact") {
        fillRectArea(page.current, sel, fill, redactColor === "black" ? [17, 24, 39] : undefined);
      }
      commit();
    }
    drag.current = null;
    setSel(null);
    if (painting.current) commit();
    painting.current = false;
  };

  const download = async () => {
    if (!file) return;
    setBusy("Gerando PDF editado…");
    try {
      const { exportMergedPdf } = await import("@/lib/limpa-pdf/pdf-raster");
      const blob = await exportMergedPdf(await file.arrayBuffer(), renderedPages);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name.replace(/\.pdf$/i, "") + "-limpo.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast.success("PDF editado baixado!");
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

  const filteredObjects = useMemo(() => {
    const q = objSearch.trim().toLowerCase();
    if (!q) return pdfObjects;
    return pdfObjects.filter((o) => `${o.label} ${o.detail}`.toLowerCase().includes(q));
  }, [pdfObjects, objSearch]);

  const dirtyCount = useMemo(() => {
    let count = 0;
    renderedPages.forEach((p) => {
      if (p.dirty) count++;
    });
    return count;
  }, [renderedPages]);

  const c = canvasRef.current;
  const scale = c ? c.getBoundingClientRect().width / c.width : 0;
  const btn = (on: boolean) =>
    `rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${on ? "border-primary bg-accent text-foreground ring-1 ring-primary/30" : "border-input text-foreground hover:bg-muted"}`;

  if (!file || totalPages === 0) {
    return (
      <section className="mx-auto max-w-lg rounded-2xl border bg-card p-6 shadow-card">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={!!busy}
          className="flex w-full flex-col items-center rounded-xl border-2 border-dashed border-input px-4 py-8 hover:border-primary/60 hover:bg-muted"
        >
          <span className="font-medium text-foreground">{busy || "Selecione um PDF para editar manualmente"}</span>
          <span className="mt-1 text-xs text-muted-foreground">
            Escolha a página que deseja renderizar e edite com ferramentas manuais
          </span>
        </button>
        <input ref={inputRef} type="file" accept=".pdf,application/pdf" className="hidden" onChange={(e) => load(e.target.files?.[0])} />
      </section>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[310px_1fr]">
      <aside className="space-y-4 self-start rounded-2xl border bg-card p-4 shadow-card lg:sticky lg:top-4">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ferramentas Manuais</p>
          <div className="grid gap-1.5">
            <button type="button" className={btn(tool === "picker")} onClick={() => setTool("picker")}>
              Conta-Gotas (Selecionar Cor da Marca)
            </button>
            <button type="button" className={btn(tool === "rect")} onClick={() => setTool("rect")}>
              Retângulo — Limpar Marca d&apos;Água
              <span className="block text-[10px] font-normal text-muted-foreground">Preserva linhas e textos pretos</span>
            </button>
            <button type="button" className={btn(tool === "eraserRect")} onClick={() => setTool("eraserRect")}>
              Borracha Retangular — Apagar Tudo
              <span className="block text-[10px] font-normal text-muted-foreground">Apaga textos, carimbos e marcas escuras</span>
            </button>
            <button type="button" className={btn(tool === "brush")} onClick={() => setTool("brush")}>
              Pincel Camuflador (Preserva Linhas)
            </button>
            <button type="button" className={btn(tool === "eraserBrush")} onClick={() => setTool("eraserBrush")}>
              Pincel Borracha Total (Apaga Tudo)
            </button>
            <button type="button" className={btn(tool === "redact")} onClick={() => setTool("redact")}>
              Tarja Sólida (Cobrir / Alterar Área)
            </button>
            <button type="button" className={btn(tool === "text")} onClick={() => setTool("text")}>
              Inserir Texto na Página
            </button>
          </div>
        </div>

        {(tool === "picker" || tool === "rect") && (
          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2.5">
            <label className="block text-xs text-foreground">
              Tolerância de Cor: <b>{tol}</b>
              <input type="range" min={1} max={40} value={tol} onChange={(e) => setTol(+e.target.value)} className="mt-1 w-full accent-primary" />
            </label>
            {picked && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="h-4 w-4 rounded border" style={{ background: `rgb(${picked.join(",")})` }} />
                RGB {picked.join(", ")}
                <button type="button" className="ml-auto underline" onClick={() => applyColor(picked)}>reaplicar</button>
                <button type="button" className="underline" onClick={() => setPicked(null)}>limpar</button>
              </div>
            )}
          </div>
        )}

        {isBrushTool && (
          <label className="block text-xs text-foreground">
            Tamanho do pincel: <b>{size}px</b>
            <input type="range" min={2} max={60} value={size} onChange={(e) => setSize(+e.target.value)} className="mt-1 w-full accent-primary" />
          </label>
        )}

        {tool === "redact" && (
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-xs">
            <p className="font-semibold text-muted-foreground">Cor da tarja</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" className={btn(redactColor === "fill")} onClick={() => setRedactColor("fill")}>Cor selecionada</button>
              <button type="button" className={btn(redactColor === "black")} onClick={() => setRedactColor("black")}>Tarja Preta</button>
            </div>
          </div>
        )}

        {tool === "text" && (
          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-xs">
            <p className="font-semibold text-muted-foreground">Configuração do Texto (clique na página)</p>
            <input
              type="text"
              value={textValue}
              onChange={(e) => setTextValue(e.target.value)}
              placeholder="Digite o texto a inserir..."
              className="w-full rounded border border-input bg-background px-2 py-1.5 text-xs"
            />
            <div className="flex items-center gap-2">
              <label className="flex-1">
                Tamanho: <b>{textSize}px</b>
                <input type="range" min={12} max={72} value={textSize} onChange={(e) => setTextSize(+e.target.value)} className="w-full accent-primary" />
              </label>
              <label className="flex flex-col items-center gap-0.5">
                <span>Cor</span>
                <input type="color" value={textColor} onChange={(e) => setTextColor(e.target.value)} className="h-7 w-9 cursor-pointer rounded border" />
              </label>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fundo ao apagar</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btn(fill === "white")} onClick={() => setFill("white")}>
              Branco Puro
              <span className="block text-[10px] font-normal text-muted-foreground">Folhas de dados</span>
            </button>
            <button type="button" className={btn(fill === "paper")} onClick={() => setFill("paper")}>
              Cor do Papel
              <span className="block text-[10px] font-normal text-muted-foreground">Plantas antigas</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!page?.history.length} onClick={undo} className="rounded-lg border border-input px-3 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-40">
            Desfazer (Ctrl+Z)
          </button>
          <button type="button" disabled={!page} onClick={resetPage} className="rounded-lg border border-input px-3 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-40">
            Resetar Página
          </button>
        </div>

        <button type="button" onClick={download} disabled={!!busy} className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card hover:opacity-90 disabled:opacity-50">
          {busy || `Baixar PDF Editado${dirtyCount > 0 ? ` (${dirtyCount} pág.)` : ""}`}
        </button>

        {pdfObjects.length > 0 && (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Objetos do PDF ({pdfObjects.length})</p>
              <button
                type="button"
                className="text-[11px] font-medium text-primary underline"
                onClick={() =>
                  setSelectedObjIds(
                    selectedObjIds.length === filteredObjects.length ? [] : filteredObjects.map((o) => o.id),
                  )
                }
              >
                {selectedObjIds.length === filteredObjects.length && filteredObjects.length > 0 ? "Desmarcar" : "Selecionar"}
              </button>
            </div>
            <input
              type="text"
              value={objSearch}
              onChange={(e) => setObjSearch(e.target.value)}
              placeholder="Filtrar objetos/páginas..."
              className="w-full rounded border border-input bg-background px-2 py-1 text-xs"
            />
            <div className="max-h-36 space-y-1 overflow-y-auto pr-1 text-xs">
              {filteredObjects.map((obj) => {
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

        <button
          type="button"
          onClick={() => {
            setRenderedPages(new Map());
            setTotalPages(0);
            setFile(null);
            setPdfObjects([]);
            setSelectedObjIds([]);
            loadedFileRef.current = null;
            onClearShared?.();
          }}
          className="w-full rounded-lg border border-input px-4 py-2 text-xs font-medium text-foreground hover:bg-muted"
        >
          Processar outro arquivo
        </button>
      </aside>

      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm text-foreground">
          <div className="flex items-center gap-2">
            <button type="button" disabled={currentPageNum <= 1 || !!busy} onClick={() => void goToPage(currentPageNum - 1)} className="rounded border px-2 py-1 text-xs hover:bg-muted disabled:opacity-30">
              ‹ Anterior
            </button>
            <form
              className="flex items-center gap-1.5 text-xs"
              onSubmit={(e) => {
                e.preventDefault();
                const n = Number.parseInt(pageJumpInput, 10);
                if (Number.isFinite(n)) void goToPage(n);
              }}
            >
              <span>Página</span>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={pageJumpInput}
                onChange={(e) => setPageJumpInput(e.target.value)}
                aria-label="Número da página para renderizar"
                className="h-7 w-14 rounded border border-input bg-background px-1.5 text-center font-semibold"
              />
              <span>de {totalPages}</span>
              <button type="submit" disabled={!!busy} className="rounded bg-primary/10 px-2 py-1 font-medium text-primary hover:bg-primary/20 disabled:opacity-40">
                Renderizar
              </button>
            </form>
            <button type="button" disabled={currentPageNum >= totalPages || !!busy} onClick={() => void goToPage(currentPageNum + 1)} className="rounded border px-2 py-1 text-xs hover:bg-muted disabled:opacity-30">
              Próxima ›
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {page?.dirty && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                Página editada
              </span>
            )}
            <span className="text-muted-foreground">Zoom:</span>
            {[75, 100, 150, 200].map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoomPct(z)}
                className={`rounded px-2 py-0.5 font-medium ${zoomPct === z ? "bg-primary text-primary-foreground" : "border hover:bg-muted"}`}
              >
                {z}%
              </button>
            ))}
          </div>
        </div>

        <div className="relative overflow-auto rounded-xl border bg-card">
          {!page ? (
            <div className="flex h-96 items-center justify-center text-sm text-muted-foreground">
              {busy || "Renderizando página selecionada…"}
            </div>
          ) : (
            <div className="relative mx-auto" style={{ width: `${zoomPct}%` }}>
              <canvas
                ref={canvasRef}
                aria-label="Página do PDF"
                className={`block h-auto w-full touch-none ${isBrushTool ? "cursor-cell" : tool === "text" ? "cursor-text" : "cursor-crosshair"}`}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
              />
              {sel && scale > 0 && (
                <div
                  className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary/10"
                  style={{ left: sel.x * scale, top: sel.y * scale, width: sel.w * scale, height: sel.h * scale }}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
