import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getSessionPassword } from "@/components/planner/LoginScreen";
import {
  createTaskComment,
  deleteTaskComment,
  listTaskComments,
  listUserNotifications,
  markUserNotificationRead,
} from "@/lib/api/planner.functions";
import { useTasks, type Person } from "./tasks";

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
  const { taskComments } = useTasks();

  return useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of taskComments) {
      out[c.task_id] = (out[c.task_id] ?? 0) + 1;
    }
    return out;
  }, [taskComments]);
}

export function useTaskComments(taskId: string | null) {
  const { taskComments, addTaskCommentCloud, deleteTaskCommentCloud } = useTasks();
  const [remoteComments, setRemoteComments] = useState<TaskComment[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!taskId) {
      setRemoteComments([]);
      return;
    }
    const password = getSessionPassword();
    if (!password) return;
    setLoading(true);
    try {
      const res = await listTaskComments({ data: { password, taskId } });
      if (!res.error && res.rows) {
        setRemoteComments(res.rows as TaskComment[]);
      }
    } catch {
      /* shared planner_state is already active */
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
              setRemoteComments((prev) => (prev.some((c) => c.id === row.id) ? prev : [...prev, row]));
            } else if (payload.eventType === "DELETE") {
              const oldId = (payload.old as { id?: string })?.id;
              if (oldId) setRemoteComments((prev) => prev.filter((c) => c.id !== oldId));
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

  const comments = useMemo(() => {
    if (!taskId) return [];
    const cloudForTask = taskComments.filter((c) => c.task_id === taskId);
    const merged = new Map<string, TaskComment>();
    for (const c of cloudForTask) merged.set(c.id, c);
    for (const c of remoteComments) merged.set(c.id, c);
    return Array.from(merged.values()).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [taskId, taskComments, remoteComments]);

  const sendComment = useCallback(
    async (author: Person, content: string, mentionedIds: string[]) => {
      if (!taskId || !content.trim()) return null;
      const cleanContent = content.trim();
      const uniqueMentions = Array.from(new Set(mentionedIds));
      const nowIso = new Date().toISOString();
      const commentId = `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const createdComment: TaskComment = {
        id: commentId,
        task_id: taskId,
        author_id: author.id,
        author_name: author.name,
        content: cleanContent,
        mentioned_ids: uniqueMentions,
        created_at: nowIso,
      };

      const recipientIds = uniqueMentions.filter((id) => id !== author.id);
      const preview = cleanContent.length > 120 ? `${cleanContent.slice(0, 117)}...` : cleanContent;
      const newNotifs: MentionNotification[] = recipientIds.map((rid) => ({
        id: `mnt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        recipient_id: rid,
        sender_name: author.name,
        task_id: taskId,
        comment_id: commentId,
        type: "mention",
        message_preview: preview,
        is_read: false,
        created_at: nowIso,
      }));

      // Save immediately in shared cloud state so all teammates see comment + mention notification
      addTaskCommentCloud(createdComment, newNotifs);

      const password = getSessionPassword();
      if (password) {
        try {
          const res = await createTaskComment({
            data: {
              password,
              taskId,
              authorId: author.id,
              authorName: author.name,
              content: cleanContent,
              mentionedIds: uniqueMentions,
            },
          });
          if (!res.error && res.comment) {
            const dbRow = res.comment as TaskComment;
            setRemoteComments((prev) => (prev.some((c) => c.id === dbRow.id) ? prev : [...prev, dbRow]));
          }
        } catch {
          /* shared cloud state already saved */
        }
      }

      return createdComment;
    },
    [taskId, addTaskCommentCloud],
  );

  const removeComment = useCallback(
    async (commentId: string, authorId: string) => {
      if (!taskId) return;
      deleteTaskCommentCloud(commentId);
      setRemoteComments((prev) => prev.filter((c) => c.id !== commentId));

      const password = getSessionPassword();
      if (password && !commentId.startsWith("cmt-")) {
        try {
          await deleteTaskComment({ data: { password, commentId, authorId } });
        } catch {
          /* ignore */
        }
      }
    },
    [taskId, deleteTaskCommentCloud],
  );

  return { comments, loading, sendComment, removeComment, reload: load };
}

export function useMentionNotifications(recipientId: string) {
  const {
    mentionNotifications: cloudNotifs,
    markMentionNotificationReadCloud,
    markAllMentionNotificationsReadCloud,
  } = useTasks();
  const [remoteNotifs, setRemoteNotifs] = useState<MentionNotification[]>([]);

  const load = useCallback(async () => {
    if (!recipientId) {
      setRemoteNotifs([]);
      return;
    }
    const password = getSessionPassword();
    if (!password) return;
    try {
      const res = await listUserNotifications({ data: { password, recipientId } });
      if (!res.error && res.rows) {
        setRemoteNotifs(res.rows as MentionNotification[]);
      }
    } catch {
      /* shared planner_state is already active */
    }
  }, [recipientId]);

  useEffect(() => {
    void load();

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
      if (channel) void supabase.removeChannel(channel);
    };
  }, [recipientId, load]);

  const notifications = useMemo(() => {
    if (!recipientId) return [];
    const cloudMine = cloudNotifs.filter((n) => n.recipient_id === recipientId);
    const merged = new Map<string, MentionNotification>();
    for (const n of cloudMine) merged.set(n.id, n);
    for (const n of remoteNotifs) {
      if (n.recipient_id === recipientId) merged.set(n.id, n);
    }
    return Array.from(merged.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [recipientId, cloudNotifs, remoteNotifs]);

  const markRead = useCallback(
    async (notificationId: string) => {
      markMentionNotificationReadCloud(notificationId);
      setRemoteNotifs((prev) => prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n)));
      const password = getSessionPassword();
      if (password && !notificationId.startsWith("mnt-")) {
        try {
          await markUserNotificationRead({ data: { password, recipientId, notificationId } });
        } catch {
          /* ignore */
        }
      }
    },
    [recipientId, markMentionNotificationReadCloud],
  );

  const markAllRead = useCallback(async () => {
    markAllMentionNotificationsReadCloud(recipientId);
    setRemoteNotifs((prev) => prev.map((n) => ({ ...n, is_read: true })));
    const password = getSessionPassword();
    if (password) {
      try {
        await markUserNotificationRead({ data: { password, recipientId, markAll: true } });
      } catch {
        /* ignore */
      }
    }
  }, [recipientId, markAllMentionNotificationsReadCloud]);

  return { notifications, markRead, markAllRead, reload: load };
}
