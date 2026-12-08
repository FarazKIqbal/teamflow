import React from "react";
import { useEffect, useState } from "react";
import { api, Project, Task } from "../../lib/api";
import { X, Plus, Trash, MessageSquare, Building } from "lucide-react";
import { SortableContext, verticalListSortingStrategy, SortableContextProps } from "@dnd-kit/sortable";

interface ProjectViewProps {
  project: Project;
  token: string;
  onNotice: (msg: string) => void;
  onUpdate: () => void;
}

export function ProjectView({ project, token, onNotice, onUpdate }: ProjectViewProps) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");

  async function loadProjectTasks() {
    try {
      const q = String(query ?? "");
      const status = String(statusFilter ?? "");
      const priority = String(priorityFilter ?? "");
      const tasks = await api<Task[]>(
        `/api/projects/${project.id}/tasks?${q ? `q=${encodeURIComponent(q)}&` : ""}${status ? `status=${encodeURIComponent(status)}&` : ""}${priority ? `priority=${encodeURIComponent(priority)}&` : ""}`,
        token
      );
      setTasks(tasks);
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not load tasks"); }
  }

  useEffect(() => {
    loadProjectTasks();
  }, [project, token, query, statusFilter, priorityFilter]);

  async function handleCreateTask() {
    try {
      await api(`/api/projects/${project.id}/tasks`, token, {
        method: "POST",
        body: JSON.stringify({ title: "New task", priority: "MEDIUM" })
      });
      onUpdate();
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not create task"); }
  }

  async function handleUpdateProject(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/projects/${project.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ name: project.name, key: project.key ?? "", description: project.description ?? "" })
      });
      onNotice("Project updated");
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not update project"); }
  }

  async function updateTaskStatus(task: Task, newStatus: string) {
    try {
      await api(`/api/tasks/${task.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ status: newStatus })
      });
      onNotice("Task status updated");
      await loadProjectTasks();
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not update task status"); }
  }

  async function handleDeleteProject() {
    if (!window.confirm("Delete project permanently?")) return;
    try {
      await api(`/api/projects/${project.id}`, token, { method: "DELETE" });
      onNotice("Project deleted");
      onUpdate();
    } catch (e) { onNotice(e instanceof Error ? e.message : "Could not delete project"); }
  }

  function handleDragEnd(event: { active: any; over: any | null }) {
    const { active, over } = event;
    if (!over) return;
    const items = [...tasks];
    const activeIndex = items.findIndex(t => t.id === active.id);
    const overIndex = items.findIndex(t => t.id === over.id);
    if (activeIndex === -1 || overIndex === -1) return;
    const [removed] = items.splice(activeIndex, 1);
    items.splice(overIndex, 0, removed);
    items.forEach((t, i) => {
      api(`/api/tasks/${t.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ order: i })
      });
    });
  }

  return (
    <div className="project-view">
      <div className="project-header">
        <h2>{project.name} <span className="project-key">{project.key ?? "TASK"}</span></h2>
        <p className="muted">Description: {project.description ?? "No description"}</p>
        <div>
          <button className="primary small-primary" onClick={handleCreateTask}>Create task</button>
          {project._count?.tasks && (
            <button className="secondary" onClick={handleDeleteProject}>Delete project</button>
          )}
        </div>
      </div>

     <SortableContext items={tasks.map(t => t.id)} strategy={verticalListSortingStrategy}>
        <div className="task-list">
          {tasks.map((task) => (
            <article className="task-card" key={task.id}>
              <div className="task-card-top">
                <span className="task-key">{project.key ?? "TASK"}-{task.id.slice(-3).toUpperCase()}</span>
              </div>
              <h3>{task.title}</h3>
              {task.description && <p>{task.description}</p>}
              <div className="task-tags">
                <span className={`priority ${task.priority.toLowerCase()}`}>
                  <i />
                  {task.priority.toLowerCase()}
                </span>
                {task.labels?.slice(0, 2).map((label) => (
                  <span className="label-tag" key={label}>{label}</span>
                ))}
              </div>
              <div className="task-footer">
                <div className="assignee">
                  {task.assignee ? task.assignee.name.split(" ").map((x) => x[0]).join("").slice(0, 2) : "—"}
                </div>
                <span className="task-meta">
                  <MessageSquare size={13} /> {task._count?.comments ?? 0}
                </span>
                <select
                  aria-label={`Move ${task.title}`}
                  value={task.status}
                  onChange={(e) => {
                    e.stopPropagation();
                    updateTaskStatus(task, e.target.value);
                  }}
                >
                  <option value="BACKLOG">Backlog</option>
                  <option value="TODO">To do</option>
                  <option value="IN_PROGRESS">In progress</option>
                  <option value="IN_REVIEW">In review</option>
                  <option value="DONE">Done</option>
                </select>
              </div>
            </article>
          ))}
        </div>
      </SortableContext>
    </div>
  );
}