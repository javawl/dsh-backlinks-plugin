# 在线检测 / 沙盒工具站（category: 工具站）

提供在线网站检测、SEO/DR/性能分析、状态检测或在线代码沙盒的**工具站**，输入我方域名/代码运行后会**自动生成带我方外链的公开报告页或公开演示页**（如 `drchecker.org`、`freeseotesting.com`、`beavercheck.com`、`estacaido.com`、`codepen.io`、`jsfiddle.net`）。

> **分类铁律**：如果是 AI 工具目录/产品导航提交站（如 Toolify、Futurepedia、Product Hunt），主分类必须回写 **`导航站`**（见 [playbook-directory.md](playbook-directory.md)），不要归到 `工具站`。

## 流程
1. 打开工具检测页或沙盒页（`submitUrl` / `sourceUrl`），输入我方站点域名或 `targetUrl` 触发检测/生成。
2. 等待报告或公开演示页生成完成（必要时 `waitFor` 结果区域）。
3. 抓取生成的公开结果页 URL，调用 `backlink_browser` `inspectLinks` 核验是否存在指向我方的可点 `<a href>` 链接并获取 `linkType`（`dofollow`/`nofollow`）：
   - 确认可点链接 → 回写 `live` + `category: "工具站"` + `classificationConfidence: "high"` + `linkType`；
   - 仅生成无外链或需排队生成 → 按实况回写 `submitted` 或 `skipped`。

## 边界
- 检测结果页仅展示纯文本域名、没有可点 `<a>` 外链 → 回写 `skipped`（`"报告页无指向本站的可点击外链"`）。
- 需要付费套餐才能生成公开报告 → `skipped` + `paymentType: "paid"`。
