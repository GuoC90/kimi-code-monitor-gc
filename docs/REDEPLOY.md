# 客户端更新后的重新部署（fork 开发机）

Kimi Code 桌面客户端自动更新会整体替换 `Contents/Resources/desktop-dist/`，
面板补丁随之消失（**属预期**；历史统计、页内积累、`~/.kimi-code/kcm/` 账号
数据都不受影响）。本文是本机（fork 开发机）的重新部署标准流程；面向普通
用户的安装流程见 docs/DESKTOP-PATCH.md。

## 自动恢复（v3.5.4.2 起，macOS）

安装器会在 `~/.kimi-code/kcm/` 保存 `desktop-patch/` 持久缓存、`redeploy.sh`、版本/退避状态和日志，并在 KCM 标记 hook 块中配置独立的 SessionStart / SessionHeartbeat 自动巡检。新 hook 在客户端下次启动时加载。

- 稳态只跑轻量 shell 预检，不启动 Node；版本变化或补丁缺失时才进入完整巡检。
- 自动安装跳过 wallet 与账号即时联网快照，成功后自动执行一次 `Cmd+R`；失败退避 10 分钟，重载失败不循环。
- 先看 `~/.kimi-code/kcm/redeploy-state.json` 和 `redeploy.log`。有明确权限/安装错误时先处理原因，不要反复手动重装。
- 只有自动恢复不存在、失败或需要升级补丁时才走下面的手动流程。卸载会移除自动 hook、缓存和状态，账号数据不动。

## 本地统计自动刷新（v3.7.2.1 起）

安装器仍在安装/重装时立即全量预填 `usage-daily.js`。macOS 与 Windows 的 KCM 标记 hook 块另有独立的 SessionStart / SessionHeartbeat 统计刷新命令：只比较日志元数据与统计文件时间，日志有变化且距上次扫描至少 5 分钟才重扫，无变化跳过。

- 新 hook 在客户端下次启动时加载；客户端全关时不刷新，下次启动或心跳后自动追赶。
- 持久刷新与安装/卸载/自动重装共享 `redeploy.lock`，锁被占用时本轮跳过，不排队堆积；扫描失败保留旧文件。
- 需要立即补齐时仍可运行 `bash ~/.kimi-code/skills/kimi-code-monitor/scripts/run.sh refresh-stats.mjs`（Windows 用 `run.cmd`），不必等自动节流。

## 0. 判断要不要重装

```bash
defaults read "/Applications/Kimi Code.app/Contents/Info.plist" CFBundleShortVersionString
cat "/Applications/Kimi Code.app/Contents/Resources/desktop-dist/kcm/VERSION" 2>/dev/null
grep -o '/kcm/loader.js?v=[a-f0-9]*' "/Applications/Kimi Code.app/Contents/Resources/desktop-dist/index.html"
```

`kcm/VERSION` 不存在或注入行消失 → 需要重装。

## 1. 分流：上游有没有新版

```bash
curl -s https://raw.githubusercontent.com/bfjnbvf/kimi-code-monitor/main/components/panel/component.json | head -8
```

与本地 `components/panel/component.json` 的 version 比对：

- **上游无新版** → 快路径，直接去 §3（仓库根的 `kimi-code-monitor-desktop-v<版本>.zip`，
  版本读 `components/panel/component.json`，就是最新构建；不确定就重跑 `npm run pack:patch` 再装）。
- **上游有新版** → 全量路径，先走 §2。

## 2. 全量路径：合并上游（有新版时）

```bash
export PATH="$HOME/codeing/node/bin:$PATH"   # 本机无系统 node
git fetch upstream --tags
git merge upstream/main
```

冲突裁决总原则：**本地特性全保留 + 上游改动全吸收**。本地特性清单见
`docs/DESIGN.md`（双账号并行、账期统计、面板宠物图集与桌面宠物配置、
工作指示器换装、SessionHeartbeat hook 额度刷新、「复制提示词」入口）。

- **版本号**按 fork 约定升为 `X.Y.Z.1` 四段（如并 v3.5.4 → 3.5.4.1），
  全部同步（tests/release-sync.test.js 守着）：components/panel/component.json、
  components/skill/component.json、package.json、package-lock.json（两处）、
  skill/MAINTENANCE.md 桥接字段与 release/bridge.json、official-plugin/kimi.plugin.json、
  src/panel-app/patch/accounts.mjs 的 KCM_VERSION；根 CHANGELOG.md 顶部新增
  条目 == v版本号。
- **⚠️ 静默删除**：上游删功能时若本地未改过同文件，合并会静默删文件。
  `git status` 里凡 `D` 项逐一确认是否本地保留特性；浏览器扩展端已整体移除，
  不再恢复 popup/background 链路；确认需保留的本地特性（双账号额度、
  usage-center、宠物图集、CLI HUD 等）按对应模块与测试恢复。
- **语义合并要点**（v3.5.4 先例）：上游早退 `return` 与本地后续逻辑叠加时
  改 if/else；上游改名的导出（renderPetStats→renderStatSlots、
  PET_STATS→WIDGET_STAT_KEYS）全仓核对残留引用；上游新增统一出口
  （openDataLink）时把本地手写跳转并过去。
- **验收**：`npm test` 全绿 + `npm run lint` 无新增问题，然后 commit 合并。
- **重新打包**：`npm run pack:patch && npm run pack`。

## 3. 安装补丁（快路径从这开始）

```bash
export PATH="$HOME/codeing/node/bin:$PATH"
VERSION=$(node -p "require('./components/panel/component.json').version")
rm -rf /tmp/kcm-patch && mkdir -p /tmp/kcm-patch && unzip -q "kimi-code-monitor-desktop-v$VERSION.zip" -d /tmp/kcm-patch && bash /tmp/kcm-patch/install.sh
```

幂等、借客户端自带 Node（无需系统 Node）；自动备份 index.html、立即重扫历史
统计、抓余额快照、刷新第二账号额度，并幂等配置 SessionStart / SessionHeartbeat
hook（额度与本地统计刷新；macOS 另含自动恢复）。

## 4. 更新本机技能（仅 §2 走过全量路径时）

```bash
export PATH="$HOME/codeing/node/bin:$PATH"
VERSION=$(node -p "require('./components/skill/component.json').version")
unzip -o "releases/skill/kcm-skill-v$VERSION.zip" -d ~/.kimi-code/skills/
```

## 5. 自检

```bash
bash ~/.kimi-code/skills/kimi-code-monitor/scripts/run.sh doctor.mjs   # 目标全 PASS
```

提醒用户 **Cmd+R 重载客户端**（或重启），面板回到会话侧栏底部。

## 6. 推送

`git push` 前必须显式请示老板（2026-10-04 教训）。

## 排错

- **doctor FAIL「缓存参数过期」**：quota-accounts.js、pending-pet.js 等运行时
  快照以及 `.kcm-*` 临时文件不计入载荷哈希；install.mjs 与 doctor 的排除集
  必须保持一致。只有排除集一致之外的漂移才需要重跑 §3。
- **安装器 EPERM**：系统设置 → 隐私与安全性 → App 管理，允许当前终端后重跑。
- **重装后面板仍不显示**：客户端大版本可能改了侧栏 DOM 或本地服务接口
  （表现为无面板、无残缺 UI）——记录客户端版本，等上游适配，不做本地魔改。
