# Ponytail for DeepSeek Harness (DSH)

> 上游项目：[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)（MIT，作者 Dietrich Gebert 与贡献者）。
> 本仓库是它的 **DSH 适配版**（独立公开仓库；上游跟踪 fork 见 [KratosLee-6/ponytail](https://github.com/KratosLee-6/ponytail)），在保留上游全部内容的基础上，新增一个 DeepSeek Harness (DSH) 插件层。npm 包名：`dsh-ponytail-kratos`。
> 上游原版 README 见 [README.upstream.md](README.upstream.md)。

## 项目介绍

Ponytail 让 AI 编程 Agent 像一位「最懒的资深开发」思考：**最好的代码是没写出来的代码**。
它要求 Agent 先看清楚要改的地方（调用方、测试、fixture、配置、导出），然后按顺序取「第一个能完整工作的最小方案」：

1. 这个功能需要存在吗？不需要的选项、灵活性和抽象直接不做；
2. 仓库里已有现成的实现或模式？照着用；
3. 标准库 / 平台原生能力能解决？优先用；
4. 已安装的依赖能解决？用，绝不为几行代码加依赖；
5. 能一行写清楚？一行；
6. 否则写最少且能工作的代码。

同时**不砍**：信任边界上的校验、防数据丢失的错误处理、安全、可访问性，以及用户明确要求的功能。有三个等级：**lite / full（默认）/ ultra**。

上游在 Claude Code 上用 39 个任务自测（Opus 5.5，每任务 5 次）：代码行数约为不用时的 **47%–52%**，输出 token 约 **55%–57%**，成本约 **74%–84%**，耗时约 **59%–62%**；6 个安全类任务 30 次运行全部通过。详见上游 `benchmarks/`。

### 这个 fork 为 DSH 做了什么

- **系统提示词注入**：按当前会话的等级，把上游规则（`skills/ponytail/SKILL.md` 经上游 `filterSkillBodyForMode` 过滤后）作为 DSH 系统提示词小节 `ponytail:instructions` 注入；`off` 时撤下。
- **`/ponytail` 命令**：
  - `/ponytail lite|full|ultra|off`：切换当前会话等级；
  - `/ponytail status`：查看当前与默认等级；
  - `/ponytail default <mode>`：把默认等级写回上游配置文件（`$XDG_CONFIG_HOME/ponytail/config.json`，默认 `~/.config/ponytail/config.json`）；
  - 无参数：已开启时等同 `status`，`off` 时按默认等级开启。
- **自然语言关闭**：与上游一致，当用户整条消息仅为 `stop ponytail` 或 `normal mode` 时，自动关闭当前会话的 Ponytail 模式。
- **内置技能**：把上游 7 个技能注册为 DSH runtime skills，模型可用 `skill` 工具加载，用户也可以直接输入 `/ponytail-review` 等调用：
  `ponytail`、`ponytail-review`、`ponytail-audit`、`ponytail-debt`、`ponytail-gain`、`ponytail-help`、`ponytail-task-to-pr`。
  其中 `ponytail-task-to-pr` 保持上游 `disable-model-invocation` 设定，仅允许用户显式调用；`ponytail` 由 `/ponytail` 命令负责切换，因此不暴露为用户技能命令。
- **复用上游逻辑**：等级规范化、默认值优先级（`PONYTAIL_DEFAULT_MODE` > 配置文件 > `full`）、指令过滤直接 `require` 上游的 `hooks/ponytail-config.js` 与 `hooks/ponytail-instructions.js`，规则文本只有上游一份，不复制不改写。

## 安装

要求：DSH `^0.3.0-rc.4`（见 `package.json` 的 `engines.dsh`）、Node.js >= 20。无额外 npm 依赖。

### 方式一：DSH 插件界面

1. 先克隆本仓库（或下载到本地）：`git clone https://github.com/KratosLee-6/dsh-ponytail.git`
2. 打开 DSH → **插件** → **+ 添加插件**，输入本地目录路径（如 `/path/to/ponytail`）或仓库地址安装。
3. 重启 DSH（或按界面提示重新组合 profile），在插件列表中确认 `Ponytail` 已启用。

### 方式二：命令行

```bash
git clone https://github.com/KratosLee-6/dsh-ponytail.git
dsh plugin --profile web add ./ponytail
# 如果 pnpm 报 ERR_PNPM_ADDING_TO_ROOT，在命令末尾加 -w：
# dsh plugin --profile web add ./ponytail -w
```

安装后重启 DSH 服务即可生效。新开一个会话，系统提示词里会出现 `PONYTAIL MODE ACTIVE — level: full` 及对应规则，说明已加载。

> npm 包名 `dsh-ponytail-kratos`；发布到 npm 后也可以直接 `dsh plugin --profile web add dsh-ponytail-kratos`。DSH Go 市场上架准备与本地扫描报告见 [`docs/dsh-go-market.md`](docs/dsh-go-market.md)。

## 使用

- 默认等级 `full`，每个新会话自动生效。
- 切换当前会话：`/ponytail lite`、`/ponytail full`、`/ponytail ultra`；关闭：`/ponytail off`。
- 查看状态：`/ponytail` 或 `/ponytail status`。
- 设定默认：`/ponytail default lite`（写入上游共享配置文件，新会话生效）。
- 技能命令：`/ponytail-review`、`/ponytail-audit`、`/ponytail-debt`、`/ponytail-gain`、`/ponytail-help`、`/ponytail-task-to-pr`；模型在任务匹配时也会自动调用相应技能。

### 配置

插件行 id 为 `ponytail`，默认无需配置。如需固定默认等级（优先于环境变量和上游配置文件），在你的 profile patch 中覆盖该行的 `config`：

```yaml
- id: ponytail
  name: 'dsh-ponytail-kratos/dsh'
  config:
    defaultMode: full   # off | lite | full | ultra
```

也可以沿用上游方式：环境变量 `PONYTAIL_DEFAULT_MODE=ultra`，或 `~/.config/ponytail/config.json` 里写 `{"defaultMode":"ultra"}`。

## 与上游的差异与限制

- 本 fork 只适配了 DSH 的提示词注入、`/ponytail` 命令与技能注册；**未**适配状态栏 band、成本看板、webhook、Claude Code hooks/statusline、Pi/Hermes 扩展、OpenCode 插件等平台专有能力（上游相关文件仍在仓库中，供原平台使用，DSH 不会加载）。
- 等级是会话内存状态（按会话对象保存），重启 DSH 后回到默认等级；`/ponytail default` 写入的是上游共享配置文件。
- 提示词与技能内容跟随本仓库中的上游快照（v5.4.0）。

## 实现文件

| 路径 | 作用 |
| --- | --- |
| `dsh/index.mjs` | DSH Host 插件：注册系统提示词小节、`/ponytail` 命令、7 个 runtime skills |
| `dsh/cordis.patch.yml` | bundle patch：向 profile 插入 `ponytail` 插件行 |
| `dsh/locale/en.json`、`dsh/locale/zh.json` | 插件在 DSH 插件管理器中显示的名称与说明 |
| `tests/dsh.test.js` | 适配层测试：技能解析、等级切换、命令语法、默认值持久化、配置校验 |
| `assets/logo-dark.png` | 复用上游 logo 作为插件图标（MIT） |
| `docs/dsh-go-market.md`、`docs/dsh-go-market-entry.json`、`docs/dsh-go-market-local-scan.json` | DSH Go 市场上架条目、离线扫描报告与发布步骤 |

## 致意 / Acknowledgements

- 规则、7 个技能原文、配置与指令过滤钩子脚本均来自上游项目 **[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)**，作者 **Dietrich Gebert** 及所有贡献者，以 **MIT License** 发布。本 fork 未改动上游规则与技能文本，仅新增 DSH 适配层与 README/测试。
- 特别感谢上游对「少写代码、能不做就不做」的清晰表述和大量实测数据。
- 本项目同样以 MIT License 发布，见 [LICENSE](LICENSE)。

## English summary

A fork of [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) that adds a **DeepSeek Harness (DSH)** plugin layer. It injects the mode-filtered Ponytail instructions into the DSH system prompt, provides the `/ponytail [lite|full|ultra|off|status|default <mode>]` command, and registers the seven bundled skills as DSH runtime skills (`/ponytail-review`, `/ponytail-audit`, ...). Upstream rules, skills, and hook scripts are reused unchanged under the MIT License. Requires DSH `^0.3.0-rc.4`. Install from a local clone via **Plugins → Add plugin** or `dsh plugin --profile <profile> add ./ponytail` (add `-w` when pnpm asks). The original upstream README is kept as `README.upstream.md`.
