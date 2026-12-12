# NibSVG 临摹命令

从项目根目录运行。Windows PowerShell 入口为 `redraw-demo/nibsvg.ps1`，其他平台可以使用 `python redraw-demo/nibsvg.py`。各命令支持 `--help`。下面用一条合成笔迹生成参考 PNG，演示范围查询、裁片和对照。复核自己的作品时，把 `$ref` 指向独立原图。

```powershell
$nib = '.\redraw-demo\nibsvg.ps1'
$art = 'redraw-demo/tests/fixtures/brush-swatch.nibsvg'
$ref = 'out/reference.png'
New-Item -ItemType Directory -Force -Path out | Out-Null
& $nib render $art --out $ref

& $nib inspect $art --region 10 10 150 60
& $nib ref $ref --region 10 10 150 60 --grid 20 --out out/stroke-ref.png
& $nib render $art --region 10 10 150 60 --layer sweep --out out/stroke.png
& $nib compare $ref $art --region 10 10 150 60 --out out/stroke-review
```

以上命令查看同一区域的图层、参考裁片与网格，单独绘制 `sweep` 笔迹，再生成该区域的对照图。默认 1×。`inspect` 和 `diagnose` 支持 `--json`，其余命令在标准输出返回 JSON。错误写入标准错误并返回非零退出码。

新版草稿由 `scene.svg`、WGSL 和显式资源组成。AI 可用 `check --draft 目录 --gpu` 编译，`swatch` 试样，`render --draft 目录` 查看当前合成，`pack --draft 目录 --out 成品.nibsvg` 打包，随后从成品重渲染。[可直接运行的 Shader 例子](../../nibsvg-anime-redraw/references/shader-workflow.md)

## 具名输入滤镜联验

正式草稿 `nibsvg-anime-redraw/assets/named-input-study` 的 `scene.svg` 引用 `shaders/tone.wgsl` 和 `shaders/glass.wgsl`。从根目录运行以下命令，`$review` 接收本次输出。先看 `capabilities` 的 `format`、`supportedAbis` 和 `maxFilterInputs`，这份稿需要作品格式 2 和滤镜 ABI 2，正式上限为四个额外输入。打包后在 Studio 打开同一份包，与该包的 CLI 输出比较。

```powershell
$ErrorActionPreference = 'Stop'
$nib = (Resolve-Path './nibsvg-anime-redraw/bin/nibsvg.cmd').Path
$draft = (Resolve-Path './nibsvg-anime-redraw/assets/named-input-study').Path
$review = Join-Path ([IO.Path]::GetTempPath()) ('named-input-study-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $review | Out-Null
$package = Join-Path $review 'named-input-study.nibsvg'
function Invoke-Nib {
    & $nib @args
    if ($LASTEXITCODE -ne 0) { throw "NibSVG 退出码 $LASTEXITCODE" }
}
Invoke-Nib capabilities --json
Invoke-Nib check --draft $draft --gpu --json
Invoke-Nib inspect --draft $draft --resources --json
Invoke-Nib inspect --draft $draft --uses glass --json
Invoke-Nib swatch --draft $draft --at 'west-glass@effect:west-bend' --out (Join-Path $review 'swatch.png')
Invoke-Nib render --draft $draft --out (Join-Path $review 'draft.png')
Invoke-Nib pack --draft $draft --out $package --preview
Invoke-Nib check $package --gpu --json
Invoke-Nib render $package --out (Join-Path $review 'full.png')
Invoke-Nib render $package --bypass 'west-glass@effect:west-bend' --out (Join-Path $review 'west-off.png')
Invoke-Nib render $package --region 1016 92 24 16 --out (Join-Path $review 'east-crop.png')
Invoke-Nib render $package --region 1016 92 24 16 --bypass 'east-glass@effect:east-bend' --out (Join-Path $review 'east-off.png')
Write-Output $review
```

在 `inspect` 的 `bindings` 中按 `address` 定位。`owner` 是挂载对象 ID，`slot` 是 `effect:调用ID`，`resource` 是实例 ID。两扇窗的 `resource` 都是 `glass`。下面是东窗的 `inputs`，按程序中 `nib:input` 的声明顺序排列。XML 绑定按名匹配。必需项都要绑定，可选未绑保留为 `null`。

