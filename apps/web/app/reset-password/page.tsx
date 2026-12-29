"use client";
import { useEffect, useState } from "react";
import { api, setToken } from "../../lib/api";

export default function ResetPassword() {
  const [token,setResetToken] = useState<string | null>(null);
  const [error,setError] = useState("");
  const [done,setDone] = useState(false);
  const [busy,setBusy] = useState(false);
  useEffect(() => setResetToken(new URLSearchParams(location.search).get("token") ?? ""), []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api("/api/auth/reset-password" + (token ? "-confirm" : ""), "", {
        method:"POST", body:JSON.stringify(token ? {token,password:form.get("password")} : {email:form.get("email")})
      });
      if (token) setToken("");
      setDone(true);
      setError("");
    } catch(e) { setError(e instanceof Error ? e.message : "Could not reset password"); }
    finally { setBusy(false); }
  }
  return <main className="login-card">
    <h1>Reset password</h1>
    {done ? <p>{token ? "Password updated." : "If your account exists, check your email for a reset link."}</p> :
      token !== null && <form className="login-form" onSubmit={submit}>
        {token ? <label>New password<input type="password" name="password" required minLength={10}/></label> :
          <label>Email<input type="email" name="email" required/></label>}
        <button className="primary" disabled={busy}>{token ? "Save password" : "Send reset link"}</button>
      </form>}
    {error && <p role="alert">{error}</p>}
    <a href="/">Back to sign in</a>
  </main>;
}
