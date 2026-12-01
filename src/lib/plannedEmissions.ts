import { useCallback, useEffect, useState } from "react";
import { getSessionPassword } from "@/components/planner/LoginScreen";
import {
  deletePlannedEmissionsWeek,
  listPlannedEmissions,
  upsertPlannedEmissions,
} from "@/lib/api/planner.functions";

export type PlannedEmission = {
  id: string;
  project_name: string;
  coordinator: string;
  sandech_code: string;
  grd_code: string | null;
  title: string;
  discipline: string;
  ged_status: string;
  emission_status: string;
  forecast_date: string;
  emission_date: string | null;
  delta_days: number | null;
  week_number: number;
  ged_link: string | null;
  imported_at: string;
};

export type PlannedEmissionInput = Omit<PlannedEmission, "id" | "imported_at">;

const LOCAL_EMISSIONS_KEY = "projecthub-planned-emissions-v1";

function readLocal(): PlannedEmission[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOCAL_EMISSIONS_KEY);
    return raw ? (JSON.parse(raw) as PlannedEmission[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(list: PlannedEmission[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LOCAL_EMISSIONS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

const bus = new Set<() => void>();
const emitBus = () => {
  for (const fn of bus) fn();
};

function mergeLocalEmissions(existing: PlannedEmission[], items: PlannedEmissionInput[]): PlannedEmission[] {
  const nowIso = new Date().toISOString();
  const map = new Map<string, PlannedEmission>();
  for (const row of existing) {
    map.set(`${row.sandech_code.toUpperCase()}::${row.week_number}`, row);
  }
  for (const item of items) {
    const key = `${item.sandech_code.toUpperCase()}::${item.week_number}`;
    const prev = map.get(key);
    map.set(key, {
      ...item,
      id: prev?.id ?? `em-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      imported_at: nowIso,
    });
  }
  return Array.from(map.values()).sort(
    (a, b) => b.week_number - a.week_number || a.forecast_date.localeCompare(b.forecast_date),
  );
}

export function usePlannedEmissions() {
  const [emissions, setEmissions] = useState<PlannedEmission[]>(() => readLocal());
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const password = getSessionPassword();
    if (!password) {
      setEmissions(readLocal());
      return;
    }
    setLoading(true);
    try {
      const res = await listPlannedEmissions({ data: { password } });
      if (!res.error && res.rows) {
        const rows = res.rows as PlannedEmission[];
        setEmissions(rows);
        writeLocal(rows);
      } else {
        setEmissions(readLocal());
      }
    } catch {
      setEmissions(readLocal());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onBus = () => setEmissions(readLocal());
    bus.add(onBus);
    return () => {
      bus.delete(onBus);
    };
  }, [load]);

  const upsertBatch = useCallback(async (items: PlannedEmissionInput[]) => {
    if (items.length === 0) return;
    const mergedLocal = mergeLocalEmissions(readLocal(), items);
    writeLocal(mergedLocal);
    setEmissions(mergedLocal);
    emitBus();

    const password = getSessionPassword();
    if (password) {
      try {
        const res = await upsertPlannedEmissions({ data: { password, items } });
        if (!res.error && res.rows && res.rows.length > 0) {
          await load();
        }
      } catch {
        /* fallback already persisted locally */
      }
    }
  }, [load]);

  const deleteWeek = useCallback(async (weekNumber: number) => {
    const filtered = readLocal().filter((e) => e.week_number !== weekNumber);
    writeLocal(filtered);
    setEmissions(filtered);
    emitBus();

    const password = getSessionPassword();
    if (password) {
      try {
        await deletePlannedEmissionsWeek({ data: { password, weekNumber } });
      } catch {
        /* ignore */
      }
    }
  }, []);

  return { emissions, loading, upsertBatch, deleteWeek, reload: load };
}
