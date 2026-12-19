# 个人主页 / Profile Bio 留链（category: 个人主页）

注册账号后，在**个人资料页、创作者名片、Link-in-bio、代码仓库主页或社区 Profile 页**的 Website / Bio 字段留链（如 GitHub、Behance、Dribbble、Linktree、About.me、Gravatar、Patreon、Ko-fi、Carrd、各类社区 `/@user` `/profile/` `/u/` 页）。

## 流程
1. 注册或登录账号 → 按 [登录决策树](../google-session.md) 用 `backlink_browser` `snapshot`（`format: "interactive"`）识别 Google 登录或走一次性邮箱注册 + `mail_wait` 验证。
2. 进入 Profile / Account Settings / Edit Bio 页面：
   - 填写品牌名 / 用户名、自然简介（使用批次 `website.shortDescription`）；
   - 将 `anchors` 中的 `targetUrl` 填入 Website / Homepage / Links 字段（或在 Bio 中以链接组件添加）。
3. 保存后退出编辑态，访问**未登录也能打开的公开主页 URL**（非 `/settings` 或预览页）：
   - 调用 `backlink_browser` `inspectLinks` 核验可点链接与 `rel`（`dofollow`/`nofollow`）；
   - 公开页确认可点链接 → 回写 `live` + `category: "个人主页"` + `classificationConfidence: "high"` + `linkType`；
   - 资料页需人工审核公开 → 回写 `submitted` + `category: "个人主页"` + `classificationConfidence: "high"`。

## 边界
- 公开个人主页隐藏 Website 字段（仅登录本人可见）→ 不算 `live`，回写 `skipped`（说明资料页外链仅登录可见）。
- 要求付费开通外链模块 → `skipped` + `paymentType: "paid"`。
