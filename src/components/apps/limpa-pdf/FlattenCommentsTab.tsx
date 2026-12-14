import { useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, Download, Lock, Search, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PdfCommentItem } from "@/lib/limpa-pdf/watermark";

export function FlattenCommentsTab({
  sharedFile,
  onSharedFileChange,
}: {
  sharedFile: File | null;
  onSharedFileChange: (f: File) => void;
}) {
  const [comments, setComments] = useState<PdfCommentItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pageFilter, setPageFilter] = useState("all");
  const [authorFilter, setAuthorFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const loadedFileRef = useRef<File | null>(null);

  useEffect(() => {
    if (!sharedFile) {
      loadedFileRef.current = null;
      setComments([]);
      setSelectedIds([]);
      return;
    }
    if (sharedFile === loadedFileRef.current) return;
    loadedFileRef.current = sharedFile;
    setLoading(true);
    setPageFilter("all");
    setAuthorFilter("all");
    setTypeFilter("all");
    setSearch("");
    void sharedFile
      .arrayBuffer()
      .then(async (buf) => {
        const { inspectPdfComments } = await import("@/lib/limpa-pdf/watermark");
        const list = await inspectPdfComments(buf);
        setComments(list);
        setSelectedIds(list.map((c) => c.id));
      })
      .catch(() => {
        toast.error("Não foi possível ler os comentários deste PDF.");
      })
      .finally(() => setLoading(false));
    return () => {
      loadedFileRef.current = null;
      setComments([]);
      setSelectedIds([]);
    };
  }, [sharedFile]);

  useEffect(() => {
    const clearAll = () => {
      loadedFileRef.current = null;
      setComments([]);
      setSelectedIds([]);
      if (inputRef.current) inputRef.current.value = "";
    };
    window.addEventListener("pagehide", clearAll);
    return () => {
      window.removeEventListener("pagehide", clearAll);
      clearAll();
    };
  }, []);

  const pages = useMemo(() => [...new Set(comments.map((c) => c.page))].sort((a, b) => a - b), [comments]);
  const authors = useMemo(() => [...new Set(comments.map((c) => c.author))].sort(), [comments]);
  const types = useMemo(() => [...new Set(comments.map((c) => c.subtype))].sort(), [comments]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return comments.filter((c) => {
      if (pageFilter !== "all" && String(c.page) !== pageFilter) return false;
      if (authorFilter !== "all" && c.author !== authorFilter) return false;
      if (typeFilter !== "all" && c.subtype !== typeFilter) return false;
      if (q && !`${c.preview} ${c.author} ${c.subtype}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [comments, pageFilter, authorFilter, typeFilter, search]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const fixedCount = selectedIds.length;
  const editableCount = Math.max(0, comments.length - fixedCount);

  const selectAllVisible = () => {
    const next = new Set(selectedIds);
    visible.forEach((c) => next.add(c.id));
    setSelectedIds([...next]);
  };

  const deselectAllVisible = () => {
    const visSet = new Set(visible.map((c) => c.id));
    setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
  };

  const handleFlatten = async () => {
    if (!sharedFile || selectedIds.length === 0) return;
    setBusy(true);
    try {
      const { flattenSelectedPdfComments } = await import("@/lib/limpa-pdf/watermark");
      const bytes = await flattenSelectedPdfComments(await sharedFile.arrayBuffer(), selectedIds);
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = sharedFile.name.replace(/\.pdf$/i, "") + "_comentarios_fixados.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast.success(`${fixedCount} comentário(s) fixado(s)!`);
    } catch {
      toast.error("Erro ao fixar comentários no PDF.");
    } finally {
      setBusy(false);
    }
  };

  if (!sharedFile) {
    return (
      <section className="mx-auto max-w-lg rounded-2xl border bg-card p-6 shadow-card">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex w-full flex-col items-center rounded-xl border-2 border-dashed border-input px-4 py-8 text-center hover:border-primary/60 hover:bg-muted"
        >
          <span className="font-medium text-foreground">Selecione um PDF para fixar comentários</span>
          <span className="mt-1 text-xs text-muted-foreground">Escolha quais anotações ficam fixas e quais continuam editáveis</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onSharedFileChange(f);
          }}
        />
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-4xl space-y-4 rounded-2xl border bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-foreground">
            <Lock className="h-4 w-4 text-primary" />
            Fixar Comentários — <span className="truncate font-normal text-muted-foreground">{sharedFile.name}</span>
          </h3>
          <p className="text-xs text-muted-foreground">
            <b>{fixedCount}</b> comentário(s) serão fixados · <b>{editableCount}</b> permanecerão editáveis
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={selectAllVisible} disabled={visible.length === 0}>
            <CheckSquare className="h-3.5 w-3.5" />Selecionar todos
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={deselectAllVisible} disabled={visible.length === 0}>
            <Square className="h-3.5 w-3.5" />Desmarcar todos
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
            disabled={fixedCount === 0 || busy || loading}
            onClick={handleFlatten}
          >
            <Download className="h-3.5 w-3.5" />
            {busy ? "Processando…" : `Fixar comentários selecionados (${fixedCount})`}
          </Button>
        </div>
      </div>

      {/* Filtros */}
      <div className="grid gap-2 sm:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar no texto..." className="h-8 pl-8 text-xs" />
        </div>
        <Select value={pageFilter} onValueChange={setPageFilter}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Página" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as páginas</SelectItem>
            {pages.map((p) => <SelectItem key={p} value={String(p)}>Página {p}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={authorFilter} onValueChange={setAuthorFilter}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Autor" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os autores</SelectItem>
            {authors.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Tipo" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os tipos</SelectItem>
            {types.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Lendo comentários do PDF…</p>
      ) : comments.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
          Nenhum comentário ou anotação encontrado neste PDF.
        </p>
      ) : visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
          Nenhum comentário corresponde aos filtros selecionados.
        </p>
      ) : (
        <div className="max-h-[52vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {visible.map((c) => {
            const checked = selectedSet.has(c.id);
            return (
              <label key={c.id} className="flex cursor-pointer items-start gap-3 px-3.5 py-2.5 text-xs transition hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    setSelectedIds((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)))
                  }
                  className="mt-0.5 accent-primary"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                      Pág. {c.page}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                      {c.subtype}
                    </span>
                    <span className="font-medium text-muted-foreground">· {c.author}</span>
                    <span className="ml-auto text-[10px] font-medium text-muted-foreground">
                      {checked ? "Será fixado" : "Permanecerá editável"}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-xs text-foreground">{c.preview}</p>
                </div>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}
