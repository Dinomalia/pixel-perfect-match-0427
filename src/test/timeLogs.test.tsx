import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TasksProvider, useTasks, type TimeLog } from "@/lib/tasks";

const { loadCloudState, saveCloudState } = vi.hoisted(() => ({
  loadCloudState: vi.fn(),
  saveCloudState: vi.fn(),
}));

vi.mock("@/lib/cloudStorage", () => ({
  loadCloudState,
  saveCloudState,
  saveCloudStateKeepalive: vi.fn(),
}));

describe("Time tracking & orphan timer recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem("projecthub-me-v1", "p1");
    saveCloudState.mockResolvedValue({ error: null });
  });

  it("persists manual time logs with exact decimal hours and allows editing/deleting without reverting", async () => {
    loadCloudState.mockResolvedValue({
      data: {
        tasks: [],
        timeLogs: [],
        activeTimers: {},
      },
      error: null,
    });

    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(loadCloudState).toHaveBeenCalled());

    let logId = "";
    act(() => {
      const created = result.current.addTimeLog({
        taskId: "__corporativo__",
        personId: "p1",
        workDate: "2026-12-15",
        hours: 3.5,
        notes: "Reunião de projeto",
      });
      logId = created.id;
    });

    expect(result.current.timeLogs.find((l) => l.id === logId)?.hours).toBe(3.5);

    act(() => {
      result.current.updateTimeLog(logId, { hours: 5.25 });
    });
    expect(result.current.timeLogs.find((l) => l.id === logId)?.hours).toBe(5.25);

    await waitFor(() => expect(saveCloudState).toHaveBeenCalled());
    const lastCall = saveCloudState.mock.calls[saveCloudState.mock.calls.length - 1]![0] as { timeLogs: Array<{ id: string; hours: number }> };
    expect(lastCall.timeLogs.find((l) => l.id === logId)?.hours).toBe(5.25);

    act(() => {
      result.current.deleteTimeLog(logId);
    });
    expect(result.current.timeLogs.find((l) => l.id === logId)).toBeUndefined();
  });

  it("recovers an orphan timer at most once, clears activeTimers in cloud, and never duplicates 0.25h on new logs", async () => {
    const startedAt = Date.now() - 20 * 60 * 1000;
    const lastSeenAt = startedAt + 15 * 60 * 1000; // 0.25h, older than 45s
    let cloudDb: Record<string, unknown> = {
      tasks: [],
      timeLogs: [],
      activeTimers: {
        p1: {
          taskId: "__corporativo__",
          personId: "p1",
          startedAt,
          lastSeenAt,
          isRunning: true,
        },
      },
    };
    loadCloudState.mockImplementation(async () => ({ data: structuredClone(cloudDb), error: null }));
    saveCloudState.mockImplementation(async (payload: Record<string, unknown>) => {
      cloudDb = structuredClone(payload);
      return { error: null };
    });

    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(saveCloudState).toHaveBeenCalled());

    const autoLogsAfterInit = result.current.timeLogs.filter((l) => l.notes?.includes("recuperado ao reabrir"));
    expect(autoLogsAfterInit).toHaveLength(1);
    expect(autoLogsAfterInit[0]!.hours).toBe(0.25);

    // Ensure orphan timer was cleared from cloud payload
    const firstSaved = saveCloudState.mock.calls[0]![0] as { activeTimers?: Record<string, unknown> };
    expect(firstSaved.activeTimers?.["p1"]).toBeUndefined();

    // Simulate a colleague concurrently editing a task in cloud while user adds a manual 4.5h log
    (cloudDb as { tasks: unknown[] }).tasks = [{ id: "t-colleague", title: "Colleague Doc", projectCode: "P1", docType: "MD", gedeUrl: "", assignees: [], dueDate: "", status: "Elaboração", priority: "Média", notes: "" }];

    act(() => {
      result.current.addTimeLog({
        taskId: "__corporativo__",
        personId: "p1",
        workDate: "2026-12-15",
        hours: 4.5,
        notes: "Coordenação",
      });
    });

    await waitFor(() => {
      const latest = saveCloudState.mock.calls[saveCloudState.mock.calls.length - 1]![0] as { timeLogs: Array<{ hours: number; notes?: string }> };
      expect(latest.timeLogs.some((l) => l.hours === 4.5 && l.notes === "Coordenação")).toBe(true);
    });

    const autoLogsAfterManual = result.current.timeLogs.filter((l) => l.notes?.includes("recuperado ao reabrir"));
    expect(autoLogsAfterManual).toHaveLength(1);
    expect(result.current.timeLogs.find((l) => l.notes === "Coordenação")?.hours).toBe(4.5);
  });

  it("credits timer hours strictly to the active collaborator who started it even on another person's card", async () => {
    loadCloudState.mockResolvedValue({
      data: {
        tasks: [
          {
            id: "t-other",
            title: "Documento do Colega",
            projectCode: "PRJ-9",
            docType: "MD",
            gedeUrl: "",
            assignees: ["p2"],
            dueDate: "2026-12-20",
            status: "Elaboração",
            priority: "Média",
            notes: "",
          },
        ],
        timeLogs: [],
        activeTimers: {},
      },
      error: null,
    });

    sessionStorage.setItem("projecthub-me-v1", "p1");
    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(loadCloudState).toHaveBeenCalled());

    act(() => {
      result.current.startTimer("t-other");
    });

    expect(result.current.activeTimer?.personId).toBe("p1");
    expect(result.current.activeTimer?.taskId).toBe("t-other");

    // Card assignee must stay p2; logged hours must credit p1
    let logged: TimeLog | null = null;
    act(() => {
      logged = result.current.stopTimer();
    });

    const saved = logged as TimeLog | null;
    expect(saved?.personId).toBe("p1");
    expect(saved?.taskId).toBe("t-other");
    expect(result.current.tasks.find((t) => t.id === "t-other")?.assignees).toEqual(["p2"]);
  });
});
