import { useCallback } from "react";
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

  const upsertBatch = useCallback(async (items: PlannedEmissionInput[]) => {
    if (items.length > 0) upsertPlannedEmissionsList(items);
  }, [upsertPlannedEmissionsList]);

  const deleteWeek = useCallback(async (weekNumber: number) => {
    deletePlannedEmissionsWeekCloud(weekNumber);
  }, [deletePlannedEmissionsWeekCloud]);

  return { emissions: plannedEmissions, loading: false, upsertBatch, deleteWeek };
}
