# Create a share

A visitor pastes HTML, Markdown, SVG or Mermaid (or uploads a file) on the homepage, optionally previews it and adjusts settings, then publishes and receives a link.

## Sub-features

- `create-gate` requires the homepage password while homepage access is locked.
- `create-detect` labels the content type and shows the theme picker for Markdown only.
- `create-preview` renders the draft in a sandboxed frame without publishing.
- `create-publish` returns a receipt with link, type, access and expiry.
- `create-settings` applies a title and an expiry date.
- `create-upload` loads a local file into the editor.
- `create-reset` starts a new draft from the receipt.

## How to get to it (user POV)

- Open `/`; when locked, sign in at `/login` first.
- Choose `新建` in the admin navigation, which leads to `/`.
- Paste into the editor, or choose `上传文件` below it.
- Send `POST /api/v1/share` with an API key; see [API keys](./api-keys.md).

## Driving it with qs.sh

Preconditions: a healthy run (`qs.sh doctor RUN`) with homepage access locked. Run all steps with `qs.sh feature RUN create-share`.

- **Sign in.** Enter the homepage password. The editor replaces the login form.

  ```js
  await page.goto(BASE + "/logout");
  await page.goto(BASE + "/");
  ok("locked homepage redirects to login", (await page.url()) === BASE + "/login");
  await signInHome();
  ok("editor is shown", await text("#publish-status") === "准备发布");
  ```

- **Paste Markdown.** The type label changes to Markdown and the theme picker appears.

  ```js
  await page.fill("#html-input", "# Create proof\n\n- first item\n\n**bold**");
  await until(() => document.querySelector("#code-type-text").textContent === "Markdown");
  ok("theme picker is visible", await page.evaluate(() => document.querySelector("#markdown-theme-selector").checkVisibility()));
  ```

- **Preview.** Choose `安全预览`. The draft renders and no receipt exists yet.

  ```js
  await page.click("#prepublish-preview-button");
  await page.waitForSelector("#publish-preview", { state: "visible" });
  ok("preview holds the draft", await page.evaluate(() => document.querySelector("#publish-preview-frame").srcdoc.includes("Create proof")));
  ok("nothing is published by a preview", await page.evaluate(() => !document.querySelector("#result-section").checkVisibility()));
  await shot("create-1-preview");
  ```

- **Set title and expiry, then publish.** The receipt shows the title, type, access and expiry.

  ```js
  await page.click("#publish-settings-toggle");
  await page.fill("#share-title", "Create proof title");
  await page.fill("#share-expires", "2099-12-31");
  await page.click("#generate-button");
  await page.waitForSelector("#result-section", { state: "visible" });
  const created = await page.evaluate(() => document.querySelector("#result-url").href);
  ok("receipt title", await text("#result-page-title") === "Create proof title");
  ok("receipt type", await text("#result-type") === "Markdown");
  ok("receipt access", await text("#result-access") === "持有链接可访问");
  ok("receipt expiry", (await text("#result-expiry")).includes("2099"));
  await shot("create-2-receipt");
  ```

- **Open the share.** Choose `打开分享页`. A new tab shows the rendered content.

  ```js
  const popup = page.waitForEvent("popup");
  await page.click("#open-share-button");
  const opened = await popup;
  await opened.waitForLoadState();
  ok("new tab is the created link", (await opened.url()) === created);
  ok("content is rendered", (await opened.snapshot()).includes("Create proof"));
  await shot("create-3-public", opened);
  await opened.close();
  ```

- **Continue, then upload a file.** Choose `继续创建` and upload an SVG. The editor is emptied, then holds the file and publishes as SVG.

  ```js
  await page.click("#continue-button");
  ok("draft is cleared", await page.evaluate(() => document.querySelector("#html-input").value === ""));
  await fs.writeFile(`${EVIDENCE}/upload.svg`, '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="30"/></svg>');
  await page.setInputFiles("#html-file", [`${EVIDENCE}/upload.svg`]);
  await until(() => document.querySelector("#html-input").value.includes("<circle"));
  await page.click("#generate-button");
  await page.waitForSelector("#result-section", { state: "visible" });
  ok("upload publishes as SVG", await text("#result-type") === "SVG");
  ```

- **Confirm storage.** Open the admin list. Both shares are stored.

  ```js
  await signInAdmin();
  await page.goto(BASE + "/admin/pages");
  const list = await page.evaluate(() => document.querySelector("#share-list").textContent);
  ok("admin list has the share", list.includes("Create proof title"));
  await shot("create-4-admin-list");
  console.log("FEATURE PASSED");
  ```

## Gotchas

- Publishing twice without editing the draft creates a second share: a confirmed publish retires its request ID.
- Short plain text without Markdown markers is detected as HTML.
- Mermaid diagrams and highlighted code blocks load libraries from public CDNs inside the share, so they need network access.
- The settings panel starts collapsed; its fields cannot be filled until `#publish-settings-toggle` is clicked.
