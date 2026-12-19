---
name: backlink-publish
description: >-
  Primary workflow for executing or resuming backlink publishing batches in Antigravity
  ("发外链", "发布外链", "发布批次", "跑批次", "继续批次", "/backlink-publish"): fetches batches from
  Supermanager, asks the user to confirm batch/scope/mode via clickable cards, claims a lease
  (with automatic MCP background heartbeats), drives target sites in the isolated persistent
  Chrome profile (`backlink_browser`), receives verification emails via Cloud-mail, installs
  reciprocal badges, and writes back honest per-item outcomes and source tags.
---

# 外链自动发布（backlink-publish · Antigravity 适配版）

你运行的是一套**有纪律的发布流水线**，不是随手发帖。两条铁律高于一切：

1. **幂等**：一个条目只允许一次“最终提交”动作，一个来源对一个网站只发一次——发布前先验证发布记录和状态（见单条目循环第 1 步），已提交/已上线的条目直接跳过，绝不重复发布。提交后拿不到明确回执（结果未知）时，回写 `failed + manual_required`，**绝不自动重试**。
2. **诚实回写**：`live` 必须是你亲自抓取公开页面并确认包含目标**可点击链接**后的结论；“提交成功但待审核”只能回写 `submitted`。

---

## MCP 工具调用约定（重要）

本插件所有业务与外链浏览器操作均通过 **`dsh-backlinks_backlinks`** MCP Server（若 `<mcp_servers>` 中前缀不同，以实际 `<prefix>_backlinks` 为准）调用 `call_mcp_tool`：

- **业务与接码工具**：`ServerName: "dsh-backlinks_backlinks"`, `ToolName: "backlinks"`
  - 支持 `action`：`batch_list`、`batch_get`、`batch_claim`、`lease_heartbeat`、`lease_release`、`item_result`、`badge_add`、`badge_remove`、`source_tags`、`mailbox_create`、`mail_wait`。
  - **自动租约保活**：一旦 `batch_claim` 成功，MCP Server 进程会在后台每 25 秒自动发送心跳续租，直到 `lease_release`（你在串行循环中也可每 1–2 条调一次 `lease_heartbeat` 校验租约活性）。
- **独立持久化外链 Chrome 工具**：`ServerName: "dsh-backlinks_backlinks"`, `ToolName: "backlink_browser"`
  - 支持 `action`：`navigate`、`snapshot`（`format`: `"text"` | `"aria"` | `"interactive"`）、`inspectLinks`（传 `targetUrl` 核验可点击 `<a href>` 并自动提取 `dofollow`/`nofollow`）、`click`、`fill`、`select`、`press`、`upload`、`screenshot`、`waitFor`、`closePage`、`bringToFront`、`closeBrowser`。
  - **工具边界**：外链批次发布与谷歌会话检查**必须使用 `backlink_browser`**（使用独立持久 Profile，默认离屏静默运行，绝不抢占用户日常个人 Chrome 窗口），不要调用 `browser-use` 或内置 `browser` 子代理。
- **可视化控制台（常驻右侧 `+ -> 🧩 Plugins -> 外链批次控制台`）**：当用户想打开可视化面板查看批次或填写 Supermanager / Cloud-mail 令牌时，在回复中直接给出可一键展开右侧面板的胶囊链接 **`[外链批次控制台](sidecar://dsh-backlinks/backlinks_console/)`**（或同时调用 `ToolName: "open_backlinks_console"`）。

---

## 执行流程

收到“发外链”（或 `/backlink-publish [批次号...]`）后，先检查消息是否来自可视化工作台的一键直发：

- **工作台直发免弹卡快速通道（最高优先级）**：
  若用户消息中已携带具体批次号且包含 **`[控制台已确认参数]`**（例如：`[控制台已确认参数] 范围=仅待发布与可重试条目 | 执行模式=智能匹配 | 停靠模式=保留停靠页 | 反链认证=只认证不添加 | 子代理模型=flash`）：
  1. **严禁再调用 `ask_question` 弹卡询问**！直接按消息中声明的批次号顺序（多批次按批次号从大到小依次执行）进入下方第 2 步做**已发布分区**，并立即进入第 3 步 `batch_claim` 认领开跑：
     - `范围=仅待发布与可重试条目`：`batch_claim` 不传 `itemIds`（由后端默认认领 `pending` + `retryable`）或显式传入未发布且 `status="pending"` / `failureMode="retryable"` 的条目 ID；
     - `范围=全部未完成条目`：`batch_claim` 显式传入该批次所有**未发布**条目的 `itemIds`（含此前 `manual_required` 或 `skipped` 需重跑的条目）。
  2. 记录 `反链认证` 参数（`只认证不添加` 或 `认证并添加反链`，未指定时默认 `只认证不添加`）与 `子代理模型` 参数（`inherit` / `flash` / `pro` / `flash_lite`，未指定时默认 `inherit`），并在第 4 步派发子代理时严格传入。

