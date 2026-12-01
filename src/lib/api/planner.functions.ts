import { createServerFn } from "@tanstack/react-start";

const STATE_ID = "default";
// Shared team password, checked only on the server via environment variable.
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

export const verifyPlannerPassword = createServerFn({ method: "POST" })
  .inputValidator(validatePassword)
  .handler(async ({ data }) => ({ ok: data.password === getTeamPassword() }));

export const loadPlannerState = createServerFn({ method: "POST" })
  .inputValidator(validatePassword)
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("planner_state").select("data").eq("id", STATE_ID).maybeSingle();
    if (error) throw new Error("Falha ao carregar");
    return { json: row?.data == null ? null : JSON.stringify(row.data) };
  });

export const savePlannerState = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const payload = (d as { payload?: unknown }).payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid input");
    if (JSON.stringify(payload).length > 5_000_000) throw new Error("Payload too large");
    return { password, payload: payload as Record<string, unknown> };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("planner_state").upsert(
      { id: STATE_ID, data: data.payload as never, updated_at: new Date().toISOString() },
      { onConflict: "id" },
    );
    if (error) throw new Error("Falha ao salvar");
    return { ok: true };
  });

export const listTaskComments = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const taskId = (d as { taskId?: unknown })?.taskId;
    if (typeof taskId !== "string" || !taskId.trim()) throw new Error("Invalid taskId");
    return { password, taskId: taskId.trim() };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("task_comments")
      .select("id, task_id, author_id, author_name, content, mentioned_ids, created_at")
      .eq("task_id", data.taskId)
      .order("created_at", { ascending: true });
    if (error) return { rows: [], error: error.message };
    return { rows: rows ?? [], error: null };
  });

export const listTaskCommentCounts = createServerFn({ method: "POST" })
  .inputValidator(validatePassword)
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("task_comments")
      .select("task_id");
    if (error) return { counts: {} as Record<string, number>, error: error.message };
    const counts: Record<string, number> = {};
    for (const r of rows ?? []) {
      counts[r.task_id] = (counts[r.task_id] ?? 0) + 1;
    }
    return { counts, error: null };
  });

export const createTaskComment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const raw = d as {
      taskId?: unknown;
      authorId?: unknown;
      authorName?: unknown;
      content?: unknown;
      mentionedIds?: unknown;
    };
    if (
      typeof raw.taskId !== "string" || !raw.taskId.trim() ||
      typeof raw.authorId !== "string" || !raw.authorId.trim() ||
      typeof raw.authorName !== "string" || !raw.authorName.trim() ||
      typeof raw.content !== "string" || !raw.content.trim()
    ) {
      throw new Error("Invalid comment payload");
    }
    const mentionedIds = Array.isArray(raw.mentionedIds)
      ? raw.mentionedIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    return {
      password,
      taskId: raw.taskId.trim(),
      authorId: raw.authorId.trim(),
      authorName: raw.authorName.trim(),
      content: raw.content.trim().slice(0, 4000),
      mentionedIds: Array.from(new Set(mentionedIds)),
    };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inserted, error } = await supabaseAdmin
      .from("task_comments")
      .insert({
        task_id: data.taskId,
        author_id: data.authorId,
        author_name: data.authorName,
        content: data.content,
        mentioned_ids: data.mentionedIds,
      })
      .select("id, task_id, author_id, author_name, content, mentioned_ids, created_at")
      .single();
    if (error || !inserted) return { comment: null, notifications: [], error: error?.message ?? "Erro ao comentar" };

    const recipientIds = data.mentionedIds.filter((id) => id !== data.authorId);
    let createdNotifs: Array<{
      id: string;
      recipient_id: string;
      sender_name: string;
      task_id: string;
      comment_id: string | null;
      type: string;
      message_preview: string;
      is_read: boolean;
      created_at: string;
    }> = [];
    if (recipientIds.length > 0) {
      const preview = data.content.length > 120 ? `${data.content.slice(0, 117)}...` : data.content;
      const { data: notifRows } = await supabaseAdmin
        .from("notifications")
        .insert(
          recipientIds.map((recipientId) => ({
            recipient_id: recipientId,
            sender_name: data.authorName,
            task_id: data.taskId,
            comment_id: inserted.id,
            type: "mention",
            message_preview: preview,
            is_read: false,
          })),
        )
        .select("id, recipient_id, sender_name, task_id, comment_id, type, message_preview, is_read, created_at");
      createdNotifs = notifRows ?? [];
    }
    return { comment: inserted, notifications: createdNotifs, error: null };
  });

export const deleteTaskComment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const raw = d as { commentId?: unknown; authorId?: unknown };
    if (typeof raw.commentId !== "string" || !raw.commentId.trim() || typeof raw.authorId !== "string" || !raw.authorId.trim()) {
      throw new Error("Invalid delete payload");
    }
    return { password, commentId: raw.commentId.trim(), authorId: raw.authorId.trim() };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("task_comments")
      .delete()
      .eq("id", data.commentId)
      .eq("author_id", data.authorId);
    if (error) return { ok: false, error: error.message };
    return { ok: true, error: null };
  });

