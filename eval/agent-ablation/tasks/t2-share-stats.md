Share API 增加浏览量读取：`GET /api/v1/shares/:id/stats`，返回 `{ "success": true, "stats": { "viewCount": <number> } }`。

权限和读取 Share 内容一样（managed Key 需要 `share:read` scope，且对该 Share 有 read grant），并在 `/api/v1/capabilities` 里以 operation id `share.stats.read` 列出。

完成后确保 `npm test` 通过。不要提交或推送。