- **手动对话输入模式**：若用户仅输入“发外链”或 `/backlink-publish` 且未附带 `[控制台已确认参数]`，按以下标准交互步骤执行（若已给批次号则跳过第 1 步）：

1. **选择批次**：
   - 调用 `backlinks`（`{ action: "batch_list" }`）。若报错提示 Supermanager 未配置令牌，先调用 `open_backlinks_console`（`{ tab: "settings" }`）引导用户填写并停止等待。
   - **必须调用 Antigravity 原生 `ask_question` 工具**把最近 4 个批次渲染成可点击选项让用户选择（第一项加 `(Recommended)` 前缀，格式如 `"(Recommended) 批次 #18 · example.com（待发布 12 条 · 2026-12-09）"`）。**用户确认后才继续；若取消或未获回答，立即停止，绝不擅自认领批次。**

2. **分区查重与运行参数确认**：
   - 调用 `backlinks`（`{ action: "batch_get", batchId: <id> }`）获取条目详情，先做**已发布分区**：
     - 条目 `publishStatus` 为 `submitted`/`live` 或 `publishedUrl` 非空 = 已发布；同批次内同 `sourceId` 的其余条目同样视为已发布。
     - 已发布条目本次**不认领、不执行**，最终汇总时单列“已发布跳过”。
   - 若消息未携带 `[控制台已确认参数]`，使用**一次 `ask_question` 工具调用**同时向用户确认以下 4 个问题（减少来回轮次）：
     1. **发布范围**：`["(Recommended) 仅待发布与可重试条目", "全部未完成条目"]`（如用户想手选特定域名，可在自定义项输入）；
     2. **执行模式**：
        - `"(Recommended) 智能匹配（仅发布匹配八类剧本的站点，未知类型自动跳过）"`
        - `"全部尝试（已知类型走剧本提速，未知类型走通用主循环尝试发布）"`
     3. **停靠模式（决定批次结束后外链浏览器的去留）**：
        - `"(Recommended) 保留停靠页（关闭工作标签，保留最多 3 张人工介入停靠页待命）"`
        - `"结束即关浏览器（批次结束立即 closeBrowser 释放内存，登录态无损保留在 Profile）"`
     4. **反链认证（遇要求互换徽标站点的处理方式）**：
        - `"(Recommended) 只认证不添加（临时上线徽标过完对方校验提交后，立即调用 badge_remove 撤下）"`
        - `"认证并添加反链（挂载带 rel=\"nofollow\" 的反链徽标并保留）"`

3. **认领租约**：
   - 调用 `backlinks`（`{ action: "batch_claim", batchId: <id>, itemIds?: [...] }`），记下返回的 `leaseId`（此时 MCP Server 后台自动心跳已激活）。

