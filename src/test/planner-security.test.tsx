import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginScreen, clearAuthentication, getSessionPassword, isAuthenticated, restoreAuthentication } from "@/components/planner/LoginScreen";
import { verifyPlannerPassword } from "@/lib/api/planner.functions";
import { TasksProvider, useTasks } from "@/lib/tasks";
import { saveCloudState } from "@/lib/cloudStorage";

vi.mock("@/lib/api/planner.functions", () => ({ verifyPlannerPassword: vi.fn() }));
vi.mock("@/lib/cloudStorage", () => ({
  loadCloudState: vi.fn(async () => ({ data: { tasks: [] }, error: null })),
  saveCloudState: vi.fn(async () => ({ error: null })),
}));

afterEach(() => {
  cleanup();
  clearAuthentication();
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("Shared browser privacy", () => {
  it("rejects forged browser credentials and clears legacy project records before rendering", async () => {
    localStorage.setItem("projecthub-auth-v2", "forged");
    localStorage.setItem("planner-bi-v2", JSON.stringify({ tasks: [{ id: "private-document" }] }));
    localStorage.setItem("projecthub-timer-v1", "private-document");
    sessionStorage.setItem("projecthub-auth-v2", "forged");
    vi.mocked(verifyPlannerPassword).mockResolvedValue({ ok: false });
    expect(isAuthenticated()).toBe(false);
    expect(getSessionPassword()).toBeNull();
    expect(await restoreAuthentication()).toBe(false);
    expect(verifyPlannerPassword).toHaveBeenCalledWith({ data: { password: "forged" } });
    expect(localStorage.getItem("planner-bi-v2")).toBeNull();
    expect(localStorage.getItem("projecthub-timer-v1")).toBeNull();
    expect(localStorage.getItem("projecthub-auth-v2")).toBeNull();
    expect(sessionStorage.getItem("projecthub-auth-v2")).toBeNull();
  });

  it("restores a tab only after server verification and removes the session and caches on sign-out", async () => {
    sessionStorage.setItem("projecthub-auth-v2", "test-team-password");
    vi.mocked(verifyPlannerPassword).mockResolvedValue({ ok: true });
    expect(isAuthenticated()).toBe(false);
    expect(await restoreAuthentication()).toBe(true);
    expect(getSessionPassword()).toBe("test-team-password");
    localStorage.setItem("planner-bi-v2", "private-records");
    sessionStorage.setItem("projecthub-me-v1", "person-id");
    clearAuthentication();
    expect(isAuthenticated()).toBe(false);
    expect(getSessionPassword()).toBeNull();
    expect(localStorage.getItem("planner-bi-v2")).toBeNull();
    expect(sessionStorage.getItem("projecthub-auth-v2")).toBeNull();
    expect(sessionStorage.getItem("projecthub-me-v1")).toBeNull();
  });

  it("fails closed when session verification cannot reach the server", async () => {
    sessionStorage.setItem("projecthub-auth-v2", "test-team-password");
    vi.mocked(verifyPlannerPassword).mockRejectedValue(new Error("Unavailable"));
    expect(await restoreAuthentication()).toBe(false);
    expect(isAuthenticated()).toBe(false);
    expect(sessionStorage.getItem("projecthub-auth-v2")).toBeNull();
  });

  it("does not persist the password in local storage after a successful login", async () => {
    vi.mocked(verifyPlannerPassword).mockResolvedValue({ ok: true });
    render(<LoginScreen onSuccess={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "test-team-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(isAuthenticated()).toBe(true));
    expect(localStorage.getItem("projecthub-auth-v2")).toBeNull();
    expect(sessionStorage.getItem("projecthub-auth-v2")).toBe("test-team-password");
  });

  it("ignores legacy cached tasks and sends edits only to Cloud without caching records or timers", async () => {
    localStorage.setItem("planner-bi-v2", JSON.stringify({ tasks: [{ id: "cached-secret" }] }));
    const { result } = renderHook(() => useTasks(), { wrapper: TasksProvider });
    await waitFor(() => expect(result.current.tasks).toEqual([]));
    expect(result.current.tasks.some((task) => task.id === "cached-secret")).toBe(false);
    localStorage.removeItem("planner-bi-v2");
    act(() => result.current.addPerson("Security Test", "Tester"));
    act(() => result.current.startTimer("test-task"));
    await waitFor(() => expect(saveCloudState).toHaveBeenCalledWith(expect.objectContaining({ people: expect.arrayContaining([expect.objectContaining({ name: "Security Test" })]) })));
    expect(localStorage.getItem("planner-bi-v2")).toBeNull();
    expect(localStorage.getItem("projecthub-timer-v1")).toBeNull();
  });
});