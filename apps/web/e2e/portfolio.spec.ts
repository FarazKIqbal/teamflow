import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.use({channel:process.env.BROWSER_CHANNEL || "chrome"});
const demo = process.env.DEMO_URL;
test("public demo persists only within a guest session", async ({page, browser}) => {
  test.skip(!demo, "Requires the separate demo stack");
  test.setTimeout(120000);
  await page.goto(demo!);
  await expect(page.getByRole("link",{name:"Run it yourself"}).first()).toHaveAttribute("href",/github.com\/FarazKIqbal\/teamflow/);
  await page.getByRole("button",{name:"Try demo"}).click();
  const name = "Fix contrast " + randomUUID().slice(0,6);
  await page.getByRole("button",{name:"Add task",exact:true}).first().click();
  await page.getByLabel("Task title").fill(name);
  await page.getByRole("button",{name:"Add task",exact:true}).last().click();
  await page.getByLabel("Complete "+name,{exact:true}).click();
  await page.reload();
  await expect(page.getByText(name,{exact:true})).toBeVisible();
  const other = await browser.newPage({viewport:{width:390,height:844}});
  try {
    await other.goto(demo!);
    await other.getByRole("button",{name:"Try demo"}).click();
    await expect(other.getByRole("heading",{name:"Today",exact:true})).toBeVisible();
    await expect(other.getByText(name)).toHaveCount(0);
    expect(await other.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  } finally { await other.close(); }
});

test("guest moves a private task to the shared board and sees it after reload", async ({page}) => {
  test.skip(!demo, "Requires the separate demo stack");
  test.setTimeout(120000);
  const errors:string[]=[];
  page.on("pageerror",error=>errors.push(error.message));
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const dialog=page.getByRole("dialog");
  const title="Review keyboard shortcuts "+randomUUID().slice(0,6);
  await page.goto(demo!);
  await button("Try demo").click();
  await button("Add task").click();
  await page.getByLabel("Task title").fill(title);
  await dialog.getByRole("button",{name:"Add task"}).click();
  await button("Options for "+title).click();
  await button("Move to project").click();
  await page.getByLabel("Destination project").selectOption({label:"Product Studio / Website Revamp"});
  await expect(dialog).toContainText("including viewers");
  await button("Confirm move").click();
  await expect(page.getByRole("region",{name:"Planned for today"}).getByText(title).locator("..")).toContainText("Website Revamp",{timeout:15000});
  await page.reload();
  await page.locator(".project-nav").filter({hasText:"Website Revamp"}).click();
  await expect(page.locator(".task-card h3").filter({hasText:title})).toHaveCount(1,{timeout:15000});
  expect(errors).toEqual([]);
});
