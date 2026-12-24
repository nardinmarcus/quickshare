# QuickShare verification map

The maintained source for verifying user-facing behavior. Read this index, then use the matching feature file as the recipe.

## Baseline preconditions

- Start a run with `qs.sh launch` and require `OK` from `qs.sh doctor <RUN>`.
- Data is empty, homepage access is locked, the UI is in Chinese.
- Only drive an instance started by `qs.sh`.

## Driving conventions

- `qs.sh feature <RUN> <name>` runs all `js` blocks of a file in order as one script. Later blocks use variables from earlier ones.
- Recipes create their own shares and do not depend on each other, so they may share a run one after another. Do not run two at once in the same run: they use the same tab.
- When a step fails, find out why. Fix the recipe only if the app's behavior was changed on purpose.

## Proof and skip reporting

- Report the run ID, the feature, the entry point used and the evidence path.
- A recipe covers the entry points it drives. Report the others listed in the file as not verified.
- Report an unreachable path with the attempted command and the unmet precondition.

## Feature entry contract

Each file has an H1, one paragraph on the visible behavior, and four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with qs.sh`, `Gotchas`. Driving steps are labeled bullets with the user action, the expected result and one `js` block. The last block ends with `console.log("FEATURE PASSED")`.

## Features

- [Create a share](./create-share.md): sign-in, type detection, preview, settings, publish, upload.
- [View a protected share](./protected-share.md): password page, unlock, revocation, 404.
- [Manage shares](./manage-shares.md): dashboard sign-in, search, favorite, offline, clone, delete.
- [Edit content and restore revisions](./edit-history.md): edit, source, compare, restore, purge.
- [API keys and the Share API](./api-keys.md): keys, scopes, grants, idempotent create, rotation.

## Not mapped yet

- Homepage access switch and statistics (`/admin/stats`), audit log (`/admin/audit`), JSON export (`/admin/pages/export`).
- Batch delete, type/status/date filters, sorting and pagination in the share list.
- Editing expiry and password, and the content conflict view, on the detail page.
- Appearance and language preferences in the footer; Markdown theme rendering.
- API content update, revision restore, unpublish and republish with a granted key.
