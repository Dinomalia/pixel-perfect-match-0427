import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getSessionPassword } from "@/components/planner/LoginScreen";
import {
  createTaskComment,
  deleteTaskComment,
  listTaskCommentCounts,
  listTaskComments,
  listUserNotifications,
  markUserNotificationRead,
} from "@/lib/api/planner.functions";
import type { Person } from "./tasks";

export type TaskComment = {
  id: string;
  task_id: string;
  author_id: string;
  author_name: string;
  content: string;
  mentioned_ids: string[];
  created_at: string;
};

export type MentionNotification = {
  id: string;
  recipient_id: string;
  sender_name: string;
  task_id: string;
  comment_id: string | null;
  type: string;
  message_preview: string;
  is_read: boolean;
  created_at: string;
};

const LOCAL_COMMENTS_KEY = "projecthub-local-comments-v1";
const LOCAL_NOTIFS_KEY = "projecthub-local-mention-notifs-v1";

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

type Listener = () => void;
const chatBus = new Set<Listener>();
const emitChatBus = () => {
  for (const fn of chatBus) fn();
};

export function formatRelativeTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 45) return "agora";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `há ${diffHour} h`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `há ${diffDay} d`;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function useTaskCommentCounts() {
  const [counts, setCounts] = useState<Record<string, number>>(() => {
    const local = readLocal<Record<string, TaskComment[]>>(LOCAL_COMMENTS_KEY, {});
    const out: Record<string, number> = {};
    for (const [tid, list] of Object.entries(local)) out[tid] = list.length;
    return out;
  });

  const refresh = useCallback(async () => {
    const password = getSessionPassword();
    if (!password) return;
    try {
      const res = await listTaskCommentCounts({ data: { password } });
      if (!res.error && res.counts) {
        setCounts(res.counts);
      }
    } catch {
      /* fallback to local */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsub = () => { chatBus.delete(refresh); };
    chatBus.add(refresh);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel("task_comments_counts")
        .on("postgres_changes", { event: "*", schema: "public", table: "task_comments" }, () => {
          void refresh();
        })
        .subscribe();
    } catch {
      /* ignore if supabase env missing */
    }

    return () => {
      unsub();
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refresh]);

  return counts;
}

export function useTaskComments(taskId: string | null) {
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!taskId) { setComments([]); return; }
    const password = getSessionPassword();
    const localMap = readLocal<Record<string, TaskComment[]>>(LOCAL_COMMENTS_KEY, {});
    if (!password) {
      setComments(localMap[taskId] ?? []);
      return;
    }
    setLoading(true);
    try {
      const res = await listTaskComments({ data: { password, taskId } });
      if (!res.error) {
        const rows = (res.rows ?? []) as TaskComment[];
        setComments(rows);
        localMap[taskId] = rows;
        writeLocal(LOCAL_COMMENTS_KEY, localMap);
      } else {
        setComments(localMap[taskId] ?? []);
      }
    } catch {
      setComments(localMap[taskId] ?? []);
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
    if (!taskId) return;

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`task_comments_${taskId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "task_comments", filter: `task_id=eq.${taskId}` },
          (payload) => {
            if (payload.eventType === "INSERT") {
              const row = payload.new as TaskComment;
              setComments((prev) => (prev.some((c) => c.id === row.id) ? prev : [...prev, row]));
            } else if (payload.eventType === "DELETE") {
              const oldId = (payload.old as { id?: string })?.id;
              if (oldId) setComments((prev) => prev.filter((c) => c.id !== oldId));
            }
          },
        )
        .subscribe();
    } catch {
      /* ignore */
    }

    return () => {
      if (channel) void supabase.removeChannel(channel);
    };
  }, [taskId, load]);

  const sendComment = useCallback(
    async (author: Person, content: string, mentionedIds: string[]) => {
      if (!taskId || !content.trim()) return null;
      const password = getSessionPassword();
      const uniqueMentions = Array.from(new Set(mentionedIds));
      const fallbackComment: TaskComment = {
        id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        task_id: taskId,
        author_id: author.id,
        author_name: author.name,
        content: content.trim(),
        mentioned_ids: uniqueMentions,
        created_at: new Date().toISOString(),
      };

      if (password) {
        try {
          const res = await createTaskComment({
            data: {
              password,
              taskId,
              authorId: author.id,
              authorName: author.name,
              content: content.trim(),
              mentionedIds: uniqueMentions,
            },
          });
          if (!res.error && res.comment) {
            const created = res.comment as TaskComment;
            setComments((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
            const localMap = readLocal<Record<string, TaskComment[]>>(LOCAL_COMMENTS_KEY, {});
            localMap[taskId] = [...(localMap[taskId] ?? []).filter((c) => c.id !== created.id), created];
            writeLocal(LOCAL_COMMENTS_KEY, localMap);
            emitChatBus();
            return created;
          }
        } catch {
          /* fallback to local below */
        }
      }

      // Local fallback
      setComments((prev) => [...prev, fallbackComment]);
      const localMap = readLocal<Record<string, TaskComment[]>>(LOCAL_COMMENTS_KEY, {});
      localMap[taskId] = [...(localMap[taskId] ?? []), fallbackComment];
      writeLocal(LOCAL_COMMENTS_KEY, localMap);

      const recipientIds = uniqueMentions.filter((id) => id !== author.id);
      if (recipientIds.length > 0) {
        const localNotifs = readLocal<MentionNotification[]>(LOCAL_NOTIFS_KEY, []);
        const preview = content.trim().length > 120 ? `${content.trim().slice(0, 117)}...` : content.trim();
        const added = recipientIds.map((rid) => ({
          id: `locn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          recipient_id: rid,
          sender_name: author.name,
          task_id: taskId,
          comment_id: fallbackComment.id,
          type: "mention",
          message_preview: preview,
          is_read: false,
          created_at: fallbackComment.created_at,
        }));
        writeLocal(LOCAL_NOTIFS_KEY, [...added, ...localNotifs]);
      }
      emitChatBus();
      return fallbackComment;
    },
    [taskId],
  );

  const removeComment = useCallback(
    async (commentId: string, authorId: string) => {
      if (!taskId) return;
      const password = getSessionPassword();
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      const localMap = readLocal<Record<string, TaskComment[]>>(LOCAL_COMMENTS_KEY, {});
      localMap[taskId] = (localMap[taskId] ?? []).filter((c) => c.id !== commentId);
      writeLocal(LOCAL_COMMENTS_KEY, localMap);
      if (password && !commentId.startsWith("loc-")) {
        try {
          await deleteTaskComment({ data: { password, commentId, authorId } });
        } catch {
          /* ignore */
        }
      }
      emitChatBus();
    },
    [taskId],
  );

  return { comments, loading, sendComment, removeComment, reload: load };
}

