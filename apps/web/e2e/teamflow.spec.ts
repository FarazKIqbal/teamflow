import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { io } from "socket.io-client";
import { randomUUID } from "node:crypto";

const web = "http://localhost:53000";
const api = "http://localhost:54000/api";
const password = "Test-account-123";
test.use({ channel: process.env.BROWSER_CHANNEL || "chrome", viewport: {width:1600,height:1000} });
test.setTimeout(90000);

async function signIn(page:Page, email:string, secret=password) {
  await page.goto(web);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(secret);
  await page.getByRole("button",{name:"Sign in to workspace"}).click();
  await expect(page.locator(".workspace-switch")).toBeVisible();
}

// Only read development mail from this isolated Compose project.
async function mailLink(address:string, path:string, occurrence=1) {
  let link = "";
  await expect.poll(() => {
    const output = execFileSync("docker",["compose","-p","teamflowverify","logs","--no-color","worker"],{
      cwd:"../..", encoding:"utf8"
    });
    const messages = output.split("[email disabled] to=" + address).slice(1);
    const links = messages.flatMap(message => message.split(/\s+/).filter(word => word.startsWith(web + path + "?token=")));
    link = links.at(-1) ?? "";
    return links.length;
  },{timeout:20000}).toBeGreaterThanOrEqual(occurrence);
  return link;
}

test("workspace, project, edit, comment, drag, refresh and logout",async ({page,request})=>{
  const id = randomUUID().slice(0,8);
  const email = id+"@example.com";
  const errors:string[] = [];
  page.on("pageerror",e=>errors.push(e.message));
  const post = async (path:string,data:object,token="") => {
    const res = await request.post(api+path,{data,headers: token ? {Authorization:"Bearer "+token} : {}});
    expect(res.ok(),path+" "+res.status()).toBeTruthy();
    return res.json();
  };
  const {accessToken} = await post("/auth/register",{email,password,name:"Test Owner"});
  for (const name of ["Alpha","Beta"]) {
    const ws = await post("/workspaces",{name,slug:name.toLowerCase()+id},accessToken);
    for (const key of ["AA","BB"]) {
      const project = await post("/workspaces/"+ws.id+"/projects",{name:name+key,key},accessToken);
      await post("/projects/"+project.id+"/tasks",{title:name+key+" task"},accessToken);
    }
  }
  await signIn(page,email);
  for (const name of ["Beta","Alpha"]) {
    await page.locator(".workspace-switch").click();
    await page.locator(".switch-menu").getByText(name,{exact:true}).click();
    for (const key of ["BB","AA"]) {
      await page.locator(".project-nav").filter({hasText:name+key}).click();
      await expect(page.locator(".task-card h3")).toHaveText([name+key+" task"]);
    }
  }
  await page.getByText("AlphaAA task",{exact:true}).click();
  const title = page.getByPlaceholder("Task title");
  await title.fill("Renamed");
  await title.blur();
  await expect(page.locator(".drawer h2")).toHaveText("Renamed");
  const comment = page.getByPlaceholder(/Write a comment/);
  await comment.fill("Ready for review");
  await comment.press("Enter");
  await expect(page.locator(".comment p")).toHaveText(["Ready for review"]);
  await page.getByLabel("Close details").click();
  const handle = page.getByLabel("Drag Renamed");
  const done = page.locator(".kanban-column").filter({has:page.locator(".column-head b",{hasText:"Done"})});
  await handle.scrollIntoViewIfNeeded();
  const start = (await handle.boundingBox())!;
  const end = (await done.boundingBox())!;
  await page.mouse.move(start.x+5,start.y+5);
  await page.mouse.down();
  await page.mouse.move(end.x+50,end.y+80,{steps:25});
  await page.mouse.up();
  await expect(done.locator("h3")).toHaveText("Renamed");
  const cookies = await page.context().cookies();
  const old = cookies.find(c=>c.name==="teamflow_refresh");
  expect(old?.httpOnly).toBe(true);
  const sibling = await page.context().newPage();
  await page.evaluate(()=>localStorage.setItem("teamflow-token","expired"));
  await Promise.all([page.reload(),sibling.goto(web)]);
  await expect(sibling.locator(".project-nav").first()).toBeVisible();
  await sibling.close();
  await expect(page.locator(".project-nav").filter({hasText:"AlphaAA"})).toBeVisible();
  await page.locator(".project-nav").filter({hasText:"AlphaAA"}).click();
  await expect(done.locator("h3")).toHaveText("Renamed");
  const rotated = (await page.context().cookies()).find(c=>c.name==="teamflow_refresh");
  expect(rotated?.value).toBeTruthy();
  expect(rotated?.value).not.toBe(old?.value);
  await page.locator(".profile-row").click();
  await expect(page.getByLabel("Email")).toHaveValue("");
  await expect(page.getByLabel("Password")).toHaveValue("");
  expect((await page.context().cookies()).some(c=>c.name==="teamflow_refresh")).toBe(false);
  expect(errors).toEqual([]);
});

