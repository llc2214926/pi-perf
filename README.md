# pi-perf

显式启用、只在本机工作的 Pi 性能诊断原型：短窗口采集 → 聚合 JSON → 离线 HTML。普通 `pi` 不加载本工具。

> **当前是实验版本，不是已验收的交互诊断入口。**
> 兼容目标为 **Pi ≥1.5.0，已移除 1.4.x 的录制/构建支持**。已验证 1.5.0、1.5.2、1.6.0、1.6.1 固定 bundle 的无 TTY 受控接入与边界等价；真实 TTY/作业控制尚未验收，1.5.x 的启动与高频 CPU 开销准入失败，1.6.0 / 1.6.1 未做开销准入。旧版基准不外推到新版本。详见 [验证与限制](docs/verification.md)、[基准状态](docs/benchmark.md)。没有发布到 npm，也没有安装或启用到日常 Pi。

## 能回答什么

- 哪些**已测**扩展导入、factory、回调边界墙钟较长。
- 录制窗口的进程 CPU、RSS、事件循环延迟与累计 GC 观测时长。
- 主 isolate 的 CPU self 样本落在哪些明确来源、核心、探针或未归因部分。
- 覆盖、未知值、丢样、截断和保留策略是什么。

不生成“最卡扩展”综合分数；墙钟包含等待，不等于主线程阻塞。没有输入可用/首帧里程碑，不自动修复、禁用、回放工具或发送模型请求。

## 本地使用

要求 Node ≥22.19.0；**实测为 macOS arm64 / Node 24.22.2、24.22.3 / Pi 1.5.0、1.5.2、1.6.0、1.6.1 的固定 JS bundle**。最低版本门槛不等于自动支持所有未来版本：其他 1.5.0+ 构建须先验证，当前只允许只读 doctor，不放行录制或插桩。预发行版、原生二进制、shell launcher、另一份 unbundled CLI 也不在支持范围。

仓库已有依赖后：

```sh
npm run build
npm run check
node src/cli.js --help
node src/cli.js doctor --pi /path/to/node_modules/@earendil-works/pi-coding-agent
```

`doctor` 只读 package/bin 和 hash，不执行 Pi、加载用户扩展、安装、下载或升级。`inSupportedRange` 仅表示版本达到最低门槛；`publicAvailable` 表示已验证的固定代码匹配；`boundariesAvailable` 表示已匹配隔离构建，**不是当前运行接入证明**。`fullAvailable` 始终 false，因为任意回调仍不全覆盖。

### 离线报告（现在可独立使用）

手动打开 `viewer/dashboard.html`，导入 ≤1 MiB 的 `report.json`。支持旧 v1 示例和真实 v2；历史 1.4.0 报告仍可离线读取，这不表示支持启动 1.4.0。不自动读取相邻文件，不联网、不上传、不持久化。错误导入保留上一个报告。

```sh
node src/cli.js analyze /path/to/run/capture-id --out /path/to/new-report-directory
```

输入必须是控制器保存的 capture 目录，不是会话目录、普通 Pi 会话 JSONL 或任意 `.cpuprofile`。省略 `--out` 时写入 capture 目录；已有同名产物会拒绝覆盖，重新分析请指定新目录。

### 隔离边界构建（显式操作）

```sh
node src/cli.js prepare --pi /path/to/pi-package --out /path/to/new-isolated-build
```

复制原安装所在的整个 `node_modules`，只修改复制后的固定主 bundle；不硬链接到原安装，不改全局 CLI。目标目录须全新、父目录已存在、位于原依赖树之外。外部/绝对依赖 symlink、非普通文件或未知 hash 会拒绝；不会自动下载缺失依赖。产物可能较大，会复制完整依赖树，空间随原安装变化。

原 bundle、CLI、runtime 和插桩后 bundle 均固定 SHA-256；构建清单不能自报另一个 hash 绕过检查。此检查不认证整个依赖树，也不是同进程扩展的安全沙箱。

