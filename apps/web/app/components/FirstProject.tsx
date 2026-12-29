import { useState } from "react";
import { api, Project, Task } from "../../lib/api";

export default function FirstProject({token,userId,project,finish}:{token:string;userId:string;project:Project;finish:()=>void}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  return <form className="create-project-bar" onSubmit={async e=>{
    e.preventDefault();
    if(busy)return;
    const title=String(new FormData(e.currentTarget).get("title")).trim();
    const now=new Date();
    const dueDate=new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())).toISOString();
    setBusy(true);
    try {
      await api<Task>("/api/projects/"+project.id+"/tasks",token,{method:"POST",body:JSON.stringify({title,assigneeId:userId,dueDate})});
      finish();
    } catch(e) { setError(e instanceof Error?e.message:"Task creation failed"); }
    finally { setBusy(false); }
  }}>
    <label>3 of 3 · First task in {project.name} <input name="title" required minLength={2} maxLength={180} placeholder="What’s due today?"/></label>
    <button className="primary" disabled={busy}>Assign to me and open Today</button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
