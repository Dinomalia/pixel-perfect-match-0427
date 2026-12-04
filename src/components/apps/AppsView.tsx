import { useState } from "react";
import { FileText } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LimpaPdfApp } from "./limpa-pdf/LimpaPdfApp";

type AppId = "limpa-pdf";

export function AppsView() {
  const [activeApp, setActiveApp] = useState<AppId>("limpa-pdf");

  return (
    <section className="space-y-4" aria-label="Apps">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-card">
        <div>
          <h2 className="text-base font-bold leading-tight">Apps & Utilitários</h2>
          <p className="text-xs text-muted-foreground">Ferramentas integradas ao ProjectHub</p>
        </div>
        <Tabs value={activeApp} onValueChange={(v) => setActiveApp(v as AppId)}>
          <TabsList className="h-9">
            <TabsTrigger value="limpa-pdf" className="gap-1.5 text-xs">
              <FileText className="h-3.5 w-3.5" />
              Limpa PDF
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {activeApp === "limpa-pdf" && <LimpaPdfApp />}
    </section>
  );
}