test("resend, join from worker mail and reset password",async ({page,request,browser})=>{
  const id = randomUUID().slice(0,8);
  const email = id+"@example.com", guest = "guest"+email;
  const account = await request.post(api+"/auth/register",{data:{name:"Owner",email,password}});
  const {accessToken} = await account.json();
  const headers = {Authorization:"Bearer "+accessToken};
  const workspace = await (await request.post(api+"/workspaces",{headers,data:{name:"Mail Test",slug:"mail-"+id}})).json();
  await signIn(page,email);
  await expect(page.locator(".workspace-switch")).toContainText("Mail Test");
  await page.locator(".nav-item").filter({hasText:"Team"}).click();
  await page.getByPlaceholder("Email address").fill(guest);
  await page.getByText("Send Invite").click();
  const resend = page.getByTitle("Resend");
  await resend.click();
  const link = await mailLink(guest,"/accept-invite",2);
  const second = await browser.newPage();
  await second.goto(link);
  await second.getByLabel("Name").fill("Guest");
  await second.getByLabel("Create password").fill(password);
  await second.getByText("Accept invitation").click();
  await expect(second.locator(".workspace-switch")).toContainText("Mail Test");
  await second.locator(".profile-row").click();
  await second.getByText("Forgot password?").click();
  await second.getByLabel("Email").fill(guest);
  await second.getByText("Send reset link").click();
  await second.goto(await mailLink(guest,"/reset-password"));
  await second.getByLabel("New password").fill(password+"!");
  await second.getByText("Save password").click();
  await expect(second.getByText("Password updated.")).toBeVisible();
  await signIn(second,guest,password+"!");
  await expect(second.locator(".workspace-switch")).toContainText("Mail Test");
  const base = api + "/workspaces/" + workspace.id;
  const members = await (await request.get(base + "/members",{headers})).json();
  const member = members.find((m:{user:{email:string}})=>m.user.email === guest);
  const project = await (await request.post(base + "/projects",{headers,data:{key:"QA",name:"Live"}})).json();
  const socket = io("http://localhost:54000",{auth:{token:await second.evaluate(()=>localStorage.getItem("teamflow-token"))}});
  const events:string[] = [];
  socket.on("task:created",({task})=>events.push(task.title));
  socket.on("connect",()=>socket.emit("workspace:join",workspace.id));
  const create = async (title:string) => {
    const result = await request.post(api+"/projects/"+project.id+"/tasks",{headers,data:{title}});
    expect(result.status()).toBe(201);
  };
  try {
    await expect.poll(()=>socket.connected).toBe(true);
    await create("Before removal");
    await expect.poll(()=>events).toEqual(["Before removal"]);
    expect((await request.delete(base + "/members/" + member.id,{headers})).status()).toBe(204);
    await expect(second.locator(".workspace-switch")).not.toContainText("Mail Test");
    await create("After removal");
    await page.waitForTimeout(400);
    expect(socket.connected).toBe(true);
    expect(events).toEqual(["Before removal"]);
  } finally {
    socket.disconnect();
    await second.close();
  }
});

test("loads a second page and applies live changes without reloading the board", async ({page,request})=>{
  const id = randomUUID().slice(0,8);
  const email = id+"@example.com";
  const account = await request.post(api+"/auth/register",{data:{name:"Board Owner",email,password}});
  const {accessToken} = await account.json();
  const headers = {Authorization:"Bearer "+accessToken};
  const workspace = await (await request.post(api+"/workspaces",{headers,data:{name:"Page Test",slug:"pages-"+id}})).json();
  const project = await (await request.post(api+"/workspaces/"+workspace.id+"/projects",{headers,data:{key:"QA",name:"Large Board"}})).json();
  const path = api+"/projects/"+project.id+"/tasks";
  const create = async (n:number) => {
    const response = await request.post(path,{headers,data:{title:"Card "+n}});
    expect(response.status()).toBe(201);
    return response.json();
  };
  for (let n=1;n<=101;n++) await create(n);
  await signIn(page,email);
  await expect(page.locator(".task-card")).toHaveCount(101,{timeout:15000});
  await expect(page.locator(".task-card h3").last()).toHaveText("Card 101");
  const reads:string[] = [];
  page.on("request",r=>{ if (r.method()==="GET" && r.url().startsWith(api)) reads.push(r.url()); });
  const added = await create(102);
  await expect(page.locator(".task-card")).toHaveCount(102);
  const result = await request.delete(api+"/tasks/"+added.id,{headers});
  expect(result.status()).toBe(204);
  await expect(page.locator(".task-card")).toHaveCount(101);
  expect(reads).toEqual([]);
});

test("new account creates a workspace, edits settings and reselects the board", async ({page})=>{
  const id = randomUUID().slice(0,8);
  await page.goto(web);
  await page.getByText("Create an account").click();
  await page.getByLabel("Name").fill("Team Owner");
  await page.getByLabel("Email").fill("Owner"+id+"@Example.com");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button",{name:"Create account"}).click();
  await page.getByLabel("Workspace name").fill("First workspace");
  await page.getByLabel("Workspace slug").fill("first-"+id);
  await page.getByText("Create workspace",{exact:true}).click();
  await expect(page.locator(".workspace-switch")).toContainText("First workspace");
  await page.locator(".nav-item").filter({hasText:"Team"}).click();
  await page.getByLabel("Workspace name").fill("New studio");
  await page.getByText("Save settings").click();
  await expect(page.getByRole("status")).toContainText("Workspace settings saved");
  await page.locator(".nav-item").filter({hasText:"Overview"}).click();
  await page.locator(".create-project-bar input").first().fill("QA");
  await page.locator(".create-project-bar input").last().fill("Sample Project");
  await page.locator(".create-project-bar button").click();
  await expect(page.locator(".project-nav")).toContainText("Sample Project");
  await page.locator(".workspace-switch").click();
  await page.locator(".switch-menu").getByText("New studio").click();
  await expect(page.locator(".project-nav")).toContainText("Sample Project");
  await page.locator(".nav-item").filter({hasText:"My tasks"}).click();
  await expect(page.getByText("No matching assignments.")).toBeVisible();
});
