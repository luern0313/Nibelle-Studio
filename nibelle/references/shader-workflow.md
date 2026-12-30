# 从 Shader 试样到成品包

## 画法与作用范围

先看目标效果中什么需要逐笔编辑，什么可以由少量参数控制。拆件时再看它应该随谁移动、需要读到什么。同一部件可以组合几种画法，优先保住决定形状和笔性的部分。

| 原尺寸下的线索 | 候选画法 | 拆件时确定什么 |
| --- | --- | --- |
| 可追到起收的笔迹、独立轮廓、硬影或留白 | 开放笔路、闭合色面，必要时控制边缘柔度 | 谁拥有边界，哪些笔需要单独改动，什么决定遮挡 |
| 连续变化有明确的轴线或中心 | 线性或径向渐变，按转折设置少量色标 | 过渡方向、宽度、所属表面与裁切范围 |
| 多方向受光叠加，或相同规律随形体弯曲、重复 | 先看少量渐变能否表达，再评估形状或组材质。沿笔变化时评估笔纹 | 局部或画布坐标、引导方向、需要单独调节的参数。分清随物移动的纹理与固定在画面上的效果 |
| 结果取决于已画出的颜色、邻域或另一层内容 | 本层滤镜、调整图层，必要时用具名输入 | 读取哪个阶段的合成，哪些来源要单独绑定，效果止于哪里，哪些前景随后再画 |

例如要在有图案的曲面上画柔亮反光。亮度沿一条轴线平顺衰减时，用渐变，保持图案边缘清晰。若方向和宽度随曲面反复变化，单独保留图案，在物体组上试用带引导的材质，采用局部坐标，前景压在反光上方。若效果还需要相邻像素或别层内容，再确定滤镜的主输入和额外来源。

