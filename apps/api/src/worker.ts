import "dotenv/config";
if (process.env.TEAMFLOW_MODE === "demo") process.exit(0);
const { Worker } = await import("bullmq");
const { redis } = await import("./redis.js");

const worker = new Worker("teamflow-mail", async job => {
  const { to, subject, text } = job.data as { to: string; subject: string; text: string };
  if (!process.env.SMTP_HOST) {
    // Bodies carry invite and reset links, so they are only logged outside production, where this is how you get the link without SMTP
    const body = process.env.NODE_ENV === "production" ? "" : `\n${text}`;
    console.info(`[email disabled] to=${to} subject=${subject}${body}`);
    return;
  }
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587),
    secure: Number(process.env.SMTP_PORT ?? 587) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
  });
  await transport.sendMail({ from: process.env.SMTP_FROM, to, subject, text });
}, { connection: redis });
worker.on("failed", (job, err) => console.error("Email job failed", job?.id, err.message));
console.log("TeamFlow email worker running");