```json
[
  {"name":"scenery","label":"景物","required":true,"source":"night-coast"},
  {"name":"ripple","label":"波纹","required":false,"source":null}
]
```

西窗的两个 `source` 依次是 `day-coast`、`tide-map`。旧后景使用 `bindings[].source`，读具名输入时查看 `bindings[].inputs`。`--bypass` 和 `--enable` 接受调用地址。上例东窗裁片的局部点 (7,8) 对应全图 (1023,100)，完整效果应见夜塔，旁路后应见窗底。其余检查点覆盖海面蒙版内外和另一处共享调用。[声明、WGSL 与作用像素](../../nibsvg-anime-redraw/references/shader-workflow.md#具名输入与调整图层)

## 坐标与图层

- `--region X Y WIDTH HEIGHT` 为原图整数像素，左上角为原点，右、下端点不含在内。默认取全图。参考图按 EXIF 方向解码；NibSVG 以原生 1× 渲染画布为准，先应用根 viewBox、宽高比和组变换。比较的所有输入必须同尺寸、已对齐。
- `inspect` 按从底到顶的顺序列组，`--objects` 同时列出单笔和填色对象，`--json --out out/tree.json` 写入结构化结果。图层记录含 ID、对象地址、父地址、顺序、可见开关、用途、有效笔刷用量、范围和匹配的绘画元素数。区域查询按渲染器的包围盒筛选，包含笔刷与柔边的余量；蒙版内实际显色范围可更小。本文的计数包含隐藏绘画对象；定义资源不列入绘画树。`documentStats` 和预设表始终描述整份文件。
- `--layer ID` 可以重复，多个对象一起按原有顺序合成。独显会打开被选对象及其祖先，保留原有变换、渐变坐标、组透明度、裁切和蒙版。选中组后，组内原先隐藏的子项仍然隐藏。`--hide-layer ID` 可重复，隐藏优先。优先使用作者给出的稳定 ID；未命名对象可用 `inspect --objects` 给出的地址（例如 `'@/1/3'`）。地址随结构调整而改变。
- `--role ink|color|light` 可重复，按继承的用途筛选；未标注的绘画对象按 color 处理。`--pass paint` 合并上色和高光，`--pass ink` 包含睫根等标为墨迹的闭合形状。用途与图层条件取交集。`--background '#605030'` 可给透明画稿加衬底；render 默认保留透明。

## 原图辅助和批量裁片

`ref` 的主输出始终是干净的 PNG。`--grid 20`、`--gray` 或 `--edges` 会另存 `*.guide.png`；网格线与刻度锚定全图坐标。灰度和边缘二选一，可以叠加网格。`--context 24` 向四周各扩 24 个原图像素，到原图边缘截断。标准输出给出实际取到的区域。原图放大采用最近邻，便于看清源像素。

带 `--region` 的 render 以整图坐标、像素网格、蒙版和图层顺序绘制选区。选区边界独立取整，支持非整数倍率。`--context` 先按原图像素扩展区域。在折射或模糊跨过裁片边缘时，用整图对应位置检查取样余量和接缝。每张输出的尺寸上限为单边 16,384 像素与总计 6,400 万像素，整图超过该上限时仍可按相同倍率输出尺寸允许的裁片。

ref、render 均支持成对重复 `--region` 和 `--out`。一次 render 中的多个区域共用一个设备、一次画稿解析和一次图层筛选。

```powershell
& $nib render $art --scale 2 --region 10 30 70 48 --out out/start.png --region 220 5 75 60 --out out/end.png
```

## 原尺寸对比

`compare 原图 当前稿 --out 目录` 生成 `review.png` 和 `metrics.json`。当前稿和可选的 `--previous 上轮稿` 都可以是 NibSVG、受支持的 SVG 或已渲染的位图。基本比较只需原图和当前稿。

- 颜色误差为共同衬底上的 RGB 通道平均绝对误差（0–255）。参考图含透明像素时，另报 alpha 误差。热图显示最大通道误差并放大 4 倍。主体与参考背景不同的区域，可用 `--mask 前景.png` 限定样本；蒙版与原图同尺寸，亮度乘 alpha 后达到 128 的位置参与比较。
- 指定上轮稿后，对照图加入上一版本，并报告选区内、外各有多少像素发生变化以及全图变化框。统计范围受前景蒙版约束，共同衬底颜色或 alpha 相差超过 1 级计为变化。
- 输入矢量稿时，报告还包含整稿和分层的笔数、色面、高光、实心墨形、子路径及路径段。两稿都是矢量时给出元素增减。区域截图使用局部样本，结构数量仍是全稿统计。
- `--ink` 增加墨迹召回率、精确率和方向差异。标记红色为参考图有而当前稿缺失，蓝色为当前稿独有，黄色为附近有墨迹但方向偏离。判断基于两侧亮、中心暗的结构，低对比彩线和宽墨面需要看图复核。
- `--routes 笔路.json` 沿手选参考笔路测量覆盖率、最长断口、中心线偏移、局部起伏及两侧颜色。JSON 示例为 `{"衣领外沿":[[30,42],[45,48],[61,56]]}`。坐标始终相对全图；提供区域或蒙版时，只统计范围内的有效样本。样本不足的值为 `null`。

```powershell
& $nib compare $ref $art --region 10 10 150 60 --ink --out out/ink-review
```

## 按 ID 诊断可疑笔迹

```powershell
& $nib diagnose $ref $art --stroke sweep
```

可重复 `--stroke ID`，同一次调用只解析画稿一次、合成一张局部图。可用 `--region X Y W H` 限定参与测量的笔段，`--radius` 是查找半径（默认 8 px，范围 2–32 px）。工具沿当前开放中心线的法线在原图查找窄暗墨芯，检查方向、附近竞争墨芯及当前合成中的墨迹，报告各段的偏移中位数、原图半对比宽度和采信样本数。偏移以从笔首到笔尾的切向 (tx, ty) 为基准，正方向为 (−ty, tx)。持续偏移较明显的位置另给弧长区间及指向原图墨芯的 Δx、Δy。

默认仅输出摘要。`--overlay 笔路.png` 可另存原尺寸裁片，青色为画稿中心线，玫红为采信的参考墨芯。`--json` 给出叠图在原图上的位置及分段读数。采样点太少、遮挡、宽墨面、低反差或多条候选线均可能使某段读数为空。颜色接近的平行线仍需回原图认边。

## 质量评估与测试

`ink.py`、`review.py`、`elements.py` 分别提供墨线比对、沿笔路测量与分层图元统计，随 CLI 评估运行时分发。测量测试使用合成图形。[Python 依赖](../quality/requirements.txt) · [测量测试](../quality/test_ink.py)

在工作区根目录运行通用测量测试：

```powershell
python -B -m unittest discover -s redraw-demo/quality -p 'test_*.py'
```

## 运行环境

独立 skill 的 `bin/nibsvg.cmd`（Windows）和 `bin/nibsvg`（macOS/Linux）按自身位置查找本机程序。`render`、`inspect` 直接运行原生程序。`ref`、`compare`、`diagnose` 按需解开本平台的 Python 和评估库。所有画稿绘制使用硬件 GPU。设备不可用时渲染返回错误。参考图裁片、静态检查和已有 PNG 的比较可独立执行。

`diagnose` 使用 NumPy 和 SciPy。`compare --ink`、`--routes` 以及专项评估脚本的依赖也在同一清单内。在开发工作区使用 Python 脚本运行图像分析时，Windows 入口优先使用已激活的 Python，其次使用 `redraw-demo/.venv`。可在项目根目录创建开发环境。

```powershell
python -m venv redraw-demo/.venv
& ./redraw-demo/.venv/Scripts/python.exe -m pip install -r redraw-demo/quality/requirements.txt
```

从项目根目录运行 `python renderer/build.py --native`，将原生程序、启动器、`nibsvg.pyz` 和第三方声明写入 `redraw-demo/cli/` 与 `nibsvg-anime-redraw/` 的分发目录。暂存已有程序时用 `python renderer/build.py --binary <可执行文件>`，省略 `--target` 时按本机平台放置。跨平台程序需用 `--target` 指定它的 Rust 目标。传入程序前应确认其中的构建机路径已脱敏。各平台可选的 `analysis.zip` 由独立脚本打包。 [平台运行时打包](../../renderer/package_runtimes.py)

原有 `render_png.cjs` 位置参数接口继续可用。

## 笔刷轮廓导出

要在普通 SVG 查看器里检查一笔的展开轮廓，可以用本工具把 v1 开放笔迹转换为闭合矢量路径。查看整幅 NibSVG 作品可打开 [Studio](../studio.html)。

### 调研与设计选择

- Hsu 和 Lee 的 *Drawing and Animation Using Skeletal Strokes* 用骨架来控制笔迹外观。本次借鉴中心线与介质分开描述的思路，沿曲线按弧长定义局部切向和法向坐标。[SIGGRAPH 论文](https://doi.org/10.1145/192161.192186)
- Krita 的像素笔刷可以把压力等输入分别映射到大小、颜色和透明度。这里把沿途压力存为少量控制点，笔迹宽度、笔缘和着墨分开计算。[Krita Pixel Brush Engine](https://docs.krita.org/en/reference_manual/brushes/brush_engines/pixel_brush_engine.html)
- MyPaint 把跟踪噪声、稳定性和着墨等设成不同参数。本版的位移和边缘起伏都沿路程连续变化，一个随机种子可复现同一笔。本文参数是此实现的约定。[libmypaint 的参数定义](https://github.com/mypaint/libmypaint/blob/master/brushsettings.json)

### SVG 输入

用标准 SVG 的开放路径表示笔路，在根元素声明 `xmlns:nib="urn:nibsvg:brush:1"`。在 `defs` 里定义 `nib:preset`，通过路径上的 `nib:brush` 选择预设。下面是一个可独立编译的最小画面。

```xml
<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibsvg:brush:1" viewBox="0 0 120 45">
  <defs>
    <nib:preset id="pencil" wander=".6" stride="13" roughness=".3" grain="2"
               variation=".22" bias=".4" dryness=".78" flow=".8"/>
  </defs>
  <path id="cheek-01" d="M8 35 Q53 2 110 12" fill="none" stroke="#c97675" stroke-width="2.4"
        nib:brush="pencil" nib:pressure="0:0 .27:1 .76:.65 1:0" nib:gaps=".62:.65" nib:seed="17"/>
</svg>
```

| 属性 | 含义 |
| --- | --- |
| `nib:brush`、`nib:seed` | 声明预设及本笔种子。随机流由稳定的笔迹 ID、种子和可选种子偏移决定，和邻笔顺序无关。 |
| `nib:pressure` | 归一化弧长与宽度倍率的控制点，首尾位置为 0 和 1。倍率乘以 `stroke-width`，倍率为 0 可收尖。 |
| `wander`、`stride` | 中心沿法向游移的幅度和沿笔路的变化尺度，单位均为 SVG 用户单位。移笔时端点的中心固定。 |
| `roughness`、`grain`、`bias` | 笔缘起伏相对半宽的幅度、沿程变化尺度、左右侧偏重。两侧使用独立连续噪声。 |
| `variation` | 在压力曲线上叠加较慢的宽度变化。 |
| `flow` | 主体着墨浓度，0 到 1，是此模型的光学近似。 |
| `dryness` | 枯笔程度，0 到 1。控制沿笔势的细长露底、边上偶发的附着墨迹和偏向一侧的深色笔道。 |
| `tooth`、`paperScale` | 纸纹对颜料覆盖率的影响（0 到 1），以及纸纹尺度（用户单位）。纸面固定，调整运笔种子时纸纹位置稳定。 |
| `nib:gaps` | 手动指定整笔断墨区间，单位是归一化弧长。断口两边独立收束，底色从缝隙透出。 |

预设上的外观参数可在单笔上以同名 `nib:` 属性覆盖。路径支持绝对和相对的 M、L、H、V、Q、T、C、S；一笔对应一个开放子路径。声明明确的 `id`、`fill="none"` 和 `stroke`。支持纯色及同文件已有的渐变笔色。笔刷线宽使用用户单位数值。一般的 SVG 填充面、组变换和既有矢量图层可与笔迹共存。向 AI 提供完整输入或少量笔路即可，编译器不读取参考图。

### 渲染过程

1. 解析中心线，建立弧长查找表。内部采样帮助计算位置和切线；输出两侧边缘使用平滑三次贝塞尔曲线。
2. 在弧长坐标中插值压力，分别求中心偏移、左右边缘和墨量。设置相关长度，避免噪声跟着像素网格或预览倍率走。
3. 依照断墨区间切开笔迹，沿笔势构造可透出的槽和窄边笔道。干铅笔还会在笔尖一侧加较深的石墨带。这些结构由路径、透明度和填充规则表达。启用纸纹时，在这一笔合成后用 SVG 程序噪声调制透明度。文件保存滤镜参数，不含纹理位图。具体显示中的极细纸纹仍会受栅格器采样影响。
4. 用标准 SVG 组替换带扩展属性的笔迹，保留位置变换、裁切、笔色等。导出后用普通浏览器或 SVG 查看器打开即可。

### 运行和验证

在工作区根目录把上方示例保存为 `stroke.svg`，再运行以下命令。

```powershell
python redraw-demo/render_appearance.py stroke.svg stroke-outline.svg
node --test redraw-demo/brush-renderer.test.cjs
```

## 五平台原生构建

### 在 Windows 工具链中复建

从工作区根目录用 PowerShell 7 运行。构建机实测 Python 3.13.7、独立 Rust/Cargo 1.100.1 GNU。工具根目录默认为 `%TEMP%/nibsvg-gpu-dev`，可用 `--kit` 指定。2026-12-10 构建的 [Cargo.lock](../../renderer/gpu/Cargo.lock) SHA-256 为 `5eb6617030c3c8d1bb0406559a1548294359bd335488067c5d1b0bfb5514a3e9`。

```powershell
$ErrorActionPreference = 'Stop'
python -B renderer/build_native.py prepare
if ($LASTEXITCODE -ne 0) { throw '五平台预热失败' }
python -B renderer/build_native.py build
if ($LASTEXITCODE -ne 0) { throw '原生构建失败' }
```

`prepare` 从现有 Cargo 索引和 crate 归档重建私有注册表，在 `native-release/` 下以项目锁文件和 release 配置链接五份 wgpu 探针，执行 Windows 探针。`build` 用 `cargo build --frozen --release` 构建 CLI，输出到 `native-release/target/<triple>/release/`。发布时运行 `python -B renderer/build_native.py build --stage`，构建并核验全部候选后更新两处分发目录的平台程序、启动器、Python 评估工具和第三方声明。该流程与离线 Studio 构建独立。

构建脚本通过 `CARGO_ENCODED_RUSTFLAGS` 将路径重映射传给 Cargo。额外的 Rust 参数可以通过 `RUSTFLAGS` 或 `CARGO_ENCODED_RUSTFLAGS` 传入。发布时检查实际生成的程序是否仍含构建机路径。

- Windows 使用 `rustup-home/toolchains/stable-x86_64-pc-windows-gnu` 及 `ucrt64/bin`。
- Linux 使用 `zig-tools/ziglang/zig.exe` 0.14.1 及其 glibc 2.28 目标库。[链接适配器](../../renderer/zig_link.py) 缩短 LTO 对象路径，并在 ARM64 上用 Zig 的 ELF LLD 执行 Rust 指定的 Cortex-A53 843419 勘误修复。
- macOS 使用 `MacOSX12.3.sdk`、Rust 自带的 Darwin LLD 及 `darwin-link.exe` 响应文件适配器。链接器生成 ad hoc 签名。
- 同一工具根下另有 cargo-zigbuild 0.24.1、wasm32 标准库和 wasm-bindgen 0.2.105。这套原生构建使用上述 Zig、Darwin LLD 和本机 GNU 工具。

### 2026-12-11 校验值

在独立目录构建五个目标，校验格式、架构和 macOS ad hoc 签名，再将平台程序同步到两处分发目录。逐个扫描程序的本机路径并核对两份副本的 SHA-256。两个 Linux 目标的最高 glibc 符号版本为 2.28。Windows 在硬件 Vulkan 上跑通 CLI 回归和独立 skill 的离线评估。macOS 和 Linux 完成交叉构建与文件校验。

| 平台 | SHA-256 |
| --- | --- |
| Windows x64 | `5195ba344f4f3ad0137b115d39eb8a84131c787361763cb7d0cb71e20191dc44` |
| macOS x64 | `3d1dde46e90888a43cb831b22996d2ccda58153e1c3910f800a349c42f9c9a50` |
| macOS ARM64 | `4491475ab3069a0fb704ff574056a22e8d9089972935c10521e3be440200f3d6` |
| Linux x64 | `529382a04d34dba7d3d284f5f9bcc89b0af21a089d24a35f3aff64395fbf1cf0` |
| Linux ARM64 | `7eab5e6791a6284c60b239ca01453e33a8a935474f93202c87b9507038bf5e3d` |
