export type Workspace = { id:string; name:string; slug:string; role:string; members?:Member[]; _count?:{projects?: number; members?: number} };
export type Project = { id:string; name:string; key:string; description?:string; _count?:{tasks?: number; comments?: number} };
export type WorkspaceSettings = { name?:string; slug?:string };
export type ProjectSettings = { name?:string; key?:string; description?:string };
export type Task = { projectId:string; order:number; createdAt:string; id:string; title:string; description?:string|null; status:"BACKLOG"|"TODO"|"IN_PROGRESS"|"IN_REVIEW"|"DONE"; priority:"LOW"|"MEDIUM"|"HIGH"|"URGENT"; labels:string[]; assignee?:{id:string;name:string;email?:string}|null; dueDate?:string|null; project?:{id:string;key:string;workspaceId:string}; creator?:{id:string;name:string}; _count?:{comments:number; tasks?: number}; comments: Comment[]; activity: Activity[]; workspaceMembers: Member[] };
export type Comment = { id:string; body:string; taskId:string; authorId:string; createdAt:string; author:{id:string;name:string} };
export type Activity = { id:string; action:string; entityType:string; entityId:string; summary:string; actorId:string; workspaceId:string; createdAt:string; actor:{name:string} };
export type Member = { id:string; userId:string; workspaceId:string; role:string; joinedAt:string; user:{id:string;name:string;email:string} };
export type Invite = { id:string; email:string; role:string; expiresAt:string };
export type User = { id:string; name:string; email:string; memberships?:{workspace:Workspace;role:string}[] };
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export const demoMode = process.env.NEXT_PUBLIC_TEAMFLOW_MODE === "demo";
export const quickstart = "https://github.com/FarazKIqbal/teamflow#quickstart";
const authHost = demoMode ? "" : API;
let guestToken = "";
function demoHeaders(): Record<string,string> {
  if (!demoMode) return {};
  const tab = sessionStorage.getItem("teamflow-tab") || crypto.randomUUID();
  sessionStorage.setItem("teamflow-tab",tab);
  return {"X-TeamFlow-Tab":tab};
}
export function getToken(){ if(typeof window==="undefined") return ""; return demoMode ? guestToken : localStorage.getItem("teamflow-token") ?? ""; }
export function setToken(token:string){ if (demoMode) { guestToken=token; return; } if(typeof window!=="undefined") localStorage.setItem("teamflow-token",token); }
export async function api<T=any>(path:string, token:string, init:RequestInit={}, retry=true) : Promise<T> {
  const response = await fetch(`${path.startsWith("/api/auth/") ? authHost : API}${path}`, { ...init, credentials:"include", headers: { "Content-Type":"application/json", "X-TeamFlow-Client":"web", ...demoHeaders(), "X-TeamFlow-Mode":demoMode?"demo":"selfhost", ...(token?{Authorization:`Bearer ${token}`} : {}), ...init.headers } });
  if(retry && response.status === 401 && token && !path.startsWith("/api/auth/")) {
    const renewed = token === getToken() ? await refreshToken() : getToken();
    if (renewed && renewed !== token) return api<T>(path, renewed, init, false);
  }
  if(!response.ok){ const body=await response.json().catch(()=>({})); throw new Error(body.error ?? `Request failed (${response.status})`); }
  if(response.status===204) return undefined as T;
  return response.json();
}


let pending: Promise<string> | undefined;
export function refreshToken(): Promise<string> {
  if (pending) return pending;
  const previous = getToken();
  async function rotate() {
    if (getToken() !== previous || (!previous && !demoMode)) return getToken();
    const response = await fetch(authHost + "/api/auth/refresh", {
      credentials: "include", method: "POST", headers: { "X-TeamFlow-Client": "web", ...demoHeaders(), "X-TeamFlow-Mode":demoMode?"demo":"selfhost" }
    });
    if (!response.ok && ![400,401].includes(response.status)) throw new Error("Session refresh unavailable");
    const token = response.ok ? (await response.json()).accessToken : "";
    if (getToken() === previous) {
      setToken(token);
      window.dispatchEvent(new Event("teamflow-session"));
    }
    return getToken();
  }
  async function coordinated(): Promise<string> {
    if (!navigator.locks) return rotate();
    return await navigator.locks.request("teamflow-refresh", rotate);
  }
  pending = coordinated().finally(() => { pending = undefined; });
  return pending;
}

type Page<K extends string,T> = Record<K,T[]> & { page:number; totalPages:number; total:number; limit:number };
export async function allPages<K extends "tasks" | "projects">(path:string, key:K, token:string) {
  type Item = K extends "tasks" ? Task : Project;
  const items: Item[] = [];
  for (let page = 1; ; page++) {
    const result = await api<Page<K,Item>>(path + "?limit=100&page=" + page, token);
    items.push(...result[key]);
    if (page >= result.totalPages) return items;
  }
}
