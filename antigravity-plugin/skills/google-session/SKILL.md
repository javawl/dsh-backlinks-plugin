---
name: google-session
description: >-
  Initializes, checks, or reseeds the Google OAuth login session inside the isolated persistent
  backlink Chrome profile (`backlink_browser` on `dsh-backlinks_backlinks`). Activate when the
  user says "初始化谷歌会话", "登录谷歌", "检查谷歌会话", or "/google-session".
---

# 谷歌会话管理（google-session · Antigravity 适配版）

完整规则见 `backlink-publish` 技能的 [references/google-session.md](../backlink-publish/references/google-session.md)。本技能只做独立外链浏览器的 Google 会话检查与人工登录引导，不执行外链批次（使用 `call_mcp_tool` 调用 `ServerName: "dsh-backlinks_backlinks"`, `ToolName: "backlink_browser"`，绝不触碰用户日常个人 Chrome）：

1. 调用 `backlink_browser`：`{ action: "navigate", url: "https://accounts.google.com" }`，随后 `{ action: "snapshot", format: "aria" }`。
2. 若页面已显示已登录账号头像/邮箱 → 直接跳到第 4 步。
3. 若未登录：
   - 先调用 `backlink_browser`：`{ action: "bringToFront" }` 把离屏运行的外链专用 Chrome 窗口召回桌面（该页自动成为停靠页，最长保留 24 小时）。
   - 明确告知用户：**“外链专用 Chrome 窗口已弹出到桌面，请在该窗口中亲手完成 Google 登录（含 2FA），密码不会经过我。完成后告诉我『已登录』，我立即为您核验。”**（注：也可配合 `schedule` 单次定时器在数秒后自动复查一次快照，严禁在终端用 `sleep` 阻塞轮询）。
4. 用户登录完成后，调用 `backlink_browser`：`{ action: "navigate", url: "https://myaccount.google.com" }` + `{ action: "snapshot", format: "aria" }` 复核当前登录邮箱，向用户确认：“谷歌会话已就绪（保存在持久 Profile 中），后续带 Google OAuth 的外链站将自动复用登录态”。

## 纪律

- 绝不代替用户输入 Google 密码或 2FA 验证码；智能体只做导航、唤起窗口与快照核验。
- 若检测到异常超范围权限请求，调用 `screenshot` 留存并在回复中提醒用户。
