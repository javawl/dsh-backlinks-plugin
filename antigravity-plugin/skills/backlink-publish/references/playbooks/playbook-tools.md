# 工具站 / AI 工具目录（category: 工具站）

Product Hunt 类、AI 工具导航。目录站的强化版。

## 流程
1. `submitUrl` 或 Submit tool 入口。
2. 表单常见：工具名/URL/一句话 pitch/功能标签/定价档(Free/Freemium/Paid)/Logo/截图/社交链接。
3. 定价档按批次 `website.pricingType` 如实选；pitch 一句话讲清“解决什么问题”。
4. 可能要求邮箱验证（`mail_wait`）或社交账号强制绑定（→ `manual_required`）。
5. 提交后：即时上架 → 核验 `live`；进入审核队列 → `submitted`。

## 常见坑
- "Claim your listing" 型：先查该站是否已收录目标网站（搜索站内）；已存在可点链接 → 回写 `skipped` 避免重复提交。
- 要求反向链接才收录：先 `badge_add` + `curl` 触发站点刷新并验证上线后，再提交回写 `submitted`。
