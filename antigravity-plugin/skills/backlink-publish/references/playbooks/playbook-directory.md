# 导航站 / 产品与 AI 工具目录（category: 导航站）

通过提交网站/工具/产品表单进入目录或 Launch 列表的站点，包括 **AI 工具目录、SaaS 目录、Product Hunt / Uneed / Fazier 类 Launch 站、以及承载目录收录的外部表单（Google Form / Typeform）**。

## 流程
1. 入口：`submitUrl`（没有就找页面里的 Submit / Add tool / Add site / Launch 入口，并在 `item_result` 中回传 `discoveredSubmitUrl`）。
2. 勘察表单：字段通常是 网站名 / URL / 一句话 pitch / 长描述 / 分类 / 定价档（Free/Freemium/Paid） / Logo / 截图 / 邮箱。
3. 资料包优先：优先使用批次详情 `website` 中的提交资料包（`shortDescription`/`longDescription`/`logoUrl`/`screenshotUrl`/`keyFeatures`/`pricingType`），按字数裁剪，围绕真实功能写。
4. 邮箱：用 `backlinks` `mailbox_create`（`localPart` + `domain: "screwdom.org"`）生成一次性邮箱；需验证时调用 `mail_wait`。
5. 提交前 `snapshot` 复查 → 提交 → 记录回执：
   - 即时上架：打开公开详情页并调 `backlink_browser` `inspectLinks` 确认可点链接与 `linkType` → 回写 `live` + `category: "导航站"` + `classificationConfidence: "high"`；
   - 进入审核队列 → 回写 `submitted` + `category: "导航站"` + `classificationConfidence: "high"`。

## 常见坑
- **"Claim your listing" 查重**：先站内检索我方域名，已存在可点链接 → 回写 `skipped` 避免重复提交。
- **要求互挂徽标（Reciprocal Badge）**：回填徽标 HTML 的所有 `<a>` 标签强制纯 `rel="nofollow"`。按当前「反链认证」模式在提交前处理：
  - `只认证不添加`（默认）：需服务端实时校验时先 `badge_add` → `curl` 我方 `/footer/refresh` 并 grep 确认生效 → 对方站 Verify/提交 → **提交动作一结束立即 `badge_remove` + `curl` `/footer/refresh` 撤下**；若仍不过验，撤下后回写 `skipped` 并打 `要徽章`；
  - `认证并添加反链`：`badge_add` → 刷新确认 → Verify/提交并保留反链。
- 要求 meta 标签验证 → `failed + manual_required`。
- 收费目录（付费墙是唯一提交途径）→ `skipped` + `category: "导航站"` + `paymentType: "paid"` + `source_tags: ["付费"]`。
