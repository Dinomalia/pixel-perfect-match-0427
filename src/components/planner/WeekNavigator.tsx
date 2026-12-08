import { format } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export function WeekNavigator({
  weekOffset,
  onChange,
  weekStartDate,
  weekEndDate,
}: {
  weekOffset: number;
  onChange: (nextOffset: number) => void;
  weekStartDate: Date;
  weekEndDate: Date;
}) {
  const curYear = new Date().getFullYear();
  const crossesYear = weekStartDate.getFullYear() !== curYear || weekEndDate.getFullYear() !== curYear;
  const fmt = crossesYear ? "dd/MM/yy" : "dd/MM";
  const label = weekOffset === 0 ? "Semana atual" : `${format(weekStartDate, fmt)} - ${format(weekEndDate, fmt)}`;

  return (
    <div className="inline-flex items-center gap-1">
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="h-8 w-8"
        onClick={() => onChange(weekOffset - 1)}
        aria-label="Semana anterior"
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        size="sm"
        variant={weekOffset === 0 ? "outline" : "secondary"}
        onClick={() => onChange(0)}
        title={weekOffset === 0 ? "Semana corrente" : "Clique para voltar à semana atual"}
        className="h-8 min-w-[148px] justify-center font-medium tabular-nums"
      >
        {label}
      </Button>
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="h-8 w-8"
        onClick={() => onChange(weekOffset + 1)}
        aria-label="Próxima semana"
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
}
