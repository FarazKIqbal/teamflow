"use client";
import Landing from "./components/Landing";
import FirstProject from "./components/FirstProject";
import Today from "./components/Today";
import { demoMode, quickstart } from "../lib/api";
import React, { useEffect, useMemo, useState, useRef } from "react";
import { io, Socket } from "socket.io-client";
import { api, allPages, getToken, setToken, refreshToken, Task, Workspace, Project, User, Member } from "../lib/api";
import { Activity, Bell, Blocks, Building, CalendarDays, Check, ChevronDown, CircleHelp, Command, Filter, LayoutDashboard, ListTodo, LogOut, Plus, Search, Settings, Users, Zap, MoreHorizontal, Clock3, MessageSquare, ArrowUpRight, Menu, X, ChevronRight } from "lucide-react";
import { TeamView } from "./components/TeamView";
import { TaskDrawer } from "./components/TaskDrawer";
import { TaskCard } from "./components/TaskCard";
import { ProjectView } from "./components/ProjectView";
import { DndContext, DragEndEvent, useDroppable, pointerWithin, closestCenter, type CollisionDetection } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";

const columns = [
  { id: "BACKLOG", title: "Backlog", tone: "slate" },
  { id: "TODO", title: "To do", tone: "blue" },
  { id: "IN_PROGRESS", title: "In progress", tone: "violet" },
  { id: "IN_REVIEW", title: "In review", tone: "amber" },
  { id: "DONE", title: "Done", tone: "green" }
] as const;

const detectDrop: CollisionDetection = args => {
  if (!args.pointerCoordinates) return closestCenter(args);
  const hits = pointerWithin(args);
  const cards = hits.filter(hit => !columns.some(column => column.id === hit.id));
  return cards.length ? cards : hits;
};

function Column({status,children}:{status:string;children:React.ReactNode}) {
  const {setNodeRef,isOver} = useDroppable({id:status});
  return <div ref={setNodeRef} className="kanban-column" style={{minHeight:150,outline:isOver ? "2px solid #8194ec" : undefined}}>{children}</div>;
}

type View = "today" | "inbox" | "overview" | "tasks" | "team" | "projects";

