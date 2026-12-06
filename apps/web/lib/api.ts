export type Workspace = { id:string; name:string; slug:string; role:string };
export type Project = { id:string; name:string; key:string; description?:string };
export type Task = { id:string; title:string; description?:string|null; status:"BACKLOG"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"DONE"; priority:"LOW"|"MEDIUM"|"HIGH"|"URGENT"; labels:string[]; assignee?:{id:string;name:string}|null; _count?:{comments:number} };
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
