import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

test.use({ channel: process.env.BROWSER_CHANNEL || "chrome", viewport: { width: 1440, height: 960 } });
test.setTimeout(90000);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("first project, daily planning and moving a private task", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const id = randomUUID().slice(0, 8);
  await page.goto("http://localhost:53000");
  await button(page, "Create an account").click();
  await page.getByLabel("Name", { exact: true }).fill("Daily Planner");
  await page.getByLabel("Email").fill(id + "@example.com");
  await page.getByLabel("Password").fill("Test-account-123");
  await button(page, "Create account").click();
  await page.getByLabel("Workspace name").fill("Studio");
  await page.getByLabel("Workspace slug").fill("studio-" + id);
  await button(page, "Create workspace").click();
  await page.getByPlaceholder(/Project key/).fill("UI");
  await page.getByPlaceholder("Project name").fill("Portfolio");
  await button(page, "Create").click();
  const task = "Fix navigation";
  await page.getByLabel(/First task in Portfolio/).fill(task);

  // Supply yesterday's unfinished plan without changing the browser clock or the project deadline.
  const token = await page.evaluate(() => localStorage.getItem("teamflow-token"));
  const yesterday = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    return date.toLocaleDateString("sv-SE");
  });
  const result = await request.post("http://localhost:54000/api/inbox", {
    headers: { Authorization: "Bearer " + token },
    data: { title: "Review notes", plannedFor: yesterday },
  });
  expect(result.ok()).toBeTruthy();
  await button(page, "Assign to me and open Today").click();
  await button(page, "Keep today").click();
  await expect(button(page, "Keep today")).toHaveCount(0);
  await button(page, "Options for " + task).click();
  await button(page, "Plan today").click();
  await expect(page.getByRole("region", { name: "Due today" })).toContainText("Planned today");
  await button(page, "Complete " + task).click();
  await expect(page.getByText("1 / 2", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".kanban-column").filter({ hasText: "Done" }).locator("h3")).toHaveText(task);
  await button(page, "Today").click();
  await button(page, "Reopen " + task).click();
  await expect(page.getByText("0 / 2", { exact: true })).toBeVisible();

  const title = "Write integration tests";
  const dialog = page.getByRole("dialog");
  await button(page, "Add task").click();
  await page.getByLabel("Task title").fill(title);
  await dialog.getByRole("button", { name: "Add task" }).click();
  await expect(button(page, "Complete " + title)).toBeVisible();
  await button(page, "Personal inbox").click();
  async function preview() {
    await button(page, "Options for " + title).click();
    await button(page, "Move to project").click();
    await page.getByLabel("Destination project").selectOption({ label: "Studio / Portfolio" });
    await expect(dialog).toContainText("including viewers");
    await expect(dialog).toContainText(title);
  }
  await preview();
  await button(page, "Cancel").click();
  await preview();
  await button(page, "Confirm move").click();
  await expect(button(page, "Complete " + title)).toHaveCount(0);
  await button(page, "Today").click();
  const planned = page.getByRole("region", { name: "Planned for today" });
  await expect(planned).toContainText(title);
  await expect(planned).toContainText("Portfolio");
  await page.locator(".project-nav").filter({ hasText: "Portfolio" }).click();
  await expect(page.locator(".task-card h3").filter({ hasText: title })).toHaveCount(1);
  await expect(page.locator(".kanban")).not.toContainText("Planned today");
  expect(errors).toEqual([]);
});

test("guest can review, plan and reopen assigned work", async ({ page }) => {
  test.skip(!process.env.DEMO_URL, "Requires the separate demo stack");
  await page.goto(process.env.DEMO_URL!);
  await button(page, "Try demo").click();
  await button(page, "Keep today").first().click();
  const task = "Improve dashboard performance";
  await button(page, "Plan today for " + task).click();
  await expect(page.getByRole("region", { name: "Planned for today" })).toContainText(task);
  const progress = page.getByRole("progressbar", { name: "Daily progress" });
  const initial = Number(await progress.getAttribute("value"));
  await button(page, "Complete " + task).click();
  await expect(progress).toHaveAttribute("value", String(initial + 1));
  await page.reload();
  await button(page, "Reopen " + task).click();
  await expect(progress).toHaveAttribute("value", String(initial));
});
