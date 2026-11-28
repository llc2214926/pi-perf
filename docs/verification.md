# Pi 1.7.0+ 兼容性与验证

`pi-perf` 的录制和插桩要求 **Pi 1.7.0 或更新的正式版**，且只允许匹配已验证指纹的 npm JavaScript 构建。版本门槛不等于放行构建。旧报告仍可离线读取，不需要重做录制。

| 目标 | `doctor` | `prepare` / `record` |
| --- | --- | --- |
| 官方 Pi 1.7.0 npm JS 构建 | 检查原版或已准备的隔离构建 | 匹配固定指纹时可用；录制仍需真实终端和 `--experimental` |
| 其他 1.7.0+ 构建 | 仅只读检查 | 未验证，拒绝执行 |
| Pi <1.7.0 或预发布版 | 可读取普通 JS 构建并报告不在支持范围 | 拒绝执行，包括此前支持的诊断构建 |

原生二进制、shell 启动器及旁路 unbundled CLI 不受支持。向 `--pi` 传入 npm 包目录或 `package.json` 中指定的实际 JavaScript 入口。

`inSupportedRange` 仅表示满足版本门槛；`publicAvailable` 要求实际版本、入口、runtime 和主 bundle 一致。`boundariesAvailable` 仅表示静态匹配隔离构建；是否真正接入以此次报告的 capability 为准。任意回调不全覆盖，`fullAvailable` 始终为 false。

## Pi 1.7.0 构建指纹

| 字段 | 官方 npm JS 构建 |
| --- | --- |
| 入口 `dist/bundle/cli.js` SHA-256 | `e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774` |
| `dist/bundle/cli-runtime.js` SHA-256 | `9670d388c463a76c2636b7f2ccc275f0f12a71cbf94c11aac5e4268730d76376` |
| 主 bundle | `dist/bundle/chunks/chunk-Q6QBNASS.js` |
| 原 bundle SHA-256 | `d4a719850db037494812e37ee19f73e61fd141a67d7e7e5149a4bf137a24a00e` |
| 插桩 bundle SHA-256 | `30463ac9974f6375cd1a788d6744efbbd5f57b99e21641020c7edf56128a19c1` |

已有的 1.7.0 隔离诊断构建无需重做。构建清单中的旧适配器标识用于保持已固定的插桩协议和字节，不表示支持更早的 Pi。清单不是信任依据；改写其中的版本或 hash 不能绕过真实代码匹配。`prepare` 复制完整依赖树，不硬链接原安装，拒绝越界或绝对 symlink。

## 已验证与未验证

在 macOS arm64、Node 24.19.0 上，使用官方 1.7.0 npm JS 构建，原版和隔离构建均通过无 TTY 的离线接入。仅匹配 1.7.0 实际使用的 AST 形式，命中计数和插桩字节不变。

- 126 个原版/插桩边界等价案例，覆盖等待、回调、快捷键和渲染器。
- 原版入口、关闭探针的隔离入口、公共 light/CPU、插桩 light/CPU 共 6 次受控运行，4 份完整录制。公共模式不冒充边界采集。
- 真实录制仍需要用户在独立终端自行验收；未实测 TTY、作业控制或 1.7.0 录制性能开销。旧版[基准](benchmark.md)和[历史报告](design/verification-pi-1.4.0.md)不外推到 1.7.0。

## 覆盖边界与安全

- 观测 15 个事件等待点、导入/工厂/命令/工具边界、8 个同步渲染调用和快捷键边界，以及进程 CPU、RSS、GC、事件循环延迟。可选 CPU profile 只覆盖主 isolate。
- 不覆盖所有回调、event bus、Markdown transformer、worker、子进程、可信输入就绪或首帧。墙钟包括等待；CPU 时间轴不是精确因果叠图。哈希仅覆盖固定入口/runtime/主 bundle，不认证整个依赖树，更不隔离同进程扩展。
- 目录 0700、文件 0600；不覆盖旧产物。传输和文件均有界，拒绝链接或非普通目标；缺尾、缺失 profile、资源溢出不会变成完整录制。捕获不含模型/工具正文、按键或完整命令行；原始 CPU profile 仍应私有保存，分享前人工审查。

停止使用独立入口即可回到原 Pi。普通 Pi 不自动加载 `pi-perf`，无需恢复全局设置。产品使用见 [README](../README.md)。
