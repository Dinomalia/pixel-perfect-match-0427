import { createServerFn } from "@tanstack/react-start";

const CRONOS_STATE_ID = "default";
const FALLBACK_PLANNER_ID = "cronos";

const getTeamPassword = (): string => {
  const pwd = process.env["PLANNER_TEAM_PASSWORD"];
  if (!pwd) throw new Error("PLANNER_TEAM_PASSWORD não configurada no servidor");
  return pwd;
};

type Input = { password: string };
const validatePassword = (d: unknown): Input => {
  const p = (d as { password?: unknown })?.password;
  if (typeof p !== "string" || p.length > 200) throw new Error("Invalid input");
  return { password: p };
};
const assertPassword = (p: string) => {
  if (p !== getTeamPassword()) throw new Error("Unauthorized");
};

export const loadCronosState = createServerFn({ method: "POST" })
  .inputValidator(validatePassword)
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: row, error } = await supabaseAdmin
      .from("cronos_state" as never)
      .select("data, updated_at")
      .eq("id", CRONOS_STATE_ID)
      .maybeSingle();

    if (!error) {
      const typed = row as { data?: unknown; updated_at?: string } | null;
      return {
        json: typed?.data == null ? null : JSON.stringify(typed.data),
        updatedAt: typed?.updated_at ?? null,
      };
    }

    // Fallback para planner_state caso a migration cronos_state ainda não tenha sido aplicada
    const { data: fbRow, error: fbErr } = await supabaseAdmin
      .from("planner_state")
      .select("data, updated_at")
      .eq("id", FALLBACK_PLANNER_ID)
      .maybeSingle();
    if (fbErr) throw new Error("Falha ao carregar dados do CRONOS");
    return {
      json: fbRow?.data == null ? null : JSON.stringify(fbRow.data),
      updatedAt: fbRow?.updated_at ?? null,
    };
  });

export const saveCronosState = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const payload = (d as { payload?: unknown }).payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Invalid input");
    }
    if (JSON.stringify(payload).length > 10_000_000) {
      throw new Error("Payload too large");
    }
    return { password, payload: payload as Record<string, unknown> };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = new Date().toISOString();

    const { error } = await supabaseAdmin
      .from("cronos_state" as never)
      .upsert(
        { id: CRONOS_STATE_ID, data: data.payload as never, updated_at: now } as never,
        { onConflict: "id" } as never,
      );

    if (!error) return { ok: true, updatedAt: now };

    // Fallback para planner_state caso a migration cronos_state ainda não tenha sido aplicada
    const { error: fbErr } = await supabaseAdmin
      .from("planner_state")
      .upsert(
        { id: FALLBACK_PLANNER_ID, data: data.payload as never, updated_at: now },
        { onConflict: "id" },
      );
    if (fbErr) throw new Error("Falha ao salvar dados do CRONOS");
    return { ok: true, updatedAt: now };
  });
