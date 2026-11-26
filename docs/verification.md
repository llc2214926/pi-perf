# Pi 1.5.0+ 兼容性与验证

当前版本：`pi-perf 0.2.0-experimental.1`。**最低目标改为 Pi 1.5.0，1.4.x 不再支持录制或构建。** 旧报告仍可离线读取，旧实验记录只作历史资料，不能证明新版本的兼容或开销。

这是受控验证后的实验适配，不是已完成 TTY/作业控制和低干扰准入的稳定版。没有修改日常 Pi、配置、autoload、代理或窗口焦点，没有发送真实模型请求，没有提交代码。

## 版本策略

| 目标 | doctor | 录制/prepare |
| --- | --- | --- |
| 固定发行 Pi 1.5.0 | 原版/隔离构建匹配 | 已做无 TTY 受控验证，仍需 `--experimental` 和真实 TTY |
| 固定发行 Pi 1.5.2 | 原版/隔离构建匹配 | 同上；当前默认终端验收目标 |
| 固定发行 Pi 1.6.0 / 1.6.1 | 原版/隔离构建匹配 | 已逐版做无 TTY 受控接入与边界等价验证；仍需 `--experimental` 和真实 TTY，未做开销准入 |
| 其他 1.5.0+ 版本/未知 hash | 可只读检查 | 尚未验证，拒绝放行，不凭版本大小推测兼容 |
| Pi 1.4.x 及以下 | 显示不在目标范围；旧诊断构建也被拒绝 | 不再支持，创建录制目录前拒绝 |
| 预发行、原生 binary、shell launcher、旁路 unbundled CLI | 不承诺支持 | 拒绝对应入口 |

`inSupportedRange` 只是版本最低门槛；`publicAvailable` 要求实际版本、bin、CLI/runtime/bundle hash 都匹配。`boundariesAvailable` 是隔离构建静态匹配，不是运行接入证明。报告使用实际 capability 标记；`fullAvailable` 始终 false，任意回调仍不全覆盖。

## 固定构建指纹

实测环境：macOS arm64、Node v24.22.2。支持的 Node 声明为 ≥22.19.0，但其他 Node/平台组合未验收。共同入口 `dist/bundle/cli.js` 的 SHA-256：

`e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774`

| 字段 | Pi 1.5.0 | Pi 1.5.2 | Pi 1.6.0 | Pi 1.6.1 |
| --- | --- | --- | --- | --- |
| 适配器 | `pi-1.5-bundle.1` | `pi-1.5-bundle.1` | `pi-1.5-bundle.1` | `pi-1.5-bundle.1` |
| 主 bundle | `dist/bundle/chunks/chunk-44DLKSKE.js` | `dist/bundle/chunks/chunk-VEJDBY3O.js` | `dist/bundle/chunks/chunk-KSDI5FD4.js` | `dist/bundle/chunks/chunk-ORY5MLDF.js` |
| runtime SHA-256 | `74a9d5d094ebe3209a1db904f84ec05b59ed0fa202346ec3762ee3162170baa9` | `8fdd4161be64f4aadb8bec47ae77b56dcbeab288da6e55dcab3e0243e50f80fc` | `f21d61c909b0398f3b153f68044d7e6125bc9eea73bb26128e16f7b77245667b` | `0a95531f552d2bed286a8731517bd05b4c3d0c85849b089f21bb7508e09d7c1d` |
| 原 bundle SHA-256 | `e52d27d064df05fe8ec15f05db07d7c895051597551a0d62b2fe77208d88e942` | `effbbd5d6247983dc11c7ae5796eb24bda88f9ebf78c707d3f92ca73cbb8b51e` | `5558c943edf1c00ca788788bc6b041d6a70a50ae7e646be2192ad399f1df7e34` | `969756eea20f331cfde2aed70ecd1deb4c78df5ac678715180d0ce4a5d65093e` |
| 插桩 bundle SHA-256 | `0fb4582a37c3c27903c884ddc52a3e30d30b954d258139b4673a92a319b20549` | `e164a52dc323b0f66fce9cb2643a64fdfb95050355a5267c7d98c4586fe4011e` | `1faf3fca956ace9fe517f41e0f25c80cb8666165ec4748f05a672c898124a8ee` | `84d1c8043a821e93a203123bc4077fdd2a5336e0ec5f166210d13f8da93e564f` |

构建清单同时记录 piVersion、bundleFile、adapter 与前后 hash；不能通过自行改 manifest 的 hash/版本绕过实际代码匹配。`prepare` 复制完整 node_modules，不硬链接原树，拒绝外部/绝对依赖 symlink。此机制不认证整个依赖树，也不是对同进程恶意扩展的沙箱。

## Pi 1.6.0 追加验证（2026-11-22）

环境为 macOS arm64 / Node v24.22.3；宿主 SDK、TUI、AI、core 和实际 CLI 的版本均断言为 1.6.0。原版此前因未列入 hash 白名单而拒绝 prepare/record；本次只新增该固定发行 profile，未改插桩模板、旧构建 hash、最低版本或默认启用策略。

