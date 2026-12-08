"use client";
import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Task } from "../../lib/api";
import { MessageSquare, MoreHorizontal, GripVertical } from "lucide-react";

interface TaskCardProps {
  task: Task;
  projectKey: string;
  onStatusChange: (task: Task, newStatus: string) => void;
}

export function TaskCard({ task, projectKey, onStatusChange }: TaskCardProps) {
  const [isDragging, setIsDragging] = useState(false);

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
      ref={setNodeRef}
      style={style}
      className={`task-card ${isSortableDragging ? "dragging" : ""}`}
      {...attributes}
      {...listeners}
    >
      <div className="task-card-top">
        <span className="task-key">{projectKey}-{task.id.slice(-3).toUpperCase()}</span>
        <button className="icon-btn" type="button" onClick={(e) => e.stopPropagation()}>
          <MoreHorizontal size={15} />
        </button>
      </div>
      <div className="drag-handle" {...attributes} {...listeners}>
        <GripVertical size={16} />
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
        <select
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