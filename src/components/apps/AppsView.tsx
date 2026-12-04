import { useState } from "react";
import { ArrowLeft, Clock, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CronosView } from "@/components/planner/CronosView";
import { LimpaPdfApp } from "./limpa-pdf/LimpaPdfApp";

type AppId = "cronos" | "limpa-pdf";

const APPS: Array<{
  id: AppId;
  name: string;
  subtitle: string;
  icon: typeof Clock;
  bgClass: string;
}> = [
  {
    id: "cronos",
    name: "CRONOS",
    subtitle: "Prazos & Suprimentos",
    icon: Clock,
    bgClass: "bg-gradient-to-br from-[#6b1d2f] to-[#4c1623] text-white",
  },
  {
    id: "limpa-pdf",
    name: "Limpa PDF",
    subtitle: "Remover marca d'água",
    icon: FileText,
    bgClass: "bg-gradient-to-br from-emerald-500 to-teal-700 text-white",
  },
];

export function AppsView() {
  const [activeApp, setActiveApp] = useState<AppId | null>(null);

  if (activeApp) {
    const current = APPS.find((a) => a.id === activeApp)!;
    return (
      <section className="space-y-4" aria-label={current.name}>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5 shadow-card">
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setActiveApp(null)}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar aos Apps
            </Button>
            <div className="flex items-center gap-2">
              <span className={`grid h-7 w-7 place-items-center rounded-lg shadow-xs ${current.bgClass}`}>
                <current.icon className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold leading-tight">{current.name}</h2>
                <p className="text-[11px] text-muted-foreground">{current.subtitle}</p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {APPS.map((app) => (
              <Button
                key={app.id}
                type="button"
                size="sm"
                variant={activeApp === app.id ? "default" : "ghost"}
                className="h-8 gap-1.5 text-xs"
                onClick={() => setActiveApp(app.id)}
              >
                <app.icon className="h-3.5 w-3.5" />
                {app.name}
              </Button>
            ))}
          </div>
        </div>

        {activeApp === "cronos" && <CronosView />}
        {activeApp === "limpa-pdf" && <LimpaPdfApp />}
      </section>
    );
  }

  return (
    <section className="space-y-6" aria-label="Apps">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Apps</h2>
        <p className="text-sm text-muted-foreground">Toque em um aplicativo para abrir</p>
      </div>

      <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
        {APPS.map((app) => {
          const Icon = app.icon;
          return (
            <button
              key={app.id}
              type="button"
              onClick={() => setActiveApp(app.id)}
              className="group flex flex-col items-center gap-2.5 rounded-2xl p-3 text-center transition hover:bg-muted/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div
                className={`grid h-20 w-20 place-items-center rounded-[22px] shadow-md transition-transform duration-200 group-hover:scale-105 group-active:scale-95 ${app.bgClass}`}
              >
                <Icon className="h-9 w-9" />
              </div>
              <div className="space-y-0.5">
                <p className="text-sm font-semibold leading-tight text-foreground">{app.name}</p>
                <p className="text-[11px] text-muted-foreground">{app.subtitle}</p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
