-- AlterTable
ALTER TABLE "User" ADD COLUMN     "guestExpiresAt" TIMESTAMP(3),
ADD COLUMN     "guestKey" TEXT,
ADD COLUMN     "guestWorkspaceId" TEXT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "completedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PersonalTask" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonalTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyPlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "personalTaskId" TEXT,
    "taskId" TEXT,
    "plannedFor" DATE NOT NULL,

    CONSTRAINT "DailyPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PersonalTask_ownerId_dueDate_idx" ON "PersonalTask"("ownerId", "dueDate");

-- CreateIndex
CREATE INDEX "DailyPlan_userId_plannedFor_idx" ON "DailyPlan"("userId", "plannedFor");

-- CreateIndex
CREATE UNIQUE INDEX "DailyPlan_userId_personalTaskId_key" ON "DailyPlan"("userId", "personalTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyPlan_userId_taskId_key" ON "DailyPlan"("userId", "taskId");

-- CreateIndex
CREATE UNIQUE INDEX "User_guestKey_key" ON "User"("guestKey");

-- CreateIndex
CREATE UNIQUE INDEX "User_guestWorkspaceId_key" ON "User"("guestWorkspaceId");

-- CreateIndex
CREATE INDEX "User_guestExpiresAt_idx" ON "User"("guestExpiresAt");

-- AddForeignKey
ALTER TABLE "PersonalTask" ADD CONSTRAINT "PersonalTask_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyPlan" ADD CONSTRAINT "DailyPlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyPlan" ADD CONSTRAINT "DailyPlan_personalTaskId_fkey" FOREIGN KEY ("personalTaskId") REFERENCES "PersonalTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyPlan" ADD CONSTRAINT "DailyPlan_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DailyPlan" ADD CONSTRAINT "DailyPlan_one_target"
  CHECK (num_nonnulls("personalTaskId", "taskId") = 1);

-- Rejoining a workspace or receiving a task again must not resurrect old plans.
CREATE FUNCTION forget_assignment_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "DailyPlan" WHERE "userId" = OLD."assigneeId" AND "taskId" = OLD.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER clear_previous_plan AFTER UPDATE OF "assigneeId" ON "Task"
  FOR EACH ROW WHEN (OLD."assigneeId" IS DISTINCT FROM NEW."assigneeId")
  EXECUTE FUNCTION forget_assignment_plan();

CREATE FUNCTION forget_workspace_plans() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "DailyPlan" d USING "Task" t, "Project" p
  WHERE d."userId" = OLD."userId" AND d."taskId" = t.id
    AND t."projectId" = p.id AND p."workspaceId" = OLD."workspaceId";
  RETURN OLD;
END;
$$;
CREATE TRIGGER clear_member_plans AFTER DELETE ON "Membership"
  FOR EACH ROW EXECUTE FUNCTION forget_workspace_plans();