候选方案要能说明具体收益，例如保持连续变化、减少重复图元或让效果随来源更新。查 `capabilities --json` 核对内置资源、ABI 和输入上限。内置资源合适就先试用，缺少所需规律时再考虑自写 WGSL。一次选型能覆盖的同类部位共用结论，无需为每一笔试遍所有画法。[启动器与文件位置](review-loop.md#文件放在哪里)

## 静态反光与折射

挑一条在透明物内外都能认出的后景边缘，避开高光，沿同一条边追过去。边缘位置不变时，先画后景，再叠染色与反光。只有零散亮点或重复倒影、无法辨认对应边缘，且只需还原当前画面时，可将它们单独成组。交付时说明移动哪一层后需要手动调整这些反光。

同一条边有明确位移，或用户要求换景、移动后仍能折射时，用[具名输入](#具名输入与调整图层)绑定实际景物。位移方向随波纹变化时再增加位移图。在临时副本中只移动来源或更换一处绑定，确认折射随之改变，表面高光仍留在原处。恢复绑定后复查该处及受影响的旧框。

## 可运行的画稿

[样例场景](../assets/shader-study/scene.svg) 的 240 × 144 画布含两颗糖、一段缎带、干笔、网点纸与罐壁。底纸直接使用内置材质 `paper-dots@1`。糖面用 WGSL 函数 `sugar` 描述糖粉，`sugar-program` 将该函数声明为材质程序，材质实例 `powder` 为它设定强度和种子。玫瑰糖 `rose` 与薄荷糖 `mint` 都引用 `powder`。最后在干笔上方放置调整图层 `print-tone`，给全图加一层暖色。[糖面与缎带函数](../assets/shader-study/shaders/candies.wgsl) / [干笔与印刷校色函数](../assets/shader-study/shaders/ink.wgsl)

改 `powder` 的强度会同时改变两颗糖。要判断糖粉是否适合玫瑰糖，只在渲染时旁路 `rose@material`，薄荷糖仍保留糖粉。改了共用实例，用 `inspect --draft 草稿目录 --uses powder --json` 列出使用处，在各部件的原尺寸裁片上复核。改了共用程序，先找出引用它的实例，再逐一核对它们的使用处。

| 观察位置 | 绑定方式 | 关闭一次后看哪里 |
| --- | --- | --- |
| 笔迹 | 预设的 `texture="#资源"` 或单笔的 `nib:texture`，挂在实际开放笔路上 | 笔纹关闭后保留基础墨迹，检查断口是否顺着笔路 |
| 形的填色 | `nib:material` 引用材质实例，作用于填色，随后绘制描边 | 看轮廓以内的颗粒，邻近的同材质对象应保持原貌 |
| 整组材质 | `g nib:material` 在子项合成后施加，保持内部 Alpha | 看相交处是否只处理一次，孔洞是否通透 |
| 固定在纸上的纹样 | 用画布底部的普通矩形承载材质。自写材质可以用 `fill="transparent"` 并自行输出颜色与 Alpha。内置网点纸沿用底色 Alpha，应给可见纸色 | 旁路形状材质时显示原填色。`fill="none"` 会跳过填色及其材质 |
| 只给一个物体调色或模糊 | 在形或组上写 `nib:effects="#效果栈"`，栈中各 `nib:apply` 按书写顺序处理本层内容 | 查看轮廓内外和后绘制的前景。该节点的蒙版限制整栈输出 |
| 给这一层以下的内容调色 | 在同一父组需要处理的内容之后插入 `nib:adjustmentLayer`，随后再画需保留原色的前景 | 调整图层的蒙版内看效果，半透明处看过渡，蒙版外和前景各选一点作对照 |
| 给全图统一调色或加颗粒 | 把调整图层作为画布的最后一个绘制项，例如 `<nib:adjustmentLayer id="print-tone" nib:effects="#proof"/>` | 旁路 `print-tone@effect:warm-use`，对照底纸和最上方的干笔是否都恢复原色 |
| 同时需要另一幅景物或控制图 | 在滤镜程序声明具名输入，每次调用独立绑定到来源。玻璃可按波纹图的通道偏移，读另一组的景色 | 只旁路一片玻璃，再只更换该处的一张输入，检查另一片玻璃与来源层 |

样稿中，旁路 `nib:paintLayer` 的材质时整层透明。罐壁 `wall` 的 `<nib:apply source="#behind" …/>` 读取同一父组紧邻下方的来源，按罐壁覆盖量替换，后续滤镜再处理该步输出。隐藏来源会影响取样，旁路后景调用会跳过罐壁。修订旧稿时保留这些开关语义。新稿用普通形状承载纸纹，需要独立读图时按名绑定。同一次调用中，旧 `source` 与具名绑定互斥。

### 一个调整图层挂多个滤镜

要让整幅画先做套印偏移，再调成暖色，可在[糖果样稿](../assets/shader-study/scene.svg)的临时副本中去掉 `bonbons` 上的 `nib:effects="#press"`，把 `defs` 里的 `press` 和 `proof` 两个栈合成下面的 `proof`。画稿末尾的调整图层 `print-tone` 已引用 `#proof`，可直接沿用。

```xml
<nib:effectStack id="proof">
  <nib:apply id="register-use" ref="#register"/>
  <nib:apply id="warm-use" ref="#warm"/>
</nib:effectStack>
```

各项按书写顺序执行。在 Studio 展开「印刷校色」可单独开关每一项。用 CLI 渲染时加 `--bypass print-tone@effect:register-use`，底纸网点的彩边应消失，暖色仍保留。改用 `--hide-layer print-tone` 则同时关闭两项。

调整图层的蒙版、裁切和透明度作用于整栈输出。修订旧稿时，即使两层使用相同的半透明蒙版，分两次混合也可能与合并后只混合一次的结果不同。合并前后要在同一位置复查过渡区。

### 自写函数

自写 WGSL 放在草稿的 `shaders/` 目录，引用的素材随草稿保存。在 `defs` 声明 `nib:module` 的包内路径和 `nib:program` 的函数名、用途、ABI。若干实例可通过 `program="#程序"` 共享它。一份文件里可以同时放多个函数。材质与滤镜函数接收 `s:NibSurface`，返回非预乘 `vec4f`。笔纹函数返回 0～1，用来调制墨量。声明参数布局的函数再接收相应参数结构。按样例使用 `nib:layout`、`nib:param` 和实例 `nib:set`。字段支持 f32、i32、u32、bool、vec2f／vec3f／vec4f 和 color。颜色写 CSS 颜色值，在 WGSL 中为非预乘 vec4f。不同实例的数值通过 GPU 数据表传入。

- `s.object_px` 是使用对象的局部坐标，`s.canvas_px` 是原尺寸画布坐标。试局部表面与整纸纹理时分别选对应坐标，以免分块或缩放时纹样漂移。`s.base` 是该处基础颜色，`s.seed` 是实例种子。
- 多个部件共用纹理算法时，把各自要调整的中心、尺度或强度设为实例参数。例如花瓣纹理用局部坐标，花心用 `vec2f`，尺度和强度用 `f32`。每朵需单独调节的花各建一个实例，共享程序。移动整组时查纹理是否随组移动，改组内花心时只调该实例，复查其他花朵。
- 笔纹额外使用 `s.along`（已走过的局部弧长）、`s.across`（按该侧笔宽归一的有符号横向位置）、`s.pressure` 和 `s.ink`。可通过 `tip="#素材"` 绑定 `nib:asset`，用 `nib_tip(uv)` 周期采样包内 8 位灰度 PNG，最大 256 × 256。
- 材质可以用 `guide="#引导ID"` 引用 `nib:guide d="…"`。以对象局部坐标画线。函数可读取最近引导段的切线 `s.guide_dir`、有符号法向距离 `s.guide_distance` 和弧长 `s.guide_along`。方向错先修引导，颗粒太重先改实例参数。
- 滤镜通过 `nib_sample(vec2f(dx,dy))` 读取当前步骤的主输入。普通形或组从本层绘制结果开始，调整图层从本父组内已绘制的可见合成开始，同一栈的下一步读上一步输出。自写滤镜用 `radius` 声明两个方向所需的最大局部偏移，每轴至多 64 个画稿单位。软边按预乘颜色插值，函数收到非预乘 RGBA。风格校样可将调用设为 `enabled="false"`，用 `--enable 节点@effect:调用ID` 临时打开。内置 `gaussian-blur@1` 接受 `sigma`，另有 `luma-halftone@1`、`rgb-split@1`、`glitch@1` 和 `refraction@1`。
- 画稿提供函数，入口、纹理和调度由宿主提供。ABI 1 的作品函数不能声明 GPU 绑定、入口、全局变量和循环。固定少数采样可以直接写出。禁止编码原图像素或引用参考图作贴图。

## 具名输入与调整图层

[海港双窗](../assets/named-input-study/scene.svg) 把同一片暖墨用于船壳和海面。船壳 `hull` 直接引用 `hull-stack`。海面与倒影画在 `day-coast` 组内，紧接着插入下列调整图层，再画灯塔与渡轮。移动调整图层会改变主输入。`sun-path` 的实白、半透明白和空白区域分别保留全部、一半和零调整量。对预乘 RGBA，结果为 `原合成 × (1 − w) + 滤镜结果 × w`，`w` 为裁切覆盖量、蒙版保留量与调整图层透明度的乘积。

```xml
<nib:adjustmentLayer id="harbor-tone" aria-label="海面落照"
                     nib:effects="#sea-stack" mask="url(#sun-path)"/>
```

两片玻璃各有自己的轮廓与玻璃底色，使用同一滤镜实例 `glass`。程序在 `defs` 内声明输入名和用途。`name` 用可组成 WGSL 函数名的标识符，`label` 写给读者看。格式 2 的 `kind="effect" abi="2"` 程序最多声明四个额外只读输入，省略 `required` 即必需。普通调色只读主输入，无需声明或绑定额外图像。下例节选自同一份源稿。

```xml
<nib:module id="glass-module" src="shaders/glass.wgsl"/>
<nib:program id="glass-program" kind="effect" abi="2"
             module="#glass-module" fn="read_glass" radius="14">
  <nib:input name="scenery" label="景物"/>
  <nib:input name="ripple" label="波纹" required="false"/>
</nib:program>
<nib:effect id="glass" label="波纹玻璃" program="#glass-program"/>
<nib:effectStack id="west-stack">
  <nib:apply id="west-bend" ref="#glass">
    <nib:bind name="ripple" ref="#tide-map"/>
    <nib:bind name="scenery" ref="#day-coast"/>
  </nib:apply>
</nib:effectStack>
<nib:effectStack id="east-stack">
  <nib:apply id="east-bend" ref="#glass">
    <nib:bind name="scenery" ref="#night-coast"/>
  </nib:apply>
</nib:effectStack>
```

在两块窗形上分别写 `nib:effects="#west-stack"` 和 `nib:effects="#east-stack"`。`nib_sample(vec2f(0.0))` 取窗底，`nib_input_ripple(vec2f(0.0))` 取当前位置的波纹，`nib_input_scenery(vec2f(dx, 0.0))` 取偏移处的景物。可选输入未绑或具名输入越出画布时返回透明黑 `vec4f(0.0)`。样例把波纹对位移的贡献乘以其 Alpha，未绑时只保留 6 单位基础偏移。景物透明处露出窗底，最后沿用窗底 Alpha 以保住窗形。[玻璃函数](../assets/named-input-study/shaders/glass.wgsl) / [普通调色函数](../assets/named-input-study/shaders/tone.wgsl)

来源可以是可独立绘制的形状或组，可跨组、跨层序。保留世界变换，按画布位置读取来源自身滤镜、裁切、蒙版和透明度处理后的像素。祖先的后期处理留在祖先的合成位置。来源自身关眼仍可供给滤镜，组内子项按各自显隐合成。需要控制折射时可隐藏整张波纹图。需要限制折射出现的范围时，给玻璃设蒙版或在函数中保留本层 Alpha。

`inspect --uses glass --json` 中，每个 `Binding.inputs` 按程序声明顺序列出 `{name,label,required,source}`，`source` 为图层 ID 字符串，可选未绑为 `null`。西窗 XML 先写波纹绑定，检查结果仍先列景物。旧后景的单独 `Binding.source` 保留原义。遇到绑定诊断，先用 `owner@effect:调用ID` 找调用，逐一核对输入名、必需项、重复绑定和目标 ID，再沿组、蒙版及其他滤镜查找自引用或间接环。

### 联验像素

以下是 1120 × 256 原尺寸成图的设计预期。坐标为整图左上原点的整数像素，按默认显隐、层序和 1× 采样。每次只旁路表中一处，用完整效果作基准。

| 调用地址 | 观察点与预期 |
| --- | --- |
| `hull@effect:hull-grade` | 船壳 (564,171) 旁路后为 `#ddbc92`。开启时红通道保留，绿、蓝分别乘 0.75、0.5。 |
| `harbor-tone@effect:sea-grade` | 海面 y=200，x=480、720、800 分别全量、半量、零调色。旁路后均为海色 `#51878b`。船壳 (564,171) 在调整层上方，保留自己的调色。 |
| `west-glass@effect:west-bend` | (261,100) 向右取 14 单位，读到日塔红带 `#b95441`。旁路后为窗底 `#b9d6d4`。临时副本只去掉本次 `ripple` 绑定，改取右方 6 单位的天空 `#e1bf97`。 |
| `east-glass@effect:east-bend` | (1023,100) 向右取 6 单位，跨过 x=1024，读到夜塔 `#d7795b`。旁路后为窗底 `#b9d6d4`。开启时 (1118,100) 读到画布外，仍为窗底。 |

只将东窗的景物改绑到 `day-coast` 时，夜塔色应消失，西窗的红带仍在。需要重现默认画面时重新打开原包。

## 逐件试渲染

在实际底色、遮挡和输入就位后，截取同时看得到效果与边界的 1× 局部。先看完整合成，再只旁路目标调用，判断这一步改变了什么。若矢量与程序方案各有取舍，在同一部位试绘两者，已有矢量稿可复用。旁路后只剩透明底或未设色的形时，还需单独看矢量方案。

原创看预期材质是否可辨、主形与留白是否清楚。临摹再和同位置的干净原图比较过渡宽度、细节节奏和邻物，简记选型依据。局修检查同一实例的其他使用处。需要联动时，在副本中移动一次来源或修改一处参数，确认变化范围正确。外观相近时，按独立调整的便利、图层依赖和实际渲染代价选择。若开始沿同一过渡反复描近色轮廓，回到[画法与作用范围](#画法与作用范围)，改用能连续表达变化的画法。

下例从项目根目录运行。独立安装时按实际位置设置启动器和样例目录，所有输出放在草稿目录外。`swatch --at` 给已绑定的图像输入配标准图，未绑的可选输入仍为透明；`swatch --resource` 为全部声明的输入配图，便于单看算法。再从同一草稿截取真实部位，保持实例参数、种子和层序一致，只切换待查的使用处。

```powershell
$ErrorActionPreference = 'Stop'
$nib = (Resolve-Path -LiteralPath './nibelle/bin/windows-x64/nibelle.exe').Path
$draft = (Resolve-Path './nibelle/assets/shader-study').Path
$review = Join-Path ([IO.Path]::GetTempPath()) ('shader-study-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $review | Out-Null
function Invoke-Nib {
    & $nib @args
    if ($LASTEXITCODE -ne 0) {throw "Nibelle 失败，退出码 $LASTEXITCODE"}
}
Invoke-Nib capabilities --json
Invoke-Nib check --draft $draft --gpu --json
Invoke-Nib inspect --draft $draft --uses powder --json
Invoke-Nib swatch --draft $draft --at 'stroke@texture' --out (Join-Path $review 'pen.png')
Invoke-Nib render --draft $draft --region 14 23 72 83 --out (Join-Path $review 'on.png')
Invoke-Nib render --draft $draft --region 14 23 72 83 --bypass 'rose@material' --out (Join-Path $review 'off.png')
Invoke-Nib render --draft $draft --hide-layer print-tone --at 'ribbon@material' --debug guide --out (Join-Path $review 'guide.png')
Invoke-Nib render --draft $draft --hide-layer print-tone --at 'rose@material' --debug delta --out (Join-Path $review 'delta.png')
```

按次序看各张 PNG。`on.png` 和 `off.png` 保留全图校色，只切换同一处糖粉。临摹时，将两张图分别与同位置的干净原图对照，据此决定保留、调整或去掉糖粉。

独显对象时仍会保留上方的调整图层。检查局部材质时，用 `--hide-layer` 临时隐藏会改变调试颜色的调整层。上例隐藏了印刷校色层 `print-tone`。`guide` 用红、绿通道表示切线方向，蓝色越亮表示越靠近引导线。`delta` 将当前合成中该绑定造成的像素差异放大四倍。要看校色后的差异，去掉 `--hide-layer print-tone`。

`before` 和 `after` 分别查看目标绑定执行前后的结果，都会旁路祖先效果和同一对象上的后续处理。查看覆盖度用 `alpha`。

要试具名输入，在同一会话中改选与糖果样稿同目录的海港双窗。先看启动器的能力报告，`format` 应为 2，`supportedAbis` 含 2，`maxFilterInputs` 为 4。再查看每次调用的来源，分别渲染完整效果和单次旁路，保留可选输入的默认状态。

```powershell
$harbor = Join-Path (Split-Path -Parent $draft) 'named-input-study'
Invoke-Nib check --draft $harbor --gpu --json
Invoke-Nib inspect --draft $harbor --resources --json
Invoke-Nib inspect --draft $harbor --uses glass --json
Invoke-Nib swatch --draft $harbor --at 'east-glass@effect:east-bend' --out (Join-Path $review 'glass-swatch.png')
Invoke-Nib render --draft $harbor --out (Join-Path $review 'harbor-draft.png')
Invoke-Nib render --draft $harbor --bypass 'west-glass@effect:west-bend' --out (Join-Path $review 'west-off.png')
```

## 从候选包验收

打包前恢复实际交付的效果和控制图显隐。用 `inspect --uses 实例ID --json` 核对每次调用的地址和输入来源，草稿输入加 `--draft 草稿目录`。以下命令接续上面的 PowerShell 会话，从同一候选包渲染海港双窗的整图与东窗裁片，检查全图 (1023,100) 和裁片内 (7,8) 的夜塔色。验收另一份画稿时，替换草稿目录及观察区域。

```powershell
$package = Join-Path $review 'named-input-study.nibl'
Invoke-Nib pack --draft $harbor --out $package --preview
Invoke-Nib check $package --gpu --json
Invoke-Nib render $package --out (Join-Path $review 'delivered.png')
Invoke-Nib render $package --region 1016 92 24 16 --out (Join-Path $review 'delivered-crop.png')
Invoke-Nib compare (Join-Path $review 'harbor-draft.png') (Join-Path $review 'delivered.png') --out (Join-Path $review 'package-review')
```

上例最后一步验证同一版草稿和交付包的渲染是否一致。原创按目标外观和图层联动验收，局修对照改前稿，临摹按[原框复比](review-loop.md#临摹怎样按原框复比)区分画稿偏差与主动修复。发现非预期偏差时回草稿修订，重新打包、检查，从新包出图。GPU 不可用时记录具体错误，保留草稿和上次成功输出，设备恢复后从中断处继续。