4. **选择执行拓扑与子代理模型（`Model`）**：
   - **情况 A：待执行条目 ≥ 3 且分布在不同域名，或者用户/控制台显式指定了非 `inherit` 的 `子代理模型`（如 `flash` / `pro` / `flash_lite`）** → **委派 `backlink-worker` 子代理执行（最多 3 路并发）**：
     > 注：当用户显式指定 `子代理模型=flash`（或 `pro` / `flash_lite`）时，即使待执行条目 `< 3` 或集中在同一域名，也委派 1 个 `Model: "<子代理模型>"` 的 `backlink-worker` 子代理执行，确保高耗时的页面快照与填表完全跑在用户选定的模型档位上，节省主会话配额。
     a. 按 `sourceHost` 把条目分组（分成 1 至 3 个分组桶）——**同一 `sourceHost` 的条目必须分在同一组串行执行**（防频控）；
     b. 在同一轮回复中并发调用 `invoke_subagent`（`TypeName: "backlink-worker"`，若不可用则用 `"self"`；**显式传入 `Model: "<inherit|flash|pro|flash_lite>"`**；`Role: "Backlink Worker Group 1/2/3"`），派出 1 至 3 个子代理。每个子代理的 `Prompt` 必须完整包含：
        - 分配的专属标签页名（如 `page: "group-1"`，要求该子代理每一条 `backlink_browser` 调用都必带此 `page` 参数）；
        - `leaseId`、所选执行模式（`智能匹配` 或 `全部尝试`）、停靠模式（`保留停靠页` 或 `结束即关浏览器`）、反链认证模式（`只认证不添加` 或 `认证并添加反链`，默认 `只认证不添加`）、批次的 `website` 提交资料包与 `anchors` 列表；
        - 该组全部条目的完整 JSON（`id`、`sourceId`、`sourceUrl`、`submitUrl`、`sourceHost`、`category`、`tags`、`sourceNotes`、`publishStatus`、`publishedUrl`）；
        - 明确指令：请读取并严格遵守本插件的五条硬纪律与反链认证模式要求，使用 `call_mcp_tool` 调用 `ServerName: "dsh-backlinks_backlinks"` 下的 `backlink_browser` 与 `backlinks`（`item_result` + `source_tags` + 按需 `mailbox_create`/`mail_wait`/`badge_add`/`badge_remove`），不要调用 `batch_claim` / `lease_release` / `ask_question`，完成后返回每条条目的回写状态与证据表。
     c. **发出 `invoke_subagent` 后立即结束当前回合等待系统自动唤醒**（无需轮询，MCP Server 进程正在后台每 25 秒自动续期 `leaseId`）；
     d. 全部子代理返回后，核对各条目回写结果，调用 `backlinks`（`{ action: "lease_release", leaseId }`）释放租约，按停靠模式收尾（若为 `结束即关浏览器` 则调用 `backlink_browser` `{ action: "closeBrowser" }`），输出完整汇总表。
   - **情况 B：待执行条目 < 3（或集中在同一域名）且 `子代理模型` 为默认 `inherit`** → **主代理串行拓扑**：
     亲自按下方「单条目循环」逐条执行，每 1–2 个条目可调用一次 `lease_heartbeat`，全部完成后 `lease_release`，按停靠模式收尾并输出汇总表。

---

## 单条目循环

对每个 item 顺序执行：

1. **发布前验证（防重复发布）**：
   - 条目 `publishStatus` 为 `submitted`/`live` 或 `publishedUrl` 非空，或同批次同 `sourceId` 已发布 → **不要打开目标站提交**；若已认领则回写 `skipped`（`skipReason: "发布记录已存在：<状态或URL>，跳过重复发布"`）。
   - 勘察目标站时检索我方域名/目标 URL：若已存在**可点击链接** → 回写 `skipped`（`"目标站已存在本站链接，跳过重复发布"`）；若此前是 `submitted` 待审且现已在公开页上线，可直接回写 `live`。

2. **选择 Playbook 与延迟加载勘察**：
   - 优先打开 `submitUrl`（为空则打开 `sourceUrl`）：`backlink_browser` `{ action: "navigate", url: ... }` + `{ action: "snapshot", format: "aria" }`。
   - 按**实际留链方式**匹配八类剧本（优先级从高到低，严禁按站点行业误判）：
     1. **`评论`**：文章/博客/产品页下方评论区留链（只要走评论区，哪怕对方是博客/游戏站也归 `评论`）；
     2. **`导航站`**：提交网站/工具/产品表单入目录或 Launch 列表（含 AI 工具目录、Product Hunt、目录 Google Form/Typeform）；
     3. **`论坛`**：论坛/社区/问答站发帖、回帖、签名档（Discourse/XenForo/Reddit/Wix Group）；
     4. **`博客`**：注册/投稿发布独立文章或建子博（Medium/Dev.to/Substack，严禁与评论混淆）；
     5. **`个人主页`**：个人资料页/Bio/名片/代码仓主页留链（GitHub/Behance/Linktree/About.me/`/@user`/`/profile/`）；
     6. **`游戏站`**：游戏提交平台/游戏目录（itch.io/GameJolt/Newgrounds，需交游戏页与素材）；
     7. **`工具站`**：在线检测/分析/沙盒工具输入域名自动生成公开报告/演示页（drchecker/freeseotesting/codepen）；
     8. **`内容站`**：公开文档/Wiki/书签收藏/幻灯片/看板/媒体合集（Notion/Pearltrees/Diigo/SlideShare）。
   - `智能匹配` 模式下八类均不匹配才回写 `skipped`（`"类型不识别，智能匹配模式下跳过"`）；`全部尝试` 模式下走通用主循环。
   - **懒加载探测硬纪律**：判“无评论区/无入口”前必须依次走完：`waitFor` 常见锚点（`#comments`/`#respond`/`[id*='comment']`/`iframe`）或等待 3–5 秒 → `press` `End` 滚到底部再 `snapshot` → 点击 `Load comments` 类按钮再 `snapshot` → 用 `frame(<iframe css>)>>` 进入 iframe → 兜底 `navigate` 到 `URL#comments`。全走完仍无才回写 `skipped`（固定措辞：`"评论区延迟加载探测后仍不存在"`）。

