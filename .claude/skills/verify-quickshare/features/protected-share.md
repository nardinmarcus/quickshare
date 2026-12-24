# View a protected share

A visitor with a protected link sees a neutral password page, unlocks the content with the password, and loses access when the owner revokes it. Missing shares show a 404 page.

## Sub-features

- `view-gate` hides the title and content before unlocking.
- `view-wrong` rejects a wrong password and stays on the page.
- `view-unlock` shows the content and keeps it unlocked on reload.
- `view-revoke` forces unlocked visitors to enter the password again.
- `view-missing` shows the same 404 page for unknown links.

## How to get to it (user POV)

- Open a `/view/<id>` link that was published with `密码保护`.
- Open a protected share from the admin list or detail page.

## Driving it with qs.sh

Preconditions: a healthy run (`qs.sh doctor RUN`). Run all steps with `qs.sh feature RUN protected-share`.

- **Publish with a password.** Choose `密码保护` and a custom password. The receipt shows the password.

  ```js
  const share = await publish("# Secret body text\n\n- hidden", { title: "Secret title", password: "abcd12" });
  ok("receipt shows the password", share.password === "abcd12");
  ```

- **Open the link.** The gate appears without the title or content.

  ```js
  await page.goto(share.url);
  ok("password form is shown", await page.evaluate(() => Boolean(document.querySelector("#passwordForm"))));
  const gate = await page.fetch(share.url);
  ok("gate leaks neither title nor body", !/Secret (title|body)/.test(gate.body));
  await shot("protected-1-gate");
  ```

- **Enter a wrong password.** An error appears and the gate stays.

  ```js
  await page.fill("#page-password", "wrong1");
  await page.click("#password-submit");
  await until(() => document.querySelector("#password-error").textContent === "密码错误，请重试");
  ok("wrong password is rejected", true);
  await shot("protected-2-wrong");
  ```

- **Unlock.** Enter the right password. The content appears and survives a reload.

  ```js
  await page.fill("#page-password", "abcd12");
  await page.click("#password-submit");
  await page.waitForSelector("iframe");
  ok("content is visible", (await page.snapshot()).includes("Secret body text"));
  await page.reload();
  ok("still unlocked after reload", (await page.snapshot()).includes("Secret body text"));
  await shot("protected-3-unlocked");
  ```

- **Revoke.** On the admin detail page choose `撤销已解锁访问`. The same browser is sent back to the gate.

  ```js
  await signInAdmin();
  await page.goto(`${BASE}/admin/pages/${share.id}`);
  await page.click("#revoke-access-btn");
  await until(() => document.querySelector(".toast")?.textContent.includes("已撤销所有已解锁访问"));
  await page.goto(share.url);
  ok("gate is back after revocation", await page.evaluate(() => Boolean(document.querySelector("#passwordForm"))));
  await shot("protected-4-revoked");
  ```

- **Unknown link.** A 404 page appears.

  ```js
  ok("unknown share is 404", (await page.fetch(BASE + "/view/doesnotexist")).status === 404);
  console.log("FEATURE PASSED");
  ```

## Gotchas

- Shared content sits in a sandboxed `srcdoc` iframe. Read it with `page.snapshot()`; `page.evaluate()` only sees the outer page.
- The unlock cookie lasts 24 hours. To see the gate again, revoke access instead of clearing browser storage.
- Expired shares return 410 and unpublished ones 404; expiry must lie in the future, so the 410 page is not reachable quickly through the UI.
