# Edit content and restore revisions

The owner edits a share's content, which adds a revision, then compares, restores or permanently clears older revisions.

## Sub-features

- `edit-save` saves new content under the same link as a new revision.
- `history-source` shows the source of one revision.
- `history-compare` shows a line diff between two revisions.
- `history-restore` writes an old revision forward as the new current one.
- `history-purge` clears an old revision after typing its number.

## How to get to it (user POV)

- Open `/admin/pages/<id>` from the admin list, then choose `编辑` or scroll to `历史版本`.
- Use the versioned API with a granted key; see [API keys](./api-keys.md).

## Driving it with qs.sh

Preconditions: a healthy run (`qs.sh doctor RUN`). Run all steps with `qs.sh feature RUN edit-history`.

- **Create and edit.** Choose `编辑`, change the body, choose `保存内容`. Revision 2 becomes current and the public link shows it.

  ```js
  const share = await publish("# History v1\n\n- original line", { title: "History proof" });
  const revision = () => text("#content-revision-display span");
  const publicText = async () => (await page.fetch(share.url)).body;
  const act = async (number, label) => {
    const index = await page.evaluate(([n, l]) => {
      const item = [...document.querySelectorAll(".admin-history-item")]
        .find((e) => e.querySelector("strong").textContent === "Revision " + n);
      const button = [...(item?.querySelectorAll("button") ?? [])].find((b) => b.textContent === l);
      return [...document.querySelectorAll("#history-list button")].indexOf(button);
    }, [number, label]);
    if (index < 0) throw new Error(`no ${label} on Revision ${number}`);
    await page.click(`#history-list button >> nth=${index}`);
  };
  await signInAdmin();
  await page.goto(`${BASE}/admin/pages/${share.id}`);
  ok("starts at Revision 1", (await revision()) === "Revision 1");
  await page.click("#edit-toggle-btn");
  await page.fill("#content-textarea", "# History v2\n\n- edited line");
  await page.click("#edit-save-content");
  await until(() => document.querySelector("#content-revision-display").textContent.includes("Revision 2"));
  const edited = await publicText();
  ok("public link serves the edit", edited.includes("edited line") && !edited.includes("original line"));
  await page.reload();
  await page.waitForSelector('[data-compare-toggle="2"]');
  await shot("history-1-edited");
  ```

- **View source.** Choose `源码` on Revision 1. The original text appears.

  ```js
  await act(1, "源码");
  await until(() => document.querySelector("#history-source-body").textContent.includes("original line"));
  ok("old source is readable", true);
  ```

- **Compare.** Add both revisions and choose `比较所选版本`. The diff shows both lines.

  ```js
  await page.click('[data-compare-toggle="1"]');
  await page.click('[data-compare-toggle="2"]');
  await page.click("#history-compare-run");
  await until(() => {
    const diff = document.querySelector("#history-compare-diff").textContent;
    return diff.includes("original line") && diff.includes("edited line");
  });
  ok("diff shows both versions", true);
  await shot("history-2-compare");
  ```

- **Restore.** Choose `恢复` on Revision 1 and confirm. Revision 3 is created with the original content.

  ```js
  await act(1, "恢复");
  await page.click("#history-restore-confirm");
  await until(() => document.querySelector("#history-status").textContent.includes("已恢复"));
  ok("restore creates Revision 3", (await revision()) === "Revision 3");
  ok("public link serves the restored text", (await publicText()).includes("original line"));
  await shot("history-3-restored");
  ```

- **Purge.** Choose `永久清除` on Revision 2, type `2` and confirm. Only a tombstone remains.

  ```js
  await act(2, "永久清除");
  ok("confirm is disabled until the number is typed", await page.evaluate(() => document.querySelector("#history-purge-confirm").disabled));
  await page.fill("#history-purge-confirm-input", "2");
  await page.click("#history-purge-confirm");
  await until(() => document.querySelector("#history-status").textContent.includes("已永久清除"));
  ok("purged source answers 410", (await page.fetch(`${BASE}/admin/pages/${share.id}/revisions/2`)).status === 410);
  await shot("history-4-purged");
  console.log("FEATURE PASSED");
  ```

## Gotchas

- Content and access settings are saved by separate buttons; `保存内容` does not save the expiry or password.
- The history list loads after the page. Wait for a `[data-compare-toggle]` button before acting on a row.
- Restoring a revision equal to the current content reports success without a new revision.
