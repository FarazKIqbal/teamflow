export type Workspace = { id:string; name:string; slug:string; role:string; members?:Member[]; _count?:{projects?: number; members?: number} };
export type Project = { id:string; name:string; key:string; description?:string; _count?:{tasks?: number; comments?: number} };
export type WorkspaceSettings = { name?:string; slug?:string };
export type ProjectSettings = { name?:string; key?:string; description?:string };
export type Task = { id:string; title:string; description?:string|null; status:"BACKLOG"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"DONE"; priority:"LOW"|"MEDIUM"|"HIGH"|"URGENT"; labels:string[]; assignee?:{id:string;name:string;email?:string}|null; dueDate?:string|null; project?:{id:string;key:string;workspaceId:string}; creator?:{id:string;name:string}; _count?:{comments:number; tasks?: number}; comments: Comment[]; activity: Activity[]; workspaceMembers: Member[] };
export type Comment = { id:string; body:string; taskId:string; authorId:string; createdAt:string; author:{id:string;name:string} };
export type Activity = { id:string; action:string; entityType:string; entityId:string; summary:string; actorId:string; workspaceId:string; createdAt:string; actor:{name:string} };
export type Member = { id:string; userId:string; workspaceId:string; role:string; joinedAt:string; user:{id:string;name:string;email:string} };
export type Invite = { id:string; email:string; role:string; expiresAt:string };
export type User = { id:string; name:string; email:string; memberships?:{workspace:Workspace;role:string}[] };
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export function getToken(){ if(typeof window==="undefined") return ""; return localStorage.getItem("teamflow-token") ?? ""; }
export function setToken(token:string){ if(typeof window!=="undefined") localStorage.setItem("teamflow-token",token); }
export async function api<T=any>(path:string, token:string, init:RequestInit={}) : Promise<T> {
  const response = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type":"application/json", ...(token?{Authorization:`Bearer ${token}`} : {}), ...init.headers } });
  if(!response.ok){ const body=await response.json().catch(()=>({})); throw new Error(body.error ?? `Request failed (${response.status})`); }
  if(response.status===204) return undefined as T;
  return response.json();
}

export async function refreshToken(oldToken: string) {
  if (typeof window === "undefined") return oldToken;
  try {
    const result = await fetch(`${API}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: oldToken }),
    });
    if (!result.ok) return oldToken;
    const data = await result.json();
    setToken(data.accessToken ?? oldToken);
    return data.accessToken ?? oldToken;
  } catch {
    return oldToken;
  }
}
