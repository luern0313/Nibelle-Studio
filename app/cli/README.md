# Nibelle CLI

从发布包解压后的目录运行 `.\nibelle\bin\nibelle.cmd --help`（Windows）或 `./nibelle/bin/nibelle --help`（macOS、Linux）。各命令也支持 `--help`。

在源码仓库中，先[构建本机 CLI](../../README.md#从源码构建-cli)，再从仓库根目录运行下例。示例用合成笔迹生成参考 PNG，演示范围查询、裁片和对照。复核自己的作品时，把 `$ref` 指向独立原图。

```powershell
$nib = '.\nibelle\bin\nibelle.cmd'
$art = 'app/tests/fixtures/brush-swatch.svg'
$ref = 'out/reference.png'
New-Item -ItemType Directory -Force -Path out | Out-Null
& $nib render $art --out $ref

& $nib inspect $art --region 10 10 150 60
& $nib ref $ref --region 10 10 150 60 --grid 20 --out out/stroke-ref.png
& $nib render $art --region 10 10 150 60 --layer sweep --out out/stroke.png
& $nib compare $ref $art --region 10 10 150 60 --out out/stroke-review
```

以上命令查看同一区域的图层、参考裁片与网格，单独绘制 `sweep` 笔迹，再生成该区域的对照图。默认 1×。`inspect` 和 `diagnose` 支持 `--json`，其余命令在标准输出返回 JSON。错误写入标准错误并返回非零退出码。

草稿目录以 `scene.svg` 为入口，按需附上 WGSL 和素材。成品 `.nibl` 是 ZIP 作品包。单文件 XML 场景用 `.svg`，扩展名忽略大小写。AI 可用 `check --draft 目录 --gpu` 编译，`swatch` 试样，`render --draft 目录` 查看当前合成，`pack --draft 目录 --out 成品.nibl` 打包，随后从成品重渲染。[可直接运行的 Shader 例子](../../nibelle/references/shader-workflow.md)

## 具名输入滤镜联验

正式草稿 `nibelle/assets/named-input-study` 的 `scene.svg` 引用 `shaders/tone.wgsl` 和 `shaders/glass.wgsl`。从根目录运行以下命令，`$review` 接收本次输出。先看 `capabilities` 的 `format`、`supportedAbis` 和 `maxFilterInputs`，这份稿需要作品格式 2 和滤镜 ABI 2，正式上限为四个额外输入。打包后在 Studio 打开同一份包，与该包的 CLI 输出比较。

```powershell
$ErrorActionPreference = 'Stop'
$nib = (Resolve-Path './nibelle/bin/nibelle.cmd').Path
$draft = (Resolve-Path './nibelle/assets/named-input-study').Path
$review = Join-Path ([IO.Path]::GetTempPath()) ('named-input-study-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $review | Out-Null
$package = Join-Path $review 'named-input-study.nibl'
function Invoke-Nib {
    & $nib @args
    if ($LASTEXITCODE -ne 0) { throw "Nibelle 退出码 $LASTEXITCODE" }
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

西窗的两个 `source` 依次是 `day-coast`、`tide-map`。旧后景使用 `bindings[].source`，读具名输入时查看 `bindings[].inputs`。`--bypass` 和 `--enable` 接受调用地址。上例东窗裁片的局部点 (7,8) 对应全图 (1023,100)，完整效果应见夜塔，旁路后应见窗底。其余检查点覆盖海面蒙版内外和另一处共享调用。[声明、WGSL 与作用像素](../../nibelle/references/shader-workflow.md#具名输入与调整图层)

## 坐标与图层

CLI 中的位图可用作 `ref`、`compare` 和 `diagnose` 的参考图，也可用作 `compare` 的已渲染图或蒙版。推荐 PNG、JPEG、WebP。还可读取 GIF、BMP、TIFF、AVIF、JPEG 2000，支持范围因编码变体而异。多帧图片取首帧。16 位 RGB、RGBA 及带透明通道的灰度 PNG 逐通道取高 8 位，纯灰度的 16 位样本截到 255。需要精确复核像素时，建议各轮使用同一份无损 PNG。

- `--region X Y WIDTH HEIGHT` 为原图整数像素，左上角为原点，右、下端点不含在内。默认取全图。参考图按 EXIF 方向解码；Nibelle 以原生 1× 渲染画布为准，先应用根 viewBox、宽高比和组变换。比较的所有输入必须同尺寸、已对齐。
- `inspect` 按从底到顶的顺序列组，`--objects` 同时列出单笔和填色对象，`--json --out out/tree.json` 写入结构化结果。图层记录含 ID、对象地址、父地址、顺序、可见开关、用途、有效笔刷用量、范围和匹配的绘画元素数。区域查询按渲染器的包围盒筛选，包含笔刷与柔边的余量；蒙版内实际显色范围可更小。本文的计数包含隐藏绘画对象；定义资源不列入绘画树。`documentStats` 和预设表始终描述整份文件。
- `--layer ID` 可以重复，多个对象一起按原有顺序合成。独显会打开被选对象及其祖先，保留原有变换、渐变坐标、组透明度、裁切和蒙版。选中组后，组内原先隐藏的子项仍然隐藏。`--hide-layer ID` 可重复，隐藏优先。优先使用作者给出的稳定 ID；未命名对象可用 `inspect --objects` 给出的地址（例如 `'@/1/3'`）。地址随结构调整而改变。
- `--role ink|color|light` 可重复，按继承的用途筛选；未标注的绘画对象按 color 处理。`--pass paint` 合并上色和高光，`--pass ink` 包含睫根等标为墨迹的闭合形状。用途与图层条件取交集。`--background '#605030'` 可给透明画稿加衬底；render 默认保留透明。

## 原图辅助和批量裁片

`ref` 的主输出始终是干净的 PNG。`--grid 20`、`--gray` 或 `--edges` 会另存 `*.guide.png`；网格线与刻度锚定全图坐标。灰度和边缘二选一，可以叠加网格。`--context 24` 向四周各扩 24 个原图像素，到原图边缘截断。标准输出给出实际取到的区域。原图放大采用最近邻，便于看清源像素。批量输出会在写入前检查同名文件，包含自动生成的辅助图。macOS 按目标卷的大小写规则和 Unicode 等价名称检查。

带 `--region` 的 render 以整图坐标、像素网格、蒙版和图层顺序绘制选区。选区边界独立取整，支持非整数倍率。`--context` 先按原图像素扩展区域。在折射或模糊跨过裁片边缘时，用整图对应位置检查取样余量和接缝。每张输出的尺寸上限为单边 16,384 像素与总计 6,400 万像素，整图超过该上限时仍可按相同倍率输出尺寸允许的裁片。

ref、render 均支持成对重复 `--region` 和 `--out`。一次 render 中的多个区域共用一个设备、一次画稿解析和一次图层筛选。

```powershell
& $nib render $art --scale 2 --region 10 30 70 48 --out out/start.png --region 220 5 75 60 --out out/end.png
```

## 原尺寸对比

`compare 原图 当前稿 --out 目录` 生成 `review.png` 和 `metrics.json`。当前稿和可选的 `--previous 上轮稿` 都可以是 `.nibl` 画稿、受支持的 `.svg` 文件或已渲染的位图。基本比较只需原图和当前稿。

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

`ref`、`compare` 和 `diagnose` 的实现位于 [renderer/gpu/src/analysis/](../../renderer/gpu/src/analysis/)。开发时可用 [命令行回归](../tests/test_cli.py) 检查构建后的本机程序。需要绘制画稿的用例依赖硬件 GPU。

`app/cli/` 和 `app/quality/` 中的 Python 评估模块保留给开发者做跨版本对照。第一条测试命令通过 `app/cli/bin/` 中的启动器调用原生 CLI，第二条只检查 [Python 参考实现](../quality/test_ink.py)。请在安装了[测试依赖](../quality/requirements.txt)的开发环境中，从仓库根目录运行。

```powershell
$ErrorActionPreference = 'Stop'
python -B -m unittest discover -s app/tests -p 'test_cli.py'
if ($LASTEXITCODE -ne 0) { throw 'CLI 回归失败' }
python -B -m unittest discover -s app/quality -p 'test_*.py'
if ($LASTEXITCODE -ne 0) { throw '参考实现回归失败' }
```

## 运行环境

解压后保留完整的 `nibelle/`。各平台的原生 CLI 已内置渲染引擎与图像分析功能，首次运行无需联网，无需安装 Python、Rust 或浏览器。Windows x64 可用 `bin/nibelle.cmd`，从 PowerShell 或其他程序调用时建议直接运行 `bin/windows-x64/nibelle.exe`，避免命令解释器展开文件名里的 `%变量%`。macOS 和 Linux 的 x64、ARM64 使用 `bin/nibelle`。

`ref`、纯位图 `compare`、静态检查和不带预览的打包可以在没有 GPU 的环境运行。`render`、`diagnose` 和需要绘制当前稿或上轮矢量稿的 `compare` 使用硬件 GPU。设备不可用时，绘制命令会报错。

在源码目录中，`app/nibelle.ps1` 将参数直接转发给本机 CLI。`python app/nibelle.py` 保留为旧脚本的兼容入口，同样转发到本机程序。原有 `app/render_png.cjs` 位置参数接口继续可用。

本机开发时，在仓库根目录运行 `python -B renderer/build.py --native`，更新 `app/cli/` 与 `nibelle/` 中的本机程序、启动器和第三方声明。若已编译好可执行文件，可运行 `python -B renderer/build.py --binary <可执行文件>`。省略 `--target` 时按本机平台放置，跨平台程序需用 `--target` 指定 Rust 目标。传入程序前应确认构建机路径已脱敏。

原生依赖变化后，先运行 `python -B renderer/notices.py`，按五个原生目标更新 [CLI 第三方声明](THIRD-PARTY.txt)。原生构建会将这份声明和项目许可证复制到 `nibelle/`。

## 笔刷轮廓导出

要在普通 SVG 查看器里检查一笔的展开轮廓，可以用本工具把独立场景中受支持的开放笔迹转换为闭合矢量路径。查看整幅 Nibelle 作品可打开 [Studio](../studio/index.html)。

### 调研与设计选择

- Hsu 和 Lee 的 *Drawing and Animation Using Skeletal Strokes* 用骨架来控制笔迹外观。本次借鉴中心线与介质分开描述的思路，沿曲线按弧长定义局部切向和法向坐标。[SIGGRAPH 论文](https://doi.org/10.1145/192161.192186)
- Krita 的像素笔刷可以把压力等输入分别映射到大小、颜色和透明度。这里把沿途压力存为少量控制点，笔迹宽度、笔缘和着墨分开计算。[Krita Pixel Brush Engine](https://docs.krita.org/en/reference_manual/brushes/brush_engines/pixel_brush_engine.html)
- MyPaint 把跟踪噪声、稳定性和着墨等设成不同参数。本版的位移和边缘起伏都沿路程连续变化，一个随机种子可复现同一笔。本文参数是此实现的约定。[libmypaint 的参数定义](https://github.com/mypaint/libmypaint/blob/master/brushsettings.json)

### SVG 输入

用标准 SVG 的开放路径表示笔路，在根元素声明 `xmlns:nib="urn:nibelle:paint:2"` 和 `data-nibelle-version="2"`。在 `defs` 里定义 `nib:preset`，通过路径上的 `nib:brush` 选择预设。下面是一个可独立编译的最小画面。

```xml
<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" viewBox="0 0 120 45">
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
python app/render_appearance.py stroke.svg stroke-outline.svg
node --test app/brush-renderer.test.cjs
```

## 五平台原生构建

### 发布版本

三套版本独立维护。发布某个组件时，只修改对应的版本来源。升级 Studio 或内置 Web 引擎时同步补齐[更新日志](../../功能文档.md#发布-studio)，Skill 在 GitHub 公开发布后再补入。

| 组件 | 版本来源 | 使用位置 |
| --- | --- | --- |
| Skill | [SKILL.md](../../nibelle/SKILL.md) 的 `metadata.version` | 整个 Skill 包及 ZIP 文件名 |
| Studio | [app/package.json](../package.json) 的 `version` | `app/package-lock.json` 和 Studio「关于」 |
| Engine | [Cargo.toml](../../renderer/gpu/Cargo.toml) 的 `package.version` | `Cargo.lock`、CLI、Skill 的 `metadata.engine_version` 和新构建的 Web 引擎 |

提交前运行 `python -B renderer/release_version.py` 同步派生字段，加 `--check` 只校验。脚本给出 Skill 标签 `skill-v<版本>` 和 Release 标题 `Nibelle Skill v<版本>`，不会创建标签或上传文件。更换内置引擎后，发布哪个产品就相应更新哪个产品的版本。Studio 显示随 Web 构建保存的 Engine 版本，只有运行 `python -B renderer/build.py --web` 才会替换内置 WASM。

发布时使用干净的 Git 工作区。打包脚本把当前提交的完整哈希写入 ZIP 内 `SKILL.md` 的 `metadata.commit`，Pages 在站点副本的「关于」中显示指向完整提交的短哈希。两个流程都保留源码原样。工作区有未提交的改动或发布期间切换了提交时，脚本停止发布。

### 制作五平台 Skill 包

从源码制作发布包需要一台 Windows x64 构建机、Python 3.11.4 或更高版本（含 pip）、rustup 和一份从 Xcode 取得的 macOS SDK。以下命令在仓库根目录用 PowerShell 7 运行。将示例中的工具目录和 SDK 路径换成实际位置，工具目录尽量用较短的英文路径。

```powershell
$ErrorActionPreference = 'Stop'
$kit = 'D:\build\nibelle'
$sdk = 'D:\sdk\MacOSX12.3.sdk'
$dest = 'D:\build\releases'
python -B renderer/package_release.py --build --setup --kit $kit --sdk $sdk --out-dir $dest
if ($LASTEXITCODE -ne 0) { throw 'Skill 构建或打包失败' }
```

首次加 `--setup`，脚本在工具目录内准备 Rust GNU、五个目标的标准库、Zig 0.14.1 及 [Cargo.lock](../../renderer/gpu/Cargo.lock) 锁定的依赖。它使用 PATH 中的 rustup，也可从工具目录的 `bootstrap/rustup.exe` 启动。SDK 需自行提供。可通过 `SDKROOT` 指定，或在工具目录下放置一份 `MacOSX*.sdk`。工具目录可用 `NIBELLE_KIT` 指定，默认在 `%TEMP%/nibelle-engine-dev`。

- 工具和依赖已齐备时，去掉 `--setup` 即可离线构建。脚本运行 `cargo build --frozen --release`，校验五份程序，执行 Windows CLI，更新 `nibelle/` 和 `app/cli/` 中的平台程序、启动器与许可声明，再生成一个 ZIP。只需要单独核验工具链时，可用 `python -B renderer/build_native.py prepare --kit $kit --sdk $sdk` 链接五个平台的 wgpu 和 FreeType 探针。
- 只更新 Skill 的说明、示例或版本号时，可运行 `python -B renderer/package_release.py --out-dir $dest` 复用已有的五个平台程序。默认从 `nibelle/bin/` 读取程序，`--bin-dir` 可指定其他平台目录的父目录。新增分发文件时同步更新[打包清单](../../renderer/package_release.py)。
- 原生 CLI 的 `--version` 显示 Engine 版本及源码指纹，`-V` 只显示 Engine 版本。指纹覆盖原生 Rust 源码、着色器、字库、画笔定义、Cargo 清单和锁文件。Engine 升版或这些输入变化后需重新构建五个平台。混入旧程序或直接运行 Cargo 编译的无指纹程序时，打包会失败并保留已有 ZIP。

输出文件名为 `Nibelle-Skill-v<Skill 版本>.zip`，省略 `--out-dir $dest` 时写入当前目录。也可改用 `--out` 指定完整文件路径。沿用上述文件名格式时，版本号必须与 Skill 版本一致。

ZIP 顶层只有 `nibelle/`，含 Skill、指南、素材、练习、许可声明、启动器和五个内置渲染引擎的原生程序。脚本按清单写入，复查压缩包的内容和执行权限，最后输出 SHA-256。

### 构建与校验记录

2026-12-21 使用 Python 3.13.7、Rust/Cargo GNU 1.100.1、Zig 0.14.1 和 macOS 12.3 SDK。[Cargo.lock](../../renderer/gpu/Cargo.lock) 的 SHA-256 为 `4a664e263211818e0e11fe7257a2ef1fba4e37b713379c759957fdb011430639`。

五个平台都以 Zig 编译并静态链接 FreeType。Windows 由 Rust GNU 自带的 dlltool 配合 Zig 汇编，macOS 由 Rust 自带的 Darwin LLD 链接。[链接适配器](../../renderer/zig_link.py) 处理 macOS 和 Linux 的响应文件，并为 Linux ARM64 应用 Cortex-A53 843419 勘误修复。

在独立目录构建五个目标，校验格式、架构和 macOS ad hoc 签名，再将平台程序同步到两处分发目录。逐个扫描程序的本机路径并核对两份副本的 SHA-256。两个 Linux 目标的最高 glibc 符号版本为 2.28。Windows 在硬件 Vulkan 上跑通 CLI 回归和独立 skill 的离线评估。macOS 和 Linux 完成交叉构建与文件校验。

| 平台 | SHA-256 |
| --- | --- |
| Windows x64 | `9988bb3b4918affc740f43556177621f5040001f00e5dfbdae338339d26004a5` |
| macOS x64 | `e23db608dcbea2762e9f612b93d58ff0f0e9d6dcea1c490ef86545fa5715e8cb` |
| macOS ARM64 | `0426c5e96660b77f346530ba08f68bd05606ec9c261b61a2474cbe6884c89131` |
| Linux x64 | `67aeec6979a048118e67c4232758416d5ff7074cc4a45e263a63e8021f849e4a` |
| Linux ARM64 | `477691305f6667c2a4e06b5844b36fa529912e06a0c920ac7a71fc707fd6199d` |
