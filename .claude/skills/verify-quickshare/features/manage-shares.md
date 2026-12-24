# Manage shares

The owner signs in to the dashboard, finds a share, marks it as a favorite, takes it offline and back online, clones it, and deletes it.

## Sub-features

- `manage-login` uses a password separate from the homepage one.
- `manage-search` filters by title, ID or description.
- `manage-favorite` toggles and filters favorites.
- `manage-publish` takes a share offline (public 404) and back.
- `manage-clone` copies a share under a new link.
- `manage-delete` removes a share after confirmation.

## How to get to it (user POV)

- Open `/admin`, sign in, then choose `分享` in the navigation (`/admin/pages`).
- Choose a share title for its detail page, or `更多操作` on its row for the same actions.
- Choose `选择` above the list for batch deletion.

## Driving it with qs.sh

Preconditions: a healthy run (`qs.sh doctor RUN`). Run all steps with `qs.sh feature RUN manage-shares`.

- **Sign in.** A wrong password is refused and the dashboard password works.

  ```js
  const TITLE = "Manage " + Date.now();
  const share = await publish("<h1>Managed body</h1>", { title: TITLE });
  await page.goto(BASE + "/admin/logout");
  await page.fill("#password-input", "admin123");
  await page.click(".submit-btn");
  await page.waitForSelector("#login-error");
  ok("homepage password does not open the dashboard", true);
  await signInAdmin();
  const row = `.share-row[data-page-id="${share.id}"]`;
  const listed = (query) => page.goto(BASE + "/admin/pages" + query)
    .then(() => page.evaluate((s) => Boolean(document.querySelector(s)), row));
  ```

- **Search.** Type the title and press Enter. Only matching shares remain.

  ```js
  await page.goto(BASE + "/admin/pages");
  await page.fill("#admin-search-input", TITLE);
  await page.press("#admin-search-input", "Enter");
  await page.waitForURL((url) => String(url).includes("search="));
  ok("search finds exactly one share", await page.evaluate(() => document.querySelectorAll(".share-row").length) === 1);
  await shot("manage-1-search");
  ok("search miss hides it", !(await listed("?search=zzz-no-match")));
  ```

- **Favorite.** Point at the row and choose the star. The favorites filter includes the share.

  ```js
  ok("not a favorite at first", !(await listed("?favorite=true")));
  await listed("");
  await page.hover(row);
  await page.click(`${row} [data-favorite-toggle]`);
  await page.waitForSelector(`${row} [data-favorite-toggle][aria-pressed="true"]`);
  ok("favorite is stored", await listed("?favorite=true"));
  ```

- **Take offline and republish.** On the detail page choose `下架`, then `重新发布`. The public link turns 404 and then 200.

  ```js
  const status = async () => (await page.fetch(share.url)).status;
  await page.goto(`${BASE}/admin/pages/${share.id}`);
  ok("public before", (await status()) === 200);
  await page.click("#publish-toggle-btn");
  await until(() => document.querySelector("#published-display").textContent.includes("已下架"));
  ok("offline link is 404", (await status()) === 404);
  await shot("manage-2-offline");
  await page.click("#publish-toggle-btn");
  await until(() => document.querySelector("#published-display").textContent.includes("已发布"));
  ok("republished link is 200", (await status()) === 200);
  ```

- **Clone.** Choose `克隆`. The copy opens under a different ID with the same content.

  ```js
  await page.click('form[action$="/clone"] button');
  await page.waitForURL((url) => /\/admin\/pages\/[^/?]+/.test(String(url)) && !String(url).includes(share.id));
  ok("clone has the same body", await page.evaluate(() => document.querySelector("#content-textarea").value.includes("Managed body")));
  await shot("manage-3-clone");
  ```

- **Delete.** Choose `更多操作`, `删除`, then confirm. The row and the public link are gone.

  ```js
  await listed("");
  await page.hover(row);
  await page.click(`${row} ui-menu-trigger button`);
  await page.waitForSelector(`.admin-delete-btn[data-page-id="${share.id}"]`, { state: "visible" });
  await page.click(`.admin-delete-btn[data-page-id="${share.id}"]`);
  await page.waitForSelector("#delete-modal-confirm button", { state: "visible" });
  ok("dialog names the share", await text("#delete-modal-target") === TITLE);
  await shot("manage-4-delete-dialog");
  await page.click("#delete-modal-confirm button");
  await page.waitForSelector(row, { state: "hidden" });
  ok("deleted from the list", !(await listed("")));
  ok("deleted link is 404", (await status()) === 404);
  await shot("manage-5-deleted");
  console.log("FEATURE PASSED");
  ```

## Gotchas

- Two logins exist: `/login` (`admin123`) and `/admin/login` (`dashboard123`). Being signed in to one does not open the other.
- Row actions such as the star are hidden until the pointer is over the row. Hover first.
- Toolbar and list are absent until the first share exists.
- Taking a share offline also ends every visitor's unlocked session.
