import { useRef, useState } from "react";
import { ArrowRight, Blocks, Check, Circle, Github } from "lucide-react";
import { api, quickstart } from "../../lib/api";
import styles from "./Landing.module.css";

export default function Landing({start,expired}:{start:(token:string,until:string)=>void;expired:boolean}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const attempt=useRef("");
  async function openDemo() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      attempt.current ||= crypto.randomUUID();
      const config = await api<{mode:string}>("/api/config","",{signal:AbortSignal.timeout(90000)});
      if (config.mode!=="demo") throw new Error("Demo unavailable");
      const session=await api<{accessToken:string;expiresAt:string}>("/api/auth/demo","",{
        method:"POST", headers:{"Idempotency-Key":attempt.current},
        body:JSON.stringify({timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}),
        signal:AbortSignal.timeout(25000)
      });
      start(session.accessToken,session.expiresAt);
    } catch(e) {
      setError(e instanceof Error && /capacity|limit|too many/i.test(e.message)
        ? "The demo is at capacity. Try again later or run your own copy."
        : "Couldn’t open the demo. Please retry or run your own copy.");
    } finally { setBusy(false); }
  }
  return <main className={styles.landing}>
    <header><b><Blocks size={24}/> teamflow</b><a href={quickstart}><Github size={18}/> View source</a></header>
    <section>
      <article>
        <small>SELF-HOSTED PROJECT PLANNER</small>
        <h1>One day.<br/>Every project.</h1>
        <p>Pull coding tasks and personal reminders into one daily list. Plan privately, then share work when it’s ready.</p>
        <div><button disabled={busy} onClick={openDemo}>{busy?"Starting demo…":error?"Retry":"Try demo"} <ArrowRight size={18}/></button>
        <a href={quickstart}>Run it yourself</a></div>
        <footer role="status">{busy?"Preparing your workspace. This can take about a minute.":error || (expired?"Your demo expired. Start a fresh workspace.":"No signup. Use sample data only. Edits expire after 24 hours.")}</footer>
      </article>
      <aside aria-label="Daily list preview">
        <div><b>Today</b><span>Preview</span></div>
        <small>DUE TODAY</small>
        <p><Circle/> Fix mobile navigation <em>Web</em></p>
        <p><Circle/> Review API changes <em>Platform</em></p>
        <small>PLANNED FOR TODAY</small>
        <p><Circle/> Draft release notes <em>Web</em></p>
        <p><Check/><s>Update portfolio</s><em>Personal</em></p>
      </aside>
    </section>
  </main>;
}
