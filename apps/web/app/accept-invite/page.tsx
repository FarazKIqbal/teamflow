"use client";
import { useEffect, useState } from "react";
import { api, setToken } from "../../lib/api";

type Preview = { email:string; workspaceName:string; hasAccount:boolean; accepted:boolean; expired:boolean };
export default function AcceptInvite() {
  const [invite,setInvite] = useState<Preview>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [token,setInviteToken] = useState("");
  useEffect(() => {
    const value = new URLSearchParams(location.search).get("token") ?? "";
    setInviteToken(value);
    api<Preview>("/api/invites/preview?token=" + encodeURIComponent(value), "")
      .then(data => data.accepted || data.expired ? setError("This invitation is no longer valid.") : setInvite(data))
      .catch(e => setError(e.message));
  }, []);

  async function accept(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invite) return;
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    setBusy(true);
    try {
      const access = invite.hasAccount ? (await api<{accessToken:string}>("/api/auth/login", "", {
        method:"POST", body:JSON.stringify({email:invite.email,password})
      })).accessToken : "";
      const session = await api<{accessToken:string;workspaceId:string}>("/api/invites/accept", access, {
        method:"POST", body:JSON.stringify(invite.hasAccount ? {token} : {token,name:form.get("name"),password})
      });
      setToken(session.accessToken);
      localStorage.setItem("teamflow-workspace",session.workspaceId);
      location.replace("/");
    } catch(e) { setError(e instanceof Error ? e.message : "Could not join"); }
    finally { setBusy(false); }
  }

  return <main className="login-card">
    {invite && <form className="login-form" onSubmit={accept}>
      <h1>Join {invite.workspaceName}</h1>
      <p>{invite.email}</p>
      {!invite.hasAccount && <label>Name<input name="name" required minLength={2}/></label>}
      <label>{invite.hasAccount ? "Account password" : "Create password"}<input name="password" type="password" required minLength={10}/></label>
      <button className="primary" disabled={busy}>Accept invitation</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    <a href="/">Back to sign in</a>
  </main>;
}
