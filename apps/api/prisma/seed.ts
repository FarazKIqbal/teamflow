import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const prisma = new PrismaClient();
async function main() {
  const passwordHash = await bcrypt.hash("DemoPass123!", 12);
  const user = await prisma.user.upsert({ where: { email: "demo@teamflow.local" }, update: {}, create: { name: "Alex Morgan", email: "demo@teamflow.local", passwordHash } });
  const workspace = await prisma.workspace.upsert({ where: { slug: "product-studio" }, update: {}, create: { name: "Product Studio", slug: "product-studio" } });
  await prisma.membership.upsert({ where: { userId_workspaceId: { userId: user.id, workspaceId: workspace.id } }, update: { role: "OWNER" }, create: { userId: user.id, workspaceId: workspace.id, role: "OWNER" } });
  const project = await prisma.project.upsert({ where: { workspaceId_key: { workspaceId: workspace.id, key: "WEB" } }, update: {}, create: { name: "Website Revamp", key: "WEB", description: "Q2 website improvements", workspaceId: workspace.id } });
  const items = [
    ["Design onboarding flow","IN_PROGRESS","HIGH"],
    ["Fix mobile navigation","TODO","MEDIUM"],
    ["Review API contract","IN_REVIEW","URGENT"],
    ["Set up CI pipeline","DONE","LOW"],
    ["Create empty state illustrations","BACKLOG","MEDIUM"],
    ["Improve dashboard performance","TODO","HIGH"]
  ] as const;
  for (let i=0;i<items.length;i++) {
    const [title,status,priority] = items[i];
    await prisma.task.upsert({ where: { id: `demo-task-${i+1}` }, update: {}, create: { id: `demo-task-${i+1}`, title, status, priority, order: await prisma.task.count({ where: { projectId: project.id, status } }), projectId: project.id, creatorId: user.id, labels: i%2 ? ["frontend"] : ["product"] } });
  }
  console.log("Seeded demo workspace. Login: demo@teamflow.local / DemoPass123!");
}
main().finally(() => prisma.$disconnect());
