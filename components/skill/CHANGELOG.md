# 管理技能更新记录

## v15.1.5（2026-12-30）

- R2交叉复审修复：kcmctl install pet失败回滚保护已有宠物素材库不调用破坏性uninstall；check-update复用loadRegistry本地托管overlay使skill/panel不随上游误报可更新

## v15.1.4（2026-12-30）

- 真机复审R2：修复直跑install.sh手动升级补丁导致installed.json漂移后，kcmctl repair用旧登记适配器把新面板降级回旧版的问题（本地托管repair检测真值版本不一致时改走updateComponent对齐）

## v15.1.3（2026-12-30）

- 真机复审R1增量：新增KCM_SKILL_TARGET_DIR显式目标目录、installSkill目标不存在时新建不误rename、update --all re-exec合并前序技能结果到输出

## v15.1.2（2026-12-30）

- 复审修复R1：kcmctl卸载/开关/修复事务回滚与ok:false协议处理、declined记录保护、文档口径同步

## v15.1.1（2026-12-23）

- fork 本地托管升级：skill 与 panel 组件包固定走本地构建包源（保留上游 sha256/version 校验与快照回滚），非 fork 技能包拒绝覆盖本地技能；preview/search 仍可在线按需安装。面板体检新增组件登记版本一致性检查。

## v15.1（2026-12-22）

- 客户端更新后，已登记但程序文件或注入缺失的组件会明确标记为 `wiped`，避免被误判为未安装或正常关闭。
- 新增 `repair --all`，按 `installed.json` 依次恢复已登记组件，面板优先，并保持各组件原有开关状态。
- 修复安装文档的资产 URL 一致性测试，使其校验注册表驱动的版本、下载地址和 SHA-256 读取流程。

## v15.0（2026-12-18）

- 技能、面板和组件统一通过 `registry.json` 检查版本、下载产物和汇总更新说明。
- 新增 `kcmctl.mjs` 生命周期执行器与 `installed.json` 本机状态记录。
- 支持组件安装、开关、更新、卸载、修复、状态保持和失败回滚。
- 技能入口按“面板安装与卸载 / 更新与修复 / 插件管理 / 问题诊断”重组，拆分卸载、修复与更新说明并移除独立话术文档；插件专属说明位于 `components/<插件ID>/reference.md`，随技能包分发。
- 技能包只包含管理技能本体与插件说明文档，不内嵌面板、宠物、预览或搜索的程序文件与载荷；插件只在用户确认安装后按注册表 `url` 下载，安装后直接启用；`pet` 依赖 `panel`，`preview` 与 `search` 可独立安装。
- `releases/registry.json` 改为仓库发行目录直链与内嵌最新 10 个版本 `changelog`，不再依赖 GitHub Release；运行时只读取注册表与本地 `installed.json`。
- `installed.json` 改为统一组件状态记录（`enabled / disabled / declined`）；未安装插件询问是否安装，用户拒绝后记录为 `declined` 状态，不再重复展示当前版本。
- 旧版升级只迁移本机已有面板与宠物的版本、开关和长期素材，不重新下载健康组件；相关代码为一次性兼容代码，后续版本删除。
- Python 组件支持 Windows 解释器选择并预检 FTS5；全文搜索服务启动失败会中止安装，首次安装后段失败会卸载载荷并清理缓存与登记。
