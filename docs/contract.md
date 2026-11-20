# 报告与传输契约

`src/report.js` 是 Node 分析器与离线 HTML **共用**的运行时校验器。`npm run build` 同步到查看器。`report-v2.schema.json` 描述所有必填字段、枚举和数量上限；跨字段不变量以下述规则和运行时校验器为准。未知字段被忽略，输出仅含白名单字段。原 v1 继续由 `src/report-v1.js` 读取，导出仍为 v1，不假装转换成具备真实质量信息的 v2。

## v2

- 所有时间坐标为相对预载 `performance.now()` 零点的毫秒，不是 Unix 时间。录制、loop、CPU 各有命名 `windows`；CPU 的 `startUs/endUs` 是 profiler 自己的时基，当前只作全窗口 self 权重归因，不做毫秒级跨时钟叠图。外部偏移/误差未知时为 null。
- 数值有限、非负、≤10^12；profiler 的 `startUs/endUs` 绝对微秒时间戳允许至 `Number.MAX_SAFE_INTEGER`，外部有符号偏移可为负。计数为安全整数；ID 1–80 个 ASCII 字母、数字、`.`、`_`、`:`、`-`。时间、计数未知用 null，不用零。所有已列字段必填。
- `capture.complete` 仅表示声明保留策略内成功收尾，无已知意外缺失。缺尾、丢弃未知、序号缺口和意外数据丢失都不能称完整；不代表全部能力覆盖。
- 每个指标、CPU、趋势、跨度集合和扩展指标都必须有唯一 `quality.fieldPath`：`metrics.<键>`、`cpu`、`series`、`spans`、`extensions:<sourceId>:<键>`。这些字符串仅是标识，不作为对象写路径。未知值必须有 partial/unavailable 原因；已测值必须有统计窗口。
- `sources` 每个窗口独立、不可变，generation 与 session 一致；扩展记录只能引用 extension 来源。后续 CPU 窗口可沿用同一会话内已观测的确切扩展路径；切换会话或 reload 时清空。工具所属来源和 CPU 执行位置不是同一个概念。公开来源只能标部分可信，不能用最新同名工具倒填旧调用。
- `spans` 明细最多 500。父 ID 禁止悬空、自指和环；父明细未保留时 parentId=null 并有说明。异步父子跨度不要求时间包含。截止时未完成标 endKnown=false、outcome=unknown；不是用户取消。`executeWallMs` 是 pi 提供的独立 execute 时长，可跨出观测窗口，不能用来倒推精确起点。
- `extensions.calls = completed + truncated`（三项已知时）。P95/max 只来自完整调用的有界直方图，不从慢调用明细推算。墙钟累计包含 await、允许重叠，不称独占 CPU。
- loop 数量为零或未知时，所有分位数为 null。分位数保持 P50≤P95≤P99≤max。不平均分段分位数。<100 样本的 P95、<1000 样本的 P99 在质量中警告。
- CPU 每个 self 样本只进入一个桶：idle / gc / probe / core / extension / unattributed。桶计数和权重必须守恒，权重误差容限 0.01ms。idle 不参与非空闲占比，probe 不能隐去。权重是 timeDelta 采样估计，不是 OS CPU 时钟；共享依赖不猜归属。
- 趋势区间不能倒序或重叠；gap 或 null 断线。RSS 为十进制 MB，CPU% 单核归一化，可超过 100%。GC 是累计观测时长，不自动等于暂停时长。
- findings 只使用存在的引用；sampled 需要非空 CPU 样本，timed 需要已知计时依据。无时间对齐不输出精确时点的 CPU 因果结论。
- overhead 为 not-measured/measured/inconclusive，不能将另一环境的基准充作本次录制。measured 至少每组 20 次。当前实验状态与开销结果见 verification 文档。
- retention 公开主动省略与保留数量；不混同意外传输丢弃。报告超过 1MiB 时先裁减明细并清理引用，仍超限则失败，绝不输出截断 JSON。

## Wire v1

仅父子专用 Node IPC，stdout/stderr 不承载诊断内容。每条消息有 wireVersion/runId/captureId/generation/requestId/type；尚未分配窗口的请求 captureId=null。只有匹配请求的 `started` 才激活预留窗口；会话切换或请求超时时，探针发送 `cancel-start` 释放预留。固定消息和记录字段见 `src/protocol.js`。

候选记录入队前分配序号；溢出留下缺号，所有 sources/metrics/stats/quality 共用同一队列。每批最多 256 条、64KiB，队列最多 4096 条和 1MiB，仅一个未 ACK 批次。控制器待写预算也为 1MiB，ACK 在顺序写入后发出，但不是 fsync。跨窗口消息不授信。2 秒未 ACK 请求停采；停止冲刷也为 2 秒软截止。主线程阻塞可能延迟停止。

原始保存核对最终序号、丢弃数、探针质量告警和文件校验信息；离线分析另核对窗口身份/结束时刻、profile 元数据顺序/字节数及实际文件 hash，成功后才发布聚合报告。没有尾消息，droppedEvents=null。原始 events 上限 16MiB、profile 32MiB。这不是对 V8 对象堆分配的硬内存保证，也不是对同进程恶意扩展的沙箱。

## 查看器

直接打开 `viewer/dashboard.html`，手动导入 ≤1 MiB 聚合 JSON；不读取原始 profile，不联网，不用浏览器持久化。`PiPerfView.load(object)` 校验后替换；`getReport()` 和紧凑 JSON 导出保留原始时间坐标及 v2 的全部质量字段。图表以本次采集起点为零，导出遵守同一文件大小上限。非法输入保留旧报告。数据只能证明报告的声明，不能认证真实性。
