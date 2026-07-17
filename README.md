<div align="center">

# Tabbit Codex Plugin

Use Codex with the tabs, accounts, and sessions already open in Tabbit Browser.

让 Codex 直接使用你在 Tabbit 浏览器中已经打开的标签页、账号和登录状态。

[English](#english) · [简体中文](#简体中文)

![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-blue)
![Runtime](https://img.shields.io/badge/Node.js-22%2B-339933)

</div>

---

## English

The Tabbit Codex Plugin connects Codex to your existing Tabbit Browser through
the official Codex Chrome Extension. You can inspect open tabs, navigate pages,
and work with sites where you are already signed in—without opening a separate
browser session.

### Highlights

- Uses your existing Tabbit tabs, cookies, extensions, and signed-in sessions.
- Supports the stable and development variants of Tabbit on macOS and Windows.
- Remembers an explicit app choice when more than one Tabbit variant is
  installed.
- Refuses to connect when an extension connection could belong to Chrome or
  another Tabbit variant.
- Works through the official Codex browser integration.

### Requirements

- macOS or Windows
- The Codex desktop app with its official Chrome plugin installed
- The official Codex Chrome Extension installed and enabled in Tabbit Browser
- Node.js 22 or newer (contributors only)

### Installation

Register this repository as a Codex plugin marketplace, then install the
plugin:

```bash
codex plugin marketplace add Tabbit-Browser/tabbit-codex-plugin
codex plugin add tabbit@tabbit-marketplace
```

For a local checkout, use:

```bash
git clone https://github.com/Tabbit-Browser/tabbit-codex-plugin.git
codex plugin marketplace add ./tabbit-codex-plugin
codex plugin add tabbit@tabbit-marketplace
```

Start a new Codex task after installation so the `@tabbit` skill is loaded.

### Usage

Mention `@tabbit` in a prompt and describe what you want to do:

```text
@tabbit show my open tabs
@tabbit open the project dashboard
@tabbit summarize the page in my active tab
@tabbit settings
```

If several Tabbit variants are installed, name the one you want to use, for
example:

```text
@tabbit use TabbitDev and show my open tabs
```

Supported app names are `Tabbit Browser`, `TabbitDev Browser`, `Tabbit`, and
`TabbitDev`.

### Safe browser selection

The plugin identifies the selected Tabbit installation and verifies that the
extension connection belongs to its browser profile. It uses the extension
instance identity together with the profile path and user-data directory; it
does not select a browser from its display name alone.

If that identifying information is missing, stale, duplicated, or also matches
Chrome, the plugin stops instead of choosing a browser. When the correct
connection is still starting, discovery is retried for a short, bounded period
before an error is reported.

### Platform notes

- **macOS:** the plugin validates the official native-messaging manifest and
  copies it into the selected Tabbit app's own configuration directory. The
  Chrome manifest and host executable are not modified.
- **Windows:** Tabbit and Chrome resolve the official native-messaging host
  from the same Windows registry location, so no per-app manifest copy is
  needed. This path is covered by automated tests, but broader testing on real
  Windows installations is still welcome.

If the official browser integration is missing or invalid, reinstall the
official Chrome plugin from Codex and try `@tabbit` again.

### Known limitation

If the official Codex extension is enabled in both Chrome and Tabbit, the
official `@chrome` integration may see both extension connections and select
Tabbit. This plugin prevents `@tabbit` from falling back to Chrome, but it
cannot change how the separate `@chrome` integration chooses a browser.

If strict separation is required, keep the official extension integration
enabled in only one browser at a time.

### Troubleshooting

Run `@tabbit settings` to inspect the detected app, extension, and native-host
state. For detailed recovery steps, see the
[troubleshooting guide](plugins/tabbit/docs/tabbit-troubleshooting.md).

### Development

Run the test suite from the plugin directory:

```bash
cd plugins/tabbit
npm test
```

The main project files are:

```text
.agents/plugins/marketplace.json  Marketplace entry
plugins/tabbit/.codex-plugin/     Plugin manifest
plugins/tabbit/skills/            Codex workflow and safety rules
plugins/tabbit/scripts/           Setup, detection, and browser selection
plugins/tabbit/docs/              Troubleshooting documentation
plugins/tabbit/assets/            Plugin icons
```

### Contributing

Contributions are welcome. Please keep pull requests focused, add tests for
behavior changes, and run `npm test` before submitting.

---

## 简体中文

Tabbit Codex Plugin 通过官方 Codex Chrome 扩展，把 Codex 连接到你正在
使用的 Tabbit 浏览器。它可以查看已打开的标签页、操作网页，并继续使用现有
的登录状态，不需要另开一个浏览器会话。

### 主要特点

- 直接使用现有的 Tabbit 标签页、Cookie、扩展和登录状态。
- 支持 macOS 和 Windows 上的稳定版及开发版 Tabbit。
- 安装了多个 Tabbit 版本时，会记住你明确选择的应用。
- 无法确认扩展连接属于目标 Tabbit 版本时会停止，不会误连 Chrome 或其他
  Tabbit 版本。
- 通过官方 Codex 浏览器集成连接。

### 环境要求

- macOS 或 Windows
- Codex 桌面端及其官方 Chrome 插件
- 已在 Tabbit 浏览器中安装并启用官方 Codex Chrome 扩展
- 参与开发需要 Node.js 22 或更高版本

### 安装

把这个仓库添加为 Codex 插件源，然后安装插件：

```bash
codex plugin marketplace add Tabbit-Browser/tabbit-codex-plugin
codex plugin add tabbit@tabbit-marketplace
```

如果要使用本地代码，可以执行：

```bash
git clone https://github.com/Tabbit-Browser/tabbit-codex-plugin.git
codex plugin marketplace add ./tabbit-codex-plugin
codex plugin add tabbit@tabbit-marketplace
```

安装完成后，请新建一个 Codex 任务，让 `@tabbit` 技能完成加载。

### 使用方法

在提示词中提到 `@tabbit`，然后直接描述你想做的事情：

```text
@tabbit 显示我打开的标签页
@tabbit 打开项目控制台
@tabbit 总结当前标签页
@tabbit settings
```

如果安装了多个 Tabbit 版本，请在提示词中写明目标应用，例如：

```text
@tabbit 使用 TabbitDev，显示我打开的标签页
```

支持的应用名称包括 `Tabbit Browser`、`TabbitDev Browser`、`Tabbit` 和
`TabbitDev`。

### 安全的浏览器选择

插件会先识别目标 Tabbit 应用，再确认扩展连接确实属于该应用的浏览器配置。
判断时会同时校验扩展实例标识、配置文件路径和用户数据目录，不会只根据连接的
显示名称进行选择。

如果识别信息缺失、过期、重复，或者同一个标识也出现在 Chrome 中，插件会直接
停止，而不是猜测应该连接哪个浏览器。如果正确的连接仍在启动，插件会在
一个较短且有上限的时间内重试，之后再报告错误。

### 平台说明

- **macOS**：插件会先校验官方原生消息配置文件（manifest），再把它复制到所选
  Tabbit 应用自己的配置目录，不会修改 Chrome 的配置文件或宿主程序。
- **Windows**：Tabbit 和 Chrome 从同一个 Windows 注册表位置查找官方原生消息
  宿主，因此不需要为每个应用复制配置文件。相关逻辑已有自动化测试覆盖，也欢迎
  在更多真实 Windows 环境中验证并反馈。

如果官方浏览器集成缺失或无效，请从 Codex 重新安装官方 Chrome 插件，然后再次
尝试 `@tabbit`。

### 已知限制

如果 Chrome 和 Tabbit 同时启用了官方 Codex 扩展，官方 `@chrome` 集成可能会
看到两个扩展连接，并选中 Tabbit。本插件能保证 `@tabbit` 不会回退到
Chrome，但无法改变另一个 `@chrome` 集成本身的选择逻辑。

如果必须严格隔离，请不要同时在两个浏览器中启用官方扩展集成。

### 故障排查

运行 `@tabbit settings` 可以查看识别到的应用、扩展和原生宿主状态。更完整的
恢复步骤请参考[故障排查指南](plugins/tabbit/docs/tabbit-troubleshooting.md)。

### 开发

在插件目录中运行测试：

```bash
cd plugins/tabbit
npm test
```

主要目录如下：

```text
.agents/plugins/marketplace.json  Marketplace 入口
plugins/tabbit/.codex-plugin/     插件清单
plugins/tabbit/skills/            Codex 工作流与安全规则
plugins/tabbit/scripts/           初始化、环境检测与浏览器选择
plugins/tabbit/docs/              故障排查文档
plugins/tabbit/assets/            插件图标
```

### 参与贡献

欢迎提交 Issue 和 Pull Request。请尽量保持改动聚焦，为行为变化补充测试，并在
提交前运行 `npm test`。
