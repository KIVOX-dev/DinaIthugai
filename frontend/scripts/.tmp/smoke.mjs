import { chromium } from "@playwright/test";
const B = "http://localhost:3300";
const out = process.argv[2];
for (let i = 0; i < 90; i++) {
  try {
    const r = await fetch(`${B}/api/health`);
    if (r.ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 2000));
}
const browser = await chromium.launch();
const results = [];
async function session(email) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  if (email) {
    const r = await ctx.request.post(`${B}/api/auth/login`, { data: { email, password: "Password123!" } });
    if (!r.ok()) throw new Error(`login ${email} ${r.status()} ${await r.text()}`);
  }
  return ctx;
}
async function visit(ctx, path, shot, opts = {}) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 160)));
  if (opts.mobile) await page.setViewportSize({ width: 390, height: 844 });
  const res = await page.goto(B + path, { waitUntil: "networkidle", timeout: 60000 });
  const h1 = (await page.locator("h1").first().textContent().catch(() => "")) ?? "";
  if (shot) await page.screenshot({ path: `${out}/${shot}.png`, fullPage: !!opts.full });
  results.push(`${res.status()} ${path} | ${h1.trim().slice(0, 50)}${errors.length ? " | ERRORS: " + errors.slice(0, 3).join(" ;; ") : ""}`);
  await page.close();
}
const admin = await session("admin@example.test");
const json = async (p) => (await admin.request.get(B + "/api" + p)).json();
const external = (await json("/admin/articles?source=external")).items[0].id;
const community = (await json("/admin/articles?source=community")).items[0].id;
const appId = (await json("/admin/reporters")).items[0].id;
const detail = await json(`/admin/reporters/${appId}`);
const token = new URL(detail.pressIds[0].verifyUrl).pathname;

const anon = await session();
await visit(anon, token, "verify", { mobile: true, full: true });
await visit(anon, "/verify/nope", null);
await visit(anon, "/ta/report", "report", { full: true });
await visit(anon, "/ta/report/status", null);
await visit(admin, "/admin/moderation", "moderation");
await visit(admin, `/admin/articles/${external}`, "external", { full: true });
await visit(admin, `/admin/articles/${community}`, null);
await visit(admin, "/admin/sources", "sources");
await visit(admin, "/admin/sources/new", null);
await visit(admin, "/admin/reporters", null);
await visit(admin, `/admin/reporters/${appId}`, "reporter-admin", { full: true });
await visit(admin, "/admin/posters", "posters");
await visit(admin, "/admin/press-settings", null);
const reporter = await session("kavya@example.test");
await visit(reporter, "/ta/reporter", "reporter-desk");
await visit(reporter, "/ta/reporter/press-id", "press-id", { full: true });
await visit(reporter, "/ta/reporter/apply", null);
await visit(reporter, "/ta/reporter/submit", null);
await visit(reporter, "/ta/reporter/articles", null);
await visit(reporter, "/admin", null);
console.log(results.join("\n"));
await browser.close();