### 实验录制（尚不推荐日常使用）

仅在知悉上述限制、准备做终端验收时，在用户自己的真实终端显式运行：

```sh
node src/cli.js record --experimental \
  --pi /path/to/pi-package-or-isolated-build-package \
  --out /path/to/new-private-run --duration 30s -- <原 Pi 参数>
```

加 `--cpu` 启用 CPU 采样；默认轻量，默认 30s、上限 60s。已有 profiler/debug 冲突会拒绝或降级；不会开启调试 TCP 端口。进程内其他 inspector session 无法可靠探测，只能在专用、无其他 profiler 的诊断会话使用 CPU 模式。

- CLI 要求 stdin/stdout 是真实 TTY，拒绝 print/JSON/RPC、help/version、包管理/认证/配置/导出调用。不伪造 TTY。
- `--` 后按参数数组传递，不经 shell；原初始提示词仍有原来的执行含义，**这可能请求模型**。工具不会替你选择或回放提示词。
- 保持 cwd、现有环境和信任策略；只给本次子进程加 preload 与显式 `--extension` 桥。不会默认屏蔽你的扩展。`--offline` 也不是阻止任意扩展联网的沙箱。
- 定时停止是软截止；主线程阻塞会延迟停止。停止只停诊断，不取消用户操作、不杀 Pi。重分析默认等 Pi 退出后才做。
- 运行时命令无冲突时提供 `/perf-start`、`/perf-stop`、`/perf-status`。同一会话只串行录制；上一窗口完成落盘后才准备下一窗口，最多 128 个窗口。reload/会话切换结束当前 epoch，不自动续录。
- 诊断停止后已加载模块/禁用检查仍在内存；完全零加载需退出诊断会话，再用原 `pi` 入口。

## 产物与隐私

每个会话/窗口目录初始 0700，文件 0600。排他创建，不覆盖旧产物；保留 `.partial` 暂存硬链接，最后以 manifest 表示发布完成；不自动清理历史文件。

```text
run/capture-id/
  events.jsonl          # 私有元数据，不含提示词/工具正文
  cpu.cpuprofile        # 可选；原始路径和函数名可能敏感
  profile-meta.json     # 可选；实际 CPU 启停/写出边界
  manifest.json         # 原始库存、校验和、完整性
  report.json           # 脱敏聚合；查看器输入
  summary.md
  trace.json
  analysis-manifest.json
```

不采集按键、ANSI 终端全文、完整命令行、工具参数/结果、模型正文或环境变量全量。聚合路径替换 home/project/pi/probe 根；未映射绝对路径只留 `<external>/文件名`。文件名、自定义名称与任意文本仍可能敏感，分享前需要人工审查。**不要默认分享整个原始目录。**

## 停用 / 回退

停止使用独立入口即可；下一次直接运行原 `pi`。没有 alias、全局 `NODE_OPTIONS`、autoload 或 Pi 配置需要恢复。本工具不改系统代理/VPN，不主动启动浏览器或抢占焦点。需要移除独立目录时，由用户选择保留报告并移动到废纸篓，不自动删除。

## 工程资料

- [验证、能力矩阵与未通过门槛](docs/verification.md)
- [基准状态与旧版历史方法](docs/benchmark.md) / [新目标开销状态](docs/benchmark-results.json) / [历史 1.4.0 数值](docs/design/benchmark-pi-1.4.0.json)
- [报告/传输契约](docs/contract.md) / [v2 schema](docs/report-v2.schema.json)
- `docs/design/` 是实施前设计档案，不是当前能力清单。

单包 Node ESM，仅依赖固定 `acorn` 做隔离构建 AST 插桩。查看器使用同一报告校验器，运行 `npm run build` 同步。所有本地测试、负载和 mock 在 `.local/verification/`，按本机规则不暂存、不提交、不打包。