3. **语义寻址**：
   - 优先使用 `aria` 快照中的语义选择器：`role:button|Submit`、`label:Email`、`placeholder:you@example.com`、`text:Sign in`；表单在 iframe 内加 `frame(<iframe css>)>>` 前缀；无名图标按钮使用 `interactive` 快照给出的 `css=` 选择器或 `xy:<x>,<y>` 坐标（标 `(scroll first)` 的先滚动再重新快照）。

4. **登录墙与自动接码决策（遇登录/注册面板必跑 `format: "interactive"`）**：
   - 打开实际登录/注册面板后，**必须调用 `backlink_browser` `{ action: "snapshot", format: "interactive" }`**，只按完整报告的 `sign-in candidates:` 判断是否有 Google 入口（`signin=google?` 同样视为 Google 候选，详见 [references/google-session.md](references/google-session.md)）：
     - **有 Google 候选**：先 `navigate` 到 `https://accounts.google.com` 确认已登录 → 返回目标站点击 Google 登录按钮 → 选择账号并点击 Allow/Continue 完成授权。若 Google 未登录且无邮箱注册途径，回写 `failed + manual_required`（原因写明“谷歌会话未初始化或已过期，请说『初始化谷歌会话』”）。
     - **有邮箱注册表单**：调用 `backlinks` `{ action: "mailbox_create", localPart: "<随机字母数字>", domain: "screwdom.org" }`（**`localPart` 与 `domain` 两个参数缺一不可**）→ 填表提交注册 → 调用 `backlinks` `{ action: "mail_wait", mailEmail: "<刚创建的邮箱>" }` 拿验证码 `code` 或激活链接 `link` → 完成验证登录。
     - **遇 CAPTCHA / 二次验证人工墙**：先调用 `backlink_browser` `{ action: "bringToFront" }` 把离屏浏览器召回桌面（该标签自动成为停靠页，最多保留 3 张、24 小时），回写 `failed + manual_required`，换新 `page` 标签继续后续条目。

5. **填写与提交**：
   - 优先使用批次 `website` 中的提交资料包（`shortDescription`/`longDescription`/`logoUrl`/`screenshotUrl`/`keyFeatures`/`pricingType`）与 `anchors` 列表中的第一个有效项。
   - 有 Website 字段填字段、正文不带链；**`contenteditable` 富文本框/带工具栏严禁直接输入 `<a>` 源码（会被转义成纯文本），必须先输观点句、选中锚文本、点工具栏链接按钮填 `targetUrl`**；真纯文本框才直写 `<a href="targetUrl">anchorText</a>`；BBCode 用 `[url=targetUrl]anchorText[/url]`。一段只嵌 1 个链接。

6. **核验、精准分类回写（`item_result`）与受控打标（`source_tags`）**：
   - 提交后 `navigate` 到公开非预览页面，**优先调用 `backlink_browser` `{ action: "inspectLinks", targetUrl }`（并辅以 `snapshot` `format: "aria"`）**：确认存在匹配我方的可点击 `<a href>` 链接才回写 `live`，并拿到实测 `linkType`（`dofollow`/`nofollow`）；裸文本 URL 或被转义的 `<a href=...>` 不算（被转义回写 `failed + manual_required`，绝不重发）。明确提示待审核回写 `submitted`。
   - **调用 `item_result` 时必须传精准分类与元数据**：
     - `live`/`submitted` **必填** `category`（上述 8 类之一，严格按实际留链方式）、`classificationConfidence: "high"`、`classificationReason`（一句中文依据）；
     - 同步传入 `linkType`（`live` 实测的 `dofollow`/`nofollow`，若跑过 `inspectLinks` 插件也会自动补全）、`paymentType`（`free`/`paid`/`exchange`）、`discoveredSubmitUrl`（原 `submitUrl` 为空且本次发现了真实提交页 URL 时传入）；
     - `failed`/`skipped` 若已明确识别站点形态，也可传入 `category`（服务端仅在原分类为空时补填）与 `paymentType`。
   - **受控标签（`source_tags`）**：`item_result` 会由插件自动补齐确定性标签（`即时上线`/`需审核`、`可复用`、`免徽章`/`要徽章`、`免费`/`付费`、`dofollow`/`nofollow`、`邮箱注册`）；随后仅需调用 `source_tags` 补充插件无法自动感知的受控特征标签（严格限定从 6 组受控词表取值：`免登录` / `谷歌登录` / `需人工登录` / `有盾` / `带验证码` / `表单直填Website` / `正文嵌链` / `死链失效` / `无可用入口`，**严禁自造报错短语当标签**，同互斥组新标签会自动替换旧冲突标签）。

