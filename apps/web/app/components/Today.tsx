"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, CalendarPlus, Check, CircleAlert, CircleCheck, Inbox as Tray, LockKeyhole, MoreHorizontal, Plus, Star } from "lucide-react";
import { api, type Task } from "../../lib/api";
import Inbox, { type Editor, planPath } from "./Inbox";
import s from "./Daily.module.css";

export type DailyItem = Pick<Task, "id" | "title" | "priority" | "status"> & {
  source: "personal" | "task";
  version: string | null;
  description: string | null;
  dueDate: string | null;
  plannedFor: string | null;
  completedAt: string | null;
  projectId: string | null;
  projectName: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  canEdit: boolean;
  review: boolean;
  group: "overdue" | "today" | "planned" | "completed" | null;
};
type DailyData = { date: string; items: DailyItem[] };
type Props = { token: string; inbox: boolean; onChange: () => void; revision: number };
export type Save = (path: string, method: string, body?: object) => void;

function calendarDate(date: string, long = false) {
  return new Date(date).toLocaleDateString("en-US", {
    timeZone: "UTC", day: "numeric", month: long ? "long" : "short", weekday: long ? "long" : undefined,
  });
}

export default function Today({ token, inbox, onChange, revision }: Props) {
  const [data, setData] = useState<DailyData>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(reload, midnight.getTime() - now.getTime() + 500);
    const controller = new AbortController();
    const { signal } = controller;
    api<DailyData>("/api/today?timeZone=" + encodeURIComponent(zone), token, { signal, cache: "no-store" })
      .then(result => {
        if (signal.aborted) return;
        setData(result);
        setError("");
      })
      .catch(err => {
        if (signal.aborted) return;
        setData(undefined);
        setError(err.message);
      });
    window.addEventListener("focus", reload);
    window.addEventListener("online", reload);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", reload);
      window.removeEventListener("online", reload);
    };
  }, [token, revision, refresh, inbox]);

  if (!data) return error ? <div role="alert" className={s.error}>{error} <button onClick={reload}>Retry</button></div>
    : <p role="status">Loading your tasks…</p>;
  return <DailyList key={String(inbox)} data={data} token={token} inbox={inbox} onChange={onChange} />;
}

function Source({ item }: { item: DailyItem }) {
  const color = ["#7364e7", "#db8650", "#209887", "#478cc4"][(item.projectId?.charCodeAt(item.projectId.length - 1) ?? 0) % 4];
  return <span className={s.source}>{item.source === "personal"
    ? <><LockKeyhole size={13} /> Personal</>
    : <><i style={{ background: color }} /> {item.projectName} · {item.workspaceName}</>}</span>;
}