- 原有 AST 适配模板在实际 1.6.0 bundle 仍匹配全部既定计数；保留旧适配器 ID，最终输出 hash 单独锁定，不凭计数放行未知构建。
- 抽取实际原版/插桩后方法，104 个 await/dispatcher/loader/command/tool 等价案例、6 个快捷键案例、16 个 renderer 案例全部通过，共 126 项；比较返回/异常身份、this、参数、微任务及拒绝报告。
- 实际 `prepare` 复制完整依赖树到独立日期目录，原安装保持不变。B0、Boff、公共 light/CPU、边界 light/CPU 共 6 次真正 bundle 受控启动通过；关闭时没有探针，四次录制报告完整，CPU 有样本，边界版确实记录 import/factory/hook/command，公共版不冒充这些覆盖。
- 脚本和完整结果在工作目录 `auto-work/2026-11/22/pi-1.6-compat/`：`prepare-perf-check.mjs`、`perf-verification/target.json`、各等价脚本日志、`perf-verification/.local/verification/pi15/integration-result.json`。其中 `pi15` 是复用测试目录名，不代表验证使用旧宿主。
- 这些接入验证使用隔离 agent、无 TTY 和本地命令夹具，不请求远程模型。后台 PTY 探测返回 `out of pty devices`，因此没有伪造 isTTY 或宣称真实 TTY 验收；1.6.0 未做性能开销/作业控制/物理终端准入。下节 1.5.x 的既有性能数据不外推到 1.6.0。

## Pi 1.6.1 追加验证（2026-11-26）

环境为 macOS arm64 / Node v24.22.3；验证使用精确安装的官方 1.6.1 npm 包。只新增该固定构建 profile，原插桩模板、适配器 ID、旧 hash 和最低版本保持不变。

- 全部既定 AST 命中计数匹配；固定入口、runtime、主 bundle 和插桩产物 hash。
- 从真实原版/插桩 bundle 抽取方法，104 个 await/dispatcher/loader/command/tool、6 个快捷键和 16 个 renderer 等价案例通过，共 126 项。
- 完整依赖树复制到独立目录后，B0、Boff、公共 light/CPU、边界 light/CPU 共 6 次受控启动通过；四次录制报告完整，CPU 有样本，边界版实际覆盖 import/factory/hook/command，公共版不冒充边界覆盖。
- 未来/预发行/旧版本、改动后的入口/runtime/bundle 均不获放行，伪造构建清单不能绕过 hash；原安装 bundle 不变。
- 脚本与结果位于 `auto-work/2026-11/26/pi-1.6.1-compat-fixes/` 的 `verify-perf.mjs`、`perf-results.json` 和 `perf-verification/`。受控运行无 TTY、无模型请求；没有宣称真实终端、作业控制或性能开销准入通过。

## 逐版证据（原 1.5.x 验证）

本地证据统一在 `.local/verification/pi15/`，测试代码/辅助/mock/夹具不暂存、不提交、不打包。

- `source-inventory.json`：实际包版本、入口/runtime 指纹；按本机 1.5.0、1.5.2 文档/API检查，不沿用 1.4.0 的“通过”标签。
- `targets.json`：两份全新隔离构建与原版目标信息；原安装 hash 保持不变。
- 每版 **104 个 await/dispatcher/loader/command/tool 等价案例、6 个快捷键案例、16 个 renderer 案例**，合计每版 126、两版 252。验证 this、参数/返回/异常身份、thenable、微任务和拒绝报告。
- 1.5.2 把 renderer resolver 的索引从 `index3` 改为 `index`；旧匹配只覆盖 7 处。新适配分别识别两种已验证形式，仍逐版要求 8 处并锁定最终 patch hash，不静默漏采。
- `integration-result.json`：每版分别执行 B0 原入口、Boff 隔离构建关闭、公共 light/CPU、边界 light/CPU，共 **12 次真实 bundle 受控启动**。隔离 agent/cwd、无 TTY、无模型请求；B0/Boff 无探针，light/CPU 报告成功收尾。边界版实测约 30ms import、40ms factory、70ms session_start、35ms command；公共版不冒充 loader/factory 覆盖。
- `compatibility.test.mjs`：1.4.0 的 record/prepare/instrument 被拒绝；未来版本、预发行、伪造版本、跨版本代码及自声明 build 不获得信任。
- `slow-resolver.test.mjs`：耗时 renderer resolver 使用协议允许的 `renderer` 类别，保留 `this` 与返回对象，不会因内部 `renderer-resolver` 标签导致录制中断。
- `conflict-final.txt`：两版真实 bundle 中已存在 `perf-start:1` / `perf-start:2` 时，诊断命令整组禁用，不覆盖扩展命令。
- 两版分别完成每组 20 次 B0/Boff/light/CPU 对照，共 160 次有效运行，版本间不混池；实际方法与原始数字见 [基准](benchmark.md) 和 [数据](benchmark-results.json)。最终源文件指纹保存在 `benchmark-source-hashes.txt`，较早轮次单独保留，不混入最终统计。
- `final-tests.txt`：共用协议/报告/安全/故障/十窗口、兼容性和 renderer 补测共 **37 项检查通过，0 失败、0 跳过**。本地测试在 `.local/verification/`；合成目标元数据和历史报告不是新的 Pi 版本兼容证据，只有上面的真实目标矩阵承担这个声明。

