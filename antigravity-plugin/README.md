# Backlinks Publisher for Google Antigravity (`dsh-backlinks`)

独立适配 **Google Antigravity App（Antigravity 2.0 / IDE / `agy` CLI）** 的全栈外链自动发布插件包。

本目录（`antigravity-plugin/`）在复用本仓库核心外链引擎（Supermanager 批次与租约协议、Cloud-mail 自动接码、Playwright 持久化真机 Chrome 与 `format=interactive` Google 登录嗅探）的同时，对根目录原有 **DeepSeek Harness (`@javawl/dsh-backlinks-bundle`)** 代码保持 **100% 零侵入**。

---

## 一、功能特性

1. **可视化「外链批次控制台 & 服务配置」面板（MCP App）**：
   - 挂载到 Antigravity **对话右侧 `+` 辅助面板（Aux Pane）**（也可在任意对话发送 `打开外链批次控制台` 内嵌打开），与当前项目会话原生绑定；
   - 内置 **5 项一键发布预设（发布范围、执行模式、停靠模式、跑站子代理模型档位 `inherit / flash / pro / flash_lite`、反链认证模式默认 `只认证不添加`）**，跨会话自动记忆；
   - 支持 30 秒自动刷新批次列表、按批次号/域名搜索、展开查看条目状态，单批次或多批次勾选倒序一键 **「发到当前会话」** 或 **「新建会话发布」**（免二次弹卡直接认领开跑）；
   - 内置 `Supermanager`、`Cloud-mail` 与 `Chrome Profile` 可视化配置表单，令牌以 `0600` 权限持久化于本机插件数据目录，**全程不经过大模型上下文**。
2. **后台租约自动心跳保活（适配 Antigravity 响应式子代理唤醒）**：
   - `batch_claim` 成功后，单例 MCP Server 进程后台每 **25 秒**自动向 Supermanager 续期 `leaseId`，彻底避免主代理在 `invoke_subagent` 等待多个域名组并发执行期间发生租约过期。
3. **独立持久化真机 Chrome（`backlink_browser` MCP 工具）**：
   - 默认优先自动检测并复用本机已有的 `~/.dsh/backlink-browser-profile`（已有 Google 登录态免重新登录！若不存在则使用 `${PLUGIN_DATA}/backlink-browser-profile`）；
   - **与你日常使用的个人主 Chrome 完全隔离**，默认离屏静默运行（`-32000,-32000`），仅在遇到 CAPTCHA 或首次初始化 Google 会话时通过 `bringToFront` 召回窗口并保留最多 3 张停靠页（24 小时）。
4. **完整作业技能与并发子代理**：
   - 内置 `/backlink-publish`（含 4 份核心规范 + 6 大站点类型 Playbook）、`/google-session` 以及多域名并发分组专用的 `backlink-worker` 子代理定义。

---

## 二、安装到本机 Antigravity App

### 方式 A：使用 `agy` CLI 一键安装（推荐日常使用）

```bash
# 1. 构建单文件 MCP Server 与可视化控制台产物（仓库已预构建 dist/ 时可跳过）
pnpm --dir antigravity-plugin install --ignore-workspace
pnpm --dir antigravity-plugin run build

# 2. 严格校验插件清单与目录规范
agy plugin validate ./antigravity-plugin --strict

# 3. 安装到本机 Antigravity（写入 ~/.gemini/config/plugins/dsh-backlinks）
agy plugin install ./antigravity-plugin
```

### 方式 B：本地开发软链热加载（推荐二次开发调试）

```bash
ln -sfn "$(pwd)/antigravity-plugin" ~/.gemini/config/plugins/dsh-backlinks
```

软链后 Antigravity App 会自动发现并加载插件，无需重启客户端。

---

## 三、配置与开始使用

### 1. 配置 Supermanager 与 Cloud-mail 令牌（三选一，按优先级生效）
1. **可视化面板配置（推荐）**：在 Antigravity 对话中发送 `打开外链批次控制台`（或从左侧栏 / 右侧 `+` 面板点击 **外链批次控制台**），切换到 **服务配置** 标签页填写地址与令牌并保存，立即生效；
2. **环境变量**：`SUPERMANAGER_BASE_URL`、`SUPERMANAGER_TOKEN`、`CLOUDMAIL_BASE_URL`、`CLOUDMAIL_TOKEN`；
3. **自动兼容 DSH 配置**：若本机已有 `~/.dsh/.env`，插件会自动读取其中的上述变量，零重复配置。

### 2. 常用指令
- **可视化选批次与管理配置**：`打开外链批次控制台`
- **检查或初始化 Google 登录会话**：`/google-session` 或 `初始化谷歌会话`
- **交互式拉取并发布外链批次**：`/backlink-publish` 或 `发外链`
- **指定单个或多个批次直接发布**：`/backlink-publish 18` 或 `/backlink-publish 20 19`

---

## 四、开发与测试命令

```bash
# 类型检查
pnpm --dir antigravity-plugin run typecheck

# 重新打包 dist/mcp-server.cjs 与 dist/console.html
pnpm --dir antigravity-plugin run build

# 运行自动化单元测试与 MCP 端到端集成测试
pnpm --dir antigravity-plugin run test

# 校验 Antigravity 插件包规范
pnpm --dir antigravity-plugin run validate
```
