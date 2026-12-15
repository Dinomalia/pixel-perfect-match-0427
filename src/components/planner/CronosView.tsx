import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { getSessionPassword } from "@/components/planner/LoginScreen";
import { loadCronosState, saveCronosState } from "@/lib/api/cronos.functions";

type CronosPayload = {
  registros?: unknown[];
  lista_documentos?: unknown[];
  configuracoes?: Record<string, unknown>;
};

export function CronosView() {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const lastUpdatedAtRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const initializedRef = useRef(false);

  const postToFrame = (msg: unknown) => {
    iframeRef.current?.contentWindow?.postMessage(msg, window.location.origin);
  };

  useEffect(() => {
    let active = true;

    const fetchAndSync = async (isInit = false) => {
      const password = getSessionPassword();
      if (!password) return;
      try {
        const res = await loadCronosState({ data: { password } });
        if (!active) return;
        const payload: CronosPayload = res.json ? (JSON.parse(res.json) as CronosPayload) : {};
        if (isInit) {
          initializedRef.current = true;
          lastUpdatedAtRef.current = res.updatedAt ?? null;
          postToFrame({ type: "CRONOS_INIT", payload });
        } else if (res.updatedAt && res.updatedAt !== lastUpdatedAtRef.current && !savingRef.current) {
          lastUpdatedAtRef.current = res.updatedAt;
          postToFrame({ type: "CRONOS_SYNC", payload });
        }
      } catch (err) {
        if (isInit) {
          toast.error(err instanceof Error ? err.message : "Erro ao carregar dados do CRONOS");
          postToFrame({ type: "CRONOS_INIT", payload: {} });
        }
      }
    };

    const onMessage = async (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as { type?: string; requestId?: string; payload?: CronosPayload } | null;
      if (!data || typeof data.type !== "string") return;

      if (data.type === "CRONOS_READY") {
        await fetchAndSync(true);
      } else if (data.type === "CRONOS_SAVE" && data.payload) {
        const password = getSessionPassword();
        if (!password) {
          postToFrame({ type: "CRONOS_SAVE_RESULT", requestId: data.requestId, ok: false, error: "Não autenticado" });
          return;
        }
        savingRef.current = true;
        try {
          const res = await saveCronosState({ data: { password, payload: data.payload } });
          lastUpdatedAtRef.current = res.updatedAt;
          postToFrame({ type: "CRONOS_SAVE_RESULT", requestId: data.requestId, ok: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Falha ao salvar no banco de dados";
          toast.error(msg);
          postToFrame({ type: "CRONOS_SAVE_RESULT", requestId: data.requestId, ok: false, error: msg });
        } finally {
          savingRef.current = false;
        }
      }
    };

    window.addEventListener("message", onMessage);
    const pollId = window.setInterval(() => {
      void fetchAndSync(false);
    }, 6000);

    const onFocus = () => {
      void fetchAndSync(false);
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(pollId);
    };
  }, []);

  return (
    <iframe
      ref={iframeRef}
      src="/cronos/index.html"
      title="CRONOS — Gestão de Suprimentos"
      onLoad={() => {
        if (!initializedRef.current) {
          postToFrame({ type: "CRONOS_PING" });
        }
      }}
      className="h-[calc(100vh-140px)] min-h-[720px] w-full rounded-xl border border-border bg-card shadow-card"
    />
  );
}