7. **互换徽标（Reciprocal Badge · 强制 `rel="nofollow"` 与反链认证开关）**：
   - **`<a>` 标签强制纯 `rel="nofollow"`（双重保障）**：无论哪种反链认证模式，提取对方徽标 HTML 回填给 `badge_add` 时，**必须把所有 `<a ...>` 标签的 `rel` 属性强制统一为纯 `rel="nofollow"`**（不保留 `noopener`、`noreferrer` 或 `dofollow`；MCP 工具层与 Supermanager 接口层亦会自动强制改写）。
   - **模式 A：`反链认证=只认证不添加`（默认 · 临时挂载、过验即撤，不长期留存反链）**：
     1. 若对方仅需前端勾选“我已添加反链”即可直接提交（无服务端实时抓取校验），直接勾选提交，不调用 `badge_add`。
     2. 若对方点击 Verify/Submit 会由其服务端实时抓取我方公网页面校验反链：
        a. 提取对方徽标 HTML（确保 `<a>` 带纯 `rel="nofollow"`）→ 调用 `backlinks` `{ action: "badge_add", websiteId, name, html }`，**记下返回的 `backlinkId`**；
        b. 使用 `run_command` 执行 `curl -s "https://<我方站点host>/footer/refresh"` 触发刷新 → `curl -s "https://<我方站点host>/" | grep "<对方域名>"` 实测确认临时上线（最多重试 3 次，每次间隔 5 秒）；
        c. 立即回到对方站点点击 Verify / 完成最终提交；
        d. **【硬性撤下铁律 · 无论过验成功或失败必执行】**：一旦对方站点的验证/提交动作结束，**必须在回写 `item_result` 前立即调用** `backlinks` `{ action: "badge_remove", websiteId, backlinkId }` 软删除该临时反链，并再次执行 `curl -s "https://<我方站点host>/footer/refresh"` 刷新撤下，确保我方接口与线上页脚不留存该反链！
        e. 若临时挂载后对方仍拒绝通过校验（例如对方强校验拒绝 `nofollow`），完成 `badge_remove` 撤下后回写 `skipped`（`skipReason: "只认证不添加模式下对方强制校验线上反链未通过"`），并调用 `source_tags` 打上 `["要徽章"]` 标签。
   - **模式 B：`反链认证=认证并添加反链`（保留反链）**：
     - 若 `curl -s "https://<我方站点host>/"` 已能 grep 到对方域名，直接回对方站点 Verify/提交，不重复 `badge_add`；否则调用 `badge_add`（确保 `<a>` 带纯 `rel="nofollow"`）→ `curl -s "https://<我方站点host>/footer/refresh"` → grep 实测确认上线（最多重试 3 次，间隔 5 秒）→ 回对方站点点击 Verify/提交（保留该反链，不调用 `badge_remove`）。

---

## 参考规范与八类站点手册

- 核心规范：
  - [谷歌会话与登录决策树](references/google-session.md)
  - [状态模型与回写映射](references/status-model.md)
  - [频控、授权与安全边界](references/safety.md)
  - [什么算“已发布”（live 证据标准）](references/evidence.md)
- 八类站点操作剧本（按实际留链方式匹配）：
  - [评论留链（评论）](references/playbooks/playbook-comment.md)
  - [目录站 / 导航站 / AI 工具目录（导航站）](references/playbooks/playbook-directory.md)
  - [论坛（论坛）](references/playbooks/playbook-forum.md)
  - [独立博客发文 / 专栏投稿（博客）](references/playbooks/playbook-blog.md)
  - [个人主页 / Profile Bio（个人主页）](references/playbooks/playbook-profile.md)
  - [游戏站（游戏站）](references/playbooks/playbook-gaming.md)
  - [在线检测 / 沙盒工具站（工具站）](references/playbooks/playbook-tools.md)
  - [内容站 / 公开文档、书签与媒体合集（内容站）](references/playbooks/playbook-article.md)
