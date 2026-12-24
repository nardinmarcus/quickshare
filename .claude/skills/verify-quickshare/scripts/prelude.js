// Prepended to every script by qs.sh, after RUN, BASE, EVIDENCE and SPACE.
const fs = await import("node:fs/promises");
const known = (await listTaskSpaces()).some((s) => s.name === SPACE);
const task = known ? await useTaskSpace(SPACE) : await createTaskSpace(SPACE);
const page = task.page("p1");

// Every page loads the production Umami script. The favicon is same-origin and
// script-free, so analytics is switched off before the first real page view.
if (!(await page.url()).startsWith(BASE)) {
  await page.goto(BASE + "/favicon.ico");
  await page.evaluate(() => {
    localStorage.setItem("umami.disabled", "1");
    // Otherwise the UI language follows the browser and text checks break.
    document.cookie = "lang=zh-CN; path=/";
  });
}

const ok = (name, value) => {
  if (!value) throw new Error("CHECK FAILED: " + name);
  console.log("ok   " + name);
};
const text = (selector) =>
  page.evaluate((s) => document.querySelector(s)?.textContent.trim() ?? null, selector);
const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 });
const shot = async (name, target = page) => {
  // Let fades finish; endless animations such as spinners are ignored.
  await target.evaluate(() => Promise.race([
    Promise.allSettled(document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]).then(() => true));
  await target.screenshot({ path: `${EVIDENCE}/${name}.png` });
  await fs.writeFile(`${EVIDENCE}/${name}.txt`,
    `${await target.url()}\n${await target.snapshot({ scope: "full_page" })}\n`);
};
// Sign in through the real form; a no-op when this run's session is still valid.
const signIn = async (path, password, landing) => {
  await page.goto(BASE + path);
  if (!(await page.url()).includes("/login")) return;
  await page.fill("#password-input", password);
  await page.click(".submit-btn");
  await page.waitForURL(BASE + landing);
  // The URL changes before the page's scripts attach their handlers.
  await page.waitForLoadState("load");
};
const signInHome = () => signIn("/login", "admin123", "/");
const signInAdmin = () => signIn("/admin/login", "dashboard123", "/admin/stats");
// Publish through the homepage and return { url, id, password }.
const publish = async (content, { title, password } = {}) => {
  await signInHome();
  await page.fill("#html-input", content);
  if (title || password) {
    await page.click("#publish-settings-toggle");
    if (title) await page.fill("#share-title", title);
    if (password) {
      await page.click("label[for=password-toggle]");
      await page.click("#use-custom-password-btn");
      await page.fill("#custom-password-input", password);
    }
  }
  await page.click("#generate-button");
  await page.waitForSelector("#result-section", { state: "visible" });
  const url = await page.evaluate(() => document.querySelector("#result-url").href);
  return { url, id: url.split("/").pop(), password: await text("#generated-password") };
};
