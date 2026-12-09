# 状态模型与回写映射

## 细状态 → 回写

| 情形 | `backlinks` `item_result` 回写 |
|---|---|
| 公开页已核验含目标可点击链接 | `live` + `publicUrl`/`anchorText`/`targetUrl`/`evidence` |
| 已提交、明确待审/收录 | `submitted` |
| 发布记录已存在（本条或同源条目 `publishStatus=submitted/live`、`publishedUrl` 非空） | `skipped` + `skipReason`（"发布记录已存在：<状态>，跳过重复发布"） |
| 目标站已能找到本站可点击链接（勘察时检索命中） | `skipped` + `skipReason`（"目标站已存在本站链接，跳过重复发布"） |
| CAPTCHA、需人工登录、人工审核 | `failed` + `failureMode: "manual_required"` |
| 网络/超时/后端瞬时错误 | `failed` + `failureMode: "retryable"` |
| 提交了但拿不到回执（结果未知） | `failed` + `failureMode: "manual_required"`（铁律：绝不重试） |
| 付费墙、站点停服、资格不符 | `skipped` + `skipReason` |

## 租约纪律

- `batch_claim` 成功后，MCP Server 已在后台每 25 秒自动续期 `leaseId`；串行模式下每 1–2 个条目仍可手动调用一次 `lease_heartbeat` 确认租约状态；租约被拒立即停止，重新 claim。
- 并发冲突（409）按 `Retry-After` 等待，不硬抢。
- 批次结束务必调用 `lease_release` 释放租约并停止后台心跳。

## 证据写法（`evidence`）

一句话中文，含两个事实：核验方式 + 关键内容。例：“公开列表页已抓取，包含锚文本‘X’与目标链接”。
禁止把“按钮变灰/跳转成功/表单清空”当作 `live` 证据——那些都只是 `submitted` 级别。
