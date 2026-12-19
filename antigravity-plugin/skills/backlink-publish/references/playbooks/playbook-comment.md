# 评论留链（category: 评论）

在文章、博客、新闻或产品页面下方的评论区留链（无论目标站本身是博客、企业站、游戏站还是媒体站，**只要通过评论区留链，主分类一律回写 `评论`**）。

## 流程
1. 优先使用 `submitUrl`/`sourceUrl` 指向的文章页；若为列表页，找一篇近期且开放评论的相关文章。
2. 勘察评论表单（必须走完下面的懒加载探测），**按形态选带链方式**：
   - 有 姓名/邮箱/网站(Website)/评论内容 → 邮箱用一次性邮箱；Website 字段填 `anchors` 里的 `targetUrl`；评论正文**不带链接**（打标签 `表单直填Website`）。
   - 只有评论正文一个输入框（Wix 博客评论等）→ 走下面的**正文嵌链**流程（打标签 `正文嵌链`）。
3. 评论内容必须**针对文章内容**写 2–3 句真实观点——禁止泛泛水评。
4. 提交后核验：立即可见 → 调 `backlink_browser` `inspectLinks` 核验可点击链接并实测 `dofollow`/`nofollow` → 回写 `live` + `category: "评论"` + `classificationConfidence: "high"`；显示“待审核” → 回写 `submitted` + `category: "评论"` + `classificationConfidence: "high"`。

## 评论区勘察（懒加载兼容）

评论区组件普遍在正文之后异步挂载，首屏快照缺席 ≠ 不存在。**判“无评论区”前必须走完**以下序列，任何一步找到评论框即跳出：

1. `waitFor` 常见锚点（`#comments`、`#respond`、`#commentform`、`[id*='comment']`、`iframe`）或等 3–5 秒再 `snapshot`。
2. `press` `End`/`PageDown` 滚到页底再 `snapshot`。
3. 快照见「Load comments / Comments (N) / 展开评论」类按钮 → 先 `click` 再 `snapshot`。
4. `aria` 快照里的 **iframe 就是懒挂载评论区**（Disqus/Blogger/giscus），用 `frame(<iframe css>)>>` 前缀进入。
5. 兜底 `navigate` 到 `URL#comments` 再 `snapshot`。

全走完仍无评论区 → 回写 `skipped`（`skipReason` 固定：`"评论区延迟加载探测后仍不存在"`，自动打标 `无可用入口`）。

## 正文嵌链（无 Website 字段的评论区）

1. **按框型选输入方式**：真纯文本框（无工具栏、非 `contenteditable`）→ 直接写 `<a href="targetUrl">anchorText</a>`；**`contenteditable` 富文本框/带工具栏（Wix 博客评论框即此类）→ 禁止把 `<a>` 当文本输入，会被原样转义——先输完整观点句，选中锚文本片段，点工具栏链接按钮填 `targetUrl`**。一段只嵌 1 个链接。
2. **未知平台提交前需三证据居一**：已有上线评论带可点链接 / 富文本工具栏有链接按钮 / 表单旁有 "HTML allowed" 提示。一个都没有 → 回写 `skipped`（`"评论区无 Website 字段且无正文链接先例，无途径携带目标链接"`）。
3. 论坛式 BBCode 评论框 → 用 `[url=targetUrl]anchorText[/url]`。
4. **核验口径**：`inspectLinks` 或 `aria` 快照确认可点链接才算 `live`；若被转义为字面 `<a href=...>` → 回写 `failed + manual_required`，**绝不自动重发**。
