import { test, expect, type Page } from "@playwright/test";
import { employeeLogin, request } from "../fixtures/api.ts";
import { API_URL } from "../lib/env.ts";
import { watchPage } from "../fixtures/web.ts";

async function openEmployee(page: Page, search = "") {
  const token = await employeeLogin("late");
  await page.addInitScript(value => sessionStorage.setItem("khaliduo.employee.auth", value), token);
  const calls: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(API_URL)) calls.push(new URL(request.url()).pathname.replace("/api/v1", ""));
  });
  const watch = watchPage(page);
  await page.goto(`/employee${search}`);
  await expect(page.getByRole("tab", { name: "Overview", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  return { calls, watch };
}

test("employee screenshot entry loads only visible data until another section is opened", async ({ page }) => {
  const { calls, watch } = await openEmployee(page, "?view=screenshots");
  await expect(page.getByRole("tab", { name: "Screenshots", exact: true })).toHaveAttribute("aria-selected", "true");
  for (const path of ["/employee-portal/tasks", "/employee-portal/projects", "/employee-portal/time-adjustment-requests", "/employee-portal/leave-requests"]) {
    expect(calls, `unopened section fetched ${path}`).not.toContain(path);
  }
  await page.getByRole("tab", { name: "Requests", exact: true }).click();
  await expect.poll(() => calls.includes("/employee-portal/time-adjustment-requests")).toBe(true);
  await expect.poll(() => calls.includes("/employee-portal/leave-requests")).toBe(true);
  expect(calls).not.toContain("/employee-portal/projects");
  await watch.assertClean();
});

test("employee project choices are fetched on opening task creation and remain available", async ({ page }) => {
  const { calls, watch } = await openEmployee(page);
  expect(calls).not.toContain("/employee-portal/projects");
  await page.getByRole("button", { name: "Add task", exact: true }).first().click();
  await expect.poll(() => calls.includes("/employee-portal/projects")).toBe(true);
  await expect(page.getByRole("heading", { name: /Add task/i })).toBeVisible();
  await watch.assertClean();
});

test("personal 24-hour ribbon shows shift, paid break and the exact night ticket while preserving gaps", async ({ page }, info) => {
  await page.route("**/employee-portal/work-profile",async route=>{
    const response=await route.fetch(),body=await response.json();
    Object.assign(body.data,{late_grace_minutes:15,break_rules:[{name:"Main break",minutes:30,paid:true},{name:"Short break",minutes:15,paid:true}]});
    await route.fulfill({response,json:body});
  });
  await page.route("**/employee-portal/summary", async route => {
    const response=await route.fetch(), body=await response.json();
    const timeline=body.data.today_timeline, start=Date.parse(timeline.day_started_at);
    const at=(minutes:number)=>new Date(start+minutes*60_000).toISOString();
    const span=(from:number,to:number,type:string,more={})=>({type,started_at:at(from),ended_at:at(to),duration_seconds:(to-from)*60,session_id:null,is_current:false,...more});
    timeline.intervals=[span(540,720,"worked"),span(720,750,"break",{paid_rest:true,break_paid:true}),span(750,780,"worked"),span(780,795,"break",{paid_rest:true,break_paid:true}),span(795,840,"idle"),span(840,900,"locked"),span(900,1020,"worked"),span(1333,1363,"worked",{work_category:"extra"})];
    Object.assign(timeline,{worked_seconds:21600,idle_seconds:2700,locked_seconds:3600});
    Object.assign(body.data,{server_now:at(1380),features:{day_ribbon:true}});
    Object.assign(body.data.today,{active_seconds:21600,tracked_active_seconds:21600,idle_seconds:2700,tracked_seconds:24300,paid_rest_seconds:2700,paid_break_seconds:2700});
    Object.assign(body.data.daily_attendance,{scheduled_start_at:at(540),scheduled_end_at:at(1020),recorded_overtime_seconds:1800,normal_worked_seconds:19800,paid_break_seconds:2700,total_payable_seconds:22500});
    await route.fulfill({response,json:body});
  });
  const {watch}=await openEmployee(page);
  const ribbon=page.getByRole("region",{name:"24-hour activity timeline"});
  await expect(ribbon).toBeVisible();
  await expect(ribbon).toContainText("Paid break allowance 45m · Late grace 15m");
  await expect(ribbon.getByRole("button",{name:/Recorded overtime · 22:13:00–22:43:00/})).toBeVisible();
  await expect(ribbon.getByRole("button",{name:/Paid break · 12:00:00–12:30:00/})).toBeVisible();
  const scrubber=ribbon.getByRole("slider"); await scrubber.focus();await scrubber.press("Home");
  await expect(scrubber).toHaveAttribute("aria-valuetext",/00:00:00 · No recorded activity/);
  await page.screenshot({path:info.outputPath("ribbon-desktop.png")});
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("ribbon-mobile.png")});
  await watch.assertClean();
});

