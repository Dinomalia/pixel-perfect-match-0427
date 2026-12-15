import { describe, expect, it } from "vitest";
import { mergeCloudPayload } from "@/lib/mergeState";
import type { CloudPlannerPayload } from "@/lib/cloudStorage";

const t = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, ...extra });

describe("mergeCloudPayload (3-way)", () => {
  it("keeps a colleague's edit on card A when I only edited card B", () => {
    const base: CloudPlannerPayload = { tasks: [t("a", "A"), t("b", "B")] };
    const local: CloudPlannerPayload = { tasks: [t("a", "A"), t("b", "B editado por mim")] };
    const remote: CloudPlannerPayload = { tasks: [t("a", "A editado pelo colega"), t("b", "B")] };
    const merged = mergeCloudPayload(base, local, remote);
    expect(merged.tasks).toEqual([t("a", "A editado pelo colega"), t("b", "B editado por mim")]);
  });

  it("keeps cards created by a colleague and cards I created", () => {
    const base: CloudPlannerPayload = { tasks: [t("a", "A")] };
    const local: CloudPlannerPayload = { tasks: [t("a", "A"), t("mine", "Meu card")] };
    const remote: CloudPlannerPayload = { tasks: [t("a", "A"), t("theirs", "Card do colega")] };
    const ids = (mergeCloudPayload(base, local, remote).tasks as { id: string }[]).map((x) => x.id);
    expect(ids.sort()).toEqual(["a", "mine", "theirs"]);
  });

  it("applies my deletion without resurrecting it and without dropping others' cards", () => {
    const base: CloudPlannerPayload = { tasks: [t("a", "A"), t("b", "B")] };
    const local: CloudPlannerPayload = { tasks: [t("b", "B")] };
    const remote: CloudPlannerPayload = { tasks: [t("a", "A"), t("b", "B"), t("c", "C")] };
    const ids = (mergeCloudPayload(base, local, remote).tasks as { id: string }[]).map((x) => x.id);
    expect(ids).toEqual(["b", "c"]);
  });

  it("when both edit the same card, my edit wins (last writer) but other cards stay intact", () => {
    const base: CloudPlannerPayload = { tasks: [t("a", "A"), t("b", "B")] };
    const local: CloudPlannerPayload = { tasks: [t("a", "A minha"), t("b", "B")] };
    const remote: CloudPlannerPayload = { tasks: [t("a", "A dele"), t("b", "B dele")] };
    expect(mergeCloudPayload(base, local, remote).tasks).toEqual([t("a", "A minha"), t("b", "B dele")]);
  });

  it("merges records, string arrays and time logs per item", () => {
    const base: CloudPlannerPayload = { subtagColors: { hold: "#1" }, availableSubtags: ["HOLD"], timeLogs: [] };
    const local: CloudPlannerPayload = { subtagColors: { hold: "#1", novo: "#2" }, availableSubtags: ["HOLD", "X"], timeLogs: [{ id: "l1", hours: 1 }] };
    const remote: CloudPlannerPayload = { subtagColors: { hold: "#1", dele: "#3" }, availableSubtags: ["HOLD", "Y"], timeLogs: [{ id: "l2", hours: 2 }] };
    const m = mergeCloudPayload(base, local, remote);
    expect(m.subtagColors).toEqual({ hold: "#1", novo: "#2", dele: "#3" });
    expect((m.availableSubtags as string[]).sort()).toEqual(["HOLD", "X", "Y"]);
    expect((m.timeLogs as { id: string }[]).map((x) => x.id).sort()).toEqual(["l1", "l2"]);
  });

  it("returns local state when there is no remote yet", () => {
    const local: CloudPlannerPayload = { tasks: [t("a", "A")] };
    expect(mergeCloudPayload(null, local, null)).toBe(local);
  });
});
