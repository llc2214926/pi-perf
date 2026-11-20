# Pi 1.4.0 历史验证记录

> 已归档：Pi 1.4.x 不再兼容。以下为当时记录，当前支持范围见 [Pi 1.5.0+ 验证](../verification.md)。

验证日期：2026-11-14。状态：**实验实现；不是全量产品完成或交互发布准入通过。** 不改日常 Pi、配置、系统代理或窗口焦点；全部受控负载在隔离目录，无模型请求、生产工具副作用或 Git 提交。

## 固定目标

实测：macOS arm64、Node v24.22.2、`@earendil-works/pi-coding-agent` 1.4.0，实际发行入口 `dist/bundle/cli.js`。

| 文件 | SHA-256 |
| --- | --- |
| `dist/bundle/cli.js` | `e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774` |
| `dist/bundle/cli-runtime.js` | `754132d2cbb31c33fac5672366f948a7b90ba07b542dbddd20b13adcc62719bd` |
| 原 `dist/bundle/chunks/chunk-MM3LKT73.js` | `aa4c8b091657bda611f6fd58343561fa44cda1070ae4cd5dbd09ffe1d9a34aab` |
| 隔离插桩后的同一 chunk | `b91c908016bd6ac294bf8d05baf6c05f83fc297851fce75ab82d0573f6b3bfd5` |

适配器：`pi-1.4.0-bundle.1`。未知版本/hash 不推测插桩；`doctor` 的静态匹配不是运行成功证明，报告只有实际到达的 capability 标记。`fullAvailable=false`。

## 已获得的证据

所有自动验证脚本、mock 和夹具仅在 `.local/verification/`，被 Git 忽略、不打包；下表给出本地读柄，不把测试代码作为产品提交。

| 范围 | 结果与口径 | 本地证据 |
| --- | --- | --- |
| 报告闭环 | v1/v2 校验、null、未知丢样、引用、保留规则、非法输入拒绝 | `report.test.mjs`、`analyze-safety.test.mjs` |
| 边界语义 | 原/插桩真实 bundle 抽取方法 104 例；快捷键 6 例；renderer 16 例。验证 this、参数/返回值/异常身份、thenable、微任务与拒绝报告 | `adapter-equivalence.test.mjs`、`shortcut-equivalence.test.mjs`、`renderer-equivalence.test.mjs` |
| 注册与源继承 | 重复继承不耗尽表；原对象返回、不读取 then；共享对象不硬归属；命令 resolver 副本保留 handler 来源 | `registry.test.mjs`、真实 bundle command 录制 |
| 真实 bundle 接入 | 无 TTY、隔离 agent/cwd、显式受控扩展；观测约 30ms import、40ms factory、70ms session_start、35ms command。没有模型请求 | `pi-integration.test.mjs`、`pi-integration-result.json` |
| 轻量/CPU 闭环 | 本地计算、等待、2000 次短调用；统计/省略明细分开，CPU self 桶守恒 | `record.test.mjs`、`buffer.test.mjs` |
| 生命周期 | 10 次 CPU 窗口、代际切换、双 stop 同一 Promise、截止跨度截断、监听不增长、自然退出 | `windows.test.mjs` |
| 预载隔离 | worker/fork/cluster 继承 `--import` 和旧 bootstrap 仍不启动探针；保留原 NODE_OPTIONS；中文、空格、#、% 路径 | `lifecycle.test.mjs` |
| 并发与公共工具 | 同名并发、嵌套父子、乱序结束、动态来源、0ms/缺失时长、缺起点与未完成尾部；不推断取消或模型请求配对 | `lifecycle.test.mjs`（受控桥接事件，不是完整 TUI 工具流程） |
| 失效隔离 | light/CPU 的 ack 停滞及 IPC 断开停止采集，业务计时器继续；实际 profiler 文件创建失败产出 partial，拒绝后续 CPU 采集但轻量生命周期继续 | `lifecycle.test.mjs` |
| 消费者/文件故障 | 恶意忽略信用额度 + 慢盘触发 1MiB 待写上限；注入 ENOSPC、畸形 IPC 不杀业务子进程；子进程 SIGKILL 不补造 finished | `faults.test.mjs` |
| 数据安全 | 已有文件/目录不覆盖；拒绝 symlink、路径穿越、FIFO、超长/畸形数据、断序、错误 hash、跨窗口 finished；CPU 树/元数据校验；保守来源归因 | `security.test.mjs`、`analyze-safety.test.mjs` |
| 隐私 | 公共事件的提示词/工具正文哨兵未进入 events/report；根目录、外部绝对路径及编码 file URL 脱敏；原始 profile 仍私有 | 同上 |
| 查看器 | 受管后台浏览器复验真实 v2 CPU hotspots、详情、JSON 导出 Blob 等值、v1 回读、null/gap/未知丢样、非法导入保留、文本注入、Escape、390px 无横向溢出、CSP/无 HTTP 资源请求 | `browser-final-*.json`、`viewer-final-mobile.png` |
| 开销 | 最终每组 20 次、80 次有效，另 4 次预热；原始数值和固定方法保留，**启动/稳定 CPU 门槛失败** | [基准](benchmark-pi-1.4.0.md)、[数值](benchmark-pi-1.4.0.json) |

