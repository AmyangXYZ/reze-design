# Reze Design 使用手册

[English](https://github.com/AmyangXYZ/reze-design/blob/main/docs/manual/en.md) · **简体中文**

Reze Design 在浏览器中完成 MMD 设计、渲染和分享，基于自研的 WebGPU 引擎
[reze-engine](https://github.com/AmyangXYZ/reze-engine)。它把 MMD 社区自 2008 年以来制作的
模型和动作变成视频，或一个任何人都能打开、旋转视角观看的实时页面。

**第 1 节**介绍编辑器。**第 2 节**是调色、WGSL 场景特效和材质节点图的创作参考。

---

## 目录

- [0. 关于 MMD](#0-关于-mmd)
- [1. 做一个场景](#1-做一个场景)
  - [1.1 开始](#11-开始)
  - [1.2 角色 动作与音乐](#12-角色-动作与音乐)
  - [1.3 布景与背景](#13-布景与背景)
  - [1.4 灯光](#14-灯光)
  - [1.5 相机与眼睛](#15-相机与眼睛)
  - [1.6 风格](#16-风格)
  - [1.7 特效](#17-特效)
  - [1.8 物体与物理](#18-物体与物理)
  - [1.9 时间轴](#19-时间轴)
  - [1.10 歌词 口型与 MIDI](#110-歌词-口型与-midi)
  - [1.11 AI 美术指导](#111-ai-美术指导)
  - [1.12 导出](#112-导出)
  - [1.13 发布与素材库](#113-发布与素材库)
  - [1.14 常见问题](#114-常见问题)
- [2. 创作参考](#2-创作参考)
  - [2.1 渲染管线](#21-渲染管线)
  - [2.2 调色](#22-调色)
  - [2.3 用 WGSL 写场景特效](#23-用-wgsl-写场景特效)
  - [2.4 材质节点图](#24-材质节点图)
  - [2.5 草稿 发布与可见性](#25-草稿-发布与可见性)
- [附录 A 控件速查](#附录-a-控件速查)
- [附录 B 去哪里找模型 动作和音乐](#附录-b-去哪里找模型-动作和音乐)
- [附录 C 术语表](#附录-c-术语表)
- [附录 D 着色节点速查](#附录-d-着色节点速查)

---

# 0. 关于 MMD

MikuMikuDance（**MMD**）是樋口优于 2008 年发布的免费 3D 动画软件。它的生态由可互换的部件
组成：一个作者的模型（`.pmx`）、另一个作者的舞蹈（`.vmd`）、第三个作者的镜头，因为大家
遵循同一套骨骼命名而能组合在一起。2011 年的动作至今仍能驱动新做的模型。

原版 MMD 是 32 位 Windows DirectX 9 程序，2010 年代后期停止开发。Reze Design 在浏览器
标签页里运行同样的文件，并提供现代渲染、时间轴和发布为永久链接。它属于一组工具：
reze-engine（渲染与物理）、[Reze Studio](https://github.com/AmyangXYZ/reze-studio)（动画编辑）、
[MiKaPo](https://github.com/AmyangXYZ/MiKaPo)（动作捕捉）和
[reze-rig](https://github.com/AmyangXYZ/reze-rig)（FBX 转 VMD）。
[babylon-mmd](https://github.com/noname0310/babylon-mmd) 是网页上另一个成熟的 MMD 运行时，
基于 Babylon.js。

---

# 1. 做一个场景

## 1.1 开始

需要支持 WebGPU 的浏览器：Chrome 或 Edge 113+，或 Safari 26+。

所有内容（设置、上传的文件、草稿）都会随时保存在浏览器里（localStorage 和 IndexedDB）。
发布之前不会上传任何内容。

**画面就是场景。** 控件以文字直接排在画布上：

- **左上**：场景名（双击改名）和一行信息：模型 · 动作 · 音乐。
- **左侧**：带编号的目录：**角色**、**动作**、**音乐**，然后是 **相机**、**布景**、
  **背景**、**灯光**、**特效**、**后期**、**物理**、**物体** 和 **眼睛**。选中的面板在旁边展开。
- **顶部**：**画廊**、**查找**（F，命令面板，可以按名称找到所有操作和设置）、居中的
  **REZE DESIGN** 字标（文件菜单：新建场景、导出场景为一个 `.zip`、导入场景、恢复默认场景）
  和 **渲染**。
- **底部**：播放栏，时间轴从这里打开。

场景较亮时文字为黑色，较暗时为白色。

**⌘Z / ⇧⌘Z**（Ctrl+Z / Ctrl+Shift+Z）撤销和重做对场景的修改，拖动一次滑条算一步。在时间轴、
节点图或 WGSL 编辑器中，⌘Z 在该编辑器内撤销。

所有颜色控件都打开同一个对话框：**色板**，以及 **取色器**（色域、滑条、**从屏幕取色**、
明暗色阶、配色、最近使用的颜色）。

**手机和平板** 使用同一个编辑器，用触摸操作：长按相当于右键，点两下相当于双击。模型和舞台
以文件夹的 `.zip` 上传。

## 1.2 角色 动作与音乐

| 位置 | 支持 |
| --- | --- |
| 模型（**角色 → 添加模型**） | 包含 `.pmx` 的文件夹，其中的 zip 会自动解压。一个场景可以有多个模型 |
| 动作、表情（**动作**，每个模型各一份） | `.vmd`。表情会替换动作自带的表情轨道 |
| 相机（**动作**） | `.vmd` 镜头动作，作用于整个场景 |
| 音乐 | mp3、m4a、aac、wav、ogg、opus、flac |
| MIDI、歌词（**音乐**） | `.mid`、`.lrc` |

**请保持模型文件夹完整。** PMX 按相对路径查找贴图，单独一个 `.pmx` 会显示为白色或灰色。
`.pmd` 需要先在 PMX Editor 中转换为 PMX。

动作针对标准骨骼，可以驱动任何模型；体型差别大时脚会滑动。头发和裙子是物理模拟的，跳转后
需要片刻稳定，导出前会先预热。

每个模型的齿轮中有 **变换**（缩放、位置、旋转、**重置**）和 **阴影**。

**脚步声**（**音乐 → +**）在每次脚落地时播放一声，音量随落地力度变化：**高跟鞋**、**靴子**，
或 **上传音效…**（不超过 1 MB、2 秒）。脚步声会混入导出，也会在发布的场景中播放。

## 1.3 布景与背景

**布景** 是角色站立的地方，有两个标签页。

- **地面**：颜色、不透明度、大小、高度、渐隐、网格线或圆点，以及 **镜面**。不透明度为 0 时
  仍然接收阴影，可以作为照片背景的阴影捕捉面。
- **舞台**：每个场景一个，可以是 **PMX 文件夹**（传统 MMD 舞台：`.x` 配件上传时转换，
  ray-mmd 的 `.fx`/`.emd` 会应用材质，`<名称>.lights.json` 带入灯光、太阳、环境光、调色和特效，
  `<名称>.hdr` 作为世界光），或从 Blender 导出的 **GLB 文件**，按 Blender 中的方式照明。游戏
  场景也走这条路线：`tools/stages` 把 Unity 导出读入 Blender，再导出 `.glb`。舞台材质会自动
  分组为木材、石材、玻璃、水面等外观；加载舞台后内置地面会关闭。

**背景** 是布景后面的东西：一种颜色，加上 **媒体**（图片、GIF 或视频）或 **天空盒**（360°
全景）二选一。**世界** 接受 `.hdr`，它照亮场景并出现在光滑表面的反射中，与背后显示的内容无关。

## 1.4 灯光

- **环境光**：场景整体所处的光，以及只照亮角色的 **角色补光**。
- **太阳**：主光和唯一的阴影：颜色、强度、方位角、仰角、阴影柔和度。
- **灯**：自己放置的点光和聚光，在视图中显示为标记。聚光有 **光锥**、**边缘柔化**、**俯仰**、
  **偏航**、**对准角色** 和 **图案**（树影、窗格、百叶等）。灯不投射阴影，可以在时间轴上做动画。

冷色环境光配暖色太阳（或反过来）通常就能得到好的效果。

## 1.5 相机与眼睛

左键拖动旋转，右键拖动平移，滚轮缩放。**相机** 有三个标签页：**环绕**（视野、距离、角度、
目标点、倾斜）、**机位**（跟随一根骨骼，移动的舞蹈保持在画面内）和 **对焦**（景深）。加载镜头
动作后由它控制视角；播放栏可以在镜头动作和自由旋转之间切换，不会中断播放。

**眼睛** 设置角色看向哪里以及眼睛的表现：**看镜头**、**转头看镜头**、**眼透**、**自动眨眼** 和
**果冻眼**。

## 1.6 风格

**渲染风格。** 用查找（F）输入风格名：*Aether Gazer*（深空之眼）、*Wuthering Waves*（鸣潮）、
*Zenless Zone Zero*（绝区零）、*Honkai: Star Rail*（崩坏：星穹铁道）。风格会逐一替换每个分组
的外观，并带入它所需的色调、曝光和环境光；背景、描边、调色和地面保持不变。选择会被记住。

**样式组。** 模型加载时材质会自动分组，每组使用一个着色节点图。有头部骨骼的模型先按部位分组
（眼睛、脸、头发、皮肤、短袜、丝袜、金属、布料），再按材质类型（玻璃、木材…）；其他模型按
材质类型分组，并只分出布料、金属、短袜和丝袜。未被认领的材质使用中性的默认节点图。**材质**
面板可以在组之间移动材质、隐藏材质、新建组和更换节点图。标记为 **已编辑** 的组保存着自己的
节点图副本。

**快捷列表。** 点击外观的当前值（调色、组的节点图、**添加特效**）会打开可搜索的列表：先是你的
草稿，再是内置和已发布的外观。列表保持打开，可以连续试几个。下面的白色按钮打开对应的素材库。

**后期** 有五个标签页：**调色**（预设和强度）、**色调**（Standard、Filmic 或 AgX，曝光、颗粒）、
**泛光**（强度为 0 时跳过）、**描边**（MMD 轮廓线：粗细、统一颜色）和 **边缘光**（角色的轮廓光）。

制作自己的调色或节点图见 [第 2 节](#2-创作参考)。

## 1.7 特效

**特效** 用于添加场景特效：雨、花瓣、烟花、花田、舞台灯、手部光带、歌词、胶片风格等。
**添加特效** 打开快捷列表，已在场景中的特效会打勾，再点一次即可移除。多个特效可以同时运行，按
列表顺序绘制。每一行有 **编辑**（复制到 WGSL 编辑器）、**参数**（可调参数和 **重置**）、
**作用于**（跟随哪些角色）、**替换** 和 **移除**。点击名称可以调整 **影响**。播放时间在时间轴上设置。

## 1.8 物体与物理

**物体** 有 **叠加**、**平面**（以卡片形式立在场景中的图片、GIF 或视频）和 **道具**（麦克风、
扇子、剑：角色拿着或穿戴的 PMX、`.x` 或 `.glb`）。**绑定到** 把道具挂到骨骼上，相当于 MMD 的
外部親。在时间轴上，道具可以换手，或 **抛掷** 到另一根骨骼或某个位置。

**物理** 可以开关模拟，并设置重力、风和地面碰撞。**重置物理**（F）会重新开始模拟。

## 1.9 时间轴

时间轴直接编辑正在播放的内容，所有修改都以 VMD 写回：自动保存，随场景发布，也可以从对应行下载。

- **轨道**：动作、表情、相机、特效、灯光、材质、物体和显隐。
- **摆姿势**：双击角色身上的骨骼，拖动操纵器，姿势会在播放头处记录为关键帧。
- **时间与缓动**：拖动关键帧；曲线视图显示 VMD 的贝塞尔曲线，并提供预设（Linear、In、Out、
  InOut、Slow In、Slow Out、Slow IO、Over）。
- **简化**：用更少的关键帧拟合密集轨道。
- **特效轨道**：每个区块是特效播放的一段时间，时钟从区块左边缘开始。边缘可以平滑或分步过渡。
  删除最后一个区块会移除该特效。

⌘Z / ⇧⌘Z 撤销和重做；←/→ 在关键帧间跳转；⌘C、⌘X、⌘V 复制、剪切、粘贴。

## 1.10 歌词 口型与 MIDI

音乐旁的 `.lrc` 有两个用途。**由歌词生成口型** 按音节写出口型表情 VMD，对应 MMD 的五个元音，
支持假名、韩文、汉字、罗马音、拼音和英文（双语文件只唱原文）。**Lyrics**、**Subtitles**、
**Now Playing** 和 **Vertical Lyrics** 特效把歌词显示在画面上。

`.mid` 为特效提供音符，*Note Fall* 把它画成钢琴卷帘。

## 1.11 AI 美术指导

**AI** 按钮（或查找中的 **AI 美术指导**）打开一位和你一起做场景的美术指导。描述氛围、光线或
镜头，或拖入一张参考图；它会读取场景、修改场景，并在回答前查看画面。它可以调整灯光、后期、
环境和相机，配合歌曲安排特效和灯的时间，为样式组指定并调整外观。它做的新外观（调色、节点图、
WGSL 特效）会保存到你的草稿。发布、分享和导出始终由你自己点击。

- **对话** 是标签页，保存在本浏览器中；**+** 新建。切换标签页或关闭面板时，请求会继续运行。
- **参考图**：每次最多四张，可以用按钮、粘贴或拖入。
- 回答下方的 **撤销** / **重做** 会撤回或恢复该次请求的全部修改；**停止** 结束请求并保留已做的修改。

**模型与密钥**（齿轮）添加服务：Claude、OpenAI、Gemini、DeepSeek、Qwen、通义千问、Grok、
OpenRouter，或 **Custom**（任何兼容 OpenAI 的服务器，如 Ollama 或 LM Studio，需要允许本站访问）。
密钥只保存在本浏览器中，请求从你的浏览器直接发往该服务。

## 1.12 导出

**渲染** 设置输出方式、画面比例（16:9、9:16、2.39:1、1:1、4:3、3:2）、画质（最高 4K）和可选
的时间范围；视图显示将要录制的画面。

| 输出 | 用途 |
| --- | --- |
| 场景 · MP4 | 成品视频，60 帧 |
| 绿幕 · MP4 | 纯 `#00FF00` 背景，用于抠像 |
| 透明 · PNG 序列 | 带透明通道的逐帧图片（Chrome，需要选择文件夹） |
| 透明 · WebM | 带透明通道的视频 |

**码率** 可选标准或两倍；**编码** 为 H.264，浏览器支持时也可选 HEVC。导出以 4× MSAA 逐帧
渲染，慢的电脑输出同样的文件；在 Chromium 上边编码边写入磁盘。**AE 合成脚本** 在 After Effects
中还原相机。**截取 PNG** 保存当前画面，用于制作封面。

## 1.13 发布与素材库

**账户。** 可以用 Google、GitHub 或邮箱验证码登录；同一个邮箱就是同一个账户。首次登录时选择
用户名，它会出现在所有链接中。只能设置一次，之后由管理员修改。

**发布场景** 会上传模型、动作和音乐。发布前请阅读每个模型的利用規約（使用条款）：
**再配布禁止（禁止二次分发）很常见**，发布场景算作分发，渲染视频不算。发布时需要填写名称、
标签、封面和 **借物表**（素材清单），列出每个模型、动作、特效和音乐及其作者：

```
Model: Tda式初音ミク・アペンド by Tda
Motion: … by …
Music: … by …
```

场景可以 **公开** 或 **私有**，链接 `reze.design/<用户名>/<id>` 永久不变：改名不影响链接，
**更新** 会保留浏览量和点赞。场景用到的外观需要先发布，公开场景不能使用私有外观。公开场景可以
设为 **仅展示**：其他人可以观看、旋转视角和点赞，但不能在编辑器中打开。

**素材库** 包含调色、节点图、特效和场景（内置、社区和你自己的），可按 **全部**、**我的** 和
**喜欢** 筛选，按 **热门**（近期的点赞和使用）或 **最新** 排序。**在编辑器中打开**
会把场景复制为你自己的副本，并带上借物表。每位作者都有主页 `reze.design/<用户名>`。

## 1.14 常见问题

| 现象 | 原因 |
| --- | --- |
| 编辑器无法启动 | 浏览器不支持 WebGPU |
| 模型显示为白色、灰色或黑色 | 找不到贴图，请加载整个文件夹 |
| 模型无法加载 | 文件是 `.pmd`，请先转换为 PMX |
| 动作在播放但模型不动 | 动作加载到了其他模型上，或骨骼命名不标准 |
| 脚滑动或陷入地面 | 模型体型与动作原模型差别较大 |
| 相机无法旋转 | 镜头动作正在控制视角，请切换到自由旋转 |
| 无法发布 | 场景使用了未发布或私有的外观，对话框会列出名称 |
| 发布失败 | 错误信息会指出阶段：打包（缺少素材）、上传（超过 2 GB 或网络问题）、发布（未登录） |

导出慢是正常的。先用 1080p 导出一小段检查，最后再用 4K。

---

# 2. 创作参考

场景的外观可以在三个层面编程。**调色**（§2.2）调整整个画面的颜色。**场景特效**（§2.3）是
在角色周围、前方和之间绘制的 WGSL 程序。**材质节点图**（§2.4）定义每个表面如何受光。
每一节都给出完整的规则。

## 2.1 渲染管线

从后到前：

```
背景颜色 → 媒体 / 天空盒 → fn background (§2.3)
        ↓
场景：角色、舞台、道具，每个表面由其节点图着色 (§2.4)，
受太阳、环境光、灯和特效光源照明；粒子和光带在这里绘制
        ↓
泛光 → 视图变换 → 调色 (§2.2)
        ↓
fn foreground (§2.3)，带有场景深度
        ↓
滤镜 (§2.3, rzSceneFrame)，最后绘制，覆盖全部内容
```

调色作用于每个像素。节点图作用于一个样式组。特效在它定义的挂载点绘制。三者都保存在场景
文档中。

## 2.2 调色

调色使用 **ASC CDL** 变换，即每个色调范围的斜率、偏移和幂，是电影后期的标准做法。

在调色库中对预设选择 **编辑**，或在 **后期 → 调色** 中编辑当前调色。场景本身就是预览。

- **分离色调**（−1 到 +1）在冷暖轴上把阴影和高光推向相反方向。负值为青色阴影配橙色高光，
  正值相反。
- **三个色轮**：阴影、中间调、高光。角度是色相，离中心的距离是强度，旁边的滑条是亮度。
- **对比度**（0.5–1.6）以中灰为支点；**饱和度**（0–2）。

建议顺序：先调好灯光，设置分离色调，再用滑条压暗或提亮，逐个范围调整色相，最后降低饱和度。
经常与 *中性* 对比。调色可以在编辑器顶部导出和导入 JSON。

## 2.3 用 WGSL 写场景特效

一个场景特效就是一个 WGSL 文件。**它定义了哪些函数，决定了它是什么、画在哪里**，没有单独的
图层设置。

### 挂载点

| 定义 | 得到 |
| --- | --- |
| `fn background(ray, uv, time)` | 角色后方的一层 |
| `fn foreground(ray, uv, time, depth)` | 画面上方的一层，带有场景深度 |
| `fn particleInit` · `particleStep` · `particleShade` | GPU 粒子池，在场景中绘制 |
| `fn trailWidth` · `trailShade` | 沿骨骼运动轨迹的光带 |
| `fn lightEmit` | 照亮场景的点光源 |
| `fn gridStep` | 跨帧保留状态的模拟网格 |
| `fn historyStep` | 一张与画面同大、逐帧保留的图 |
| `#mirror` | 平面镜，不需要任何函数 |

同时定义 `background` 和 `foreground` 是一个特效（例如暴风雨：暗色天空加前方的雨）。
一个文件可以同时使用 **场** 挂载点（`background`/`foreground`）和粒子或光带（*Divine Dissolve*：
她的光是一层画面，尘埃是粒子池）；两者分开编译，所以辅助函数只有在不使用任一方专有内容
（`Particle`、`rzCastDistance`、`rzGrid` 等）时才能共用。光源和网格可以与任一种组合。

### 指令

文件顶部以 `#` 开头的行。它们是语法：引擎会解析，遇到不认识的指令会报告行号。`—`、`--`、
`//` 或 ` # ` 之后的内容是注释。

```wgsl
#anchor 頭                 a bone by name        -> rzAnchor(subject, 0)
#anchor 左手首 trail       ...and record its path -> rzTrail(subject, 1, i)
#anchor 右手首 trail along 0.9   the point 0.9 units down the bone (knuckles)
#points flame              every bone starting "flame" -> rzPoint(i)
#particles 4096            pool size (default 1024)
#blend additive            particles add light
#blend cutout              particles write depth, alpha as coverage (grass)
#blend over                ribbons lay over the scene instead of adding light
#bloom                     particles / ribbons reach bloom
#layer additive            the FIELD adds light instead of covering
#halfres                   field mounts at half resolution
#lights 4                  light slots, with fn lightEmit
#grid 768                  grid resolution, with fn gridStep
#param float speed 1.0 0 4 a dial: float name default [min max]
#param color tint #3b82f6  a colour dial, hex default
#param vec3 offset 0 1 0   a vector dial
#param int count 8 1 32    a whole-number dial
#param bool ring true      a switch: 0 or 1 in the shader
#param enum mode *rain|雨 dots|点阵   a list, * the default: the choice's index
#param float fall 24 0 60 — Fall speed | 下落速度
#duration 3.0              one firing lasts 3 s — the effect is a HIT
#dissolve                  takes its subjects apart and back
#ground #202020 grain 0.3  replaces the floor while installed
#mirror                    the effect is a mirror
#reflection HEIGHT         rzReflection reads the scene mirrored at that dial's height
```

- **`#layer additive`** 适合光而不是实体。默认是 alpha 覆盖，两道光交叉时会互相遮挡。
- **`#anchor`** 的槽位按声明顺序编号。骨骼名称不同的模型上 `.valid` 为 false，请检查。`along d`
  把锚点沿骨骼自身的方向移动 `d` 个模型单位，一个数字就能把两只手的锚点都放到指根。
- **`#halfres`** 适合柔和的效果。alpha 有硬边时不要用，例如与 `depth` 比较的前景特效在每条
  轮廓上都有硬边。
- **`#duration`** 让特效成为有起止的一次性效果；不声明则是持续性的（雨、星空、雾）。
- **参数的名称**写在该行末尾：`— English | 中文`，面板按界面语言显示，没写则显示参数名。有 `|` 才算名称，没有 `|` 的只是备注。`enum` 的选项在自己的 `|` 后写中文，中间不留空格。请给每个参数写上中英文两种名称，较长的说明放在下一行的 `//` 注释里。
- **`#param`** 的值通过 `params.<名称>` 读取。界面据此生成控件，面板和着色器读取的值始终一致。
- **一样东西一个色调。**本来就是一体的颜色（光晕、它的中心和边缘）只用一个 `color` 参数：其余写成常量，或由这个色调推出（更亮、更暗、偏移色相）。确实不同的东西（纸和墨、彩带和它后面的天空）可以各有一个颜色参数。要避免的是每个细节都给一个颜色参数，那等于把美术交给使用者去做。
- **参数建议三到五个。**每个参数都要使用者去理解。只保留真正改变效果的几个（多少、颜色、速度），其余写成调好的常量。几个可开关的部分用一个 `enum` 表示，比每个部分一个开关更好。这是建议，不是规定：有人要求加参数时就加。硬性上限是 16 个，超过就不能公开发布。位置参数例外：画在人物某个部位上的特效（遮挡条、伤口），每个部位可以有自己的开关、高度和左右位置，像 *Censor Bars* 那样，不计入这几个参数。
- **`#dissolve`** 的时间来自 `const DISSOLVE_APART/GONE/BACK/WHOLE`，或同名的 `#param`。
- **`#mirror`** 的镜面由名为 `POS_X/Y/Z`、`ROT_X/Y/Z`、`WIDTH`、`HEIGHT`、`TINT`、`BLUR`、
  `FRAME`、`FRAME_COLOR` 的参数确定。
- **`#reflection 参数名`** 用于自己绘制的表面（水面、冰面、湿地面）：引擎把场景沿该浮点参数高度处的水平面
  再画一遍镜像（不写参数则为地面），`background` / `foreground` 用 `rzReflection` 读取（§2.3）。
  代价是场景多渲染一次。同一时刻只有一个平面：*Mirror* 特效或舞台的镜面材质优先，其次是第一个显示中的
  `#reflection` 特效。

### 场挂载点的规则

```wgsl
fn background(ray: vec3f, uv: vec2f, time: f32) -> vec4f
fn foreground(ray: vec3f, uv: vec2f, time: f32, depth: f32) -> vec4f
```

| 参数 | 含义 |
| --- | --- |
| `ray` | 世界空间视线方向，随相机转动，由它计算的内容固定在世界中 |
| `uv` | 屏幕位置 0–1，原点在左下角 |
| `time` | 特效时钟的秒数（从片段开始计） |
| `depth` | 仅 `foreground`：到场景在此处所画内容的距离，没有内容时为远平面 |

返回 **sRGB 颜色和直通 alpha**：0 保留后方内容不变，1 完全替换。

**`ray` 还是 `uv`** 决定了相机移动时的表现。用 `uv` 时特效固定在画面上，适合天气、暗角和颗粒。
用 `ray` 时特效属于世界，用 `uv` 做的星空会在相机旋转时滑动。角色身上 *向上* 的效果（火焰、
光柱）应从角色投影世界的向上方向，屏幕的向上会随相机倾斜。

**`depth`** 有三种用法。与它比较（需要羽化，否则轮廓会出现锯齿），雨滴就能从肩膀后面经过。
直接读取：`1 - exp(-depth * density)` 就是雾。用 `rzWorldPos(ray, depth)` 转为世界坐标，图案
就不会随相机移动。对于角色 *身处其中* 的效果，在 `rzCameraPos()` 与该点之间步进采样。

### 读取场景

| 函数 | 返回 |
| --- | --- |
| `rzResolution()` · `rzViewportHeight()` | 画布像素尺寸 |
| `rzTime()` · `rzDt()` | 时钟和帧间隔 |
| `rzCameraPos()` · `rzCameraRight()` · `rzCameraUp()` · `rzCameraForward()` | 相机 |
| `rzSubjectCount()` · `rzSubject(i)` | 特效作用的角色：`{ root, center, bounds, dissolve, gaze, looking, lids, mouth, valid }`；`lids` 是每只眼睁开的程度（x 为她的左眼，y 为右眼，1 睁开，0 闭上），`mouth` 是嘴张开的程度（0 闭上，1 张大） |
| `rzSubjectHip(i)` · `rzSubjectId(i)` | 髋部位置；每个模型固定的 id |
| `rzAnchor(s, slot)` | 声明的骨骼：`{ pos, vel, fwd, valid }` |
| `rzTrailCount(s, slot)` · `rzTrail(s, slot, i)` | 骨骼最近的轨迹：`xyz` 位置，`w` 距今秒数 |
| `rzTrailAt` · `rzTangentAt` · `rzSpline` · `rzSplineTangent(s)` · `rzKnot` · `rzTurnRadius` | 平滑采样轨迹 |
| `rzPointCount()` · `rzPoint(i)` | `#points` 匹配到的骨骼：`{ pos, tip }` |
| `rzWorldPos(ray, depth)` | 当前像素深度对应的世界坐标 |
| `rzProject(p)` | 世界点在屏幕上的位置：`xy` 为 uv，`z` 为距离，可与 `depth` 比较，在相机后方为负 |
| `rzCastDistance(uv)` | 到角色轮廓的屏幕像素距离：角色上为 0，外部为正；在 `gridStep` 中读到的是上一帧的 |
| `rzObjectAt(uv)` · `rzMaterialAt(uv)` | 此像素由哪个物体和材质绘制（场挂载点） |
| `rzShadow(p)` · `rzWorldAmbient(n)` · `rzLightsDiffuse(p, n)` | 某点的太阳阴影、环境光和灯光；在 `background`/`foreground` 中 `rzShadow` 恒为 1，`rzLightsDiffuse` 不存在 |
| `rzSunDir()` · `rzSunColor()` · `rzWorldSpecular(dir, roughness)` | 指向太阳的方向、太阳带来的光，以及沿 `dir` 看到的天空（按该粗糙度模糊的 HDRI，或按方向的环境光）——场景线性，与材质反射的相同 |
| `rzLightCount()` · `rzLightPos/Color/Radius/Aim/Cone(i)` | 场景中的灯 |
| `rzHash11/21/31/13` · `rzValueNoise(p)` · `rzCurlNoise(p)` · `rzFalloff(d, r)` | 哈希、噪声，以及在 `r` 处恰好为 0 的衰减 |

**特效作用于哪些角色由场景决定**（§1.7，*作用于*）。`rzSubject(0)` 是其中第一个，所以写好
循环，让场景来指定对象。循环次数请用计数函数，不要写死常数。

`rzSubject().bounds` 是一个偏大的剔除球；确定大小请用髋部高度（`center.y - root.y`）。
`rzProject` 让绑定在世界中的绘制很便宜：把点投影一次后在 2D 中测量，遮挡只需与 `depth` 比较一次。

旧的 `bg*` 函数名（`bgWorldPos`、`bgResolution` 等）仍然可用。

### 读取画面：滤镜

| 函数 | 返回 |
| --- | --- |
| `rzScene(uv)` · `rzSceneAlpha(uv)` | 线性 HDR 的场景层，以及它对该像素的覆盖度 |
| `rzSceneDisplay(uv)` | 显示空间的场景，已应用曝光、视图变换和调色 |
| `rzDisplay(c)` | 以同样方式把场景线性的光转为显示颜色，供用 `rzWorldSpecular` 或 `rzSunColor` 着色的场特效使用 |
| `rzSceneDepth(uv)` · `rzSceneHit(uv)` · `rzSceneFar()` | 任意像素的深度、是否有内容、远平面 |
| `rzBackground()` | 背景颜色 |
| `rzSceneFrame(uv)` | 完成的画面，包括其他特效 |
| `rzSceneSoft(uv, blur)` | 场景连同它身后的一切，虚化后的画面：`blur` 是高斯模糊的 sigma，以画面短边为 1（0 清晰，0.01 柔焦，0.05 只剩色块） |
| `rzReflection(uv, blur)` | 配合 `#reflection`：场景在该平面中的倒影，rgb 为显示空间颜色，a 为覆盖度（倒影为空处为 0）。`blur` 0 为镜面，1 最柔 |

这些函数可以在任意 uv 读取画面，用于折射、热浪、CRT 弯曲、像素化角色等。**调用
`rzSceneFrame` 会让特效成为滤镜**：它在所有其他特效之后运行，并把它们包含在内（*Holo Card*、
*World Slash*）。

**要模糊画面，请调用 `rzSceneSoft`，不要在循环里围着一个像素反复读取画面。** 引擎每帧把场景叠在
背景和其他特效的背景层之上合成一次，并保留它的一串逐级模糊的版本，所以不管模糊多大，虚化的画面
都只读一次：平滑，而且柔边后面是真正的背景。循环采样在每个像素都要付出全部采样的代价（滤镜总是
以全分辨率绘制），采样少时会出现颗粒，也无法知道场景后面是什么。调用它同样会让特效成为滤镜，
但它被放在其他特效前景层的**下面**：它没有读取这些前景，所以歌词、边框、字幕在它上面保持清晰
（*Blur Pulse*）。同时调用 `rzSceneFrame` 的特效则是普通滤镜，盖在一切之上。它不能调用
`rzWorldSpecular`（虚化画面占用了天空的绑定）。

平面上的一点，其倒影就在它自己的屏幕位置，所以水面在 `uv` 处着色时读取 `rzReflection(uv, blur)`；
要让波纹打碎倒影，把沿水面滑动后的点投影出来（`rzProject(hit + slide).xy`）再读取（*Glowing Water*）。
滤镜读不到它。

### 音乐 乐谱与歌词

整首歌会预先分析一次，因此导出与编辑器完全一致，特效还能读取未来的数据。

| 函数 | 返回 |
| --- | --- |
| `rzAudioLevel()` · `rzAudioOnset()` | 响度 0–1；低音上升的强度（鼓点） |
| `rzAudioBandCount()` · `rzAudioBand(i)` | 对数分布的频谱，0–1 |
| `rzAudioLevelAt(o)` · `rzAudioOnsetAt(o)` · `rzAudioBandAt(i, o)` | 同上，偏移 `o` 秒，负数为过去，正数为未来 |
| `rzAudioTime()` · `rzAudioPlaying()` · `rzAudioFrames()` | 歌曲位置、是否播放、分析长度 |
| `rzMidiTime()` · `rzMidiDuration()` · `rzMidiPlaying()` | 乐谱时钟 |
| `rzNoteCount()` · `rzNoteStart(i)` · `rzNoteLength(i)` | 音符，按开始时间排序，可二分查找当前范围 |
| `rzNotePitch(i)` · `rzNoteVelocity(i)` · `rzNoteAge(i)` · `rzNoteHeld(i)` | 音高、力度 0–1、已持续时间、是否正在发声 |
| `rzPitchLow()` · `rzPitchHigh()` · `rzPitchX(p)` · `rzKeyEnergy(p)` | 文件使用的音域、音高在音域中的 0–1 位置、衰减的琴键强度 |
| `rzLyricCount()` · `rzLyricIndex(t)` | 行数；时间 `t` 处的当前行（行间为 `-1`） |
| `rzLyricStart(i)` · `rzLyricEnd(i)` · `rzLyricProgress(i, t)` | 一行的时间范围和卡拉 OK 进度 |
| `rzLyricText(i, uv)` · `rzLyricHasText(i)` · `rzLyricChars(i)` | 该行文字框内的字形覆盖度 |
| `rzLyricAspect(i)` · `rzLyricPixels(i)` · `rzLyricRect(i)` · `rzLyricWidest()` | 形状、图集尺寸和位置；最宽一行的宽高比 |
| `rzLyricColumn(i, uv)` · `rzLyricHasColumn(i)` | 以细明朝体竖排（縦書き）的这一行，在竖列自己的框内，y 向上 |
| `rzLyricColumnGlow(i, uv)` | 同一竖列经应用真正高斯模糊后的样子：字后的光晕，或失焦的字；数值偏淡，`uv` 可以超出框外 |
| `rzLyricColumnAspect(i)` · `rzLyricColumnPixels(i)` | 竖列的宽与长之比；它在图集中的像素尺寸（先横后纵） |

文字由应用栅格化；请跨像素采样覆盖度（配合 `rzLyricPixels`），不要单点采样，否则小字会闪烁。
场景没有音乐、`.mid` 或 `.lrc` 时，这些函数返回 0、`-1` 或 `false`。

### 光源

```wgsl
#lights 4
fn lightEmit(i: u32, time: f32) -> RzLight {
  var l: RzLight;
  l.pos = vec3f(0.0, 12.0, 0.0);  // world space
  l.color = vec3f(1.0, 0.85, 0.6);
  l.intensity = 0.0;               // 0 retires the slot
  l.radius = 8.0;                  // falloff distance
  return l;
}
```

每帧对每个槽位调用一次，请设置所有字段。特效光源是点光源，最多 128 个。这是唯一会改变 *角色*
外观的挂载点；泛光只是在着色之后扩散亮像素，不会照亮任何东西。

### 粒子

```wgsl
#particles 4096
fn particleInit(i: u32, seed: f32) -> Particle
fn particleStep(p: Particle, dt: f32) -> Particle
fn particleShade(p: Particle, uv: vec2f) -> vec4f      // billboard, uv 0–1
fn particleCover(p: Particle, uv: vec2f) -> f32        // optional, with #blend cutout
fn particleCount() -> u32                              // optional, live count
```

`Particle` 包含 `pos`、`vel`、`age`、`life`、`size`、`rot`、`seed`、`stretch`。`life = 0` 会回收
一个粒子，它通过 `particleInit` 重新生成。`stretch` 是沿运动方向的长宽比，雨滴为 10–20。
粒子在场景中绘制，所以会被角色自然遮挡。粒子池最多 2,097,152 个；`particleCount()` 可以在需要
较少时只运行一部分（*Field of Flowers*）。

### 光带

```wgsl
#anchor 右手首 trail
fn trailWidth(u: f32, age: f32) -> f32                                   // 半宽，世界单位
fn trailShade(u: f32, v: f32, age: f32, weight: f32, slot: i32) -> vec4f
```

`u` 沿光带方向，`v` 横跨光带（−1..1），`age` 是这一段在几秒前留下的。轨迹按场景时钟采样，因此
在编辑器和每次导出中都相同，并被平滑为样条曲线。光带在场景中绘制并叠加光；`#blend over` 改为按
alpha 覆盖在后面的画面上，深色的光带会压暗背景（深蓝的烟雾尾巴若叠加就看不见了）。
共用一条轨迹的多股光带可以画成一条，宽度取最宽的一股，每股按自己的 `v` 在其中绘制。

### 模拟网格

```wgsl
#grid 768
fn gridStep(uv: vec2f, prev: vec4f, dt: f32) -> vec4f {
  if (rzGridFrame() == 0) { return vec4f(0.0); }   // seed on frame 0
  let left = rzGridPrev(uv - vec2f(rzGridTexel(), 0.0));
  return prev;                                      // four floats, yours
}
```

| 函数 | 返回 |
| --- | --- |
| `rzGrid(uv)` · `rzGridPrev(uv)` | 本帧和上一帧的格子 |
| `rzGridTexel()` · `rzGridSize()` · `rzGridFrame()` | uv 中一个像素的大小、分辨率、应用以来的帧数 |

默认 256，最大 1024。这是唯一有状态的挂载点：从场景中间开始的导出会从空网格开始。*Dry Ice* 和
*Water* 是基于它的流体效果。

### 保留的画面

```wgsl
fn historyStep(uv: vec2f, time: f32, dt: f32) -> vec4f {
  var h = rzHistoryPrev(uv);                        // what you kept last frame
  h.a = max(h.a - dt, 0.0);                         // let it fade
  if (rzCastDistance(uv) <= 0.0) { h = vec4f(rzSceneDisplay(uv), 1.0); }
  return h;                                         // four floats, yours
}
```

| 函数 | 返回 |
| --- | --- |
| `rzHistory(uv)` · `rzHistoryPrev(uv)` | 在 `background`/`foreground` 中是保留的画面；在 `historyStep` 中是上一帧的 |

一张与画面同大的图，效果每帧写一次：在场景画完之后、自己的 `background`/`foreground`
之前，所以这一步能读到场景（`rzSceneDisplay`、`rzCastDistance`、深度）和上一帧保留的内容。
适合拖影、残影这类“画面上曾经有过什么”的效果：*Afterimage* 每隔一段时间把角色的姿势印上去，
再让它淡出。它需要 `background` 或 `foreground` 来显示，并且一个效果只能有网格或保留的画面
之一。和网格一样有状态：从场景中间开始的导出会从空白开始。

### 做得好看

大多数特效都是照着参考做的：几帧画面、一段视频，或者一个名字（“残影”“虚化开场”）。
容易犯的错每次都一样。

- **参考里有什么就做什么，不要多做。** 先写下画面里有的东西：形状、数量、大小、边缘软硬、
  是平的还是有明暗、颜色；再写下**没有**的：没有运动、没有从黑渐入、没有描边。
  有名字的特效就是一种标准做法，照标准做。
- **从朴素开始：静止、平面、第一帧就在。** 漂移、闪烁、镜头边缘、景深和运镜，等对方要了再加。
  不要为了突出特效而压暗场景。
- **特效叫什么，什么就是主角。** 光斑特效的重点是光斑，下面的模糊只要一点点。
- **短，而且有缓动。** 开场或一次打击大约一秒。慢起快收；线性变化显得机械，
  分段的节奏（先停再走）看起来像卡住。
- **属于世界的东西留在世界里。** 道具用 X/Y/Z 参数摆放，不跟着角色走；
  距离通过 `rzProject` 用世界单位计算，镜头缩放时才不会变。
- **形状在任何画幅下都不变形。** `uv` 在画面上始终是 0–1，不管画幅比例，所以直接用它排的圆、
  网格或爱心，在非正方形画面里会被拉伸。用画面短边为单位来排：
  `let size = rzResolution() / min(rzResolution().x, rzResolution().y);`，`uv * size` 就是方形单位下的点。
  跟着画面边缘走的东西（暗角、上下遮幅）直接读 `uv`。
- **是光还是物。** 烟和一切会变暗的东西要用默认的覆盖图层；`#layer additive` 只用于光，
  在浅色背景上会发白。
- **修改时只改被点名的地方。** “太长”就只改时长。“打磨”是更接近参考，而不是加更多东西。

### 性能

特效每帧都在完整的角色渲染之后运行，分辨率最高 4K。

- **先剔除，分层剔除**：先排除远离角色的像素，再按肢体排除，最后才处理单个图案。
- **推导剔除半径**：由实际能到达的范围（偏移加扩散）计算；猜测的半径会把特效切出一条直线。
- **每个光晕都要有边界**：用 `smoothstep(REACH, 0.0, d)` 或 `rzFalloff`，不要用裸的 `1/r`，
  它没有可以剔除的边缘，切断后会在泛光中形成光环。
- **体积要步进采样**，不要只在深度缓冲上着色：在地面深度处取样的密度无法包裹站在其中的人。
- **循环保持固定且短小**；`fwidth` 只在一致的控制流中使用。
- **所有运动由 `time` 驱动**，这样导出才可复现。
- **亮度就是不透明度**：宽度和亮度请分成两个参数。

### 编辑流程

**特效库 → 新建特效** 从带注释的模板开始；对任意特效 **编辑着色器** 会创建副本。
**⌘Enter 编译并应用。** 编译失败时，之前的着色器保持生效，诊断信息会指出行号和列号。

WGSL 保留了很多常用词，用它们给函数或变量命名会编译失败（“is a reserved keyword”）：
`layout`、`filter`、`target`、`pass`、`patch`、`smooth`、`mod`、`ref`、`set`、`type`、`from`、`move`、`new` 等。换个名字即可。

### 内置特效示例

每个内置特效都在注释中说明了它要避免的问题。

| 特效 | 演示 |
| --- | --- |
| *Rain* · *Snow* · *Sakura Drift* | 粒子池，与角色做深度测试 |
| *Floating Stars* · *Ember Drift* · *Ember Motes* | 带泛光和光源的叠加粒子 |
| *Hand Ribbon* · *Hand Threads* | 沿骨骼轨迹的光带 |
| *Hand Sparks* · *Fuse Sparks* · *Hand Blossoms* · *Divine Ribbon* | 从锚点发射的粒子 |
| *Teleportation* · *Divine Teleportation* | `#dissolve` 配合 `#duration`：身体分解再重组 |
| *Candle Flames* | `#points`：每根匹配的骨骼一团火焰 |
| *Field of Flowers* | `#blend cutout`、`particleCover`、`particleCount`、网格、`rzShadow` |
| *Dry Ice* · *Water* | 持久网格：地面上的流体、有波纹的水池 |
| *Footprints* | 在世界空间中读取轨迹 |
| *Vyke's Dragonbolt* | 带真实深度的屏幕空间电弧 |
| *Summoning Circle* | 在声明骨骼下方做射线与平面求交 |
| *Stage Lights* | 在自身圆柱体内步进的体积光束 |
| *Gojo* · *World Slash* | 带 `#duration` 的一次性效果；画面滤镜 |
| *Laser Eyes* · *Laser Stare* | `rzSubject().gaze`，照亮面部的光源 |
| *Sticker Outline* · *Holy Light* · *Bloody Ash* · *Red Rain* | `rzCastDistance`：沿轮廓的描边和边缘光 |
| *Holo Card* | `rzSceneFrame`：包含所有其他特效的滤镜 |
| *Bokeh Opening* | 模糊的 `rzSceneFrame` 上叠平面光斑；一次带缓动的变化，之后不再绘制 |
| *Blur Pulse* | `rzSceneSoft`：场景按节拍虚化，画面边缘常虚，歌词保持清晰；实测曲线存成一张表 |
| *Afterimage* · *Doubles* | 保留的画面；在偏移位置读 `rzCastDistance`，间距用世界单位 |
| *Stained Glass* | `rzSceneFrame` 配合 `rzCastDistance`：把角色重绘为铅条彩色玻璃 |
| *Mosaic* | 用 `rzProject` 投影 `#anchor` 锚点；只作用于画面一部分的滤镜 |
| *CRT Glitch* · *Line Art* · *Manga* · *8-Bit* | 重新读取画面；*8-Bit* 使用 `rzObjectAt` |
| *Mirror* | `#mirror` |
| *Waveform* | 音频接口 |
| *Note Fall* | 以几何形式表现 MIDI 接口 |
| *Lyrics* · *Subtitles* · *Now Playing* · *Vertical Lyrics* | 歌词接口 |
| *Shining Stars* · *Galaxy Sky* | 由 `ray` 构建的世界空间天空 |
| *Fireworks* | 世界空间中的抛物运动与光源 |
| *REZE DESIGN* · *Signature* | 有向距离场文字 |
| *Finger Shapes* | 双手的外轮廓，以及手指围出的形状 |

## 2.4 材质节点图

节点图定义一个样式组如何受光：Blender 风格的节点和带类型的接口，编译为 WGSL 并实时生效。
在 **材质** 中点击组的节点图并选择 **编辑图**，或打开 **着色器图库**。

### 内置套组

| 套组 | 节点图 | 核心做法 |
| --- | --- | --- |
| **AG**（深空之眼） | Body、Eye、Face、Hair、Metal、Rough Cloth、Smooth Cloth、Stockings | Lambert 接色带，叠加一层 Lit 光泽 |
| **WuWa**（鸣潮） | Body、Cloth、Hair、Face、Metal、Eye | 半兰伯特经过窄阈值、暖色过渡带、球面贴图、边缘光 |
| **ZZZ**（绝区零） | Body、Cloth、Eye、Face、Hair、Metal | Lambert 量化为遮罩，亮部和暗部分支分别着色 |
| **HSR**（崩坏：星穹铁道） | Body、Face、Hair、Cloth、Metal、Eye | `light` 节点和球面贴图 |
| **舞台** | Lit、Wood、Tile、Stone、Plaster、Metal、Lacquer、Fabric、Neon、Stage Surface、Glass、Glass Shell、Bottle Glass、Water、Foliage、Terrain | Unity 的 Lit；*Water* 使用 `time` 和 `reflection_probe`，*Foliage* 使用哈希透明 |

未分组的材质使用中性的默认节点图，新建节点图也从它开始。内置节点图都不带图片：它们读取材质
自己的贴图和球面贴图，因此适用于任何模型。

### 编辑

- **添加节点**：右键画布，或使用可搜索的添加菜单。
- **连接**：从输出拖到输入；类型不兼容时无法连接。
- **未连接的输入** 使用节点上的数值。
- **设为输出**：每个图只有一个输出，必须是颜色或浮点数。
- **预览输出** 可以把任意接口显示到画面上。图看起来不对时，从输出往回逐个预览，第一个出错的
  接口就是问题所在。
- **生成的 WGSL** 显示图编译后的代码。

节点位置只影响布局。节点图可以在编辑器顶部导入和导出 JSON。

### 节点图文档

```jsonc
{
  "version": 1,
  "name": "My Graph",
  "nodes": [
    { "id": "tex", "type": "texture" },
    { "id": "diff", "type": "material_diffuse" },
    { "id": "base", "type": "mix/multiply", "inputs": { "fac": 1.0 } },
    { "id": "shade", "type": "lambert" },
    { "id": "band", "type": "ramp_constant_aa",
      "inputs": { "edge": 0.35, "color0": [0.62, 0.58, 0.72, 1], "color1": [1, 1, 1, 1] } },
    { "id": "lit", "type": "mix/multiply", "inputs": { "fac": 1.0 } }
  ],
  "links": [
    { "from": { "node": "tex",   "socket": "color" }, "to": { "node": "base", "socket": "a" } },
    { "from": { "node": "diff",  "socket": "color" }, "to": { "node": "base", "socket": "b" } },
    { "from": { "node": "shade", "socket": "value" }, "to": { "node": "band", "socket": "fac" } },
    { "from": { "node": "base",  "socket": "color" }, "to": { "node": "lit",  "socket": "a" } },
    { "from": { "node": "band",  "socket": "color" }, "to": { "node": "lit",  "socket": "b" } }
  ],
  "output": { "node": "lit", "socket": "color" }
}
```

这是一个完整的卡通着色器：贴图乘以材质颜色，再乘以量化为两档的漫反射光照。可选的 `params`
数组把节点输入暴露为实时滑块；`tags` 用于素材库搜索。所有节点类型和接口见
[附录 D](#附录-d-着色节点速查)。

### 两种主干

**Lambert 做法**（AG）：`texture` × `material_diffuse`（`mix/multiply`，`fac 1`；不乘的话无贴图
材质会显示为白色），然后 `lambert` 的 `value` 接 `ramp_constant_aa` 得到色阶，或接
`ramp_linear` 得到柔和过渡，再乘到底色上。边缘光用 `layer_weight/facing` 接 `mix/add_emit`。

**自建光照项**（WuWa、HSR）：`light.direction` · `geometry.normal` 经过 `vector_math/dot`，
再 `math/multiply_add`（0.5, 0.5）得到半兰伯特；用 `map_range` 取一个窄窗口（例如 0.46–0.54）
得到硬分界线；`ramp_linear_3` 从暗部经过暖色带到亮部；乘到贴图上。然后加入场景光照：
`light.color × band × light.shadow + light.ambient`，向白色混合一半，这样材质会响应太阳
颜色、环境光和投影，又不会被环境光的色相带偏。最后用 `sphere_map` 加上模型自带的高光。

### 编译器检查的规则

- `version` 为 1。节点 id 唯一且符合 `/^[a-z0-9_]+$/`；`type` 必须是注册表中的准确 id
  （`math/power`）。
- 每个输入最多一条连线；不能有环；`output` 必须是颜色或浮点数。
- 最多 **64 个节点**、**16 个参数**。
- 数值必须符合接口类型：标量可以扩展到颜色和向量，向量用在浮点接口上会报错。色带的颜色停靠点
  是 `vec4` 数值，不能连线。
- 承载被处理值的接口（`invert.color`、`separate_xyz.vector`、`lit.base_color`、色带的
  `fac`）必须连线或显式填写数值。
- 参数只能指向未连接的输入，每个接口一个，类型为 `float` 或 `color`。要暴露色带停靠点，
  请经过一个 `mix/*` 节点并暴露它的颜色输入。
- 类型会自动转换：颜色转浮点取 BT.601 亮度，浮点转颜色会扩展，向量转浮点会被拒绝（请用
  `separate_xyz`）。
- **坐标系为左手、Y 轴向上。** Blender 的 `(x, y, z)` 在这里是 `(x, z, y)`；法线的垂直分量是
  `separate_xyz.y`。

**导入节点图 JSON** 会在进入画布前校验文件。在编辑器之外，reze-engine 提供
`validateGraph(graph)` 和 `compileGraph(graph)` → `{ ok, wgsl, diagnostics }`；环和缺失的连线
由编译检查。

### 从 Unity Shader Graph 迁移

光照遵循 **Unity 的 URP**：光源使用 Unity 的单位（强度为 1 的白色太阳正对表面时按 1:1 照亮
反照率），粗糙度的含义与 Unity 相同；一个表面要么是 **Lit**，要么像卡通 Shader Graph 那样用主光源
自己搭建。数学（39 种）、向量数学（24 种）和混合（20 种）运算与 Blender 相同，包括其保护措施，
行为与 Shader Graph 中对应的节点一致。节点的模式是类型的一部分：设为 Power 的 Math 是
`math/power`，色带的插值方式决定使用哪个 `ramp_*` 类型。

| Shader Graph | reze |
| --- | --- |
| Lit 主栈（Base Color、Metallic、Smoothness、Normal、Emission、Occlusion、Alpha） | `lit` |
| Main Light（方向、颜色、阴影衰减）、Ambient | `light` |
| 自定义光照：`LightingLambert` + 环境光 | `lambert` |
| Reflection Probe | `reflection_probe` |
| Sample Texture 2D | `texture`（材质自己的贴图）· `tex_image/0…3`（样式组的贴图） |
| Position、Normal、View Direction、UV | `geometry`、`uv_map` |
| Sample Gradient | `ramp_constant`、`ramp_linear`、`ramp_cardinal`；三个停靠点用 `ramp_linear_3` |
| Math、Vector、Lerp、Blend | `math/…`、`vector_math/…`、`mix/…` |
| Fresnel Effect | `fresnel`、`layer_weight/…` |

会影响数值的差异：

- **光照**：没有屏幕空间 GI。`lit` 已经包含反射探针（或天空），不要再叠加 `reflection_probe`。
- **视图变换**：在 **后期 → 色调** 中与源文件保持一致。
- **Lit**：Unity 的金属度工作流，电介质高光为 0.04，没有清漆和绒面。Alpha 小于 1 时保留反射
  （Unity 的 Preserve Specular Lighting），请配合混合方式为 **预乘** 的样式组。
- **着色就是颜色**：每个节点都返回颜色，卡通外观先求出光照（`lambert`、`light`），再用 `mix/…`
  组合颜色。
- **节点太多**：折叠常量子树，删除转接点和框，展开节点组。Normal Map、Displacement 和 AOV
  Output 没有对应项。
- **角色专用的图片**（高光贴图、ID 遮罩、面部 SDF）无法迁移。用 ID 遮罩区分区域的地方，请改用
  样式组。

请说明哪些内容没有迁移过来：悄悄降级的材质会被后来的人当成渲染器的问题。

### MMD 的惯用做法

- **卡通色阶**：在光照项上用 constant 或抗锯齿 constant 色带，两到三档，不要用渐变。
- **边缘光**：fresnel 或 facing 接自发光，保持较弱。
- **眼睛** 需要单独的节点图：更平、更饱和、受光更少。
- **头发** 需要沿静止姿态位置的条状光泽；均匀的高光看起来像塑料。
- **丝袜** 需要哈希透明才能正确穿过层次排序，样式组的角色会处理这一点；可以从 *AG Stockings*
  开始。

节点图每帧对其组内的每个像素运行，因此铺满画面的服装比眼睛开销大得多。请同时检查特写和远景。

## 2.5 草稿 发布与可见性

调色、特效和节点图遵循同一套流程。

- **你的草稿会随时保存** 在本地，在素材库的 **本地** 筛选中。
- **其他编辑都是临时的**：内置预设、别人的作品、直接在样式组上做的外观。关闭时可以选择保存为
  草稿或丢弃（丢弃后场景恢复原样）。
- **发布** 会把草稿变成你名下的素材，可以 **公开** 或 **私有**。私有素材只有你能看到；公开后
  不能再改回私有。要公开一个私有素材，在素材库中右键它的卡片，选择 **设为公开…** 并确认。同一作者同一类型下名称唯一。
- **改自他人作品的素材** 要另取名字，并在描述末尾注明出处：`改自 @aileen_71 的 Love Meter。`
- **覆盖发布自己的素材会替换它**，通过 id 引用它的场景也会跟着更新：调整你的调色或特效，使用
  它们的场景也会随之变化。
- **节点图例外。** 样式组保存自己的节点图副本，场景保持发布时的外观。重新选择外观才会使用
  新版本。
- **内置预设** 以引用的形式保存，由应用本身解析，因此只使用内置预设的场景无需网络或数据库也能
  渲染。

---

# 附录 A 控件速查

**场景**

| 位置 | 控件 | 范围 |
| --- | --- | --- |
| 灯光 → 环境光 | 颜色、强度；角色补光颜色、强度 | 0–2；0–4 |
| 灯光 → 太阳 | 阴影、颜色、强度、方位角、仰角 | 0–6、0–360°、0–90° |
| 灯光 → 灯 | 开关、类型（点光/聚光）、颜色、强度、半径、X/Y/Z；聚光另有图案、光锥、边缘柔化、俯仰、偏航、对准角色 | 光锥 1–180°，边缘柔化 0–1 |
| 后期 → 调色 | 预设、强度 | 0–1，按预设分别记住 |
| 后期 → 色调 | Standard / Filmic / AgX、曝光、颗粒 | — |
| 后期 → 泛光 | 强度、阈值、半径 | 0 为关闭 |
| 后期 → 描边 | 开关、粗细、统一颜色 | 粗细 0–5 |
| 后期 → 边缘光 | 开关、颜色、宽度 | — |
| 眼睛 | 看镜头、转头看镜头、眼透、自动眨眼、果冻眼 | — |
| 角色 → 齿轮 | 缩放、位置、旋转、阴影 | 0.05–10×、±50、±180° |
| 布景 → 地面 | 显示、颜色、不透明度、大小、高度、渐隐、网格线、镜面 | 不透明度 0–1 |
| 布景 → 舞台 | PMX 文件夹 / GLB 文件、缩放、位置 | 0.05–10×、±50 |
| 相机 → 环绕 · 机位 | 视野、距离、方位角、仰角、目标点、倾斜；跟随 + 骨骼 | — |
| 相机 → 对焦 | 景深、强度 | — |
| 物理 | 模拟、重力、地面碰撞、风、频率、方向 | — |

**渲染**

| 控件 | 选项 |
| --- | --- |
| 输出 | 场景 · MP4、绿幕 · MP4、透明 · PNG 序列、透明 · WebM |
| 画面比例 | 16:9、9:16、2.39:1、1:1、4:3、3:2 |
| 画质 | 1080p、1440p、4K |
| 码率 | 标准、两倍 |
| 编码 | H.264、HEVC（MP4） |
| 范围 | `m:ss` – `m:ss`，留空为整段 |
| 音频 | 音乐、无 |
| 水印 | 开 / 关 |
| 其他 | 截取 PNG、AE 合成脚本 |

**限制**

| 项目 | 上限 |
| --- | --- |
| 场景名称 | 60 字符 |
| 简介 | 500 字符 |
| 标签 | 5 个，每个 16 字符 |
| 借物表 | 4,000 字符 |
| 发布包 | 2 GB |
| 封面 | 20 MB，建议 1080p 截取 |

---

# 附录 B 去哪里找模型 动作和音乐

- **BOOTH**（`booth.pm`）：pixiv 的商店，大部分持续维护的模型都在这里。搜索 `MMD モデル`。
- **Niconi Solid**（`3d.nicovideo.jp`）：Niconico 的模型站，包括 Crypton 官方模型。
- **BowlRoll**（`bowlroll.net`）：大部分动作的下载站，通常由 Niconico 视频或推文提供链接，
  有时需要其中给出的密码。
- **模之屋 Aplaybox**（`aplaybox.com`）：大型中文模型站，B 站 MMD 和虚拟主播社区常用。
- **DeviantArt**：长期的欧美社区；请优先使用原作者页面。

舞蹈动作和镜头通常按歌曲一起发布：搜索歌名加 `モーション配布`。音乐方面，VOCALOID 作者通常
允许非商业二次创作，DOVA-SYNDROME（`dova-s.jp`）等素材库对此有明确说明。发布会上传音频，
因此音乐是场景中版权最敏感的部分。

---

# 附录 C 术语表

**ASC CDL**：调色背后的斜率/偏移/幂颜色变换。

**借物表**：列出所用每个模型、动作、特效和音乐及其作者的清单。发布时必须填写。

**骨骼**：模型骨架中的关节；动作文件按名称控制骨骼。

**卡通着色 / 三渲二**：把光照量化为平坦的色阶。

**等距柱状投影**：2:1 的全景图，用于天空盒和 HDR 世界光。

**外部親**：MMD 中把一个物体挂到另一个物体骨骼上的方式；道具使用这种方式。

**GLB**：二进制 glTF，从 Blender 导入舞台使用的格式。

**调色**：作用于整个完成画面的颜色变换。

**MME（MikuMikuEffect）**：桌面版 MMD 的 DirectX 9 特效插件。这里对应的是场景特效和节点图。

**表情（Morph）**：命名的形变，通常是面部表情。

**PMX / PMD**：MMD 的模型格式；PMX 是当前格式。

**节点图**：定义表面如何受光的节点网络。

**样式组**：共用一个节点图的一组材质。

**利用規約**：模型的使用条款。发布前请阅读。

**VMD**：Vocaloid Motion Data，可以是身体动作、表情或镜头动作。

**WGSL**：WebGPU 着色语言；特效用它编写，节点图编译为它。

---

# 附录 D 着色节点速查

编译器接受的所有节点类型及其准确的接口名，来自 reze-engine 的注册表（151 种）。一个节点图最多
64 个节点、16 个参数。

## 节点族

每种运算一个类型 id，写作 `family/operation`。

| Type | In | Out | Operations |
| --- | --- | --- | --- |
| `math/…` | `a` `b` `c` | `value` | `absolute` `sqrt` `inversesqrt` `exponent` `sign` `round` `floor` `ceil` `truncate` `fraction` `sine` `cosine` `tangent` `arcsine` `arccosine` `arctangent` `radians` `degrees` `subtract` `divide` `logarithm` `minimum` `maximum` `less_than` `modulo` `floored_modulo` `snap` `pingpong` `arctan2` `multiply_add` `compare` `smooth_min` `smooth_max` `wrap` `add` `multiply` `power` `greater_than` `clamp01` |
| `vector_math/…` | `a` `b` `c` `scale` | `vector` | `normalize` `absolute` `floor` `ceil` `fraction` `add` `subtract` `multiply` `divide` `cross` `project` `reflect` `minimum` `maximum` `modulo` `snap` `scale` `multiply_add` `faceforward` `wrap` |
| `vector_math/…` | `a` `b` `c` `scale` | `value` | `dot` `distance` `length` |
| `vector_math/…` | `a` `b` `c` `ior` `scale` | `vector` | `refract` |
| `mix/…` | `a` `b` `fac` | `color` | `add` `subtract` `darken` `difference` `exclusion` `screen` `soft_light` `dodge` `burn` `divide` `hue` `saturation` `value` `color` `blend` `overlay` `multiply` `lighten` `linear_light` |
| `mix/…` | `a` `b` | `color` | `add_emit` |
| `vector_transform/…` | `vector` | `vector` | `world_to_camera` `camera_to_world` `point_world_to_camera` |
| `tex_image/…` | `uv` | `color` `alpha` | `0` `1` `2` `3` |
| `separate_color/…` | `color` | `h` `s` `v` | `hsv` |
| `separate_color/…` | `color` | `h` `s` `l` | `hsl` |
| `combine_color/…` | `h` `s` `v` | `color` | `hsv` |
| `combine_color/…` | `h` `l` `s` | `color` | `hsl` |
| `map_range/…` | `from_max` `from_min` `to_max` `to_min` `value` | `value` | `linear` `smoothstep` |
| `vector_rotate/…` | `angle` `axis` `center` `rotation` `vector` | `vector` | `axis_angle` `euler_xyz` |
| `layer_weight/…` | `blend` `normal` | `value` | `fresnel` `facing` |
| `bump/…` | `height` `normal` `strength` | `vector` | `world` |
| `tex_voronoi/…` | `scale` `vector` | `value` | `f1` |
| `tex_voronoi/…` | `scale` `vector` | `color` | `color` |

## 节点

| Type | In | Out |
| --- | --- | --- |
| `texture` | — | `color` `alpha` |
| `time` | — | `value` |
| `geometry` | — | `normal` `view` `world_pos` `rest_pos` `uv` `reflection` `footprint` |
| `light` | — | `direction` `color` `ambient` `shadow` |
| `head_basis` | — | `forward` `right` `up` |
| `material_alpha` | — | `value` |
| `material_specular` | — | `color` |
| `material_shininess` | — | `value` |
| `material_diffuse` | — | `color` |
| `sphere_map` | `base` `strength` | `color` |
| `toon_map` | `fac` | `color` |
| `rgb_curve` | `color` `fac` `y0` `y1` `y2` `y3` `y4` | `color` |
| `uv_map` | — | `uv` |
| `normal_map` | `color` `strength` | `normal` |
| `attribute` | — | `color` `fac` |
| `object_info` | — | `location` `color` `random` |
| `light_path` | — | `is_camera_ray` `is_shadow_ray` `ray_depth` |
| `separate_color` | `color` | `r` `g` `b` |
| `combine_color` | `r` `g` `b` | `color` |
| `combine_xyz` | `x` `y` `z` | `vector` |
| `gamma` | `color` `gamma` | `color` |
| `map_range` | `value` `from_min` `from_max` `to_min` `to_max` | `value` |
| `value` | `value` | `value` |
| `rgb` | `color` | `color` |
| `hue_sat` | `hue` `saturation` `value` `fac` `color` | `color` |
| `bright_contrast` | `color` `bright` `contrast` | `color` |
| `invert` | `fac` `color` | `color` |
| `ramp_constant` | `fac` `pos0` `color0` `pos1` `color1` | `color` `alpha` `fac_out` |
| `ramp_linear` | `fac` `pos0` `color0` `pos1` `color1` | `color` `alpha` `fac_out` |
| `ramp_cardinal` | `fac` `pos0` `color0` `pos1` `color1` | `color` `alpha` `fac_out` |
| `ramp_constant_aa` | `fac` `edge` `color0` `color1` | `color` `alpha` `fac_out` |
| `ramp_linear_3` | `fac` `pos0` `color0` `pos1` `color1` `pos2` `color2` | `color` `alpha` `fac_out` |
| `ramp_tri` | `fac` | `value` |
| `fresnel` | `ior` | `value` |
| `lambert` | `normal` | `color` `value` |
| `separate_xyz` | `vector` | `x` `y` `z` |
| `vect_cross` | `a` `b` | `vector` |
| `mapping` | `vector` `loc` `rot` `scl` | `vector` |
| `bump` | `strength` `height` `normal` | `vector` |
| `tex_noise` | `vector` `scale` `detail` `roughness` `distortion` | `value` |
| `tex_gradient` | `vector` | `value` |
| `lit` | `base_color` `metallic` `smoothness` `occlusion` `emission` `alpha` `normal` | `color` `alpha` |
| `reflection_probe` | `vector` `smoothness` | `color` |
