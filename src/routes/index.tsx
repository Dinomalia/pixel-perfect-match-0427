import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AppWindow, BarChart3, Bell, CalendarDays, CheckCircle2, Clock, Copy, ExternalLink, FileSpreadsheet, Home, LayoutGrid, Trash2, ShieldAlert, ChevronRight, Layers, Loader2, MessageSquare, MonitorDown, RotateCcw, SlidersHorizontal, Square, Upload, UserPlus, KanbanSquare, LogOut, Plus, Search, X } from "lucide-react";
import { TimelineView } from "@/components/planner/Timeline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AddPersonDialog } from "@/components/planner/AddPersonDialog";
import { Toaster } from "@/components/ui/sonner";
import { TasksProvider, daysUntil, fmtDate, isOverdue, useTasks, type Status, type Task } from "@/lib/tasks";
import { formatRelativeTime, useMentionNotifications } from "@/lib/taskChat";
import { cn } from "@/lib/utils";
import { exportKanbanToExcel } from "@/lib/exportExcel";
import { toast } from "sonner";
import { KanbanView, type GroupBy } from "@/components/planner/KanbanView";
import { HomeView } from "@/components/planner/HomeView";
import { DashboardView } from "@/components/planner/DashboardView";
import { AppsView } from "@/components/apps/AppsView";
import { TaskDialog } from "@/components/planner/TaskDialog";
import { TaskViewDialog } from "@/components/planner/TaskViewDialog";
import { copyPath } from "@/components/planner/Shared";
import { StageManagerDialog } from "@/components/planner/StageManagerDialog";
import { ImportPlannerDialog } from "@/components/planner/ImportPlannerDialog";
import { TrashView, useUndoShortcut } from "@/components/planner/Trash";
import { LoginScreen, clearAuthentication, restoreAuthentication } from "@/components/planner/LoginScreen";
import { SelectPersonScreen } from "@/components/planner/SelectPersonScreen";

const ME_KEY = "projecthub-me-v1";

function IndexPage() {
  const [authed, setAuthed] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void restoreAuthentication().then((verified) => {
      if (cancelled) return;
      setAuthed(verified);
      setAuthChecked(true);
    });
    return () => { cancelled = true; };
  }, []);
  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  if (!authed) {
    return (
      <LoginScreen
        onSuccess={() => {
          try { sessionStorage.removeItem(ME_KEY); } catch {}
          setAuthed(true);
        }}
      />
    );
  }
  return (
    <TasksProvider>
      <TooltipProvider delayDuration={200}>
        <App onLogout={() => {
          clearAuthentication();
          try { sessionStorage.removeItem(ME_KEY); } catch {}
          setAuthed(false);
        }} />
        <Toaster richColors position="bottom-right" closeButton />
      </TooltipProvider>
    </TasksProvider>
  );
}

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Gestão de Projetos — Kanban, Dashboard e Tarefas" },
      { name: "description", content: "Controle tarefas e projetos com quadro Kanban, dashboard analítico e tabela com filtros." },
      { property: "og:title", content: "Gestão de Projetos — Kanban, Dashboard e Tarefas" },
      { property: "og:description", content: "Controle tarefas e projetos com quadro Kanban, dashboard analítico e tabela com filtros." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: IndexPage,
});

type View = "home" | "kanban" | "dashboard" | "timeline" | "apps" | "trash";