### 覆盖矩阵

| 观测 | 当前范围 | 不能声称 |
| --- | --- | --- |
| 进程指标 | CPU/RSS、GC、整窗口 loop histogram | per-extension RSS/GC；原始 loop 20ms 等于额外卡顿 |
| 趋势 | CPU/RSS 真实观测区间；gap/null 断线 | interval loop 分位数：本 Node 未验证 ELDHistogram 合并，趋势 delay=null |
| 导入 / factory | 各 1 个实际 await 边界，包括失败路径 | Node 早期初始化、配置发现、首帧、输入就绪全部计时 |
| 事件 | 15 个 await 调用点，包括变换型/流式路径 | event bus 或任意异步 callback 全覆盖 |
| 命令 / 工具 | 各 1 个 await 边界；工具包装继承来源 | 所有 TUI 工具执行、取消交互均已端到端验收 |
| 快捷键 | 1 条原生 Promise reaction 替换；保留原错误报告 | monkey-patched Promise 语义仍兼容 |
| Renderer | 8 个同步调用点、2 个 getter 来源继承 | 自定义 UI 工厂、markdown transformer、异步 renderer 全耗时 |
| CPU | 主 isolate self 样本；idle/GC/probe/core/extension/unattributed 互斥 | worker/子进程 CPU；精确时间轴因果；共享依赖猜归属 |
| 来源 | 本窗口注册的明确文件路径；歧义留 unknown | 自动读任意 source map/URL；同目录文件就是某扩展 |

边界探针方法里的 CPU 可归 probe；插入主 bundle 的少量标记和禁用检查可能落入 core，不能说 probe 桶包含了所有观测成本。快捷键没有新增 Promise reaction，但改变了调用原生 `.catch` 为等量 `.then`；只支持未 monkey-patch 的原生 Promise。

## 上限与文件语义

- 单帧 64KiB、每批 ≤256 条；生产者 ≤4096 条/1MiB，1 个未确认批次；控制器待写 ≤1MiB。上限在 Node 解码 IPC 之后校验，不是恶意同进程扩展的内存沙箱。
- 每窗口 source/active span/group 各 ≤1024；直方图 128 桶；详细跨度 ≤500；原始事件 ≤16MiB；profile 文件 ≤32MiB；报告 ≤1MiB。会话级 handler 注册表最多 1024，重复同对象不增加计数。
- 2s 未 ACK 请求停止，另有 2s 冲刷软截止；阻塞主线程可能延迟执行。实际故障实验耗时保留在本地日志，不能当硬实时 SLA。
- 私有目录 0700 / 文件 0600；排他创建、O_NOFOLLOW、只读普通文件及大小/变更检查。FIFO 使用非阻塞打开后拒绝，避免卡住分析器。
- `.partial` 通过同目录排他硬链接发布，**不自动删除暂存链接**。manifest 最后发布；不覆盖旧文件。硬链接原子可见不等于目录 fsync 后的掉电持久性。
- 完整性、来源覆盖和指标质量分开；CPU 写出失败、资源上限或缺尾不能显示 capture complete。完全缺少可靠观测起点时可以只留 raw manifest，不强造报告。
- 不读任意 `callFrame.url`、source map 或网络路径，不执行导入报告里的脚本。文件名/函数名仍可能带私密含义，脱敏不等于可无审查公开。

