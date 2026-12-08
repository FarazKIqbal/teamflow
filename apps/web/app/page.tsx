"use client";
import { useEffect, useMemo, useState, useCallback } from "react";
import { io, Socket } from "socket.io-client";
import { api, getToken, setToken, refreshToken, Task, Workspace, Project, User, Member } from "../lib/api";
import { Activity, Bell, Blocks, Building, CalendarDays, Check, ChevronDown, CircleHelp, Command, Filter, LayoutDashboard, ListTodo, LogOut, Plus, Search, Settings, Users, Zap, MoreHorizontal, Clock3, MessageSquare, ArrowUpRight, Menu, X, ChevronRight } from "lucide-react";
import { TeamView } from "./components/TeamView";
import { TaskDrawer } from "./components/TaskDrawer";
import { TaskCard } from "./components/TaskCard";
import { ProjectView } from "./components/ProjectView";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";

const columns = [
  { id: "BACKLOG", title: "Backlog", tone: "slate" },
  { id: "TODO", title: "To do", tone: "blue" },
  { id: "IN_PROGRESS", title: "In progress", tone: "violet" },
  { id: "IN_REVIEW", title: "In review", tone: "amber" },
  { id: "DONE", title: "Done", tone: "green" }
] as const;

type View = "overview" | "tasks" | "roadmap" | "team" | "projects";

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
  const [email, setEmail] = useState("demo@teamflow.local");
  const [password, setPassword] = useState("DemoPass123!");
  const [name, setName] = useState("");
  const [signupMode, setSignupMode] = useState(false);
  const [signupBusy, setSignupBusy] = useState(false);
  const [loginMode, setLoginMode] = useState(true);
  const [mobileNav, setMobileNav] = useState(false);
  const [view, setView] = useState<View>("overview");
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

  async function loadBoard(auth = token) {
    if (!auth) return;
    try {
      const spaces = await api<Workspace[]>(`/api/workspaces`, auth);
      const current = spaces[0];
      if (!current) return;
      const [projectsList, members] = await Promise.all([
        api<Project[]>(`/api/workspaces/${current.id}/projects`, auth),
        api<Member[]>(`/api/workspaces/${current.id}/members`, auth)
      ]);
      setWorkspace({ ...current, members });
      setProjects(projectsList);
      const selected = project && projectsList.find(p => p.id === project.id) || projectsList[0];
      if (selected) {
        setProject(selected);
        const board = await api<Task[]>(`/api/projects/${selected.id}/tasks`, auth);
        setTasks(board);
      }
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not load workspace"); }
  }

  useEffect(() => {
    const existing = getToken();
    if (existing) { setAuth(existing); }
  }, []);
  useEffect(() => { if (token) loadBoard(token); }, [token]);
  useEffect(() => {
    if (!token) return;
    api<User>("/api/me", token).then(setUser).catch(() => setUser(null));
  }, [token]);
  useEffect(() => {
    if (!token || !workspace) return;
    const socket: Socket = io(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000", { auth: { token } });
    socket.on("connect", () => socket.emit("workspace:join", workspace.id));
    const refresh = () => loadBoard(token);
    socket.on("task:created", refresh); socket.on("task:updated", refresh); socket.on("task:deleted", refresh);
    socket.on("task:comment", (data: { taskId: string; comment: any }) => {
      if (selectedTask && selectedTask.id === data.taskId) {
        api<Task>(`/api/tasks/${data.taskId}`, token).then(setSelectedTask);
      }
    });
    return () => { socket.disconnect(); };
  }, [token, workspace?.id, selectedTask]);

  const visible = useMemo(() => tasks.filter(t =>
    (filter === "ALL" || t.priority === filter) &&
    `${t.title} ${t.description ?? ""}`.toLowerCase().includes(query.toLowerCase())
  ), [tasks, filter, query]);
  const done = tasks.filter(t => t.status === "DONE").length;
  const inProgress = tasks.filter(t => t.status === "IN_PROGRESS").length;
  const completion = tasks.length ? Math.round(done / tasks.length * 100) : 0;

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const result = await api<{accessToken:string}>("/api/auth/login", "", { method:"POST", body:JSON.stringify({email,password}) });
      setToken(result.accessToken); setAuth(result.accessToken); setNotice("");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Login failed"); }
    finally { setBusy(false); }
  }

  async function signup(e: React.FormEvent) {
    e.preventDefault(); setSignupBusy(true);
    try {
      const result = await api<{accessToken:string}>("/api/auth/register", "", { method:"POST", body:JSON.stringify({name: name.trim(), email, password}) });
      setToken(result.accessToken); setAuth(result.accessToken); setNotice("Account created. Sign in.");
      setSignupMode(false);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Signup failed"); }
    finally { setSignupBusy(false); }
  }

  // Silent token refresh - call /api/auth/refresh without user interaction
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let refreshTimeout: NodeJS.Timeout;

    async function doRefresh() {
      try {
        const newToken = await refreshToken(token);
        if (!cancelled && newToken !== token) {
          setAuth(newToken);
        }
      } catch (e) {
        // Token may be expired/invalid - user will need to re-login
        console.warn("Token refresh failed:", e);
      }
    }

    // Initial refresh check
    doRefresh();

    // Set up periodic refresh (every 3 minutes, before typical 5 min expiry)
    refreshTimeout = setInterval(doRefresh, 180000);

    return () => {
      cancelled = true;
      clearInterval(refreshTimeout);
    };
  }, [token]);
  async function handleWorkspaceUpdate(e: React.FormEvent) {
    e.preventDefault(); if (!workspace) return;
    try {
      const result = await api<Workspace>("/api/workspaces/" + workspace.id, token, { method:"PATCH", body:JSON.stringify({ name: workspace.name, slug: workspace.slug }) });
      setWorkspace(result);
      setNotice("Workspace settings saved");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not save workspace settings"); }
  }
  async function createTask(e: React.FormEvent) {
    e.preventDefault(); if (!project || !title.trim()) return;
    try {
      await api(`/api/projects/${project.id}/tasks`, token, { method:"POST", body:JSON.stringify({ title, description, priority }) });
      setTitle(""); setDescription(""); setPriority("MEDIUM"); setModal(false); await loadBoard();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Could not create task"); }
  }
  async function moveTask(task: Task, status: string) {
    try { await api(`/api/tasks/${task.id}`, token, { method:"PATCH", body:JSON.stringify({status}) }); await loadBoard(); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Could not update task"); }
  }
  async function reorderTasks(taskId: string, newOrder: number) {
    try { await api(`/api/tasks/${taskId}`, token, { method:"PATCH", body:JSON.stringify({order: newOrder}) }); await loadBoard(); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Could not reorder task"); }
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
    items.forEach((t, i) => reorderTasks(t.id, i));
  }
  function logout() { setToken(""); setAuth(""); setWorkspace(null); setTasks([]); }

  if (!token) return <main className="login-shell"><div className="login-card"><div className="brand-mark"><Blocks size={22}/></div><p className="eyebrow">TEAMFLOW WORKSPACE</p><h1>Make work<br/><span>flow forward.</span></h1><p className="muted">A calmer place to plan, build and ship great work together.</p>{/* Login form */}{/* Signup form */}{signupBusy ? <p>Creating account…</p> : ""}<div className="auth-switch">{signupMode ? "Already have an account? Sign in" : "Don't have an account? Create one"}</div><div className="auth-forms"> {/* Login */}{loginMode && (<div className="auth-form"><h3>Sign in</h3><form onSubmit={login} className="login-form"><label>Email<input value={email} onChange={e=>setEmail(e.target.value)} type="email" required/></label><label>Password<input value={password} onChange={e=>setPassword(e.target.value)} type="password" required/></label><button className="primary wide" disabled={busy}>{busy ? "Signing in…" : "Sign in to workspace"} <ArrowUpRight size={16}/></button></form></div>)}{/* Signup */}{signupMode && (<div className="auth-form"><h3>Create account</h3><form onSubmit={signup} className="login-form"><label>Email<input value={email} onChange={e=>setEmail(e.target.value)} type="email" required/></label><label>Password<input value={password} onChange={e=>setPassword(e.target.value)} type="password" required/></label><button className="primary wide" disabled={signupBusy}>{signupBusy ? "Creating…" : "Create account"} <ArrowUpRight size={16}/></button></form></div>)}{}</div><p className="login-hint">Demo: demo@teamflow.local · DemoPass123!</p>{notice && <p className="error">{notice}</p>}</div><div className="login-art"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="floating-card"><div className="float-top"><span className="dot green-dot"/> Sprint progress <span>↗</span></div><strong>82%</strong><div className="progress"><i style={{width:"82%"}}/></div><small>12 of 15 tasks completed</small></div><div className="floating-card second"><div className="avatar-stack"><b>AM</b><b>JK</b><b>SL</b><b>+2</b></div><strong>Good things happen</strong><small>when teams work in sync.</small></div><div className="art-caption">Plan with clarity. Deliver with confidence.</div></div></main>;

  return <main className="app-shell">
    <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
      <div className="side-brand"><div className="brand-mark"><Blocks size={19}/></div><b>teamflow</b><button className="icon-btn mobile-close" onClick={()=>setMobileNav(false)}><X size={18}/></button></div>
      <button className="workspace-switch" onClick={()=>setMenu(!menu)}><span className="workspace-avatar">P</span><span><b>{workspace?.name ?? "Loading…"}</b><small>Free workspace</small></span><ChevronDown size={15}/></button>
      {menu && <div className="switch-menu"><span>Current workspace</span><b>{workspace?.name}</b><small>Workspace settings coming soon</small></div>}
      <div className="nav-label">WORKSPACE</div>
      <nav>
        <button className={`nav-item ${view==="overview"?"active":""}`} onClick={()=>setView("overview")}><LayoutDashboard size={17}/> Overview <span className="nav-shortcut">⌘ 1</span></button>
        <button className={`nav-item ${view==="tasks"?"active":""}`} onClick={()=>setView("tasks")}><ListTodo size={17}/> My tasks <span className="count-pill">{tasks.length}</span></button>
        <button className={`nav-item ${view==="roadmap"?"active":""}`} onClick={()=>setView("roadmap")}><CalendarDays size={17}/> Roadmap</button>
        <button className={`nav-item ${view==="team"?"active":""}`} onClick={()=>setView("team")}><Users size={17}/> Team</button>
      </nav>
      <div className="nav-label project-label">YOUR PROJECTS <button className="tiny-plus" onClick={()=>setNotice("Create projects through the workspace API.")}><Plus size={14}/></button></div>
      <nav>
        {projects.map(p=><button key={p.id} onClick={()=>{setProject(p); api<Project>(`/api/projects/${p.id}`,token).then(p=>setProject(p)); setMobileNav(false);}} className={`nav-item project-nav ${project?.id===p.id?"selected":""}`}><span className="project-glyph">{p.key.slice(0,1)}</span>{p.name}<MoreHorizontal size={15}/></button>)}
        <button className={`nav-item ${view==="projects"?"active":""}`} onClick={()=>setView("projects")}><Building size={17}/> Projects</button>
      </nav>
      <div className="sidebar-bottom"><div className="upgrade-card"><div className="upgrade-icon"><Zap size={15}/></div><b>Keep momentum</b><p>Your team is making great progress. Keep it up!</p><button onClick={()=>setNotice("You're already on the TeamFlow demo workspace.")}>Explore workspace <ArrowUpRight size={13}/></button></div><button className="profile-row" onClick={logout}><div className="profile-avatar">{user?.name?.split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase() ?? "AM"}</div><span><b>{user?.name ?? "Alex Morgan"}</b><small>{workspace?.role === "OWNER" ? "Workspace owner" : workspace?.role === "ADMIN" ? "Workspace admin" : workspace?.role === "MEMBER" ? "Member" : "Viewer"}</small></span><LogOut size={16}/></button></div>
    </aside>
    <section className="main-area">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-btn mobile-menu" onClick={()=>setMobileNav(true)}><Menu size={19}/></button><span>Workspace</span><b>/</b><strong>{project?.name ?? "Overview"}</strong></div><div className="top-actions"><div className="search-box"><Search size={16}/><input placeholder="Search tasks…" value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌘ K</kbd></div><button className="icon-btn notification-btn" onClick={()=>setNotice("You're all caught up — no new notifications.")}><Bell size={18}/><i/></button><button className="help-btn" onClick={()=>setNotice("Tip: move a task using the status menu on each card.")}><CircleHelp size={17}/></button><div className="top-avatar">{user?.name?.split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase() ?? "AM"}</div></div></header>
      <div className="content">
        {view === "overview" && (
          <>
            {workspace && (
              <div className="workspace-header">
                <h1>Workspace: {workspace.name}</h1>
                <p className="muted"> {workspace.members?.length ?? 0} members • {workspace._count?.projects ?? 0} projects</p>
              </div>
            )}
            {workspace && workspace.members?.some(m => m.role === "OWNER" || m.role === "ADMIN") && (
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
            <div className="welcome-row"><div><p className="eyebrow">MONDAY, PRODUCTIVITY MODE</p><h1>Good morning, {user?.name?.split(" ")[0] ?? "Alex"} <span>✳</span></h1><p className="muted">Here's what's happening across your workspace today.</p></div><button className="primary" onClick={()=>setModal(true)}><Plus size={17}/> Create task</button></div>
            {notice && <div className="notice"><span>{notice}</span><button onClick={()=>setNotice("")}><X size={15}/></button></div>}
          {(view as View) === "team" && workspace && (
            <div className="workspace-settings">
              <h3>Workspace settings</h3>
              <form onSubmit={handleWorkspaceUpdate} className="settings-form">
                <div className="form-group">
                  <label>Workspace name</label>
                  <input value={workspace?.name ?? ""} onChange={e=>setWorkspace((prev: Workspace | null)=>({...prev, name:e.target.value, id: prev?.id ?? "", slug: prev?.slug ?? "", role: prev?.role ?? "", members: prev?.members, _count: prev?._count}))} placeholder="TeamFlow" required/>
                </div>
                <div className="form-group">
                  <label>Workspace slug</label>
                  <input value={workspace?.slug ?? ""} onChange={e=>setWorkspace((prev: Workspace | null)=>({...prev, slug:e.target.value, id: prev?.id ?? "", name: prev?.name ?? "", role: prev?.role ?? "", members: prev?.members, _count: prev?._count}))} placeholder="teamflow" required/>
                </div>
                <button type="submit" className="primary small-primary">Save settings</button>
                <button type="button" className="secondary" onClick={()=>setNotice("")}>Cancel</button>
              </form>
            </div>
          )}
          <div className="stats-grid">
              <div className="stat-card"><div className="stat-head"><span>Total tasks</span><span className="stat-icon purple"><ListTodo size={17}/></span></div><strong>{tasks.length}</strong><small><span className="positive">↗ 12%</span> vs. last month</small><div className="sparkline purple-line"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div></div>
              <div className="stat-card"><div className="stat-head"><span>In progress</span><span className="stat-icon blue"><Activity size={17}/></span></div><strong>{inProgress}</strong><small><span className="positive">On track</span> this sprint</small><div className="mini-bars"><i/><i/><i/><i/><i/><i/><i/></div></div>
              <div className="stat-card"><div className="stat-head"><span>Completed</span><span className="stat-icon green"><Check size={17}/></span></div><strong>{done}</strong><small><span className="positive">{completion}%</span> completion rate</small><div className="progress stat-progress"><i style={{width:`${completion}%`}}/></div></div>
              <div className="stat-card"><div className="stat-head"><span>Team members</span><span className="stat-icon orange"><Users size={17}/></span></div><strong>{workspace?.members?.length ?? 0}</strong><small><span className="positive">All active</span> this week</small><div className="avatar-stack stat-avatars"><b>AM</b><b>JK</b><b>SL</b><b>RT</b></div></div>
            </div>
            <section className="board-section">
              <div className="section-heading"><div><h2>Project board</h2><p className="muted">{project?.name ?? "Select a project"} <span className="bullet">·</span> Sprint 08 <span className="live-pill"><i/> Live</span></p></div><div className="board-actions"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">All priorities</option><option value="URGENT">Urgent</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select><button className="secondary" onClick={()=>setNotice("Showing tasks matching your current filters.")}><Filter size={15}/> Filter</button><button className="primary small-primary" onClick={()=>setModal(true)}><Plus size={16}/> Add task</button></div></div>
              <div className="kanban">
                {columns.map(col=>{
                  const items=visible.filter(t=>t.status===col.id);
                  return (
                    <div className="kanban-column" key={col.id}>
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
                              onStatusChange={moveTask}
                            />
                          ))}
                        </div>
                      </SortableContext>
                      <button className="add-card" onClick={()=>setModal(true)}><Plus size={15}/> Add task</button>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
        {view === "tasks" && (
          <div className="tasks-view">
            <div className="view-header">
              <h2 className="text-xl font-semibold">My tasks</h2>
              <p className="text-sm text-slate-500">All tasks assigned to you across projects</p>
            </div>
            <div className="kanban">
              {columns.map(col=>{
                const items=visible.filter(t=>t.status===col.id);
                return (
                  <div className="kanban-column" key={col.id}>
                    <div className="column-head">
                      <span className={`column-dot ${col.tone}`}/>
                      <b>{col.title}</b>
                      <span className="column-count">{items.length}</span>
                    </div>
<SortableContext items={items.map(t => t.id)} strategy={verticalListSortingStrategy}>
                      <div className="task-list">
                        {items.map(task=>(
                          <TaskCard
                            key={task.id}
                            task={task}
                            projectKey={project?.key ?? "TASK"}
                            onStatusChange={moveTask}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {view === "roadmap" && token && workspace && (
          <div className="roadmap-view">
            <div className="view-header">
              <h2 className="text-xl font-semibold">Roadmap</h2>
              <p className="text-sm text-slate-500">Project timeline and upcoming milestones</p>
            </div>
            <div className="card">
              <p className="text-slate-500 text-center py-12">Roadmap view — organize projects by priority and track progress across workspaces.</p>
            </div>
          </div>
        )}
        {(view as View) === "projects" && token && project && (
          <ProjectView project={project} token={token} onNotice={setNotice} onUpdate={loadBoard} />
        )}
        {(view as View) === "team" && token && workspace && (
          <TeamView workspaceId={workspace.id} token={token} onNotice={setNotice} />
        )}
        {view === "projects" && token && project && (
          <ProjectView project={project} token={token} onNotice={setNotice} onUpdate={loadBoard} />
        )}
        <footer className="page-footer"><span>© 2025 TeamFlow Inc.</span><span><i className="green-dot dot"/> All systems operational <span className="footer-sep">·</span> <button onClick={()=>setNotice("API documentation is available in docs/openapi.yaml.")}>API docs</button></span></footer>
      </div>
    </section>
    {modal && <div className="modal-backdrop" onClick={()=>setModal(false)}><form className="task-modal" onSubmit={createTask} onClick={e=>e.stopPropagation()}><div className="modal-heading"><div><p className="eyebrow">NEW WORK ITEM</p><h2>Create a task</h2></div><button type="button" className="icon-btn" onClick={()=>setModal(false)}><X size={18}/></button></div><label>Task title<input autoFocus value={title} onChange={e=>setTitle(e.target.value)} placeholder="What needs to get done?" required minLength={2}/></label><label>Description<textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="Add a little context…" rows={4}/></label><label>Priority<select value={priority} onChange={e=>setPriority(e.target.value)}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setModal(false)}>Cancel</button><button className="primary" type="submit"><Plus size={16}/> Create task</button></div></form></div>}
    {selectedTask && <TaskDrawer task={selectedTask} token={token} onClose={()=>setSelectedTask(null)} onUpdate={loadBoard} workspaceMembers={workspace?.members ?? []} />}
  </main>;
}
