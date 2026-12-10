# 原尺寸对照与偏差诊断

以实际加载的 skill 目录为根，按完整路径调用包内启动器。Windows 使用 `bin/nibsvg.cmd`，macOS 和 Linux 使用 `bin/nibsvg`。工作目录保留在作品目录；网格、试片、分件与复核输出存入本次临时目录。所有画稿渲染均经 GPU。设备不可用或着色器执行失败时报告实际错误。静态结构检查及已有 PNG 的比较可独立运行。[草稿试片、逐处旁路与交付包复核](shader-workflow.md)

## 在哪一步看哪张图

| 时机 | 怎么出图 | 看什么 |
| --- | --- | --- |
| 拆件定位、全图首稿 | 对原图和 1× 合成稿分别运行 `ref`，使用相同的 `--grid 32`（间距可调）。`--out` 存干净图，另存的 `*.guide.png` 带网格 | 网格对位置、比例和交点。判断笔迹与色界时用干净原图 |
| 铺底、逐件补形 | `render --draft 草稿目录 --layer 底色组ID --out 底色.png`。多件可重复传 `--layer`。也可用 `--hide-layer 前景组ID` 移开前景 | 平涂独显连续底色，同时隐藏墨线、投影与高光，换深浅衬底看接缝。补形后看被遮住的结构是否连贯 |
| 选择程序、给玻璃绑定输入 | `capabilities --json` 核对 ABI 和输入上限，`check --draft 草稿目录` 查引用。用 `inspect --draft 草稿目录 --uses 实例ID --json` 对照每次调用的 `inputs`。`swatch --at` 看标准试片，`render --draft` 看真实图层 | 按声明顺序看用途、必需性和来源。可选未绑为 `null`，应在真实裁片上能认出来源的某一条色界 |
| 每画好一件 | 独显查补形。恢复正常层序与效果后，按[草稿局部对照](#草稿怎样做局部差异对照)出差异图 | 看露头、孔洞、实际笔宽和材质。两件相交时，沿边追到它再次露出的地方 |
| 查笔路 | 在临时副本中将待查笔画成固定颜色的普通 1 px 描边，保留原有几何、变换和遮挡。下方漂线练习演示如何出图 | 看整笔的起止、主弧与接点。`render --pass ink` 可以看实际墨层，其中仍有压力、起收锋和笔缘效果 |
| 候选包验收 | 候选包通过 `check --gpu` 后，运行 `compare 原图.png 候选.nibsvg --out 全图对照`。复核主体时加 `--mask`，局部用原来的 `--region`，分别输出。仅有文字反馈的局修以改前全图作第一项输入 | 逐张看 `review.png`，用 `metrics.json` 核对范围和读数。与改前稿比较时看改动范围，按反馈判断效果。修订后从新包复比 |

裁片从全尺寸输入按 `--region X Y 宽 高` 取得，可用 `--context` 保留周边。收到局部反馈截图时，用邻近转角或端点定位到全图坐标。一次 `render` 可给出多对 `--region` 和 `--out` 渲染同一图层组合的多个区域，生成后逐张查看。包围盒含笔刷余量，实际显色仍取决于裁切与蒙版。

## 草稿怎样做局部差异对照

恢复前景后，用 `render --draft 草稿目录 --out 本轮全图.png` 保存干净的 1× 合成。原图、合成稿和用作 `--previous` 的上轮稿都用相同尺寸的全图。对当前稿要查的多个位置，复用这张 PNG，每个框单独运行一次 `compare`，存到各自的目录。

例如检查提带从指缝露出的一段。先框住带子消失和重新露出的两处，记下左上角和宽高。本轮运行 `compare 原图.png 本轮全图.png --region X Y 宽 高 --out 指缝本轮`。打开 `review.png`，对着热图亮处看原图和当前稿。若两条带边都偏向同一侧，先查带子的位置。若一条边已对齐，就沿另一条边找到带子过早变窄的位置。细节被周围大片颜色淹没时，加取一个紧框，保留原框核对遮挡。

修订后导出新的 1× 全图，运行 `compare 原图.png 修后全图.png --previous 本轮全图.png --region X Y 宽 高 --out 指缝修后`。热图始终显示原图与当前稿的差异，`--previous` 另外给出上轮对原图的误差及两轮之间的改动范围。复比沿用同一坐标、衬底和蒙版。热图将每像素最大的通道差放大四倍，`rgb_mae` 取 RGB 三通道的平均绝对差。沿亮处找到原因后，以干净原图上可见的形、线和色判断是否还要改。

## 从画面现象定位原因

- **缩图很像，局部仍然不像。** 在干净原图上借邻近转角核对端点、朝向和露出量。大片平色容易拉低全图平均误差，可用同尺寸的前景 `--mask` 统计主体，并保留无蒙版的全图对照。检查浅色主体是否入选。沿成稿剪影制成的蒙版可能把漏画部位也排除在统计之外。`--background` 用于给透明处加衬底。
- **线条突然折回、消失或变粗。** 在临时副本中保留待查笔迹的中心线、变换和前景遮挡，换成固定颜色的普通 1 px 描边。去掉单笔及继承的压力、墨量、起收锋、断墨、游移、笔缘起伏、柔边和笔纹。上层滤镜若会改变这笔的外观，也在副本中旁路。先在 1× 下追整笔，再把可疑处放大到 2–4×。若等宽主弧仍有鼓包，删去多余锚点，在两侧可靠锚点间接顺。两笔间若多出短桥，从交点两侧逐笔确认去向，再移除假连接。若等宽主弧与原图吻合，恢复效果才显得过重，可在另一副本中只把 `nib:pressure` 改为 `0:1 1:1`，与完整效果稿在同一背景上比较。
- **局部发白、发黑或多出一条硬边。** 先辨认原图露出的材质，用 `render --pass paint` 或逐层显隐找出形成色斑的底色、投影或反光。看渐变是否在对象边缘被截断，沿同一材质检查调色影响了哪一段。

- **控制图关眼后看不出折射，或两个窗口读成了同一张图。** 从 `inspect` 核对两个调用地址和各自的绑定。只旁路其中一处，再在临时副本只换该处的一个来源。关眼的来源仍参与取样，组内子项按各自开关合成。核对来源世界位置、函数偏移和画布边界，再查函数是否把可选未绑的透明值当成了颜色或位移。用同坐标的整图和裁片复查接缝。[海港双窗的固定检查点](shader-workflow.md#联验像素)
- **漏线或多线。** `compare --ink` 用红色标疑似漏线、蓝色标疑似多线、黄色标附近笔迹方向差异。宽墨面、弱彩线与厚涂容易误报。可用 `--routes` 沿同一条可见墨迹选锚点，查看偏移、断口和两侧色差。
- **修订或简化影响了邻物。** `compare --previous` 可查变化框和选区外变化量。沿跨出裁片的长边、投影查到末端，并回看画框、文字留白。两份矢量稿还可比较同层元素数与路径段数；只有原画笔势连续才合并短线，笔势与外观相当时选更简洁的路径。

## 怎样读细线诊断

`diagnose` 是包内 CLI 测量细暗线的命令。给定原图、当前画稿和开放笔迹 ID，它沿画稿中心线取样，横跨笔路寻找原图中方向相符、两侧较亮的暗线中心。可一次指定同区多笔，例如 `diagnose 原图.png 画稿.nibsvg --stroke lock-lower-edge --stroke upper-lid`。需要看位置时加 `--overlay 笔路.png`，青色标画稿中心线，玫红标采信的原图墨芯。

报告按弧长分起段、中段、末段。例如“末段 偏移 +1.0 px，墨宽 2.5 px（8/8）”表示末段的 8 个采样点都获得了可信匹配。原图墨芯相对画稿中心线的法向偏移中位数为 +1.0 个原图像素，原图可见墨宽的估计中位数为 2.5 个像素。偏移的正负随笔的走向而定。若报告另列 `Δx`、`Δy`，它们表示指定弧长区间内朝原图墨芯的位移，x 向右、y 向下。交点、低对比亮线或遮挡处常会显示“证据不足”，应结合干净原图及邻近可靠锚点判断。若整笔缺失，可用 `compare --ink` 辅助查找。

## 练习：定位一笔漏线

下面的 PowerShell 示例从包含本 skill 的目录开始，生成物写入临时目录。在其他工作目录使用时，以实际加载的 skill 根目录拼出启动器和样例的完整路径。macOS 和 Linux 的入口为 `bin/nibsvg`，子命令和参数通用。

```powershell
$ErrorActionPreference = 'Stop'
$nib = (Resolve-Path -LiteralPath '.\nibsvg-anime-redraw\bin\nibsvg.cmd').Path
$art = '.\nibsvg-anime-redraw\assets\fringe-study.nibsvg'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('nibsvg-fringe-review-' + [guid]::NewGuid().ToString('N'))
$reference = Join-Path $work 'reference.png'
$missing = Join-Path $work 'missing-ink.png'
$roi = 6, 4, 108, 64

& $nib render $art --out $reference
if ($LASTEXITCODE -ne 0) { throw '基准图渲染失败' }
& $nib render $art --hide-layer fringe-ink --out $missing
if ($LASTEXITCODE -ne 0) { throw '漏线稿渲染失败' }

& $nib ref $reference --region @roi --context 4 --grid 16 --out (Join-Path $work 'crop.png')
if ($LASTEXITCODE -ne 0) { throw '参考裁片生成失败' }
& $nib inspect $art --region @roi --objects --json --out (Join-Path $work 'objects.json')
if ($LASTEXITCODE -ne 0) { throw '画稿解析失败' }
& $nib render $art --region @roi --layer fringe-color --layer fringe-ink --out (Join-Path $work 'edge.png')
if ($LASTEXITCODE -ne 0) { throw '图层渲染失败' }

& $nib compare $reference $missing --region @roi --ink --out (Join-Path $work 'diagnose')
if ($LASTEXITCODE -ne 0) { throw '漏线诊断失败' }
& $nib compare $reference $art --region @roi --previous $missing --ink --out (Join-Path $work 'verify')
if ($LASTEXITCODE -ne 0) { throw '修复复核失败' }
Write-Output $work
```

逐张查看干净裁片和独显图。独显时应看到发色和下缘，眼睑和高光位于其他层。再看 `diagnose/review.png` 的差异热图和墨迹标记，定位缺失的下缘。`verify/review.png` 把漏线稿列为上轮稿，把完整样例列为当前稿。`verify/metrics.json` 中的 `edit.changed_inside` 应大于零，`edit.changed_outside` 应为零。两次独立渲染可能有细微的通道舍入差异。

## 笔数相同，发缘却漂向了眼睑

该笔属于前发下缘。先沿填色剪影看主弧如何经过眼睑上方，再看它怎样收向发尖。[漂线练习](../scripts/fringe-drift.ps1)在临时副本里只改变这一笔的两个控制柄长度。两稿的起止点、端点切向、笔刷、压力和底色均相同，发缘各用一段三次贝塞尔曲线。漂线稿的中段向下偏约 8 个原图像素，靠到了眼睑附近。两稿的线各自看起来都光滑，只有原来的主弧贴合发色下缘。[实测叠色与等宽对照，2×](../assets/fringe-drift-review.png)

沿用上面的工作目录和 CLI 入口运行。脚本最后输出本次对照所在的临时目录。

```powershell
& '.\nibsvg-anime-redraw\scripts\fringe-drift.ps1' -Nib $nib
if ($LASTEXITCODE -ne 0) { throw '漂线练习失败' }
```

1. 看 `diagnose/review.png` 的叠色，沿发束的填色边走一遍。眼睑附近出现了墨线，发色下缘却有一段失去勾线。只核对笔数、端点或有无墨迹都会漏掉这个错误。
2. 本练习只改了一段发缘，等宽对照取包含两端的裁片。`--pass ink` 仍会渲染压力、着墨和笔缘效果。练习保留两稿各自的 `d` 和变换，把目标笔临时画成同色的 1 px 普通描边。在 `centerlines/review.png` 中，等宽后中段仍然偏开，应回到两端可靠锚点重定主弧。若等宽时位置已对齐，再查实际笔宽、收锋或叠笔。
3. 看 `verify/review.png` 中恢复主弧前后的叠色，再查 `verify/metrics.json`。本例中，两稿墨线数与墨线路径段数相同，恢复主弧后发缘重新贴合填色，且选区外应没有可计数的改动。这是受控练习的预期结果；真实画稿中的反曲与复描要回到原图判断。
