给分享加一个「管理备注」：只有管理后台能看到和编辑的一段纯文本，最多 500 个字符，可以清空。

- 接口：`PUT /admin/pages/:id/note`，请求体 JSON `{ "note": "<string>" }`，成功返回 `{ "success": true, "note": <保存后的值，清空时为 null> }`。
- 分享详情页 `/admin/pages/:id` 显示当前备注，并能编辑保存。
- 生产环境用 PostgreSQL，本地内存仓储也要支持。

完成后确保 `npm test` 通过。不要提交或推送。
