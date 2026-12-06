import { Queue } from "bullmq";
import { redis } from "./redis.js";
export const mailQueue = new Queue("teamflow-mail", { connection: redis });
export async function enqueueNotificationEmail(to: string, subject: string, text: string) {
  await mailQueue.add("send-email", { to, subject, text }, { attempts: 3, backoff: { type: "exponential", delay: 3000 }, removeOnComplete: 500 });
}
