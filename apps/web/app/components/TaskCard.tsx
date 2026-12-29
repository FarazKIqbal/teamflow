"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Task } from "../../lib/api";
import { MessageSquare, MoreHorizontal, GripVertical } from "lucide-react";

interface TaskCardProps {
  task: Task;
  onOpen: (task: Task) => void;
  projectKey: string;
  onStatusChange: (task: Task, newStatus: string) => void;
}

export function TaskCard({ onOpen, task, projectKey, onStatusChange }: TaskCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging: isSortableDragging,
  } = useSortable({ id: task.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isSortableDragging ? 0.5 : 1,
  };

  return (
    <article
      suppressHydrationWarning
      ref={setNodeRef}
      style={style}
      className={`task-card ${isSortableDragging ? "dragging" : ""}`}
      onClick={() => onOpen(task)}
    >
      <div className="task-card-top">
        <button type="button" onClick={e=>e.stopPropagation()} className="drag-handle" {...attributes} {...listeners} aria-label={"Drag " + task.title}>
          <GripVertical size={16} />
        </button>
        <span className="task-key">{projectKey}-{task.id.slice(-3).toUpperCase()}</span>
        <button className="icon-btn" type="button" aria-label={"Open " + task.title}>
          <MoreHorizontal size={15} />
        </button>
      </div>
      <h3>{task.title}</h3>
      {task.description && <p>{task.description}</p>}
      <div className="task-tags">
        <span className={`priority ${task.priority.toLowerCase()}`}>
          <i />
          {task.priority.toLowerCase()}
        </span>
        {task.labels?.slice(0, 2).map((label) => (
          <span key={label} className="label-tag">
            {label}
          </span>
        ))}
      </div>
      <div className="task-footer">
        <div className="assignee">
          {task.assignee
            ? task.assignee.name.split(" ").map((x) => x[0]).join("").slice(0, 2)
            : "—"}
        </div>
        <span className="task-meta">
          <MessageSquare size={13} /> {task._count?.comments ?? 0}
        </span>
        <select onClick={e=>e.stopPropagation()}
          aria-label={`Move ${task.title}`}
          value={task.status}
          onChange={(e) => {
            e.stopPropagation();
            onStatusChange(task, e.target.value);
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
  );
}