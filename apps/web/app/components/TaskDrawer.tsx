"use client";
import { useState } from "react";
import { api, Member, Task } from "../../lib/api";
import { X, MessageSquare, Send, Loader2 } from "lucide-react";

interface TaskDrawerProps {
  task: Task;
  token: string;
  onClose: () => void;
  onUpdate: () => void;
  workspaceMembers?: Member[];
}

export function TaskDrawer({ task, token, onClose, onUpdate, workspaceMembers = [] }: TaskDrawerProps) {

  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [error,setError] = useState("");
  async function updateTask(field: string, value: any) {
    try {
      setBusy(true); setError("");
      await api(`/api/tasks/${task.id}`, token, { method: "PATCH", body: JSON.stringify({ [field]: value }) });
      onUpdate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function addComment() {
    if (!comment.trim()) return;
    try {
      setBusy(true); setError("");
      await api(`/api/tasks/${task.id}/comments`, token, { method: "POST", body: JSON.stringify({ body: comment }) });
      setComment("");
      onUpdate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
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
          <button className="icon-btn" aria-label="Close details" onClick={onClose}><X size={20} /></button>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="drawer-content">
          <div className="drawer-main">
            <div className="field">
              <label>Title</label>
              <input
                key={task.title} defaultValue={task.title}
                onBlur={e => updateTask("title", e.target.value)}
                placeholder="Task title"
              />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea
                key={task.description} defaultValue={task.description ?? ""}
                onBlur={e => updateTask("description", e.target.value)}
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
                  onChange={e => updateTask("dueDate", e.target.value ? new Date(e.target.value).toISOString() : null)}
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