export function useMentionNotifications(recipientId: string) {
  const [notifications, setNotifications] = useState<MentionNotification[]>([]);

  const load = useCallback(async () => {
    if (!recipientId) { setNotifications([]); return; }
    const password = getSessionPassword();
    const localAll = readLocal<MentionNotification[]>(LOCAL_NOTIFS_KEY, []);
    if (!password) {
      setNotifications(localAll.filter((n) => n.recipient_id === recipientId));
      return;
    }
    try {
      const res = await listUserNotifications({ data: { password, recipientId } });
      if (!res.error) {
        setNotifications((res.rows ?? []) as MentionNotification[]);
      } else {
        setNotifications(localAll.filter((n) => n.recipient_id === recipientId));
      }
    } catch {
      setNotifications(localAll.filter((n) => n.recipient_id === recipientId));
    }
  }, [recipientId]);

  useEffect(() => {
    void load();
    chatBus.add(load);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(`notifications_${recipientId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "notifications", filter: `recipient_id=eq.${recipientId}` },
          () => {
            void load();
          },
        )
        .subscribe();
    } catch {
      /* ignore */
    }

    return () => {
      chatBus.delete(load);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [recipientId, load]);

  const markRead = useCallback(
    async (notificationId: string) => {
      setNotifications((prev) => prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n)));
      const localAll = readLocal<MentionNotification[]>(LOCAL_NOTIFS_KEY, []);
      writeLocal(
        LOCAL_NOTIFS_KEY,
        localAll.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n)),
      );
      const password = getSessionPassword();
      if (password && !notificationId.startsWith("locn-")) {
        try {
          await markUserNotificationRead({ data: { password, recipientId, notificationId } });
        } catch {
          /* ignore */
        }
      }
      emitChatBus();
    },
    [recipientId],
  );

  const markAllRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    const localAll = readLocal<MentionNotification[]>(LOCAL_NOTIFS_KEY, []);
    writeLocal(
      LOCAL_NOTIFS_KEY,
      localAll.map((n) => (n.recipient_id === recipientId ? { ...n, is_read: true } : n)),
    );
    const password = getSessionPassword();
    if (password) {
      try {
        await markUserNotificationRead({ data: { password, recipientId, markAll: true } });
      } catch {
        /* ignore */
      }
    }
    emitChatBus();
  }, [recipientId]);

  return { notifications, markRead, markAllRead, reload: load };
}
