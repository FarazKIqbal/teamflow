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