## 未通过 / 被阻塞的发布门槛

1. **真实终端/作业控制**：当前 bash 沙箱的 PTY 创建返回 EPERM。没有伪造 `isTTY`、没有把无 TTY、print/RPC 或浏览器当 TUI 验收。stdin/stdout TTY、Ctrl+C 不双重取消、SIGTERM、Ctrl+Z/恢复、resize、控制器 SIGKILL 后的前台作业行为仍需用户配合。工具不会主动切换前台窗口。
2. **开销**：最终 B1 启动 +59.40ms、B2 +114.62ms，区间下界超过 30/60ms；高频稳定阶段 Pi 自身 CPU 增量也已超过合计 CPU 目标。不能通过扩大阈值或只报短调用 P95 掩盖累计成本。
3. **资源与大 profile**：没有同时合计 RSS 峰值；没有证明极大 `Profiler.stop` 对象分配/协议解码无明显停顿。CPU 模式不标“低干扰”。
4. **更广覆盖**：其他 Node/平台/版本/入口、实际交互工具取消/渲染路径、用户真实配置、任意 callback 及 source-map 归因不在已验收范围。日常安装或带用户配置的验证需另行同意。

因此当前交付的是可审查、可离线分析和受控复现的实验实现。M0 的真实 TTY 门槛和交互发布资格尚未完成；M4 的已列边界不代表原始“全量回调”目标已全量实现。

## 打包 / 回退审计

已完成本地 `npm pack`、新目录离线安装（`--offline --ignore-scripts --no-audit --no-fund`），只安装该 tarball 与本地固定 acorn tarball，不访问 registry，不写全局工具。32 个产品/文档文件；清单不含 `.local`、测试/辅助/mock/夹具、原 Pi 安装或私有报告。

安装后的 `.bin/pi-perf` 已实际执行 help、只读 doctor、离线 analyze；另从安装包运行真实 bundle 的受控无 TTY CPU 录制并验证报告，以及从安装包 `prepare` 新隔离副本并核对 hash。首次打包发现 npm bin symlink 的入口判断导致静默退出，已修复为 realpath 比较并新增本地 direct/symlink、stdin-import、非 TTY 拒绝三组验证；没有把仅退出码 0 当作成功。

本地读柄：`.local/package-audit-2/verification.json`、`prepared.json`；最终包与最终审计结果见 `.local/verification/delivery.json` 指针。原安装三项 hash 保持固定；无需修改或恢复 Pi 配置即可回到原入口。没有执行日常安装、autoload、代理改动或 Git 暂存/提交。当前包仅为本地实验产物，未发布。真实终端下的回退体验仍属于上面的待验收项。

## 用户终端验收清单（待执行）

在用户自行操作的专用终端，或明确授权短暂前台操作后执行。先使用隔离 agent、受控扩展、无初始模型提示词，不直接验证真实工作会话。

- 对照原入口与实验入口的 stdin/stdout TTY、终端模式、输入和退出码。
- 分别验证 Ctrl+C、直接 SIGTERM、Ctrl+Z/恢复、resize；观察是否重复取消或丢失前台作业。
- 当前录制正常结束后继续使用 Pi；重复 start/stop、reload/会话切换。
- 控制器可处理写盘错误时保持父进程等待 Pi；在隔离测试中再验证控制器崩溃/SIGKILL。不要对日常会话做破坏性实验。
- 退出实验入口后直接用原 Pi，确认没有诊断 preload、autoload、后台控制器或新增诊断文件。

即使该清单通过，也仍须先解决并复测开销失败，再考虑交互版本发布。
