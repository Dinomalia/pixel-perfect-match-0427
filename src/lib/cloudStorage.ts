import { loadPlannerState, savePlannerState } from "@/lib/api/planner.functions";
import { getSessionPassword } from "@/components/planner/LoginScreen";

export type ActiveTimerState = {
  taskId: string;
  personId?: string | undefined;
  startedAt: number;
  accumulatedSeconds?: number | undefined;
  isRunning?: boolean | undefined;
  lastSeenAt?: number | undefined;
};

export type CloudPlannerPayload = {
  tasks?: unknown[];
  projects?: unknown[];
  parentProjects?: unknown[];
  projectPhases?: unknown[];
  stages?: unknown[];
  availableSubtags?: string[];
  subtagColors?: Record<string, string>;
  plannedEmissions?: unknown[];
  taskComments?: unknown[];
  mentionNotifications?: unknown[];
  assignmentNotifications?: unknown[];
  timeLogs?: unknown[];
  activeTimers?: Record<string, ActiveTimerState>;
  companies?: unknown[];
  revTrash?: unknown[];
  people?: unknown[];
  customDocTypes?: unknown[];
  hiddenDocTypes?: string[];
};

export async function loadCloudState(): Promise<{ data: CloudPlannerPayload | null; error: string | null }> {
  const password = getSessionPassword();
  if (!password) return { data: null, error: "Não autenticado" };
  try {
    const res = await loadPlannerState({ data: { password } });
    return { data: res.json ? (JSON.parse(res.json) as CloudPlannerPayload) : null, error: null };
  } catch (err) {
    return { data: null, error: err instanceof Error ? err.message : "Erro ao carregar da nuvem" };
  }
}

export async function saveCloudState(payload: CloudPlannerPayload): Promise<{ error: string | null }> {
  const password = getSessionPassword();
  if (!password) return { error: "Não autenticado" };
  try {
    await savePlannerState({ data: { password, payload } });
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar na nuvem" };
  }
}

export function saveCloudStateKeepalive(payload: CloudPlannerPayload): void {
  const password = getSessionPassword();
  if (!password || typeof window === "undefined") return;
  const fnUrl = (savePlannerState as unknown as { url?: string }).url;
  if (fnUrl) {
    try {
      void fetch(fnUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { password, payload } }),
        keepalive: true,
      });
      return;
    } catch {
      // fallback below
    }
  }
  void savePlannerState({ data: { password, payload } });
}
