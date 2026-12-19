# 内容站 / 公开文档、书签与媒体合集（category: 内容站）

通过发布**公开文档/Wiki、社会化书签、收藏合集、幻灯片/PDF、公开看板或图片/音频/视频媒体条目**留链的站点（如 Notion 公开页、GitBook、Pearltrees、Diigo、Wakelet、SlideShare、Issuu、Pinterest、Padlet、Trello 公开板）。

> **分类铁律**：
> - 纯文章评论留链 → 归 **`评论`**；
> - 独立博客发文/投稿 → 归 **`博客`**；
> - 纯个人资料名片/Bio 主页 → 归 **`个人主页`**。

## 流程
1. 需要注册或登录 → 先走 [登录决策树](../google-session.md)，用 `backlink_browser` `snapshot`（`format: "interactive"`）检查登录入口，再选择 Google 或一次性邮箱验证。
2. 创建一条公开内容条目（书签/收藏夹/公开文档/展示卡片），填写相关标题、清晰说明（优先用批次 `website` 资料包）并附上 `targetUrl`。
3. 设为公开可见（Public），打开公开展示 URL 调用 `backlink_browser` `inspectLinks` 核验可点链接与 `linkType`：
   - 公开页确认可点链接 → 回写 `live` + `category: "内容站"` + `classificationConfidence: "high"` + `linkType`；
   - 提示审核中 → 回写 `submitted` + `category: "内容站"` + `classificationConfidence: "high"`。

## 边界
- 公开分享需付费升级 → `skipped` + `paymentType: "paid"`。
- 平台明禁外链 → `skipped`。