test("personal ribbon stays hidden when its privacy rollout switch is off",async({page})=>{
  await page.route("**/employee-portal/summary",async route=>{
    const response=await route.fetch(),body=await response.json();body.data.features={day_ribbon:false};await route.fulfill({response,json:body});
  });
  const {watch}=await openEmployee(page);
  await expect(page.getByRole("region",{name:"24-hour activity timeline"})).toHaveCount(0);
  await watch.assertClean();
});

test("opening another employee handoff hides the previous workspace until identity is settled",async({page})=>{
  const original=await employeeLogin("late"),next=await employeeLogin("day");
  const person=await request("GET","/employee-auth/me",{token:next});
  await page.addInitScript(value=>sessionStorage.setItem("khaliduo.employee.auth",value),original);
  let release=()=>{};
  let exchanges=0;
  const gate=new Promise<void>(resolve=>{release=resolve});
  await page.route("**/employee-auth/device-handoff",async route=>{
    exchanges++;
    await gate;
    await route.fulfill({json:{success:true,data:{access_token:next,employee:person}}});
  });
  try{
    await page.goto("/employee?handoff=isolated-test-handoff");
    await expect(page.getByRole("heading",{name:"Opening your Khaliduo dashboard...",exact:true})).toBeVisible({timeout:5000});
    await expect(page.getByRole("tablist",{name:"Dashboard sections"})).toHaveCount(0);
  }finally{release();}
  await expect(page.getByRole("heading",{name:/Good (morning|afternoon|evening),/})).toContainText(person.name.split(" ")[0]);
  await expect(page).not.toHaveURL(/handoff=/);
  expect(exchanges,"one desktop link must perform one identity exchange").toBe(1);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`attendance remains usable after desktop handoff with ${reducedMotion} motion`, async ({page}) => {
    await page.emulateMedia({reducedMotion});
    const original=await employeeLogin("late"),next=await employeeLogin("day");
    const person=await request("GET","/employee-auth/me",{token:next});
    await page.addInitScript(value=>sessionStorage.setItem("khaliduo.employee.auth",value),original);
    let exchanges=0;
    await page.route("**/employee-auth/device-handoff",async route=>{
      exchanges++;
      await route.fulfill({json:{success:true,data:{access_token:next,employee:person}}});
    });
    await page.route("**/employee-portal/summary",async route=>{
      const response=await route.fetch(),body=await response.json();
      Object.assign(body.data.today,{tracked_active_seconds:5400,active_seconds:5700,manual_approved_seconds:300,paid_rest_seconds:900,paid_break_seconds:900,points:1.5,screenshot_count:13});
      await route.fulfill({response,json:body});
    });
    const watch=watchPage(page);
    await page.goto("/employee?handoff=isolated-attendance-handoff");
    await expect(page.getByRole("heading",{name:"Everything else, at a glance",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"Attendance",exact:true}).click();
    const panel=page.getByRole("tabpanel",{name:"Attendance",exact:true});
    await expect(panel.getByRole("heading",{name:"Day details",exact:true})).toBeVisible();
    const today=panel.getByRole("article").filter({has:page.getByText("Today",{exact:true})});
    // 90 minutes tracked + 5 approved + 15 paid rest = 110 counted minutes.
    await expect(today).toContainText("1h 50m");
    const visibleNumbers=today.locator('.motion-number > span[aria-hidden="true"]:not(.motion-number-reserve)');
    await expect(visibleNumbers).toHaveText(["1h 50m","1.5","13"]);
    await expect(visibleNumbers.first()).toBeVisible();
    await today.getByRole("button",{name:"Breakdown",exact:true}).click();
    await expect(page.getByRole("dialog",{name:"Today",exact:true})).toBeVisible();
    await expect(page.getByRole("dialog",{name:"Today",exact:true})).toContainText("1h 50m");
    expect(exchanges).toBe(1);
    await watch.assertClean();
  });
}

test("a failed employee handoff shows sign-in without restoring the previous identity",async({page})=>{
  const original=await employeeLogin("late");
  await page.addInitScript(value=>sessionStorage.setItem("khaliduo.employee.auth",value),original);
  let exchanges=0;
  await page.route("**/employee-auth/device-handoff",async route=>{
    exchanges++;
    await route.fulfill({status:401,json:{success:false,error:{code:"INVALID_EMPLOYEE_HANDOFF",message:"The dashboard link is invalid or expired."}}});
  });
  await page.goto("/employee?handoff=expired-isolated-handoff");
  await expect(page.getByRole("button",{name:"Sign in",exact:true})).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("The dashboard link is invalid or expired.");
  await expect(page.getByRole("tablist",{name:"Dashboard sections",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>sessionStorage.getItem("khaliduo.employee.auth"))).toBeNull();
  expect(exchanges).toBe(1);
});