export function DailyList({ data, token, inbox, onChange }: Omit<Props, "revision"> & { data: DailyData }) {
  const [scope, setScope] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const spaces = new Map(data.items.flatMap(item => item.workspaceId ? [[item.workspaceId, item.workspaceName] as const] : []));
  const filter = inbox ? "personal" : spaces.has(scope) || scope === "personal" ? scope : "";
  const items = data.items.filter(item => !filter || (item.workspaceId ?? "personal") === filter);
  const active = items.filter(item => item.status !== "DONE");
  const completed = items.filter(item => inbox ? item.status === "DONE" : item.group === "completed");
  const review = active.filter(item => item.review);
  const remaining = active.filter(item => item.group).length;
  const total = remaining + completed.length;
  const date = data.date;
  // A reconnect can revoke access or replace the task currently being previewed.
  const current = editor?.item && data.items.find(item =>
    item.id === editor.item?.id && item.source === editor.item.source);
  const visibleEditor = editor?.item ? current && { ...editor, item: current } : editor;

  function open(next?: Editor) {
    setError("");
    setEditor(next);
  }
  const save: Save = async (path, method, body) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await api<unknown>(path, token, { method, body: JSON.stringify(body) });
      if (editor?.mode === "create") setScope("");
      open();
      onChange();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save.";
      if (editor?.mode === "move") {
        setEditor(undefined);
        setError(message + " Review the latest task and destination before moving.");
        onChange();
      } else setError(message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  function toggle(item: DailyItem) {
    const completed = item.status !== "DONE";
    if (item.source === "personal") save("/api/inbox/" + item.id, "PATCH", { completed });
    else save("/api/tasks/" + item.id, "PATCH", { status: completed ? "DONE" : "TODO" });
  }
  function row(item: DailyItem) {
    const done = item.status === "DONE";
    const due = item.dueDate;
    const action = (done ? "Reopen " : "Complete ") + item.title;
    return <div className={s.row} key={item.source + item.id}>
      <button className={s.check} disabled={busy || !item.canEdit} data-done={done}
        title={item.canEdit ? action : "Read only"} aria-label={action} onClick={() => toggle(item)}>
        {done && <Check size={15} />}
      </button>
      <div className={s.task}>
        <span className={done ? s.finished : undefined}>{item.title}</span>
        <div className={s.meta}>
          <Source item={item} />
          {!done && item.plannedFor && item.group !== "planned" &&
            <span>Planned {item.plannedFor === date ? "today" : calendarDate(item.plannedFor)}</span>}
        </div>
      </div>
      <span className={due && due < date && !done ? s.late : s.due}>
        {due ? due === date ? "Due today" : "Due " + calendarDate(due) : "No deadline"}
      </span>
      {!done && !item.group && !item.review &&
        <button className={s.soft} aria-label={"Plan today for " + item.title} disabled={busy}
          onClick={() => save(planPath(item), "PUT", { plannedFor: date })}>+ Today</button>}
      {(!done || item.source === "personal") &&
        <button disabled={busy} aria-label={"Options for " + item.title} onClick={() => open({ mode: "options", item })}>
          <MoreHorizontal size={18} />
        </button>}
    </div>;
  }
  function group(title: string, list: DailyItem[], icon: React.ReactNode) {
    return <section className={s.panel} aria-label={title}>
      <h2>{icon}{title}<span>{list.length}</span></h2>
      {list.length ? list.map(row) : <p className={s.empty}>Nothing here right now.</p>}
    </section>;
  }

  return <div className={s.daily}>
    <div className={s.heading}>
      <div><h1>{inbox ? "Inbox" : "Today"}</h1>
        <p>{inbox ? "Private tasks and reminders" : calendarDate(date, true)}</p>
      </div>
      <div className={s.actions}>
        {!inbox && <select aria-label="Filter by workspace" value={filter} onChange={event => setScope(event.target.value)}>
          <option value="">All workspaces</option>
          {[...spaces].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          <option value="personal">Personal</option>
        </select>}
        <button className={s.primary} disabled={busy} onClick={() => open({ mode: "create" })}><Plus size={17} /> Add task</button>
      </div>
    </div>
    {error && !editor && <p className={s.error} role="alert">{error} Try the action again.</p>}
    <div className={inbox ? s.stack : s.layout}>
      <div className={s.stack}>
        {inbox ? group("Private tasks", active, <Tray size={19} />) : <>
          {group("Overdue", active.filter(item => item.group === "overdue"), <CircleAlert color="#cf4658" size={19} />)}
          {group("Due today", active.filter(item => item.group === "today"), <CalendarDays color="#d07b20" size={19} />)}
          {group("Planned for today", active.filter(item => item.group === "planned"), <Star size={19} />)}
        </>}
        {completed.length > 0 && group(inbox ? "Completed" : "Completed today", completed, <CircleCheck color="#258771" size={19} />)}
        {!inbox && group("Upcoming and unplanned", active.filter(item => !item.group && !item.review), <CalendarPlus size={19} />)}
      </div>
      {!inbox && <aside className={s.stack}>
        <section className={s.panel}>
          <div className={s.sunrise} aria-hidden="true" />
          <div className={s.pad}>
            <h2>Morning review</h2>
            <p>{review.length ? `${review.length} left from earlier plans. What stays?` : "You’re all caught up for today."}</p>
            {review.map(item => <div key={item.source + item.id} className={s.review}>
              <strong>{item.title}</strong>
              <Source item={item} />
              <div className={s.actions}>
                <button className={s.soft} disabled={busy} onClick={() => save(planPath(item), "PUT", { plannedFor: date })}>Keep today</button>
                <button disabled={busy} onClick={() => open({ mode: "plan", item })}>Reschedule</button>
                <button disabled={busy} title="Remove from plan" onClick={() => save(planPath(item), "DELETE")}>Remove</button>
              </div>
            </div>)}
          </div>
        </section>
        <section className={s.panel}>
          <div className={s.pad} aria-live="polite">
            <div className={s.heading}><h2>Daily progress</h2><strong>{completed.length} / {total}</strong></div>
            <progress aria-label="Daily progress" max={total || 1} value={completed.length} />
            <p>{remaining} {remaining === 1 ? "task" : "tasks"} left today</p>
          </div>
        </section>
      </aside>}
    </div>
    {visibleEditor && <Inbox key={visibleEditor.mode === "move" ? visibleEditor.item.version : visibleEditor.mode}
      token={token} editor={visibleEditor} open={open} date={date}
      inbox={inbox} busy={busy} error={error} save={save} />}
  </div>;
}
