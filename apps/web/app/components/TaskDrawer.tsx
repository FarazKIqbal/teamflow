"use client";
import { useEffect, useState } from "react";
import { io, Socket } from "socket.io-client";
import { api, Member } from "../../lib/api";
import { X, User, Calendar, Tag, MessageSquare, ArrowUpRight, Send, Loader2, MoreHorizontal } from "lucide-react";

type Task = {
  id: string;
  title: string;
  description?: string | null;
  status: "BACKLOG" | "TODO" | "IN_PROGRESS" | "IN_REVIEW" | "DONE";
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  labels: string[];
  assignee?: { id: string; name: string; email?: string } | null;
  dueDate?: string | null;
  project?: { id: string; key: string; workspaceId: string };
  creator?: { id: string; name: string };
  comments: { id: string; body: string; createdAt: string; author: { id: string; name: string } }[];
  activity: { id: string; action: string; summary: string; createdAt: string; actor: { name: string } }[];
  workspaceMembers: Member[];
};

interface TaskDrawerProps {
  task: Task;
  token: string;
  onClose: () => void;
  onUpdate: () => void;
  workspaceMembers?: Member[];
}

export function TaskDrawer({ task: initialTask, token, onClose, onUpdate, workspaceMembers = [] }: TaskDrawerProps) {
  const [task, setTask] = useState<Task>(initialTask);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [socket, setSocket] = useState<Socket | null>(null);

  useEffect(() => {
    setTask(initialTask);
  }, [initialTask]);

  useEffect(() => {
    const ws = io(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000", { auth: { token } });
    ws.on("connect", () => task.project && ws.emit("workspace:join", task.project.workspaceId));
    ws.on("task:comment", (data: { taskId: string; comment: any }) => {
      if (data.taskId === task.id) {
        setTask(prev => ({ ...prev, comments: [...prev.comments, data.comment] }));
      }
    });
    ws.on("task:updated", (data: { task: Task }) => {
      if (data.task.id === task.id) {
        setTask(data.task);
      }
    });
    setSocket(ws);
    return () => { ws.disconnect(); };
  }, [token, task.id, task.project?.workspaceId]);

  async function updateTask(field: string, value: any) {
    try {
      setBusy(true);
      const updated = await api(`/api/tasks/${task.id}`, token, { method: "PATCH", body: JSON.stringify({ [field]: value }) });
      setTask(updated);
    } catch (e) {
      console.error(e);
    } finally {
      setBusy(false);
    }
  }

  async function addComment() {
    if (!comment.trim()) return;
    try {
      setBusy(true);
      await api(`/api/tasks/${task.id}/comments`, token, { method: "POST", body: JSON.stringify({ body: comment }) });
      setComment("");
    } catch (e) {
      console.error(e);
    } finally {
      setBusy(false);
    }
  }

  async function addLabel() {
    if (!newLabel.trim() || task.labels.includes(newLabel.trim())) return;
    updateTask("labels", [...task.labels, newLabel.trim()]);
    setNewLabel("");
  }

  function removeLabel(label: string) {
    updateTask("labels", task.labels.filter(l => l !== label));
  }

  const statusOptions = ["BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const;
  const priorityOptions = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
  const assigneeOptions = workspaceMembers.map(m => m.user);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer" onClick={e => e.stopPropagation()}>
        <div className="drawer-header">
          <div className="drawer-title-row">
            <span className="task-key">{task.project?.key ?? "TASK"}-{task.id.slice(-4).toUpperCase()}</span>
            <h2>{task.title}</h2>
          </div>
          <button className="icon-btn" onClick={onClose}><X size={20} /></button>
        </div>
        <div className="drawer-content">
          <div className="drawer-main">
            <div className="field">
              <label>Title</label>
              <input
                value={task.title}
                onChange={e => updateTask("title", e.target.value)}
                placeholder="Task title"
              />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea
                value={task.description ?? ""}
                onChange={e => updateTask("description", e.target.value)}
                placeholder="Add a description…"
                rows={4}
              />
            </div>
            <div className="field-row">
              <div className="field">
                <label>Status</label>
                <select value={task.status} onChange={e => updateTask("status", e.target.value)}>
                  {statusOptions.map(s => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Priority</label>
                <select value={task.priority} onChange={e => updateTask("priority", e.target.value)}>
                  {priorityOptions.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label>Assignee</label>
                <select value={task.assignee?.id ?? ""} onChange={e => updateTask("assigneeId", e.target.value || null)}>
                  <option value="">Unassigned</option>
                  {assigneeOptions.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Due date</label>
                <input
                  type="date"
                  value={task.dueDate ? task.dueDate.slice(0, 10) : ""}
                  onChange={e => updateTask("dueDate", e.target.value || null)}
                />
              </div>
            </div>
            <div className="field">
              <label>Labels</label>
              <div className="labels-input">
                <div className="label-tags">
                  {task.labels.map(l => (
                    <span key={l} className="label-tag">
                      {l} <button type="button" onClick={() => removeLabel(l)}><X size={12} /></button>
                    </span>
                  ))}
                </div>
                <div className="add-label">
                  <input
                    value={newLabel}
                    onChange={e => setNewLabel(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && (e.preventDefault(), addLabel())}
                    placeholder="Add label"
                  />
                  <button className="secondary" onClick={addLabel} disabled={busy || !newLabel.trim()}>Add</button>
                </div>
              </div>
            </div>
          </div>
          <div className="drawer-sidebar">
            <div className="drawer-section">
              <div className="section-head">
                <h3><MessageSquare size={16} /> Comments ({task.comments.length})</h3>
              </div>
              <div className="comments-list">
                {task.comments.map(c => (
                  <div key={c.id} className="comment">
                    <div className="comment-head">
                      <span className="comment-author">{c.author.name}</span>
                      <span className="comment-time">{new Date(c.createdAt).toLocaleString()}</span>
                    </div>
                    <p>{c.body}</p>
                  </div>
                ))}
                {task.comments.length === 0 && <p className="empty-comments">No comments yet</p>}
              </div>
              <div className="comment-form">
                <textarea
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), addComment())}
                  placeholder="Write a comment… (Enter to send)"
                  rows={3}
                />
                <button className="primary" onClick={addComment} disabled={busy || !comment.trim()}>
                  {busy ? <Loader2 size={16} /> : <Send size={16} />}
                </button>
              </div>
            </div>
            <div className="drawer-section">
              <h3>Activity</h3>
              <div className="activity-list">
                {task.activity.map(a => (
                  <div key={a.id} className="activity-item">
                    <span className="activity-actor">{a.actor.name}</span>
                    <span className="activity-action">{a.summary}</span>
                    <span className="activity-time">{new Date(a.createdAt).toLocaleString()}</span>
                  </div>
                ))}
                {task.activity.length === 0 && <p className="empty-comments">No activity</p>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}