export const listUserNotifications = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const recipientId = (d as { recipientId?: unknown })?.recipientId;
    if (typeof recipientId !== "string" || !recipientId.trim()) throw new Error("Invalid recipientId");
    return { password, recipientId: recipientId.trim() };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("notifications")
      .select("id, recipient_id, sender_name, task_id, comment_id, type, message_preview, is_read, created_at")
      .eq("recipient_id", data.recipientId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return { rows: [], error: error.message };
    return { rows: rows ?? [], error: null };
  });

export const markUserNotificationRead = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const raw = d as { notificationId?: unknown; recipientId?: unknown; markAll?: unknown };
    if (typeof raw.recipientId !== "string" || !raw.recipientId.trim()) throw new Error("Invalid recipientId");
    return {
      password,
      recipientId: raw.recipientId.trim(),
      notificationId: typeof raw.notificationId === "string" ? raw.notificationId.trim() : undefined,
      markAll: Boolean(raw.markAll),
    };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (data.markAll) {
      const { error } = await supabaseAdmin
        .from("notifications")
        .update({ is_read: true })
        .eq("recipient_id", data.recipientId)
        .eq("is_read", false);
      return { ok: !error, error: error?.message ?? null };
    }
    if (!data.notificationId) return { ok: false, error: "Missing notificationId" };
    const { error } = await supabaseAdmin
      .from("notifications")
      .update({ is_read: true })
      .eq("id", data.notificationId)
      .eq("recipient_id", data.recipientId);
    return { ok: !error, error: error?.message ?? null };
  });

export const listPlannedEmissions = createServerFn({ method: "POST" })
  .inputValidator(validatePassword)
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("planned_emissions")
      .select("id, project_name, coordinator, sandech_code, grd_code, title, discipline, ged_status, emission_status, forecast_date, emission_date, delta_days, week_number, ged_link, imported_at")
      .order("week_number", { ascending: false })
      .order("forecast_date", { ascending: true });
    if (error) return { rows: [], error: error.message };
    return { rows: rows ?? [], error: null };
  });

export const upsertPlannedEmissions = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const rawItems = (d as { items?: unknown })?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) throw new Error("Invalid items");
    const items = rawItems.map((item) => {
      const r = item as {
        project_name?: unknown;
        coordinator?: unknown;
        sandech_code?: unknown;
        grd_code?: unknown;
        title?: unknown;
        discipline?: unknown;
        ged_status?: unknown;
        emission_status?: unknown;
        forecast_date?: unknown;
        emission_date?: unknown;
        delta_days?: unknown;
        week_number?: unknown;
        ged_link?: unknown;
      };
      if (typeof r.sandech_code !== "string" || !r.sandech_code.trim() || typeof r.week_number !== "number") {
        throw new Error("Invalid emission item");
      }
      return {
        project_name: String(r.project_name ?? ""),
        coordinator: String(r.coordinator ?? ""),
        sandech_code: r.sandech_code.trim(),
        grd_code: r.grd_code ? String(r.grd_code) : null,
        title: String(r.title ?? ""),
        discipline: String(r.discipline ?? ""),
        ged_status: String(r.ged_status ?? ""),
        emission_status: String(r.emission_status ?? ""),
        forecast_date: String(r.forecast_date ?? ""),
        emission_date: r.emission_date ? String(r.emission_date) : null,
        delta_days: typeof r.delta_days === "number" && Number.isFinite(r.delta_days) ? r.delta_days : null,
        week_number: Math.trunc(r.week_number),
        ged_link: r.ged_link ? String(r.ged_link) : null,
      };
    });
    return { password, items };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const nowIso = new Date().toISOString();
    const payload = data.items.map((item) => ({ ...item, imported_at: nowIso }));
    const { data: rows, error } = await supabaseAdmin
      .from("planned_emissions")
      .upsert(payload, { onConflict: "sandech_code,week_number" })
      .select("id, project_name, coordinator, sandech_code, grd_code, title, discipline, ged_status, emission_status, forecast_date, emission_date, delta_days, week_number, ged_link, imported_at");
    if (error) return { rows: [], error: error.message };
    return { rows: rows ?? [], error: null };
  });

export const deletePlannedEmissionsWeek = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => {
    const { password } = validatePassword(d);
    const weekNumber = (d as { weekNumber?: unknown })?.weekNumber;
    if (typeof weekNumber !== "number" || !Number.isFinite(weekNumber)) throw new Error("Invalid weekNumber");
    return { password, weekNumber: Math.trunc(weekNumber) };
  })
  .handler(async ({ data }) => {
    assertPassword(data.password);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("planned_emissions")
      .delete()
      .eq("week_number", data.weekNumber);
    if (error) return { ok: false, error: error.message };
    return { ok: true, error: null };
  });