export default function Home() {
  const [token, setAuth] = useState("");
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [signupMode, setSignupMode] = useState(false);
  const [signupBusy, setSignupBusy] = useState(false);

  const [mobileNav, setMobileNav] = useState(false);
  const [view, setView] = useState<View>(demoMode ? "today" : "overview");
  const [firstSpace,setFirstSpace]=useState("");
  const [expires,setExpires]=useState("");
  const [expired,setExpired]=useState(false);
  const [restoring,setRestoring]=useState(demoMode);
  const daily = view==="today" || view==="inbox";
  useEffect(()=>{
    if(!demoMode)return;
    const until=sessionStorage.getItem("demo-until");
    if(!until || getToken()){setRestoring(false);return;}
    setExpires(until);
    refreshToken().then(value=>setExpired(!value)).catch(()=>setExpired(true)).finally(()=>setRestoring(false));
  },[]);
  useEffect(()=>{
    if(!demoMode || !expires || !token)return;
    const timer=setTimeout(()=>{
      setToken("");setExpired(true);sessionStorage.removeItem("demo-until");
      window.dispatchEvent(new Event("teamflow-session"));
    },Math.max(0,Date.parse(expires)-Date.now()));
    return ()=>clearTimeout(timer);
  },[expires,token]);
  const [user, setUser] = useState<User | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [projectKey, setProjectKey] = useState("");
  const [projectName, setProjectName] = useState("");
  const createProject = async () => {
    if (!projectKey.trim() || !projectName.trim()) return;
    try {
      await api(`/api/workspaces/${workspace?.id}/projects`, token, {
        method: "POST",
        body: JSON.stringify({ name: projectName, key: projectKey.trim().toUpperCase() })
      });
      setNotice("Project created successfully");
      setProjectKey("");
      setProjectName("");
      await loadBoard();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Failed to create project"); }
  };

  const [mine,setMine] = useState<Task[]>([]);
  const [reconnect,resync] = React.useReducer(n => n+1,0);
  const [spaces, setSpaces] = useState<Workspace[]>([]);
  const [revision, reload] = React.useReducer(n => n + 1, 0);
  const loadBoard = () => reload();
  const report = (e: unknown) => setNotice(e instanceof Error ? e.message : "Could not load workspace");

  useEffect(() => {
    function sync() {
      const next = getToken();
      setAuth(next);
      if (!next) {
        setPassword(""); setEmail(""); setView(demoMode?"today":"overview"); setMine([]); setNotice("");
        setWorkspace(null);
        setSpaces([]);
        selectProject(null);
        setProjects([]);
        setUser(null);
      }
    }
    sync();
    window.addEventListener("teamflow-session", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("teamflow-session", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    const timer = setTimeout(() => refreshToken().catch(report), 180000);
    return () => clearTimeout(timer);
  }, [token]);

  function selectProject(next: Project | null) {
    detailRequest.current++;
    setProject(next);
    setTasks([]);
    setSelectedTask(null);
    setModal(false);
  }

  function selectWorkspace(space: Workspace) {
    if (space.id === workspace?.id) { setMenu(false); return; }
    setMine([]);
    localStorage.setItem("teamflow-workspace",space.id);
    setWorkspace(space);
    setProjects([]);
    selectProject(null);
    setMenu(false);
    setView("overview");
  }

  useEffect(() => {
    if (!token) return;
    let active = true;
    Promise.all([api<User>("/api/me", token), api<Workspace[]>("/api/workspaces", token)])
      .then(([account,list]) => {
        if (!active) return;
        setUser(account);
        setFirstSpace(localStorage.getItem("first-"+account.id) ?? "");
        setSpaces(list);
        const current = list.find(w => w.id === localStorage.getItem("teamflow-workspace")) ?? list[0];
        setWorkspace(old => current && old?.id === current.id ? {...old,...current} : current ?? null);
      }).catch(report);
    return () => { active = false; };
  }, [token,revision]);

  useEffect(() => {
    if (!token || !workspace) return;
    let active = true;
    const base = "/api/workspaces/" + workspace.id;
    Promise.all([allPages(base + "/projects", "projects", token), api<Member[]>(base + "/members", token)])
      .then(([list,members]) => {
        if (!active) return;
        setWorkspace(old => old && old.id === workspace.id ? {...old, members} : old);
        setProjects(list);
        setProject(current => list.find(p => p.id === current?.id) ?? list[0] ?? null);
        if (!list.length) setTasks([]);
      }).catch(report);
    return () => { active = false; };
  }, [token, workspace?.id, revision]);

  useEffect(() => {
    if (!project || !token) return;
    let active = true;
    allPages("/api/projects/" + project.id + "/tasks", "tasks", token)
      .then(list => { if (active) setTasks(list); }).catch(report);
    return () => { active = false; };
  }, [token, project?.id, revision,reconnect]);

  useEffect(() => {
    if (!workspace || !token) return;
    let active = true;
    allPages("/api/workspaces/"+workspace.id+"/my-tasks","tasks",token)
      .then(list=>{ if (active) setMine(list); }).catch(report);
    return () => { active = false; };
  }, [token,workspace?.id,revision,reconnect]);

  const spaceIds = daily ? spaces.map(space=>space.id).sort().join(",") : "";
  const activeProject = useRef(project?.id);
  activeProject.current = project?.id;
  function applyTask(saved: Task) {
    if (daily && !projects.some(p=>p.id===saved.projectId)) return;
    setMine(list => {
      const remaining = list.filter(t=>t.id !== saved.id);
      if (!user || saved.assignee?.id !== user.id) return remaining;
      return [...remaining,{...list.find(t=>t.id === saved.id),...saved}];
    });
    setSelectedTask(old => old?.id === saved.id ? {...old,...saved} : old);
    if (saved.projectId !== activeProject.current) return;
    setTasks(list => {
      const previous = list.find(t => t.id === saved.id);
      const remaining = list.filter(t => t.id !== saved.id);
      const column = remaining.filter(t => t.status === saved.status);
      column.splice(saved.order,0,{...previous,...saved});
      return [...remaining.filter(t => t.status !== saved.status),...column];
    });
  }

  const openId = useRef<string | undefined>(undefined);
  openId.current = selectedTask?.id;
  useEffect(() => {
    if (!token || !workspace) return;
    const socket: Socket = io(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000", {
      auth: { token },
      ...(demoMode ? { transports: ["websocket"] } : {})
    });
    let joined = false;
    for(const event of ["task:created","task:updated","task:deleted"]) socket.on(event,()=>{if(daily)resync();});
    socket.on("connect", () => {
      for(const id of new Set([workspace.id,...spaceIds.split(",").filter(Boolean)])) socket.emit("workspace:join",id);
      if (joined) resync();
      joined = true;
    });
    socket.on("workspace:removed", (id:string) => {
      if (id === workspace.id) {
        setWorkspace(null);
        selectProject(null);
        setProjects([]);
      }
      reload();
    });
    socket.on("task:created", ({task}) => applyTask(task));
    socket.on("task:updated", ({task}) => applyTask(task));
    socket.on("task:deleted", ({taskId}) => {
      setMine(list => list.filter(t => t.id !== taskId));
      setTasks(list => list.filter(t => t.id !== taskId));
      setSelectedTask(old => old?.id === taskId ? null : old);
    });
    socket.on("task:comment", ({taskId}) => {
      setTasks(list => list.map(t => t.id !== taskId ? t : {...t,_count:{comments:(t._count?.comments ?? 0)+1}}));
      if (openId.current === taskId) void openTask(taskId);
    });
    return () => { socket.disconnect(); };
  }, [token,workspace?.id,user?.id,daily,spaceIds]);

  const visible = useMemo(() => (view === "tasks" ? mine : tasks).filter(t =>
    (filter === "ALL" || t.priority === filter) &&
    `${t.title} ${t.description ?? ""}`.toLowerCase().includes(query.toLowerCase())
  ), [tasks, mine, view, filter, query]);
  const done = tasks.filter(t => t.status === "DONE").length;
  const inProgress = tasks.filter(t => t.status === "IN_PROGRESS").length;
  const completion = tasks.length ? Math.round(done / tasks.length * 100) : 0;

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const result = await api<{accessToken:string}>("/api/auth/login", "", { method:"POST", body:JSON.stringify({email,password}) });
      setPassword(""); setEmail(""); setToken(result.accessToken); setAuth(result.accessToken); setNotice("");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Login failed"); }
    finally { setBusy(false); }
  }

  async function signup(e: React.FormEvent) {
    e.preventDefault(); setSignupBusy(true);
    try {
      const result = await api<{accessToken:string}>("/api/auth/register", "", { method:"POST", body:JSON.stringify({name: name.trim(), email, password}) });
      setPassword(""); setEmail(""); setToken(result.accessToken); setAuth(result.accessToken); setNotice("");
      setSignupMode(false);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Signup failed"); }
    finally { setSignupBusy(false); }
  }

  async function createWorkspace(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const created = await api<Workspace>("/api/workspaces", token, {
        method:"POST", body:JSON.stringify(Object.fromEntries(form))
      });
      setNotice("");
      if(user){ localStorage.setItem("first-"+user.id,created.id);setFirstSpace(created.id); }
      selectWorkspace({...created,role:"OWNER"});
      reload();
    } catch(e) { report(e); }
  }

  async function handleWorkspaceUpdate(e: React.FormEvent) {
    e.preventDefault(); if (!workspace) return;
    try {
      const result = await api<Workspace>("/api/workspaces/" + workspace.id, token, { method:"PATCH", body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget as HTMLFormElement))) });
      setWorkspace({ ...workspace, ...result }); reload();
      setNotice("Workspace settings saved");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not save workspace settings"); }
  }
  async function createTask(e: React.FormEvent) {
    e.preventDefault(); if (!project || !title.trim()) return;
    try {
      const saved = await api<Task>(`/api/projects/${project.id}/tasks`, token, { method:"POST", body:JSON.stringify({ title, description, priority }) });
      setTitle(""); setDescription(""); setPriority("MEDIUM"); setModal(false); applyTask(saved);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not create task"); }
  }
  const detailRequest = useRef(0);
  async function openTask(id: string) {
    const request = ++detailRequest.current;
    try {
      const detail = await api<Task>("/api/tasks/" + id,token);
      if (request === detailRequest.current && (detail.projectId === activeProject.current || view === "tasks")) {
        applyTask(detail);
        setSelectedTask(detail);
        setTasks(list=>list.map(t=>t.id === id ? {...t,...detail,_count:{comments:detail.comments.length}} : t));
      }
    } catch (e) { report(e); }
  }
  async function moveTask(task: Task, status: string, order?: number) {
    try {
      const saved = await api<Task>("/api/tasks/" + task.id,token,{method:"PATCH",body:JSON.stringify({status,order})});
      applyTask(saved);
    } catch(e) { report(e); }
  }
  function handleDragEnd({active,over}:DragEndEvent) {
    if (!over || over.id === active.id) return;
    const task = tasks.find(t => t.id === active.id);
    const target = tasks.find(t => t.id === over.id);
    const status = target?.status ?? columns.find(c => c.id === over.id)?.id;
    if (!task || !status) return;
    const column = tasks.filter(t => t.status === status);
    const order = target ? column.findIndex(t => t.id === target.id) : column.length;
    void moveTask(task,status,order);
  }
  async function logout() {
    try { await api("/api/auth/logout", "", {method:"POST"}); }
    catch (e) { report(e); }
    sessionStorage.removeItem("demo-until");
    sessionStorage.removeItem("teamflow-tab");
    setToken("");
    window.dispatchEvent(new Event("teamflow-session"));
  }

  if (restoring) return <main className="content" role="status">Restoring your demo…</main>;
  if (!token && demoMode) return <Landing expired={expired} start={(value,until)=>{
    sessionStorage.setItem("demo-until",until);
    setExpires(until);setExpired(false);setToken(value);setAuth(value);setView("today");
  }}/>;
  if (!token) return <main className="login-shell"><div className="login-card"><div className="brand-mark"><Blocks size={22}/></div><p className="eyebrow">TEAMFLOW WORKSPACE</p><h1>Make work<br/><span>flow forward.</span></h1><p className="muted">A calmer place to plan, build and ship great work together.</p>
      <form onSubmit={signupMode ? signup : login} className="login-form">
        {signupMode && <label>Name<input value={name} onChange={e=>setName(e.target.value)} required minLength={2}/></label>}
        <label>Email<input value={email} onChange={e=>setEmail(e.target.value)} type="email" required/></label>
        <label>Password<input value={password} onChange={e=>setPassword(e.target.value)} type="password" required minLength={10}/></label>
        <button className="primary wide" disabled={busy || signupBusy}>{signupMode ? "Create account" : "Sign in to workspace"}</button>
      </form>
      <button onClick={()=>{setSignupMode(!signupMode);setEmail("");setPassword("");}}>{signupMode ? "Sign in" : "Create an account"}</button>
      <a href="/reset-password">Forgot password?</a>
      {notice && <p className="error">{notice}</p>}</div><div className="login-art"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="floating-card"><div className="float-top"><span className="dot green-dot"/> Sprint progress <span>↗</span></div><strong>82%</strong><div className="progress"><i style={{width:"82%"}}/></div><small>12 of 15 tasks completed</small></div><div className="floating-card second"><div className="avatar-stack"><b>AM</b><b>JK</b><b>SL</b><b>+2</b></div><strong>Good things happen</strong><small>when teams work in sync.</small></div><div className="art-caption">Plan with clarity. Deliver with confidence.</div></div></main>;

  const board = (
    <DndContext collisionDetection={detectDrop} onDragEnd={handleDragEnd}>
              <div className="kanban">
                {columns.map(col=>{
                  const items=visible.filter(t=>t.status===col.id);
                  return (
                    <Column status={col.id} key={col.id}>
                      <div className="column-head">
                        <span className={`column-dot ${col.tone}`}/>
                        <b>{col.title}</b>
                        <span className="column-count">{items.length}</span>
                        <button className="icon-btn"><MoreHorizontal size={16}/></button>
                      </div>
                      <SortableContext items={items.map(t => t.id)} strategy={verticalListSortingStrategy}>
                        <div className="task-list">
                          {items.map(task=>(
                            <TaskCard
                              key={task.id}
                              task={task}
                              projectKey={project?.key ?? "TASK"}
                              onStatusChange={moveTask} onOpen={task=>openTask(task.id)}
                            />
                          ))}
                        </div>
                      </SortableContext>
                      <button className="add-card" disabled={!project} onClick={()=>setModal(true)}><Plus size={15}/> Add task</button>
                    </Column>
                  );
                })}
              </div>
    </DndContext>
  );

  return <main className="app-shell">
    <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
      <div className="side-brand"><div className="brand-mark"><Blocks size={19}/></div><b>teamflow</b><button className="icon-btn mobile-close" onClick={()=>setMobileNav(false)}><X size={18}/></button></div>
      <button className="workspace-switch" onClick={()=>setMenu(!menu)}><span className="workspace-avatar">{workspace?.name.slice(0,1).toUpperCase()}</span><span><b>{workspace?.name ?? (user ? "No workspace" : "Loading…")}</b><small>{demoMode?"Temporary demo":"Self-hosted"}</small></span><ChevronDown size={15}/></button>
      {menu && <div className="switch-menu">{spaces.map(space => <button key={space.id} onClick={()=>selectWorkspace(space)}>{space.name}</button>)}</div>}
      <nav onClick={()=>setMobileNav(false)}>
        <button className={`nav-item ${view==="today"?"active":""}`} onClick={()=>setView("today")}><CalendarDays size={17}/> Today</button>
        <button className={`nav-item ${view==="inbox"?"active":""}`} onClick={()=>setView("inbox")}><ListTodo size={17}/> Personal inbox</button>
      </nav>
      <div className="nav-label">WORKSPACE</div>
      <nav onClick={()=>setMobileNav(false)}>
        <button className={`nav-item ${view==="overview"?"active":""}`} onClick={()=>setView("overview")}><LayoutDashboard size={17}/> Overview <span className="nav-shortcut"></span></button>
        <button className={`nav-item ${view==="tasks"?"active":""}`} onClick={()=>setView("tasks")}><ListTodo size={17}/> My tasks <span className="count-pill">{mine.length}</span></button>

        {!demoMode && <button className={`nav-item ${view==="team"?"active":""}`} onClick={()=>setView("team")}><Users size={17}/> Team</button>}
      </nav>
      <div className="nav-label project-label">YOUR PROJECTS {!demoMode && <button aria-label="New project" className="tiny-plus" onClick={()=>{setView("overview");setMobileNav(false)}}><Plus size={14}/></button>}</div>
      <nav onClick={()=>setMobileNav(false)}>
        {projects.map(p=><button key={p.id} onClick={()=>{if(project?.id !== p.id) selectProject(p); setView("overview"); setMobileNav(false);}} className={`nav-item project-nav ${project?.id===p.id?"selected":""}`}><span className="project-glyph">{p.key.slice(0,1)}</span>{p.name}<MoreHorizontal size={15}/></button>)}
        {!demoMode && <button className={`nav-item ${view==="projects"?"active":""}`} onClick={()=>setView("projects")}><Building size={17}/> Projects</button>}
      </nav>
      <div className="sidebar-bottom"><button className="profile-row" onClick={logout}><div className="profile-avatar">{user?.name?.split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase() ?? ""}</div><span><b>{user?.name ?? "Loading…"}</b><small>{workspace?.role === "OWNER" ? "Workspace owner" : workspace?.role === "ADMIN" ? "Workspace admin" : workspace?.role === "MEMBER" ? "Member" : "Viewer"}</small></span><LogOut size={16}/></button></div>
    </aside>
    <section className="main-area">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-btn mobile-menu" onClick={()=>setMobileNav(true)}><Menu size={19}/></button><span>{daily?"Personal":"Workspace"}</span><b>/</b><strong>{daily?(view==="today"?"Today":"Inbox"):project?.name ?? "Overview"}</strong></div><div className="top-actions">{!daily && <div className="search-box"><Search size={16}/><input placeholder="Search tasks…" value={query} onChange={e=>setQuery(e.target.value)}/></div>}<div className="top-avatar">{user?.name?.split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase() ?? ""}</div></div></header>
      {demoMode && <div className="demo-strip"><span>Temporary demo · Expires {expires && new Date(expires).toLocaleString()}</span><a href={quickstart}>Run it yourself ↗</a></div>}
      <div className="content">
        {daily && <Today token={token} inbox={view==="inbox"} onChange={reload} revision={revision+reconnect}/>}
        {view==="overview" && workspace?.id===firstSpace && user && (project
          ? <FirstProject token={token} userId={user.id} project={project} finish={()=>{
            localStorage.removeItem("first-"+user.id);setFirstSpace("");setView("today");reload();
          }}/>
          : <p className="notice">2 of 3 · Create a project with a two-letter key and a name below.</p> )}
        {notice && <div role="status" className="notice">{notice}<button onClick={()=>setNotice("")}><X size={15}/></button></div>}
        {!demoMode && !daily && user && !workspace && !spaces.length && (
          <form className="login-form" onSubmit={createWorkspace}>
            <h2>1 of 3 · Create your first workspace</h2>
            <label>Workspace name<input name="name" minLength={2} maxLength={80} required/></label>
            <label>Workspace slug<input name="slug" placeholder="my-team" pattern="[a-z0-9\-]{2,40}" required/></label>
            <button className="primary">Create workspace</button>
          </form>
        )}
        {view === "team" && workspace && ["OWNER","ADMIN"].includes(workspace.role) && (
          <form key={workspace.id+workspace.slug+workspace.name} className="login-form" onSubmit={handleWorkspaceUpdate}>
            <h3>Workspace settings</h3>
            <label>Workspace name<input name="name" defaultValue={workspace.name} required/></label>
            <label>Workspace slug<input name="slug" defaultValue={workspace.slug} required/></label>
            <button className="primary">Save settings</button>
          </form>
        )}
        {view === "overview" && workspace && (
          <>
            {workspace && (
              <div className="workspace-header">
                <h1>Workspace: {workspace.name}</h1>
                <p className="muted"> {workspace.members?.length ?? 0} members • {workspace._count?.projects ?? projects.length} projects</p>
              </div>
            )}
            {!demoMode && workspace && ["OWNER","ADMIN"].includes(workspace.role) && (
              <div className="create-project-bar">
                <input
                  type="text"
                  placeholder="Project key (2 uppercase letters)"
                  value={projectKey}
                  onChange={e => setProjectKey(e.target.value)}
                  maxLength={2}
                />
                <input
                  type="text"
                  placeholder="Project name"
                  value={projectName}
                  onChange={e => setProjectName(e.target.value)}
                  minLength={2}
                />
                <button className="primary small-primary" onClick={createProject}>
                  <Plus size={14}/> Create
                </button>
              </div>
            )}
            <div className="welcome-row"><div><p className="eyebrow">PROJECT OVERVIEW</p><h1>Welcome, {user?.name?.split(" ")[0] ?? "Alex"} <span>✳</span></h1><p className="muted">Here’s what’s happening in this project.</p></div><button className="primary" disabled={!project} onClick={()=>setModal(true)}><Plus size={17}/> Create task</button></div>
          <div className="stats-grid">
              <div className="stat-card"><div className="stat-head"><span>Total tasks</span><span className="stat-icon purple"><ListTodo size={17}/></span></div><strong>{tasks.length}</strong><small>In this project</small></div>
              <div className="stat-card"><div className="stat-head"><span>In progress</span><span className="stat-icon blue"><Activity size={17}/></span></div><strong>{inProgress}</strong><small>{tasks.filter(task=>task.status==="IN_REVIEW").length} in review</small></div>
              <div className="stat-card"><div className="stat-head"><span>Completed</span><span className="stat-icon green"><Check size={17}/></span></div><strong>{done}</strong><small><span className="positive">{completion}%</span> completion rate</small><div className="progress stat-progress"><i style={{width:`${completion}%`}}/></div></div>
              <div className="stat-card"><div className="stat-head"><span>Team members</span><span className="stat-icon orange"><Users size={17}/></span></div><strong>{workspace?.members?.length ?? 0}</strong><small>In this workspace</small></div>
            </div>
            <section className="board-section">
              <div className="section-heading"><div><h2>Project board</h2><p className="muted">{project?.name ?? "Select a project"}</p></div><div className="board-actions"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">All priorities</option><option value="URGENT">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select><button className="primary small-primary" disabled={!project} onClick={()=>setModal(true)}><Plus size={16}/> Add task</button></div></div>
              {board}
            </section>
          </>
        )}
        {view === "tasks" && (
          <div className="tasks-view">
            <div className="view-header">
              <h2 className="text-xl font-semibold">My tasks</h2>
              <p className="text-sm text-slate-500">All tasks assigned to you across projects</p>
            </div>
            {visible.map(task => <button className="assignment" key={task.id} onClick={()=>openTask(task.id)}>
              <b>{task.project?.key ?? projects.find(p=>p.id===task.projectId)?.key}</b> {task.title} <small>{task.status.replaceAll("_"," ")}</small>
            </button>)}
            {!visible.length && <p>No matching assignments.</p>}
          </div>
        )}
        {(view as View) === "team" && token && workspace && (
          <TeamView canManage={["OWNER","ADMIN"].includes(workspace.role)} workspaceId={workspace.id} token={token} onNotice={setNotice} />
        )}
        {view === "projects" && token && project && (
          <ProjectView project={project} token={token} onNotice={setNotice} onUpdate={loadBoard}>{board}</ProjectView>
        )}
        <footer className="page-footer"><span>TeamFlow · {demoMode?"Temporary workspace":"Self-hosted"}</span><a href={quickstart}>Setup guide ↗</a></footer>
      </div>
    </section>
    {modal && <div className="modal-backdrop" onClick={()=>setModal(false)}><form className="task-modal" onSubmit={createTask} onClick={e=>e.stopPropagation()}><div className="modal-heading"><div><p className="eyebrow">NEW WORK ITEM</p><h2>Create a task</h2></div><button type="button" className="icon-btn" onClick={()=>setModal(false)}><X size={18}/></button></div><label>Task title<input autoFocus value={title} onChange={e=>setTitle(e.target.value)} placeholder="What needs to get done?" required minLength={2}/></label><label>Description<textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="Add a little context…" rows={4}/></label><label>Priority<select value={priority} onChange={e=>setPriority(e.target.value)}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setModal(false)}>Cancel</button><button className="primary" type="submit"><Plus size={16}/> Create task</button></div></form></div>}
    {selectedTask && <TaskDrawer task={selectedTask} token={token} onClose={()=>{detailRequest.current++; setSelectedTask(null);}} onUpdate={()=>openTask(selectedTask.id)} workspaceMembers={workspace?.members ?? []} />}
  </main>;
}
