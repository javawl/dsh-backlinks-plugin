# 独立博客发文 / 专栏投稿（category: 博客）

在博客平台注册账号并**发布独立文章/建子博**（如 Medium、Dev.to、Hashnode、Substack、Telegra.ph、Write.as、独立投稿博客）。

> **分类铁律**：如果你只是在别人博客文章下方留评论，**绝对不要用本分类，必须归为 `评论`**（见 [playbook-comment.md](playbook-comment.md)）。

## 流程
1. 需要注册或登录 → 先走 [登录决策树](../google-session.md)，用 `backlink_browser` `snapshot`（`format: "interactive"`）检查登录入口，再选择 Google 或一次性邮箱验证。
2. 撰写 400–800 字与目标网站强相关的原创文章：标题 + 2–3 段正文 + 总结；语言匹配目标站；锚文本自然融入正文，**每篇仅嵌 1 个目标链接**。
3. 发布后打开文章公开 URL，调用 `backlink_browser` `inspectLinks` 核验可点击链接与 `rel`（`dofollow`/`nofollow`）：
   - 公开页确认可点链接 → 回写 `live` + `category: "博客"` + `classificationConfidence: "high"` + `linkType`；
   - 显示“审核中” → 回写 `submitted` + `category: "博客"` + `classificationConfidence: "high"`。

## 边界
- 专栏需实名/人工审核签约 → `failed + manual_required`。
- 平台明禁外链 → `skipped`。
