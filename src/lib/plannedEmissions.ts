import { useCallback, useEffect, useState } from "react";
import { getSessionPassword } from "@/components/planner/LoginScreen";
import {
  deletePlannedEmissionsWeek,
  listPlannedEmissions,
  upsertPlannedEmissions,
} from "@/lib/api/planner.functions";
import { useTasks } from "./tasks";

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

export function usePlannedEmissions() {
  const { plannedEmissions, upsertPlannedEmissionsList, deletePlannedEmissionsWeekCloud } = useTasks();
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const password = getSessionPassword();
    if (!password) return;
    setLoading(true);
    try {
      const res = await listPlannedEmissions({ data: { password } });
      if (!res.error && res.rows && res.rows.length > 0) {
        const rows = res.rows as PlannedEmission[];
        // Merge any rows from the relational table into shared cloud state
        upsertPlannedEmissionsList(
          rows.map(({ id: _id, imported_at: _imp, ...rest }) => rest),
        );
      }
    } catch {
      /* shared planner_state is already active */
    } finally {
      setLoading(false);
    }
  }, [upsertPlannedEmissionsList]);

  useEffect(() => {
    if (plannedEmissions.length === 0) {
      void load();
    }
  }, [plannedEmissions.length, load]);

  const upsertBatch = useCallback(
    async (items: PlannedEmissionInput[]) => {
      if (items.length === 0) return;
      // Save immediately into shared cloud state (planner_state) so all teammates see it
      upsertPlannedEmissionsList(items);

      const password = getSessionPassword();
      if (password) {
        try {
          await upsertPlannedEmissions({ data: { password, items } });
        } catch {
          /* relational table optional */
        }
      }
    },
    [upsertPlannedEmissionsList],
  );

  const deleteWeek = useCallback(
    async (weekNumber: number) => {
      deletePlannedEmissionsWeekCloud(weekNumber);
      const password = getSessionPassword();
      if (password) {
        try {
          await deletePlannedEmissionsWeek({ data: { password, weekNumber } });
        } catch {
          /* ignore */
        }
      }
    },
    [deletePlannedEmissionsWeekCloud],
  );

  return { emissions: plannedEmissions, loading, upsertBatch, deleteWeek, reload: load };
}
