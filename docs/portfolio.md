# TeamFlow portfolio walkthrough

## What to show in one minute

1. Open the demo in a fresh browser and choose **Try demo**. Point out the expiration time and **Run it yourself** link.
2. In **Morning review**, keep “Fix mobile navigation” on today's list. Add “Improve dashboard performance” to Today without moving its project deadline.
3. Capture a private task, such as “Write keyboard navigation tests”. Open the personal inbox and choose **Move to project**. Review the fields and workspace audience before confirming.
4. Complete the task, refresh the browser and show the saved result. Open the board to show the shared status. The plan remains private.
5. Open the repository quickstart. Show that a personal installation starts empty and keeps its data after a restart.

## Engineering choices worth discussing

- **Separate private and shared data.** Private tasks require an owner. Project tasks require a project. Moving one takes a single database transaction, including a version check and transfer of the private plan.
- **Two modes from one codebase.** Temporary guests have limited access, isolated fixtures, quotas and session expiry. The self-hosted version keeps persistent accounts. It can send email if the owner configures SMTP.
- **Reliable daily planning.** Calendar deadlines stay stable across time zones. The user's local day determines when to show a task. Events update project boards without broadcasting personal plans.

## Résumé wording

Built a self-hosted project planner with Next.js, Express, PostgreSQL and Socket.IO. Implemented private daily planning across workspaces, transactional task sharing and isolated 24-hour guest demos. Verified core workflows with Vitest and Playwright.

Use a public demo URL only after testing the published revision from a fresh browser. Keep measured results tied to a specific test run.