两个版本的关键公共事件、工具时长/父子 ID、命令和会话替换接口经文档及受控接入核对。没有把 `ctx.hasUI=true` 当作 TUI 判据：RPC 也可能为 true；产品 CLI 仍要求真实终端，后台用例明确报告 `mode=print, hasUI=false`。

## 覆盖与不覆盖

两版均覆盖以下固定原调用点：

- 15 个事件 await（包括变换/流式路径）；import/factory/command/tool 各 1 个 await。
- 7 个注册点、工具 owner 继承、8 个同步 renderer 调用、2 个 renderer getter 来源继承。
- 快捷键替换同等数量的原生 Promise reaction；保持已有异常报告，不支持 monkey-patched Promise。
- 公共工具事件、进程 CPU/RSS/GC、整窗口 loop histogram、可选主 isolate CPU profile。

不包含任意 callback、event bus、markdown transformer、自定义 UI 工厂、worker/子进程 CPU、可信输入就绪/首帧里程碑。同步 renderer 计时不假称异步全过程；共享/同目录依赖不猜归属。bundle 中插入的标记可能落在 core CPU 桶，probe 桶不能覆盖所有观察成本。

旧版 renderer 行为不能替代新版本真实终端渲染、取消和工具流程的端到端验收。CPU 时间轴仍为 separate-window，不作精确毫秒因果叠图。

## 安全与资源策略

共用探针/控制器设计保持：单帧 64KiB、每批 256 条、生产者 4096 条/1MiB、控制器待写 1MiB、1 个未 ACK 批次；2s ACK 停滞停止，另 2s 冲刷软截止。source/active span/group 各最多 1024，细节最多 500，原始事件 16MiB、profile 文件 32MiB、报告 1MiB。这些不是 V8 堆的硬上限。

目录 0700、文件 0600，排他创建和 O_NOFOLLOW；读入需固定普通文件、大小/变化/hash 验证，FIFO 非阻塞打开后拒绝。`.partial` 硬链接发布后保留，不覆盖、不自动删除；原子可见不等于掉电持久性。

缺尾、缺失已声明 profile、错误冲刷、资源溢出不能变成 complete；未知丢样为 null。记录不含模型/工具正文、按键或完整命令行。聚合路径与函数名脱敏，外部绝对路径只留文件名；自定义名称仍可能敏感，原始 profile 必须私有保存并人工审查分享。

## 仍未完成的门槛

1. **Pi 1.5.x 真实 TTY/作业控制**：后台沙箱的 PTY 创建不可用。用户已选择自行在专用终端验收，助手未获前台控制授权。不得伪造 isTTY、使用 print/RPC 代替，也不得沿用旧版手工结论。
2. **Pi 1.5.x 开销准入失败**：1.5.0 的 light/CPU 启动中位数增量为 +60.34/+107.34ms，1.5.2 为 +59.77/+112.33ms；95% CI 下界均超过 30/60ms 目标。稳定阶段 Pi 自身 CPU 增量下界也已超过合计 CPU 目标。这些是最终源文件对应的新版本实测，仍需优化和重测。见 [基准](benchmark.md)。
3. **同时合计 RSS、大 profile 停止峰值、真实工具取消/终端渲染**：仍需专项验证，不称 CPU 低干扰或全量回调覆盖。
4. **其他 1.5.0+ 构建**：必须新增审阅、指纹和证据后才放行，不能用版本号范围替代验证。

因此支持范围是上列已验证固定构建的**实验诊断兼容性**，不是全平台/未来版本保证或发布准入通过。

## 终端自验与回退

本地 `.local/verification/tty-acceptance.sh` 的当前目标由新 `target.json` / `prepared-target.json` 决定，默认 1.5.2。只在用户自己的专用终端逐次运行 baseline、light、cpu；不要一次粘贴多条启动命令，不输入普通模型提示词。用本地 `/tty-check`、`/tty-busy`、`/tty-wait`、`/tty-exit` 检查基础交互；light/CPU 再检查 perf stop/start。timer 等待不算可取消工具实验。

继续检查 resize、Ctrl+C、Ctrl+Z/fg，再专项验证 SIGTERM、控制器 SIGKILL 和真实工具取消。若出现未知命令或异常，先停止并回报，不在日常会话上试验。

停止使用独立入口即可回退，下一次用原 Pi；没有 alias、全局 NODE_OPTIONS 或 autoload 要恢复。移除实验产物需按用户规则移到废纸篓。本轮的最终包/安装审计入口放在 `.local/verification/pi15/delivery.json`；日常安装不变。旧 1.4.0 验证记录保存在 [历史档案](design/verification-pi-1.4.0.md)，不代表当前支持。
