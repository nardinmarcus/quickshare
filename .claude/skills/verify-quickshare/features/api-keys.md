# API keys and the Share API

The owner creates an API key, chooses its scopes and which shares it may touch, and a script uses that key to create and read shares over HTTP.

## Sub-features

- `key-create` shows the new secret once.
- `api-create` publishes a share with the key.
- `api-idempotent` replays a repeated create instead of duplicating it.
- `key-grant` allows a key to read one share only when scope and grant are both present.
- `key-rotate` replaces the secret and disables the old one.
- `key-delete` disables the key.

## How to get to it (user POV)

- Choose `API` in the admin navigation (`/admin/apis`) to manage keys.
- Send HTTP requests to `/api/v1/*` with an `X-API-Key` header.

## Driving it with qs.sh

Preconditions: a healthy run (`qs.sh doctor RUN`). Run all steps with `qs.sh feature RUN api-keys`.

- **Create a key.** Enter a name and submit. The secret appears once.

  ```js
  const api = async (key, path, options = {}) => {
    const response = await fetch(BASE + path, {
      ...options,
      headers: { "X-API-Key": key, "Content-Type": "application/json", ...options.headers },
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const NAME = "verify " + Date.now();
  await signInAdmin();
  await page.goto(BASE + "/admin/apis");
  await page.fill("#api-key-name", NAME);
  await page.click("#api-key-form button[type=submit]");
  await page.waitForSelector("#new-api-key-panel", { state: "visible" });
  const secret = await text("#new-api-key-value");
  const keyId = await page.evaluate((name) => [...document.querySelectorAll("#api-keys-body tr[data-api-key-id]")]
    .find((r) => r.querySelector("[data-key-name]").textContent === name).dataset.apiKeyId, NAME);
  const row = `#api-keys-body tr[data-api-key-id="${keyId}"]`;
  ok("the secret works", (await api(secret, "/api/v1/me")).body.credential.keyId === keyId);
  ok("a wrong key is 401", (await api("nope", "/api/v1/me")).status === 401);
  ```

- **Create a share over HTTP, twice.** Send the same `Idempotency-Key` both times. One share exists and its link opens.

  ```js
  const request = {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ htmlContent: "<h1>From the API</h1>", title: "API proof" }),
  };
  const first = await api(secret, "/api/v1/share", request);
  const second = await api(secret, "/api/v1/share", request);
  ok("API create succeeds", first.status === 200 && first.body.success);
  ok("repeat replays the same share", second.body.replayed === true && second.body.urlId === first.body.urlId);
  await page.goto(first.body.url);
  ok("API share renders", (await page.snapshot()).includes("From the API"));
  await shot("api-1-public");
  ```

- **Grant read access.** Tick the read scope, then grant the share. Reading works only after both.

  ```js
  const content = `/api/v1/shares/${first.body.urlId}/content`;
  await page.goto(BASE + "/admin/apis");
  ok("read without scope is 403", (await api(secret, content)).status === 403);
  await page.click(`${row} [data-scope="share:read"]`);
  await until((s) => document.querySelector(s).textContent === "已保存", `${row} .api-scope-status`);
  ok("scope without grant is 404", (await api(secret, content)).status === 404);
  const panel = `.api-grant-panel[data-api-key-id="${keyId}"]`;
  await page.selectOption(`${panel} [data-grant-share]`, first.body.urlId);
  await page.selectOption(`${panel} [data-grant-permission]`, "read");
  await page.click(`${panel} [data-grant-form] button[type=submit]`);
  await page.waitForSelector(`${panel} .api-grant-revoke-btn`);
  ok("scope plus grant reads the content", (await api(secret, content)).status === 200);
  await shot("api-2-granted");
  ```

- **Rotate.** Choose the rotate button and confirm. The old secret stops working and the new one works.

  ```js
  await page.click(`${row} .api-key-rotate-btn`);
  await page.waitForSelector("#rotate-key-dialog-confirm button", { state: "visible" });
  await page.click("#rotate-key-dialog-confirm button");
  await page.waitForSelector("#new-api-key-panel", { state: "visible" });
  const rotated = await text("#new-api-key-value");
  ok("old secret is 401", (await api(secret, "/api/v1/me")).status === 401);
  ok("new secret keeps the grant", (await api(rotated, content)).status === 200);
  ```

- **Delete.** Choose the delete button and confirm. The key stops working and its share stays online.

  ```js
  await page.click(`${row} .api-key-delete-btn`);
  await page.waitForSelector("#delete-key-dialog-confirm button", { state: "visible" });
  await page.click("#delete-key-dialog-confirm button");
  await page.waitForSelector(row, { state: "hidden" });
  ok("deleted key is 401", (await api(rotated, "/api/v1/me")).status === 401);
  ok("its share stays public", (await page.fetch(first.body.url)).status === 200);
  await shot("api-3-deleted");
  console.log("FEATURE PASSED");
  ```

## Gotchas

- A missing grant answers 404, not 403, so that a key cannot probe which shares exist.
- Scope checkboxes save themselves after a short delay; wait for `已保存` in the row.
- The share dropdown is rendered with the page. Reload `/admin/apis` to grant a share created since.
- The legacy `SHARE_API_KEY` is not set in verification runs, so only managed keys work.
