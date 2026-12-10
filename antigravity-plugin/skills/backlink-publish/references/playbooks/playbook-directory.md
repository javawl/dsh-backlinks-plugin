# 目录站 / 导航站（category: 导航站）

最常见的类型：把自己网站提交到 AI 导航/网站目录。

## 流程
1. 入口：`submitUrl`（没有就找页面里的 Submit/Add site/提交链接）。
2. 勘察表单：字段通常是 网站名/URL/一句话描述/长描述/分类/Logo/邮箱。
3. 描述分层：优先使用批次详情 `website` 中的资料包，按字段长度选短（<80 字符）/中（<160）/长（<400）三档里最合适的一档；内容围绕网站真实功能写，不堆关键词。
4. 分类：选最贴近的真实分类，宁缺勿错。
5. 邮箱：用 `backlinks` `mailbox_create`（`localPart` + `domain: "screwdom.org"`）生成一次性邮箱；若需邮箱验证链接，`mail_wait` 后点击或访问 `link`。
6. 提交前 `snapshot` 复查 URL/分类无误 → 提交 → 记录服务器回执文本。

## 常见坑
- 要求互挂徽标（"需要反链"）：回填徽标 HTML 的所有 `<a>` 标签必须强制覆盖为纯 `rel="nofollow"`。按当前「反链认证」模式在**提交前**处理：
  - `只认证不添加`（默认）：若需过对方服务端抓取校验，先 `badge_add` 临时上线 → `curl` 我方 `/footer/refresh` 并 grep 确认生效 → 去对方站 Verify/提交 → **提交动作一结束立即调用 `badge_remove` + `curl` `/footer/refresh` 撤下**（若仍不过验，撤下后回写 `skipped` 注明“只认证不添加模式下对方强制校验线上反链未通过”并打 `要徽章`）；
  - `认证并添加反链`：`badge_add` 入库 → `curl` `/footer/refresh` 并 grep 确认上线 → 去对方站点 Verify/提交并保留反链。
- 要求 meta 标签验证：无法在对方站验证我方标签 → `manual_required`，说明需要在自己网站加什么标签。
- 收费目录（`$` 提示/Stripe 唯一入口）→ `skipped`（并打 `付费` 标签）。