function App({ onLogout }: { onLogout?: () => void }) {
  const { filtered, tasks, people, filters, setFilters, projects, parentProjects, projectPhases, companies, trash, companyOf, activeTimer, stopTimer, cancelTimer, assignmentNotifications, markAssignmentRead, clearAssignmentNotifications, deduplicateTasks, clearKanban } = useTasks();
  useUndoShortcut();
  const [view, setView] = useState<View>("home");
  const [selectedMe, setSelectedMe] = useState<string | null>(() => {
    try {
      if (typeof window === "undefined") return null;
      return sessionStorage.getItem(ME_KEY) ?? localStorage.getItem(ME_KEY);
    } catch { return null; }
  });
  const setMe = (id: string) => {
    setSelectedMe(id);
    try {
      sessionStorage.setItem(ME_KEY, id);
      localStorage.setItem(ME_KEY, id);
    } catch {}
  };
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null>(null);
  const [appMenuOpen, setAppMenuOpen] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const openStandaloneWindow = async () => {
    setAppMenuOpen(false);
    if (installPrompt) {
      await installPrompt.prompt();
      const res = await installPrompt.userChoice;
      if (res.outcome === "accepted") {
        setInstallPrompt(null);
        toast.success("App criado! Abra pelo atalho para usar em janela própria com ícone na barra de tarefas.");
        return;
      }
    }
    const w = Math.min(1440, window.screen.availWidth - 40);
    const h = Math.min(900, window.screen.availHeight - 40);
    const win = window.open(
      window.location.href,
      "projecthub-app-window",
      `popup=yes,width=${w},height=${h},menubar=no,toolbar=no,location=no,status=no,scrollbars=yes,resizable=yes`,
    );
    if (!win) {
      toast.error("O navegador bloqueou a nova janela. Permita popups para abrir em janela separada.");
    } else {
      toast.info("Janela separada aberta! Para ter ícone próprio fixável na barra de tarefas, use o menu do navegador → Instalar ProjectHub.");
    }
  };

  const downloadAppLauncher = () => {
    setAppMenuOpen(false);
    const url = window.location.origin;
    const bat = [
      "@echo off",
      `set "APP_URL=${url}"`,
      `where msedge >nul 2>&1 && (start "" msedge --app="%APP_URL%" & exit /b)`,
      `if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" & exit /b)`,
      `if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" & exit /b)`,
      `if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" & exit /b)`,
      `if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" (start "" "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" & exit /b)`,
      `start "" "%APP_URL%"`,
    ].join("\r\n");
    const blob = new Blob([bat], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "ProjectHub-App.cmd";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast.success("Atalho ProjectHub-App.cmd baixado! Abra ele para rodar como App em janela própria.");
  };

  const triggerInstallApp = async () => {
    setAppMenuOpen(false);
    if (installPrompt) {
      await installPrompt.prompt();
      const res = await installPrompt.userChoice;
      if (res.outcome === "accepted") {
        setInstallPrompt(null);
        toast.success("Atalho criado! Você pode abrir o ProjectHub direto em janela própria.");
      }
      return;
    }
    toast.info("No menu do navegador (⋮ ou ⚙), escolha 'Instalar aplicativo' ou 'Adicionar à Tela de Início' para criar um atalho de janela.");
  };
  const me = selectedMe && people.some((p) => p.id === selectedMe) ? selectedMe : (people[0]?.id ?? "p1");
  const [groupBy, setGroupBy] = useState<GroupBy>("person");
  const [open, setOpen] = useState(false);
  const [addingPerson, setAddingPerson] = useState(false);
  const [stagesOpen, setStagesOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [hideRevisions, setHideRevisions] = useState(() => {
    try { return typeof localStorage !== "undefined" && localStorage.getItem("projecthub-hide-revisions") === "1"; } catch { return false; }
  });
  const [editing, setEditing] = useState<Task | null>(null);
  const [viewing, setViewing] = useState<Task | null>(null);
  const [viewingChatOpen, setViewingChatOpen] = useState(false);
  const [defStatus, setDefStatus] = useState<Status>("Elaboração");
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [notifyTab, setNotifyTab] = useState<"unread" | "history">("unread");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const { notifications: mentionNotifications, markRead: markMentionRead, markAllRead: markAllMentionsRead } = useMentionNotifications(me);

  useEffect(() => {
    if (!activeTimer) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeTimer]);

  const timerTask = activeTimer ? tasks.find((t) => t.id === activeTimer.taskId) : null;
  const currentPerson = people.find((p) => p.id === me);
  const myNewAssignments = assignmentNotifications.filter((n) => n.toPersonId === me && !n.read);
  const unreadMentions = mentionNotifications.filter((n) => !n.is_read);
  const myOverdue = tasks
    .filter((t) => t.assignees.includes(me) && isOverdue(t))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const qualityCheckDocs = tasks.filter((t) => !t.completedAt && t.status === "Qualidade" && t.assignees.includes(me));
  const completedCount = filtered.filter((t) => !!t.completedAt).length;
  const totalAlerts = unreadMentions.length + myNewAssignments.length + myOverdue.length + qualityCheckDocs.length;

  const seenNotifKeysRef = useRef<Set<string>>(new Set());
  const lastSeenMeRef = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedMe) return;
    if (lastSeenMeRef.current !== selectedMe) {
      seenNotifKeysRef.current = new Set();
      lastSeenMeRef.current = selectedMe;
    }

    const unseenMentions = unreadMentions.filter((n) => !seenNotifKeysRef.current.has(`m:${n.id}`));
    const unseenAssigns = myNewAssignments.filter((n) => !seenNotifKeysRef.current.has(`a:${n.id}`));

    for (const n of unseenMentions.slice(0, 4)) {
      seenNotifKeysRef.current.add(`m:${n.id}`);
      const targetTask = tasks.find((t) => t.id === n.task_id);
      toast.info(`${n.sender_name} mencionou você`, {
        description: `${targetTask?.title ?? "Tarefa"}: "${n.message_preview}"`,
        duration: 7000,
        action: targetTask
          ? {
              label: "Abrir",
              onClick: () => {
                void markMentionRead(n.id);
                setViewingChatOpen(true);
                setViewing(targetTask);
              },
            }
          : undefined,
      });
    }
    for (const n of unseenMentions.slice(4)) {
      seenNotifKeysRef.current.add(`m:${n.id}`);
    }

    for (const n of unseenAssigns.slice(0, 3)) {
      seenNotifKeysRef.current.add(`a:${n.id}`);
      const targetTask = tasks.find((t) => t.id === n.taskId);
      toast.info(
        `${n.fromPersonName} ${n.action === "removed" ? "retirou de você" : "atribuiu a você"}`,
        {
          description: `${n.taskTitle} (${n.projectCode})`,
          duration: 6000,
          action: targetTask
            ? {
                label: "Abrir",
                onClick: () => {
                  markAssignmentRead(n.id);
                  setViewingChatOpen(false);
                  setViewing(targetTask);
                },
              }
            : undefined,
        },
      );
    }
    for (const n of unseenAssigns.slice(3)) {
      seenNotifKeysRef.current.add(`a:${n.id}`);
    }
  }, [selectedMe, unreadMentions, myNewAssignments, tasks, markMentionRead, markAssignmentRead]);

  useEffect(() => {
    const QUALITY_REMINDER_KEY = `projecthub-quality-6am-last-${me}`;
    const checkAndNotify = () => {
      if (qualityCheckDocs.length === 0) return;
      const now = new Date();
      if (now.getHours() < 6) return;
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      try {
        if (localStorage.getItem(QUALITY_REMINDER_KEY) === todayKey) return;
        localStorage.setItem(QUALITY_REMINDER_KEY, todayKey);
      } catch { /* ignore */ }
      toast.info(`Lembrete 06:00 · Há ${qualityCheckDocs.length} documento(s) em Qualidade para checar se foi aprovado.`);
    };

    checkAndNotify();
    const now = new Date();
    const next6am = new Date(now);
    next6am.setHours(6, 0, 0, 0);
    if (next6am.getTime() <= now.getTime()) next6am.setDate(next6am.getDate() + 1);
    const delay = next6am.getTime() - now.getTime();
    const timer = window.setTimeout(checkAndNotify, delay);
    return () => window.clearTimeout(timer);
  }, [qualityCheckDocs.length, me]);
  const elapsedSec = activeTimer ? Math.max(0, Math.floor((nowMs - activeTimer.startedAt) / 1000)) : 0;
  const fmtElapsed = `${String(Math.floor(elapsedSec / 3600)).padStart(2, "0")}:${String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, "0")}:${String(elapsedSec % 60).padStart(2, "0")}`;

  const openNew = (s: Status = "Elaboração") => { setEditing(null); setDefStatus(s); setOpen(true); };
  const openEdit = (t: Task) => { setEditing(t); setOpen(true); };

  const selectedParent = parentProjects.find((pp) => pp.code === filters.project);
  const filteredPhases = selectedParent
    ? projectPhases.filter((ph) => ph.parentProjectId === selectedParent.id)
    : projectPhases.filter((ph) => {
      if (filters.company === "all") return true;
      const pp = parentProjects.find((p) => p.id === ph.parentProjectId);
      return pp?.companyId === filters.company;
    });

  if (!selectedMe) {
    return <SelectPersonScreen onSelect={setMe} onLogout={onLogout} />;
  }

  return (
    <div className="min-h-screen w-full bg-background">
      <header className="w-full bg-navy text-navy-foreground">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-navy-foreground/10"><KanbanSquare className="h-5 w-5" /></div>
            <div className="min-w-0"><h1 className="truncate text-base font-bold leading-tight">ProjectHub</h1><p className="text-xs opacity-70">Gestão de tarefas e projetos</p></div>
          </div>
          <Tabs value={view} onValueChange={(v) => setView(v as View)} className="order-3 w-full sm:order-none sm:ml-4 sm:w-auto">
            <TabsList className="w-full flex-wrap bg-navy-foreground/10 sm:w-auto">
              <TabsTrigger value="home" className="nav-tab"><Home className="mr-1.5 h-4 w-4" />Meu Painel</TabsTrigger>
              <TabsTrigger value="kanban" className="nav-tab"><KanbanSquare className="mr-1.5 h-4 w-4" />Kanban</TabsTrigger>
              <TabsTrigger value="dashboard" className="nav-tab"><BarChart3 className="mr-1.5 h-4 w-4" />Dashboard</TabsTrigger>
              <TabsTrigger value="timeline" className="nav-tab"><CalendarDays className="mr-1.5 h-4 w-4" />Cronograma</TabsTrigger>
              <TabsTrigger value="apps" className="nav-tab"><LayoutGrid className="mr-1.5 h-4 w-4" />Apps</TabsTrigger>
              <TabsTrigger value="trash" className="nav-tab"><Trash2 className="mr-1.5 h-4 w-4" />Lixeira{trash.length > 0 && <span className="ml-1.5 rounded-full bg-destructive px-1.5 text-[10px] text-destructive-foreground">{trash.length}</span>}</TabsTrigger>
            </TabsList>
          </Tabs>
          <Select value={me} onValueChange={(v) => v === "__add" ? setAddingPerson(true) : setMe(v)}>
            <SelectTrigger className="ml-auto w-44 border-navy-foreground/20 bg-navy-foreground/10 text-navy-foreground" aria-label="Usuário atual"><SelectValue /></SelectTrigger>
            <SelectContent>{people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}<SelectSeparator /><SelectItem value="__add" className="text-primary"><span className="inline-flex items-center gap-1.5"><UserPlus className="h-3.5 w-3.5" />Gerenciar / Excluir colaboradores</span></SelectItem></SelectContent>
          </Select>
          <Popover open={notifyOpen} onOpenChange={(o) => { if (!o && (viewing || open)) return; setNotifyOpen(o); }}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Notificações"
                title={totalAlerts ? `${totalAlerts} alerta(s)` : "Sem alertas"}
                className="relative text-navy-foreground hover:bg-navy-foreground/15 hover:text-navy-foreground"
              >
                <Bell className="h-4 w-4" />
                {totalAlerts > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
                    {totalAlerts}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="w-80 p-0"
              onInteractOutside={(e) => { if (viewing || open) e.preventDefault(); }}
              onFocusOutside={(e) => { if (viewing || open) e.preventDefault(); }}
            >
              <div className="flex items-center gap-1 border-b border-border bg-muted/40 p-1.5">
                <button
                  type="button"
                  onClick={() => setNotifyTab("unread")}
                  className={cn(
                    "flex-1 rounded-md px-2.5 py-1 text-xs font-semibold transition",
                    notifyTab === "unread" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Não lidas ({totalAlerts})
                </button>
                <button
                  type="button"
                  onClick={() => setNotifyTab("history")}
                  className={cn(
                    "flex-1 rounded-md px-2.5 py-1 text-xs font-semibold transition",
                    notifyTab === "history" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Histórico ({mentionNotifications.length + assignmentNotifications.filter((n) => n.toPersonId === me).length})
                </button>
              </div>
              {notifyTab === "history" ? (
                <div className="max-h-80 divide-y divide-border overflow-y-auto">
                  {mentionNotifications.length === 0 && assignmentNotifications.filter((n) => n.toPersonId === me).length === 0 ? (
                    <p className="p-4 text-center text-xs text-muted-foreground">Nenhuma notificação no histórico.</p>
                  ) : (
                    <>
                      {mentionNotifications.map((n) => {
                        const targetTask = tasks.find((t) => t.id === n.task_id);
                        return (
                          <button
                            key={`hm-${n.id}`}
                            type="button"
                            onClick={() => {
                              if (!n.is_read) void markMentionRead(n.id);
                              setNotifyOpen(false);
                              if (targetTask) {
                                setViewingChatOpen(true);
                                setViewing(targetTask);
                              }
                            }}
                            className={cn("w-full px-3.5 py-2 text-left transition hover:bg-muted/50", n.is_read && "opacity-70")}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-primary">
                                @ {n.sender_name}
                              </span>
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                {n.is_read ? "Lida · " : "Nova · "}{formatRelativeTime(n.created_at)}
                              </span>
                            </div>
                            <p className="truncate text-[11px] font-medium text-foreground">{targetTask?.title ?? "Tarefa"}</p>
                            <p className="line-clamp-2 text-[11px] text-muted-foreground">&ldquo;{n.message_preview}&rdquo;</p>
                          </button>
                        );
                      })}
                      {assignmentNotifications
                        .filter((n) => n.toPersonId === me)
                        .slice()
                        .reverse()
                        .map((n) => {
                          const targetTask = tasks.find((t) => t.id === n.taskId);
                          return (
                            <button
                              key={`ha-${n.id}`}
                              type="button"
                              onClick={() => {
                                if (!n.read) markAssignmentRead(n.id);
                                setNotifyOpen(false);
                                if (targetTask) {
                                  setViewingChatOpen(false);
                                  setViewing(targetTask);
                                }
                              }}
                              className={cn("w-full px-3.5 py-2 text-left transition hover:bg-muted/50", n.read && "opacity-70")}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-semibold">{n.taskTitle}</span>
                                <span className="shrink-0 text-[10px] text-muted-foreground">
                                  {n.read ? "Lida" : "Nova"}
                                </span>
                              </div>
                              <p className={cn("truncate text-[11px]", n.action === "removed" ? "text-status-rework" : "text-primary")}>
                                {n.fromPersonName} {n.action === "removed" ? "retirou de você" : "atribuiu a você"} · {n.projectCode}
                              </p>
                            </button>
                          );
                        })}
                    </>
                  )}
                </div>
              ) : (
              <>
              <div className="flex items-center justify-between border-b border-border bg-primary/5 px-3.5 py-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
                  <MessageSquare className="h-3.5 w-3.5" />Menções (@)
                </p>
                <div className="flex items-center gap-1.5">
                  {unreadMentions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void markAllMentionsRead()}
                      className="text-[10px] font-medium text-primary hover:underline"
                    >
                      Marcar todas como lidas
                    </button>
                  )}
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold text-primary">
                    {unreadMentions.length}
                  </span>
                </div>
              </div>
              {unreadMentions.length === 0 ? (
                <p className="border-b border-border p-3 text-center text-xs text-muted-foreground">Nenhuma menção não lida.</p>
              ) : (
                <ul className="max-h-48 divide-y divide-border overflow-y-auto border-b border-border">
                  {unreadMentions.map((n) => {
                    const targetTask = tasks.find((t) => t.id === n.task_id);
                    return (
                      <li key={n.id} className="hover:bg-muted/50">
                        <button
                          type="button"
                          onClick={() => {
                            void markMentionRead(n.id);
                            setNotifyOpen(false);
                            if (targetTask) {
                              setViewingChatOpen(true);
                              setViewing(targetTask);
                            } else {
                              toast.error("Card não encontrado.");
                            }
                          }}
                          className="w-full px-3.5 py-2 text-left"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-primary">{n.sender_name}</span>
                            <span className="shrink-0 text-[10px] text-muted-foreground">{formatRelativeTime(n.created_at)}</span>
                          </div>
                          <p className="truncate text-[11px] font-medium text-foreground">{targetTask?.title ?? "Tarefa"}</p>
                          <p className="line-clamp-2 text-[11px] text-muted-foreground">&ldquo;{n.message_preview}&rdquo;</p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3.5 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Atribuições e alterações
                </p>
                <div className="flex items-center gap-1.5">
                  {myNewAssignments.length > 0 && (
                    <button
                      type="button"
                      onClick={() => clearAssignmentNotifications(me)}
                      className="text-[10px] font-medium text-primary hover:underline"
                    >
                      Limpar
                    </button>
                  )}
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold text-primary">
                    {myNewAssignments.length}
                  </span>
                </div>
              </div>
              {myNewAssignments.length === 0 ? (
                <p className="p-3 text-center text-xs text-muted-foreground">Nenhuma nova atribuição.</p>
              ) : (
                <ul className="max-h-44 divide-y divide-border overflow-y-auto">
                  {myNewAssignments.map((n) => {
                    const targetTask = tasks.find((t) => t.id === n.taskId);
                    return (
                      <li key={n.id} className="flex items-center gap-1 pr-2 hover:bg-muted/50">
                        <button
                          type="button"
                          onClick={() => {
                            markAssignmentRead(n.id);
                            if (targetTask) setViewing(targetTask);
                          }}
                          className="min-w-0 flex-1 px-3.5 py-2 text-left"
                        >
                          <p className="truncate text-xs font-semibold">{n.taskTitle}</p>
                          <p className={cn("truncate text-[11px]", n.action === "removed" ? "text-status-rework" : "text-primary")}>
                            {n.fromPersonName} {n.action === "removed" ? "retirou de você" : "atribuiu a você"} · {n.projectCode}
                          </p>
                        </button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6 shrink-0"
                          aria-label="Marcar como lida"
                          onClick={() => markAssignmentRead(n.id)}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex items-center justify-between border-y border-border px-3.5 py-2.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Atrasados · {currentPerson?.name.split(" ")[0] ?? "Colaborador"}
                </p>
                <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-bold text-destructive">
                  {myOverdue.length}
                </span>
              </div>
              {myOverdue.length === 0 ? (
                <p className="p-3 text-center text-xs text-muted-foreground">Nenhum documento atrasado para você.</p>
              ) : (
                <ul className="max-h-48 divide-y divide-border overflow-y-auto">
                  {myOverdue.map((t) => {
                    const daysLate = Math.abs(daysUntil(t.dueDate));
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => setViewing(t)}
                          className="flex w-full items-start justify-between gap-2 px-3.5 py-2 text-left transition hover:bg-muted/50"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold">{t.title}</p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {t.sandechCode ? `${t.sandechCode} · ` : `${t.projectCode} · `}{t.status}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[11px] font-semibold text-destructive">{daysLate}d atraso</p>
                            <p className="text-[10px] text-muted-foreground">{fmtDate(t.dueDate)}</p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex items-center justify-between border-y border-border bg-muted/30 px-3.5 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Qualidade · Checar aprovação (06h)
                </p>
                <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold text-primary">
                  {qualityCheckDocs.length}
                </span>
              </div>
              {qualityCheckDocs.length === 0 ? (
                <p className="p-3 text-center text-xs text-muted-foreground">Nenhum documento em Qualidade.</p>
              ) : (
                <ul className="max-h-44 divide-y divide-border overflow-y-auto">
                  {qualityCheckDocs.map((t) => (
                    <li key={t.id} className="flex items-center gap-1 pr-2 hover:bg-muted/50">
                      <button
                        type="button"
                        onClick={() => setViewing(t)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3.5 py-2 text-left transition"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold">{t.title}</p>
                          <p className="truncate text-[11px] text-muted-foreground">{t.sandechCode ? `${t.sandechCode} · ` : ""}{t.projectCode}</p>
                        </div>
                        <span className="shrink-0 text-[10px] font-medium text-primary">Abrir</span>
                      </button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 gap-1 px-2 text-[11px]"
                        disabled={!t.gedeUrl}
                        title={t.gedeUrl ? "Copiar link GED" : "Sem link GED cadastrado"}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (t.gedeUrl) copyPath(t.gedeUrl, "Link GED copiado!");
                        }}
                      >
                        <Copy className="h-3 w-3" />GED
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              </>
              )}
            </PopoverContent>
          </Popover>
          <Popover open={appMenuOpen} onOpenChange={setAppMenuOpen}>
            <PopoverTrigger asChild>
              <Button variant="secondary" size="sm" title="Usar em outra janela (modo App)" className="bg-navy-foreground/15 text-navy-foreground hover:bg-navy-foreground/25">
                <AppWindow className="mr-1.5 h-4 w-4" />Janela App
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-2 p-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-foreground">Usar em janela separada</p>
                <p className="text-[11px] text-muted-foreground">
                  Continua rodando no navegador com sincronização em tempo real, sem precisar instalar programa.
                </p>
              </div>
              {installPrompt ? (
                <Button type="button" size="sm" className="w-full justify-start gap-2 text-xs" onClick={triggerInstallApp}>
                  <MonitorDown className="h-3.5 w-3.5" />
                  Instalar App (fixar na barra de tarefas)
                </Button>
              ) : (
                <Button type="button" size="sm" className="w-full justify-start gap-2 text-xs" onClick={downloadAppLauncher}>
                  <MonitorDown className="h-3.5 w-3.5" />
                  Baixar Atalho App Windows (.cmd)
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" className="w-full justify-start gap-2 text-xs" onClick={openStandaloneWindow}>
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir em janela separada agora
              </Button>
              {installPrompt && (
                <Button type="button" size="sm" variant="ghost" className="w-full justify-start gap-2 text-xs" onClick={downloadAppLauncher}>
                  <MonitorDown className="h-3.5 w-3.5" />
                  Baixar Atalho App Windows (.cmd)
                </Button>
              )}
              <p className="text-[10px] leading-snug text-muted-foreground">
                O atalho abre o ProjectHub como aplicativo dedicado (sem barra de navegador) e pode ser fixado na barra de tarefas.
              </p>
            </PopoverContent>
          </Popover>
          <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)} className="bg-navy-foreground/15 text-navy-foreground hover:bg-navy-foreground/25">
            <Upload className="mr-1.5 h-4 w-4" />Importar Planner
          </Button>
          <Button onClick={() => openNew()} className="bg-navy-foreground text-navy hover:bg-navy-foreground/90"><Plus className="h-4 w-4" />Novo Documento</Button>
          {onLogout && (
            <Button variant="ghost" size="icon" onClick={onLogout} title="Sair" aria-label="Sair" className="text-navy-foreground/80 hover:bg-navy-foreground/10 hover:text-navy-foreground">
              <LogOut className="h-4 w-4" />
            </Button>
          )}
        </div>
      </header>
      {activeTimer && (
        <div className="border-b border-primary/20 bg-primary/10">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-destructive" />
              <Clock className="h-4 w-4 shrink-0 text-primary" />
              <span className="font-mono font-bold text-primary">{fmtElapsed}</span>
              <span className="truncate font-medium">
                {timerTask ? `${timerTask.sandechCode ? `${timerTask.sandechCode} · ` : ""}${timerTask.title}` : "Documento ativo"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="default"
                className="h-7 gap-1.5"
                onClick={() => {
                  const log = stopTimer(me);
                  if (log) toast.success(`${log.hours.toFixed(2)}h registradas no seu histórico!`);
                }}
              >
                <Square className="h-3 w-3 fill-current" />Parar e salvar
              </Button>
              <Button size="icon" variant="ghost" className="h-7 w-7" title="Descartar cronômetro" onClick={cancelTimer}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}
      {view === "kanban" && (
        <div className="border-b border-border bg-card">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
            <nav aria-label="Escopo" className="flex flex-wrap items-center gap-1.5">
              <Select value={filters.company} onValueChange={(v) => setFilters({ company: v, project: "all", phase: "all" })}>
                <SelectTrigger className="w-44 font-semibold"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">Todas as Empresas</SelectItem>{companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
              <Select value={filters.project} onValueChange={(v) => setFilters({ project: v, phase: "all" })}>
                <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">Todos os Projetos</SelectItem>{projects.filter((p) => filters.company === "all" || p.companyId === filters.company).map((p) => <SelectItem key={p.code} value={p.code}>{p.code} · {p.name}</SelectItem>)}</SelectContent>
              </Select>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
              <Select value={filters.phase} onValueChange={(v) => setFilters({ phase: v })}>
                <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as Fases</SelectItem>
                  {filteredPhases.map((ph) => <SelectItem key={ph.id} value={ph.id}>{ph.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </nav>
            <Select value={filters.person} onValueChange={(v) => setFilters({ person: v })}>
              <SelectTrigger className="w-full sm:w-52"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">Todos os Colaboradores</SelectItem>{people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant={filters.qualityOnly ? "default" : "outline"} onClick={() => setFilters({ qualityOnly: !filters.qualityOnly })}><ShieldAlert className="h-4 w-4" />Retrabalho Qualidade</Button>
            <div className="relative min-w-[200px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Buscar por título, SANDECH ou cliente..." value={filters.search} onChange={(e) => setFilters({ search: e.target.value })} maxLength={100} />
            </div>
            <Button variant="outline" onClick={() => setFilters({ company: "all", project: "all", phase: "all", docType: "all", person: "all", qualityOnly: false, search: "" })}><RotateCcw className="h-4 w-4" />Limpar filtros</Button>
          </div>
        </div>
      )}
      <main className="mx-auto max-w-[1600px] p-4 sm:p-6">
        {view === "home" && <HomeView me={me} onEdit={openEdit} />}
        {view === "kanban" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-muted-foreground">Agrupar por</span>
              <Tabs value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
                <TabsList><TabsTrigger value="person">Colaborador</TabsTrigger><TabsTrigger value="status">Status</TabsTrigger><TabsTrigger value="project">Projeto</TabsTrigger></TabsList>
              </Tabs>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button variant={showCompleted ? "default" : "outline"} size="sm" onClick={() => setShowCompleted((v) => !v)}>
                  <CheckCircle2 className={cn("mr-1.5 h-4 w-4", !showCompleted && "text-emerald-600")} />
                  {showCompleted ? `Ocultar concluídos (${completedCount})` : `Concluídos (${completedCount})`}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
                  <Upload className="mr-1.5 h-4 w-4" />Importar Planner
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  title="Remover cards duplicados do Kanban"
                  onClick={() => {
                    const n = deduplicateTasks();
                    if (n > 0) toast.success(`${n} card(s) duplicado(s) removido(s) para a Lixeira`);
                    else toast.info("Nenhum card duplicado encontrado");
                  }}
                >
                  Limpar duplicados
                </Button>
                <Button variant="outline" size="sm" onClick={() => setStagesOpen(true)}>
                  <SlidersHorizontal className="mr-1.5 h-4 w-4" />Etapas
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (filtered.length === 0) {
                      toast.error("Nenhum documento para exportar");
                      return;
                    }
                    exportKanbanToExcel(filtered, projects, companyOf);
                    toast.success(`${filtered.length} documento(s) exportado(s) para Excel`);
                  }}
                >
                  <FileSpreadsheet className="mr-1.5 h-4 w-4" />
                  Exportar Excel
                </Button>
              </div>
            </div>
            <KanbanView groupBy={groupBy} me={me} hideRevisionLayers={hideRevisions} showCompleted={showCompleted} onEdit={openEdit} onNew={openNew} />
          </div>
        )}
        {view === "dashboard" && <DashboardView onEdit={openEdit} />}
        {view === "timeline" && <TimelineView onEdit={openEdit} />}
        {view === "apps" && <AppsView />}
        {view === "trash" && <TrashView />}
      </main>
      <TaskDialog open={open} onOpenChange={setOpen} task={editing} defaultStatus={defStatus} currentPersonId={me} />
      <TaskViewDialog task={viewing} onClose={() => { setViewing(null); setViewingChatOpen(false); }} onEdit={openEdit} initialChatOpen={viewingChatOpen} currentPersonId={me} />
      <AddPersonDialog open={addingPerson} onClose={() => setAddingPerson(false)} onAdded={setMe} />
      <StageManagerDialog open={stagesOpen} onClose={() => setStagesOpen(false)} />
      <ImportPlannerDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
