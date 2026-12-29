"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { allPages, api, type Workspace } from "../../lib/api";
import type { DailyItem, Save } from "./Today";
import s from "./Daily.module.css";

export type Editor = { mode: "create"; item?: never }
  | { mode: "options" | "plan" | "edit" | "move" | "delete"; item: DailyItem };
type Destination = { id: string; name: string; workspace: string };
type Props = {
  token: string;
  editor: Editor;
  open: (next?: Editor) => void;
  date: string;
  inbox: boolean;
  busy: boolean;
  error: string;
  save: Save;
};

export function planPath(item: DailyItem) {
  return `/api/me/plans/${item.source}/${item.id}`;
}

export function MovePreview({ item, destination }: { item: DailyItem; destination: Destination }) {
  return <div className={s.preview}>
    <p>Everyone in <b>{destination.workspace}</b>, including viewers, can read this task in <b>{destination.name}</b>.</p>
    <dl>
      <dt>Title</dt><dd>{item.title}</dd>
      <dt>Description</dt><dd>{item.description || "None"}</dd>
      <dt>Priority</dt><dd>{item.priority}</dd>
      <dt>Deadline</dt><dd>{item.dueDate ?? "None"}</dd>
      <dt>Status</dt><dd>{item.status === "DONE" ? "Done" : "To do"}</dd>
      {item.completedAt && <><dt>Completed</dt><dd>{new Date(item.completedAt).toLocaleString()}</dd></>}
      <dt>Assigned to</dt><dd>You</dd>
    </dl>
    <p>The task will leave your inbox. Your daily plan stays private.</p>
  </div>;
}

function MoveForm({ token, item, save }: { token: string; item: DailyItem; save: Save }) {
  const [projects, setProjects] = useState<Destination[]>();
  const [failure, setFailure] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [id, setId] = useState("");
  const destination = projects?.find(project => project.id === id);
  useEffect(() => {
    let current = true;
    async function load() {
      const workspaces = await api<Workspace[]>("/api/workspaces", token);
      const lists = await Promise.all(workspaces.filter(space => space.role !== "VIEWER").map(async space => {
        const projects = await allPages("/api/workspaces/" + space.id + "/projects", "projects", token);
        return projects.map(project => ({ id: project.id, name: project.name, workspace: space.name }));
      }));
      if (current) setProjects(lists.flat());
    }
    load().catch(() => { if (current) setFailure(true); });
    return () => { current = false; };
  }, [token, attempt]);
  if (failure) return <div role="alert">Could not load projects.
    <button onClick={() => { setFailure(false); setAttempt(attempt + 1); }}>Retry</button>
  </div>;
  if (!projects) return <p role="status">Loading projects…</p>;
  if (!projects.length) return <p>You need a project where you can create tasks.</p>;
  return <>
    <label>Destination project
      <select value={id} onChange={event => setId(event.target.value)}>
        <option value="">Choose a project</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.workspace} / {project.name}</option>)}
      </select>
    </label>
    {destination && <>
      <MovePreview item={item} destination={destination} />
      <button className={s.primary} disabled={!item.version}
        onClick={() => save("/api/inbox/" + item.id + "/move", "POST", { projectId: destination.id, version: item.version })}>
        Confirm move
      </button>
    </>}
  </>;
}

const headings = {
  create: "Quick capture", edit: "Edit private task", options: "Task options",
  move: "Move to project", delete: "Delete private task?", plan: "Reschedule",
};

export default function Inbox({ token, editor, open, date, inbox, busy, error, save }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { mode, item } = editor;
  const tomorrow = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>("input, select, fieldset button")?.focus();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className={s.dialog} aria-labelledby="editor-heading"
    onCancel={event => { event.preventDefault(); if (!busy) open(); }}>
    <div className={s.heading}>
      <h2 id="editor-heading">{headings[mode]}</h2>
      <button aria-label="Close" disabled={busy} onClick={() => open()}><X size={19} /></button>
    </div>
    <fieldset disabled={busy}>
      {(mode === "options" || mode === "delete" || mode === "plan") && <strong>{item.title}</strong>}
      {mode === "options" && <>
        {item.description && <p>{item.description}</p>}
        {item.status !== "DONE" && <>
          <p>Planning is private and leaves the deadline unchanged.</p>
          {item.plannedFor !== date &&
            <button className={s.soft} onClick={() => save(planPath(item), "PUT", { plannedFor: date })}>Plan today</button>}
          <button onClick={() => open({ mode: "plan", item })}>{item.plannedFor ? "Reschedule" : "Choose a date"}</button>
          {item.plannedFor && <button onClick={() => save(planPath(item), "DELETE")}>Remove from plan</button>}
        </>}
        {item.source === "personal" && <>
          <button onClick={() => open({ mode: "edit", item })}>Edit task</button>
          <button onClick={() => open({ mode: "move", item })}>Move to project</button>
          <button className={s.danger} onClick={() => open({ mode: "delete", item })}>Delete task</button>
        </>}
      </>}
      {mode === "plan" && <form onSubmit={event => {
        event.preventDefault();
        save(planPath(item), "PUT", { plannedFor: new FormData(event.currentTarget).get("plannedFor") });
      }}>
        <label>Plan for<input type="date" name="plannedFor" required min={date} defaultValue={tomorrow} /></label>
        <button className={s.primary}>Save plan</button>
      </form>}
      {mode === "delete" && <>
        <p>This also removes its private plan. You can’t undo this action.</p>
        <button className={s.danger} onClick={() => save("/api/inbox/" + item.id, "DELETE")}>Confirm delete</button>
      </>}
      {mode === "move" && <MoveForm token={token} item={item} save={save} />}
      {(mode === "create" || mode === "edit") && <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        save(item ? "/api/inbox/" + item.id : "/api/inbox", item ? "PATCH" : "POST", {
          title: String(form.get("title")).trim(), description: String(form.get("description")).trim() || null,
          dueDate: form.get("dueDate") || null, priority: form.get("priority"), plannedFor: form.get("plannedFor") || undefined,
        });
      }}>
        <label>Task title<input required name="title" maxLength={180} pattern=".*\S.*" defaultValue={item?.title} /></label>
        {mode === "create" && <label>Plan for
          <select name="plannedFor" defaultValue={inbox ? "" : date}>
            <option value={date}>Today</option><option value={tomorrow}>Tomorrow</option><option value="">Inbox only</option>
          </select>
        </label>}
        <label>Deadline<input name="dueDate" type="date" defaultValue={item?.dueDate ?? ""} /></label>
        <label>Priority<select name="priority" defaultValue={item?.priority ?? "MEDIUM"}>
          {["LOW", "MEDIUM", "HIGH", "URGENT"].map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Description<textarea name="description" maxLength={5000} rows={3} defaultValue={item?.description ?? ""} /></label>
        <p>Only you can see this task in your private inbox.</p>
        <button className={s.primary}>{item ? "Save changes" : "Add task"}</button>
      </form>}
      <button onClick={() => open()}>Cancel</button>
    </fieldset>
    {busy && <p role="status">Saving…</p>}
    {error && <div className={s.error} role="alert">{error} Please try again.</div>}
  </dialog>;
}
