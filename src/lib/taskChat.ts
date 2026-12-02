import { useCallback, useMemo } from "react";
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
  const comments = useMemo(() => taskComments
    .filter((comment) => comment.task_id === taskId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at)), [taskId, taskComments]);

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

      return createdComment;
    },
    [taskId, addTaskCommentCloud],
  );

  const removeComment = useCallback(
    async (commentId: string, _authorId: string) => {
      if (!taskId) return;
      deleteTaskCommentCloud(commentId);

    },
    [taskId, deleteTaskCommentCloud],
  );

  return { comments, loading: false, sendComment, removeComment };
}

export function useMentionNotifications(recipientId: string) {
  const {
    mentionNotifications: cloudNotifs,
    markMentionNotificationReadCloud,
    markAllMentionNotificationsReadCloud,
  } = useTasks();
  const notifications = useMemo(() => cloudNotifs
    .filter((notification) => notification.recipient_id === recipientId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at)), [recipientId, cloudNotifs]);

  const markRead = useCallback(async (notificationId: string) => {
    markMentionNotificationReadCloud(notificationId);
  }, [markMentionNotificationReadCloud]);

  const markAllRead = useCallback(async () => {
    markAllMentionNotificationsReadCloud(recipientId);
  }, [recipientId, markAllMentionNotificationsReadCloud]);

  return { notifications, markRead, markAllRead };
}
