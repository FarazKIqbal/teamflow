import { Queue } from "bullmq";
import { redis } from "./redis.js";
export const mailQueue = new Queue("teamflow-mail", {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 3000 },
    removeOnComplete: true,
    removeOnFail: { count: 100, age: 3600 }
  }
});
