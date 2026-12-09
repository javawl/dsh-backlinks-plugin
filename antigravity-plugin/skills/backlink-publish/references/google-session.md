# 谷歌会话（Google OAuth 登录站的处理）

很多导航/目录站只提供 "Continue with Google" 一种登录方式。设计是**一次人工播种，之后全自动**：

- 播种：用户在外链专用 Chrome 窗口里亲手登录一次 Google（含 2FA）。密码永不经智能体之手，自动化只发生在登录完成之后的 OAuth 授权跳转（选账号→Allow→跳回），Google 对后者宽容。
- 复用：会话 cookie 存在持久 profile（默认优先复用 `~/.dsh/backlink-browser-profile`，否则使用插件数据目录 `backlink-browser-profile`）里，所有批次、所有站点共用，通常可活几个月。

## 批次执行中的决策树

遇登录墙 → 打开实际登录/注册面板（异步挂载时先等控件出现），然后必须跑 `backlink_browser` `snapshot`（`format: "interactive"`）。

| 控件形态 | text | aria | interactive 的证据 |
| --- | --- | --- | --- |
| 仅图片的链接 | 无文字 | 可能从图片 alt 得到名称 | 图片 alt/src、href |
| 仅 SVG 的暗色按钮 | 无文字 | 可能只有无名 button | class、id、data 属性、SVG 标记 |
| 仅 CSS 背景图的链接 | 无文字 | 可能无元素 | 背景图 URL |
| Google Identity Services iframe | 无文字 | 可能只有无名 iframe | iframe 的 src |

**硬纪律：** 只有登录界面已渲染且 interactive 快照完整时，才按 `sign-in candidates:` 判断是否找到 Google 入口。`signin=google?` 也是 Google 候选；不要因 text/aria 没有名字就判无入口。输出截断或存在无身份痕迹的图标时，先重新采集或用截图核对。

1. 候选有 `google` → 先用 `backlink_browser` `navigate` 到 `https://accounts.google.com` 确认会话（检查完 `navigate` 回站点登录页，再取快照定位）：
   - 已登录 → 回站点点 Google 按钮 → 选账号（单账号常直接跳过选择器）→ 授权页 Allow → 跳回继续。OAuth 若新开窗口，活动页自动切到新页；跳回后如需回到原站，`navigate` 回去即可。
   - 无唯一 `css=` 时用 `xy:<x>,<y>`；标记 `(scroll first)` 就先滚动再取快照。若 Google 控件是 iframe，按需用 `frame(<iframe css>)>>` 定位框内按钮。
   - 未登录 → 有邮箱注册时走下一步；仅有 Google 登录时才回写 `failed + manual_required`，`failureReason` 写明“谷歌会话未初始化或已过期，请说『初始化谷歌会话』”，保留标签页。
   - Google 弹“确认是你本人”/二次验证/设备验证 → 调用 `bringToFront` 并回写 `manual_required` 等人工处理；用户处理一次后该授权通常不再出现。
2. 有邮箱注册 → 走 `backlinks` `mailbox_create` / `mail_wait` 流程。
3. 只有 CAPTCHA → 先 `bringToFront` 召回窗口保留停靠页，再回写 `failed + manual_required`。

## 纪律

- 绝不在 `accounts.google.com` 上代替用户输入密码或 2FA 码；智能体只做导航、唤起窗口、截图和授权页的 Allow 点击。
- 授权页出现权限清单异常（要求通讯录/云端硬盘等超范围权限）时，截图并在回写证据中注明，由用户决定。
- 建议使用专用 Google 账号（不推荐个人主账号）：目录站会拿到该账号的邮箱与基本资料授权。
- 持久 profile 目录等同于凭据存储：不可提交、不可打包分发。
