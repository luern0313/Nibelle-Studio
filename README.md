<div align="center">

<img src="docs/readme/nibelle-banner.webp" alt="Nibelle Banner，朝颜花与银发少女从蓝紫色线稿过渡到完整设色" width="100%">

<h1>
  <img src="docs/readme/logo.png" alt="" width="96" height="96"><br>
  Nibelle
</h1>

[![Studio WebGPU](https://img.shields.io/badge/Studio-WebGPU-514BE8?style=flat-square)](<app/Nibelle Studio.md>)
[![CLI Rust](https://img.shields.io/badge/CLI-Rust-176D83?style=flat-square)](app/cli/README.md)
[![Shader WGSL](https://img.shields.io/badge/Shader-WGSL-7652B6?style=flat-square)](nibelle/references/shader-workflow.md)
[![License MIT](https://img.shields.io/badge/License-MIT-26845B?style=flat-square)](LICENSE)

<h4>为 AI 设计的矢量绘画引擎</h4>

**[下载 Skill](https://github.com/luern0313/Nibelle-Studio/releases)**　**[在线打开 Nibelle Studio](https://luern0313.github.io/Nibelle-Studio/)**

</div>

---

## 为什么使用 Nibelle

Nibelle 在 SVG 的基础上加入了 **画笔** 和 **Shader** 等，尽可能使画稿简洁优雅，每一笔可解释、可编辑。一份 `.nibl` 画稿保留了图层、路径、画笔参数和 Shader。

|                         只看线稿                          |                线稿、上色和高光                |
|:-----------------------------------------------------:|:--------------------------------------:|
| ![《朝颜》的眼部线稿，显示睫毛、瞳孔轮廓和虹膜的放射状细纹](docs/readme/eye-ink.png) | ![恢复上色和高光后的青绿色眼睛](docs/readme/eye.png) |

## 画笔

|             SVG 等宽描边              |                    加上笔压                    |               带有断墨效果的干铅笔                |
|:---------------------------------:|:------------------------------------------:|:---------------------------------------:|
| ![等宽的曲线](docs/readme/uniform.png) | ![轻落笔，逐渐加重，末端提尖](docs/readme/pressure.png) | ![带有纸纹和断墨的干铅笔笔迹](docs/readme/sweep.png) |

这三笔的路径完全相同。路径记录线条位置和走向，画笔控制线条的粗细和着墨量。想让发梢收得更尖，可以只调末段的笔压，保留发丝原来的弧度。

<details>
<summary>如何画出一笔发丝</summary>

```xml
<path id="catch-line1" d="M746 -35 C932 224 1014 671 879 748"
      fill="none" stroke="#774f44" stroke-width="1.3"
      nib:brush="silk" nib:pressure="0:.05 .36:.16 .72:.93 .9:1 .973:.48 1:0"
      data-paint-role="ink" opacity="0.67" nib:edgeBlur="0.42" />
```

在这条 Path 中，使用了名为 `silk` 的画笔。

`nib:pressure` 中的 `.9:1` 表示画到九成时达到设定笔宽，`1:0` 表示到末端时笔宽收为零。

</details>

## Shader

![红衣少女与睡莲，阳光穿过发梢，水面泛起涟漪](docs/readme/pond.webp)

Shader（着色器）可以给画笔加纹理、给色面加材质、给图层加滤镜。除了内置效果，也可以用 WGSL 让 AI 自己写。

|                        关闭对应的 Shader                        |                     开启对应的 Shader                     |
|:----------------------------------------------------------:|:----------------------------------------------------:|
| ![关闭发束逆光材质和光晕滤镜，发间保留白色光点](docs/readme/backlight-off.webp)  |  ![开启后，暖光透过发丝向四周散开](docs/readme/backlight-on.webp)   |
| ![关闭水面折射滤镜和气泡材质，水圈中央保留底色和弧线](docs/readme/ripples-off.webp) | ![开启后，倒影随波纹弯曲，气泡下沿泛出蓝光](docs/readme/ripples-on.webp) |

两组图只切换了 Shader。上面的光点在发间散出暖色光晕，下面的倒影随波纹弯曲，气泡下沿泛出蓝光。

## 应用示例

用 [`$nibelle`](nibelle/SKILL.md) 可以从文字开始画，也可以继续修改已有画稿。**临摹插画**时，AI 会按原尺寸对照参考图，逐处检查和修正偏差。

|                      原图                      |                Nibelle 临摹稿                |
|:--------------------------------------------:|:-----------------------------------------:|
| ![原图，白发少女手持玻璃花匣](docs/readme/reference.webp) | ![《朝颜》分层画稿的渲染结果](docs/readme/redraw.webp) |

在 Studio 里载入原图后，按住「对比原图」即可核对细节。

> README 中用于临摹的原图来自哔哩哔哩 **晓湮Daybreak_Dawn** 和 **Nayu_dada**。

## 快速开始

> [!TIP]
> 只看画稿可以跳过 CLI。用支持 WebGPU 且已开启硬件加速的浏览器[打开 Studio](https://luern0313.github.io/Nibelle-Studio/)，点选《Banner》《朝颜》或《浮光》，也可以拖入自己的画稿。
>
> 离线使用时，下载仓库并双击 [app/studio/index.html](app/studio/index.html)。也可以把整个 `app/studio/` 文件夹复制到其他位置，保留里面的脚本、样式、引擎和示例即可。

### 让 AI 从空白画布开始

Windows x64、macOS（x64、ARM64）和 Linux（x64、ARM64，glibc 2.28 及以上）共用一个 [Nibelle Skill](nibelle/SKILL.md) 安装包。内置的 Rust CLI 在本机渲染画稿和分析图像，无需安装 Python 或 Rust。渲染画稿需要硬件 GPU。

[下载 Skill](https://github.com/luern0313/Nibelle-Studio/releases) 并解压，得到一个 `nibelle/` 文件夹。选用能看图、读写文件和执行命令的 AI 编程助手，按它的 Skill 安装说明加载整个文件夹。试着这样说。

> 用 `$nibelle` 画一朵粉色睡莲。花、叶和水纹分层画。先渲染草稿看看构图，再补细节，最后给我 `.nibl` 画稿和 PNG 预览图。

调用 `$nibelle` 时直接附一张参考图，默认按图临摹。参考图推荐 PNG、JPEG 或 WebP。只想借用配色或笔法时，说明要参考哪一部分即可。

### 查看画稿，继续修改

在 Nibelle Studio 中点击「打开文件」选择画稿。按 `V` 点选笔迹，按 `H` 平移画布。点击「绘制演示」，Nibelle Studio 会按当前图层顺序逐笔重绘。

调整图层顺序或开关 Shader 只影响预览和导出的 PNG。要改原稿，可以接着告诉 AI。

> 只把睡莲下方的水纹画淡一点，保留花瓣和荷叶。改完和上一版对照。

---

## 架构

Nibelle Studio 和 Nibelle CLI 共用 Nibelle Engine。引擎基于 Rust 和 wgpu，绘制画稿需要硬件 GPU。

| 操作                                       | 命令        |
|------------------------------------------|-----------|
| 查看整图、局部或单个图层                             | `render`  |
| 定位图层、笔迹和材质                               | `inspect` |
| 裁切参考图，生成坐标网格、灰度图或边缘图                   | `ref`     |
| 对照参考图或上一版，检查改动范围                         | `compare` |
| 按笔迹 ID 测量相对原图的偏移和墨宽                       | `diagnose` |
| 将 `scene.svg`、Shader 和素材打包成一份 `.nibl` 画稿 | `pack`    |

### 从源码构建 CLI

以 Windows x64 为例，构建机需要 Rust 工具链、配套的 C 编译器和 Python 3.11 或更高版本。在仓库根目录用 PowerShell 7 运行以下命令。首次构建需要联网下载依赖。

```powershell
$ErrorActionPreference = 'Stop'
python -B renderer/build.py --native
if ($LASTEXITCODE -ne 0) { throw '原生构建失败' }
```

构建后运行 `./nibelle/bin/nibelle.cmd --help` 查看命令。五个平台的 CLI 可执行文件不随源码提交。制作通用 Skill 包时，按[五平台原生构建](app/cli/README.md#五平台原生构建)准备工具，用 `renderer/package_release.py --build` 一次完成编译、校验和打包。

[内置画笔参数](nibelle/references/brushes.md)　[Shader 使用指南](nibelle/references/shader-workflow.md)　[命令行与构建](app/cli/README.md)

## 反馈与贡献

欢迎提 Issue，欢迎通过 Pull Request 提交修改。

## 开源协议

项目代码采用 [MIT License](LICENSE)。第三方依赖及其许可证见[渲染器声明](renderer/gpu/THIRD-PARTY.txt)和[原生 CLI 声明](nibelle/THIRD-PARTY.txt)。
