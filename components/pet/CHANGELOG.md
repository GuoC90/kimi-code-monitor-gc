# 桌面宠物更新记录

## v1.0.6（2026-12-30）

- R4闸C终审整改：素材快照同样记录unreadable状态（Map值null），恢复时跳过其写回且绝不当作新增文件删除，保护快照阶段读取失败的既有素材文件

## v1.0.5（2026-12-30）

- 收敛复审收尾：所有非只读写库动作统一快照并回滚assets与config/pets，恢复后按恢复库重新publishPet同步客户端运行目录保持两端一致；JSON快照区分present/missing/unreadable防止读取失败误判为不存在而误删原文件

## v1.0.4（2026-12-30）

- R3闸C终审整改R2：install事务同时快照config.json与pets.json原始字节与存在性，saveLibrary部分写入失败时连同assets一并逐字节恢复原文件，恢复段异常隔离不掩盖原始错误

## v1.0.3（2026-12-30）

- R3闸C终审整改：managePet install全程备份assets现有文件字节快照，下载/发布/落盘任一步失败自动恢复原文件并清理新增文件，防同sourceUrl更新失败覆盖或删除已有宠物素材

## v1.0.2（2026-12-30）

- R3交叉复审修复：移除downloadAndAdd内部提前saveLibrary，宠物install持久化统一由managePet在publishPet成功后执行，安装失败不改写已持久化config.json/pets.json

## v1.0.1（2026-12-30）

- R2交叉复审修复：publishPet源素材存在照常复制保留runtime素材，源缺失仅启用时抛错（关闭可正常完成）；publishPet成功后再saveLibrary落盘config且remove素材延后删除，失败不污染持久配置

## v1.0.0（2026-12-18）

- 宠物在管理技能中作为独立组件展示，代码继续随面板运行；安装 `pet` 依赖 `panel`，面板尚未安装时需先安装面板。
- 开启、关闭和素材库状态在更新后保持；卸载仅关闭功能并删除已下载素材。
