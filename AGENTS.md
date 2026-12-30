# Nibelle 工作区

Nibelle 是为 AI 设计的矢量绘画引擎。开放中心线和笔刷描述运笔，闭合色面表达设色，Shader 表现材质和光影。AI 通过 CLI 渲染和检查画稿，再按结果修改。Studio 与 CLI 共用 Rust/wgpu 绘制核心，仅由 GPU 出图，GPU 不可用时报告错误。临摹是其中一种应用，支持原尺寸对照。

## 目录导航

- `renderer/` 维护 Nibelle Engine、`.nibl` 作品包、WGSL 与共用笔库及构建脚本。原生 CLI 的 `ref`、`compare`、`diagnose` 在 `renderer/gpu/src/analysis/` 实现。改动 Rust 后按目标运行 `renderer/build.py --native` 或 `--web`。
- `app/` 包含工作台、CLI 开发入口、测试和示例。`app/cli/` 与 `app/quality/` 中的 Python 评估模块仅用于开发对照，不随 Skill 分发。画布工具、点选与选中轮廓在 `app/studio/canvas-tools/`，图层面板在 `app/studio/layer-panel/`，侧栏笔刷页在 `app/studio/brush-panel/`。工作台入口是 [app/studio/index.html](app/studio/index.html)，界面改动后直接刷新，回归测试和测速脚本通过 [studio-entry.cjs](app/tests/studio-entry.cjs) 定位入口。
- `nibelle/` 存放通用绘画 Skill、原生 CLI 启动器和平台程序。用 Nibelle 创作、临摹或改稿前先读 [SKILL.md](nibelle/SKILL.md)。修改这套说明时先读[绘画技能维护](#绘画技能维护)。
- [Pages 工作流](.github/workflows/pages.yml) 校验 `app/studio/`，在发布副本的「关于」中加入提交链接。目录内只放可公开的运行文件。示例名称、顺序和署名在入口的 `exampleCatalog` 中维护，资源放在 `app/studio/examples/`。
- [发布版本](app/cli/README.md#发布版本) 分开维护。Skill 改 [SKILL.md](nibelle/SKILL.md) 的 `metadata.version`，Studio 改 [package.json](app/package.json) 的 `version`，Engine 改 [Cargo.toml](renderer/gpu/Cargo.toml) 的 `package.version`。提交前用 `python -B renderer/release_version.py` 同步，`--check` 只校验。更新 Studio 内置引擎时运行 `python -B renderer/build.py --web`。
- 在 [app/studio/index.html](app/studio/index.html) 的 `releaseNotes` 中分组件维护更新日志，各组按发布日期倒序排列。每版优先写 2 至 4 条用户可感知的变化，每条一句话。Studio 和 Engine 分别覆盖当前工作台和实际内置的 WASM 版本。Skill 只收录 GitHub 已公开的版本，用对应的 `tag` 提供下载入口。运行 `python -B .github/scripts/verify_studio.py` 校验。
- [五平台原生构建](app/cli/README.md#五平台原生构建) 记录 CLI 的交叉构建、分发和验收范围。在干净工作区运行 `python -B renderer/package_release.py --build` 编译并校验五个平台的 CLI，再打包 Skill。仅升 Skill 版本且程序的源码指纹匹配时，可省略 `--build`。提交号只写入 ZIP 和 Pages 副本。

## 文档维护

- [开发笔记.md](开发笔记.md) 按时间记录重要功能的新增、调整和移除。功能落地时追加北京时间（YYYY-MM-DD）和具体变化，跳过琐碎修改、临摹过程与出图记录。
- [功能文档.md](功能文档.md) 描述当前项目的用途、结构、入口和功能。功能、命令、目录或工作方式有变动时，当次检查全文，改写受影响的段落和示例，删除失效说明，补齐新行为。
- 完成改动前核对以上两份文档。项目定位或根目录布局变化时也同步更新本页。

## 绘画技能维护

修改 `nibelle/` 中的流程、提示词或参考指南时，遵循以下约定。

- **融入现有流程。** 先找出建议会改变哪一步的判断，重写或合并该阶段的原段落。已有说明足够就沿用，避免在文末逐条堆积复盘意见。
- **从个案提炼通则。** 写清适用条件、判断依据和适用边界，再用一个短例说明。换一种画风或材质检验这条规则。例如，通则可以要求观察明暗交界的位置和宽度，窄亮芯则是缎面反光的一个例子。
- **长提示词按主题拆分。** 主文保留共用流程、选择条件和链接。将详细说明和命令放进 `references/` 下对应的专题文件。已有同主题文件就合并进去，新主题单独建文件。原图对齐、同框复比和原图修复归入[临摹指南](nibelle/references/redraw.md)。入口描述和默认提示要同时适合无图创作、临摹与局修。
- **保持总分结构。** 开头交代目标与交付物，再总述流程，按实际作画顺序展开。验收说明要让读者知道看哪里、按单笔还是整组判断、何时可以停。误差和路径数辅助比较，取舍以原尺寸外观和可编辑性为准。

## 工作约定

- 使用中文回复，逐张查看图像，浏览器优先用 Codex 内置浏览器。较大阻塞需要换用效果较差的方案时，先与用户确认。
- Windows 默认用 PowerShell 7 和原生 cmdlet，避免混用 Bash 语法。脚本设置 `$ErrorActionPreference = 'Stop'`，原生命令后检查 `$LASTEXITCODE`。文本显式用 UTF-8。搜索限于工作区或指定目录，移动和删除用 `-LiteralPath`，递归操作前核实绝对路径。全局安装、系统设置和全局 Git 配置须经确认。
- 界面说明只保留辨认状态和完成操作所需的文字。
