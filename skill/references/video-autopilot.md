# 扩散视频轮椅六步全自动制片 SOP (`video-autopilot.md`)

> 本手册专责 **档位 M（多镜扩散短片）** 与 **档位 R（已有素材 PR 自动搭剪）** 的全链路工程落地。
> 导演构图、资产锚点、运镜词库与音画美学以 [flow-cinematography.md](.././references/flow-cinematography.md) 为唯一真源；模型选型、积分策略与 `gflow batch` 清单写法见 [model-and-budget-routing.md](./model-and-budget-routing.md)；PR 精修工艺见 [premiere-local-editing.md](.././references/premiere-local-editing.md)。

---

## 标准项目目录结构（联动 `project-tracker`）

所有正式扩散视频项目统一建在 `<your-workspace>/<project_name>/` 下（开局即初始化 `01_项目过程记录.md`、`02_项目全局总结.md`、`03_文件分类与清理清单.md`）：

```text
<your-workspace>/<project_name>/
├── 01_项目过程记录.md / 02_项目全局总结.md / 03_文件分类与清理清单.md
├── 剧本逻辑.txt                  # Step 1 极简主线（供用户直接修改拍板）
├── 分镜与预算表.txt              # Step 1 逐镜模型/时长/清晰度/精准积分清单
├── assets/                       # Step 2 0积分定妆卡与首尾帧（锁盘后只读）
├── shots/                        # Step 3 批产高清分镜原片（shot_01_1080p.mp4...）
├── qa/                           # Step 2/4 资产拼版与逐镜自适应 5/8/10 帧质检胶片条 PNG
├── audio/                        # 可选：用户提供的旁白/BGM 与规范化 48kHz WAV
├── _video_work/                  # 临时清单、断点 state、预检 JSON、代理/中间转码（可清理标记）
│   ├── assets_manifest.json
│   ├── shots_manifest.json
│   └── edit_plan.json
├── pr_project/                   # Step 6 PR CC 2018 交付包
│   ├── media_cfr/                # 经 prep 规范化的 CFR yuv420p 素材
│   ├── timeline.xml              # FCP7 <xmeml version="4"> 多轨防脱机工程
│   ├── subtitles.srt             # 独立 UTF-8 字幕（单行 <= 18 汉字，零 Emoji）
│   └── PR精修指导.md             # 极简面向本片的精修要点单
└── preview_roughcut.mp4          # Step 6 即点即看粗剪预览成片
```

---

## 档位 M · 轮椅六步电影闭环

### Step 1：环境体检、独立项目隔离与双 `.txt` 拍板（用户节点 1）

1. **静默环境体检（0 积分）**：
   ```powershell
   gflow doctor --json
   ```
   - 确认本地 Chrome、账号 `<your-google-account@gmail.com>`、实时剩余积分与 `reCAPTCHA` 就绪；若 JSON 返回 `ready: false`（`authStatus` 非 `logged_in` 等，命令退出码为 `1`），先引导用户运行 `gflow login` 授权一次。
2. **专属 Flow 项目隔离**：
   - 多镜正式项目优先执行 `gflow projects create "<项目名>" --json`（并记下项目 ID 或名称写入清单顶层 `"project"` 字段），防止不同短片资产混在同一个 Flow 工程里；若用户明确要求复用默认项目 `<your-default-project-id>`，则直接复用。
3. **产双 `.txt` 供用户拍板（遵循直白表达、绝不堆晦涩术语）**：
   - **`剧本逻辑.txt`**：用极简主链交代全片叙事/情绪推进（如 `开场立境 → 冲突/展示 → 细节特写 → 情绪余韵收束`）、画幅比例（`16:9` 或 `9:16`）、视觉基调（关联 `creative-studio` 通用色盘）与核心音画风格。
   - **`分镜与预算表.txt`**：逐镜列出 `镜头号 / 画面内容与唯一主运动 / 首尾帧或参考依赖 / 选用模型（全局默认 Omni 1.2 Flash，超省预算可选 Veo 3.1 - Lite）/ 时长 / 清晰度（默认 1080p，含 0 积分免费超分）/ 预估积分`，底部按 [model-and-budget-routing.md](./model-and-budget-routing.md) 的 Ultra 精准公式汇总预估总积分与预算上限（待 Step 2 资产落盘后，再于 Step 3 跑 `gflow batch --dry-run` 做最终发车前核账）。
   - 等待用户确认或微调双 `.txt` 后，进入 Step 2。

---

### Step 2：0 积分静态资产锁盘与拼版门禁（用户节点 2 · 硬门禁 1）

> **核心纪律：花 0 积分把角色脸、场景光影和关键首尾帧全部锁死，绝不在没锁脸的状态下盲抽视频烧积分。**

1. 按 [flow-cinematography.md](.././references/flow-cinematography.md) 编写 `_video_work/assets_manifest.json`（全部使用 `Nano Banana 3` / `Nano Banana Pro`，`0` 积分，`2k` 起步）：
   - 先出共享资产卡：`char_*`（中性灰背景定妆照）、`set_*`（纯空镜无人物）、`style_*`（色温与胶片质感锚点）；
   - 再用 `$id` 引用上述资产卡按目标视频比例（`16:9` 或 `9:16`）重构满幅首帧；凡涉及**原地形态/肢体变形、超现实嫁接或精确终态手势**的镜头，必须以首帧为参考同步生成**背景机位严格对齐的精准尾帧（`shotXX_end`）**，供 Step 3 首尾双帧锁死。
   - **防糊图红线**：若中途经 `flow_sync_project_media` 同步回旧素材，同步下来的只是低清预览缩略图（如 `288×512` `.webp`），**严禁直接拿去当视频首尾帧**；必须先经 `flow_upscale` / `gflow upscale <jobId> --res 2k`（0 积分）拉回真高清原图并核验分辨率！
2. 执行批量出图并自动生成拼版校样：
   ```powershell
   gflow batch "_video_work/assets_manifest.json" --out "assets" --resume --contact-sheet "qa/assets_sheet.png" --json
   ```
3. **硬门禁 1（主笔自审 + 用户定妆确认）**：
   - 主笔调用 `read_file` **亲眼审查 `qa/assets_sheet.png`**，检查人物脸型服饰跨图一致性、手部结构、透视关系、是否出现违禁画面伪文字与廉价科技风套路；发现瑕疵直接定向重生成单张资产图直至无瑕。
   - 将审核通过的 `qa/assets_sheet.png` 复制到当前对话 artifact 目录并内联贴给用户确认。**用户明确认可的资产立即锁盘，后续绝不无故替换**；用户点头“定妆满意、开拍”后，再开始花视频积分。

---

### Step 3：`gflow batch` 全自动批产与断点续跑

1. 编写 `_video_work/shots_manifest.json`：因 `$id` 仅在**同一清单文件内**生效，跨清单引用 Step 2 已锁盘的 `assets/*.png` 时必须使用相对/绝对本地路径（如 `"../assets/03_shot01_start.png"`，支持 `refs` 多图食材与 `start`/`end` 首尾帧控制）；清单顶层 `defaults` 中写 `"videoRes": "1080p"`（或逐项写 `"res": "1080p"`），Ultra 档位自动免费超分一步拿高清底片。
2. **先释锁、再 Dry-Run 核死积分发车**：
   - 若此前刚调过 MCP 工具且要立刻切到 `gflow` CLI，先调用一次 `flow_release_browser({})` 零等待释放无头 Chrome 锁，再执行预演核账：
   ```powershell
   gflow batch "_video_work/shots_manifest.json" --dry-run --json
   ```
   确认实际计算积分 `<=` 用户拍板预算。（注：`gflow batch --resume` 内置 `specHash` 参数指纹校验，若之后改了某镜提示词、首尾帧或时长，重跑 `--resume` 会精准只重跑改过的镜头，其余未变镜头零消耗跳过。）
3. **带硬预算上限与断点续跑正式批产**：
   ```powershell
   gflow batch "_video_work/shots_manifest.json" --out "shots" --resume --max-total-credits <预算上限> --json
   ```
4. **风控中断无缝恢复（绝不绕过）**：
   - 若命令返回退出码 `10`（`AUTH_REQUIRED` / `CAPTCHA_OR_CHALLENGE` / `PUBLIC_ERROR_UNUSUAL_ACTIVITY`），所有已完成镜头与状态均已安全落盘在 `_video_work/shots_manifest.json.state.json`；
   - 立即向用户温和报告停在了第几镜、已保住哪些镜头，请用户执行一次 `gflow login` 完成验证后关闭窗口；
   - 随后带相同 `--resume` 参数原命令重跑，自动跳过已完成镜头无缝续完剩余分镜，**零重复扣费**。

---

### Step 4：自适应加密“胶片条”睁眼验片与反作弊核查（硬门禁 2）

> **零盲交与零纵容铁律：绝不把未经睁眼核验的 `.mp4` 直接交付，也绝不把“画面清晰但动作作弊”的废片粉饰放行。**

1. **批量探测与生成自适应加密胶片条**：
   ```powershell
   python "~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py" probe "shots" --out "_video_work/probe_shots.json"
   python "~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py" qa-strip "shots" --out "qa/shots_qa_strip.png"
   ```
   - `qa-strip` 默认按视频时长自动加密抽帧（`≤6s` 抽 **5 帧**、`7–10s` 抽 **8 帧**、`11–15s` 抽 **10 帧**，堵死长镜中间 3 秒盲区），并在左侧标清文件名、分辨率、fps、时长与音频电平/静音预警。
2. **100% 睁眼审查（九项一票否决，必对原参考照并排比对）**：
   - 主笔调用 `read_file` **亲眼检查 `qa/shots_qa_strip.png`**（每页 `≤ 6` 条确保每帧锐利）：
     1. **身份防暗换**：并排对照原参考照/首帧，核查面部特征、服饰与配饰是否一致（严防平台静默洗成陌生路人脸）；
     2. **肢体/元素守恒与反 AI 偷懒（核心！）**：逐帧数清主体肢体与道具数量，**一票否决“原肢体放回原位 + 画外伸出或凭空多长替代物”的 AI 作弊捷径**；
     3. **零多余衍生器官/杂物**：核查是否因物种或场景先验漂移凭空长出用户未要求的器官（如纯人头长出动物耳/角）或莫名道具；
     4. **物理结构自然**：检查手指数量、关节弯折、重力支撑与背景稳定度（无果冻背景蠕动或瞬移穿模）；
     5. **运镜、正向时间因果与节奏均匀性**：动作必须按正向时间流完整自然展开，**一票否决“前半段干站发呆、最后 1 秒突击跳变”的割裂节奏或首尾颠倒**；**严禁靠把拍反的视频直接倒放来敷衍交差**（倒放会把模型尾端停顿搬到片头制造前闷后急割裂），必须修净首尾帧绑定后正向重拍；首尾是否留有可用稳定手柄；
     6. **零违禁伪文字**：画面内未混入乱码文字、水印或无关标志；
     7. **全片色温与跨镜接戏**：明暗色调统一、相邻镜头运动朝向无越轴撞车，无突兀闪黑帧；
     8. **音轨与电平核查**：核对是否意外静音或混入不需要的模型自带 BGM（若混入杂乱配乐，后续在 `edit_plan.json` 置 `mute_original_audio: true`）；
     9. **听觉盲区诚实告知**：凡含语音对白或强节奏音效卡点的镜头，交付时主动告知用户抽听确认（抽帧图只看电平听不见杂音与口型错拍）。
3. **受控定向重抽（熔断封顶 2 次）**：
   - 凡核心动作因果不成立或触发任一一票否决项，**立即判 FAIL**；优先检查是否因单首帧自由度过高导致 AI 偷懒——补出 0 积分对齐尾帧升级为 **`--start` + `--end` 首尾双帧插值**并补齐反先验漂移锁后用 `gflow vid` 定向重抽，立刻重出胶片条 `read_file` 复核；
   - **单镜自动重抽上限为 2 次**——若 2 次后仍未达标，立刻停手把对比胶片条呈交用户，商讨换模型（`Omni` ↔ `Veo`）、拆镜或调整动作设计，绝不默默空烧积分。

---

### Step 5：定版精选镜头按需 `4K` 超分（可选）

- 全部镜头经 Step 4 验片定版后，仅当用户需要影院级母版、局部二次构图裁切或明确要求 4K 成品时，挑出核心关键镜头（或经用户确认积分预算后的全部定版镜头）执行精准升频；**注意必须传入记录在 `_video_work/shots_manifest.json.state.json`（或 `gflow batch --json` / `gflow vid --json` 返回值）中的 `<jobId>`，切勿直接传入已导出副本路径 `shots/*.mp4`（否则会报 `NOT_FOUND`）**：
  ```powershell
  gflow upscale "<jobId>" --res 4k --out "shots/shot_01_4k.mp4" --json
  ```
- 升频完成后再次用 `video_kit.py probe` 与 `qa-strip` 确认 4K 文件码流与画面完好无损。

---

### Step 6：三轨并行自动封装、硬门禁 3 验收与交付

1. **PR CC 2018 兼容性预处理（`prep`）与原生帧率守恒**：
   - 将 `shots/`（及用户提供的外部实拍/录音/BGM 素材）通过 `video_kit.py prep` 统一洗成 PR CC 2018 零卡顿的恒定帧率 CFR (`yuv420p`) 视频与 `48000 Hz PCM WAV` 音频，输出至 `pr_project/media_cfr/`；**`--fps` 必须严格锁定源片原生帧率**（Google Flow `Omni 1.2 Flash` / `Veo 3.1 - Lite` 均为 `24`，外部实拍按 `probe` 检测主帧率如 `30`），**严禁把 `24fps` 扩散原片用简单复制帧强拉为 `30/60fps`**（会引发明显周期性抽帧卡顿）；若含 4K 超大素材，加 `--proxy-4k` 自动生成 `720p` 轻量代理。
2. **编写剪辑表 `_video_work/edit_plan.json`**：
   - 按每镜实际抽帧观察结果，精标入点/出点裁剪（建议首尾各留 `0.2–0.4s` 剪辑手柄方便在 PR 中拉交叉叠化与 J/L-Cut；顶层 `"crossfade_sec"` 仅限不同叙事镜头间的柔和过渡，**严禁用来硬粘被强拆的单镜动作**）、镜头顺序、可选加速（`speed` 仅允许 `≥ 1.0`，如 `1.15–1.25` 提速节奏，**严禁对原生 `24fps` AI 镜头做 `< 1.0` 慢放导致抽帧卡顿**；注意：`roughcut` 会直接做物理变速，而 PR XML 保持 1.0x 原长并写入 `Speed` 标记，若搭配 `V2`/`A2`/`A3`/字幕请在 PR 中启用 Ripple Edit 变速对齐）、可选 `V2` B-Roll 叠加（`overlay_clips`）、节拍标记（`markers`）、可选本地旁白（`A2` 轨）与 BGM 闪避区间（`A3` 轨），以及分镜字幕条（单行 `≤ 18` 汉字、净除句末多余标点与一切彩色 Emoji）。标准字段范式：
   ```json
   {
     "name": "ShortFilm_01",
     "width": 1920,
     "height": 1080,
     "fps": 24,
     "sample_rate": 48000,
     "clips": [
       { "id": "shot_01", "path": "../pr_project/media_cfr/shot_01_1080p_cfr.mp4", "trim_in": 0.25, "trim_out": 5.5, "speed": 1.0, "mute_original_audio": false, "audio_gain_db": 0.0, "label": "镜01_建立镜头" }
     ],
     "overlay_clips": [
       { "id": "broll_01", "path": "../pr_project/media_cfr/broll_01_cfr.mp4", "start_at": 2.0, "trim_in": 0.0, "trim_out": 1.8, "label": "特写插片" }
     ],
     "voiceover": [
       { "path": "../pr_project/media_cfr/vo_01_48k.wav", "start_at": 0.5, "trim_in": 0.0, "trim_out": 4.0, "gain_db": 0.0 }
     ],
     "bgm": {
       "path": "../pr_project/media_cfr/bgm_48k.wav",
       "gain_db": -14.0,
       "duck_db": -22.0,
       "duck_ranges": [{ "start": 0.5, "end": 4.5 }]
     },
     "subtitles": [
       { "start": 0.5, "end": 3.5, "text": "夜色落进木工坊的北窗" }
     ],
     "markers": [
       { "time": 0.0, "name": "Act 1", "comment": "开场立境" }
     ]
   }
   ```
3. **一键生成预览粗剪 `.mp4` + PR 多轨 `.xml` + `.srt`**：
   ```powershell
   python "~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py" roughcut "_video_work/edit_plan.json" --out "preview_roughcut.mp4"
   python "~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py" export-pr-xml "_video_work/edit_plan.json" --xml-out "pr_project/timeline.xml" --srt-out "pr_project/subtitles.srt"
   ```
   *(纯画面无字幕短片省略 `--srt-out` 与下方 `validate` 的 `--srt` 参数即可。)*
4. **硬门禁 3 · 自动化工程校验（`validate`，全绿方准交付）**：
   ```powershell
   python "~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py" validate --xml "pr_project/timeline.xml" --srt "pr_project/subtitles.srt" --roughcut "preview_roughcut.mp4"
   ```
   - 校验项全绿放行：XML 结构合法、全部 `<pathurl>` 按 `file://localhost/C%3a/...` 编码且磁盘真实存在（零 `Media Offline`）、帧整数 `in/out/start/end` 无越界断层、所有视频为 CFR `yuv420p` 且音轨 `48000 Hz`、`.srt` UTF-8 无乱码且单行 `≤ 18` 汉字零 Emoji、`preview_roughcut.mp4` 音画完整可播。
   - 同步为 `preview_roughcut.mp4` 出一次快速抽帧确认粗剪串联无黑场错位。
5. **精修单与三轨交付**：
   - 按 [premiere-local-editing.md](.././references/premiere-local-editing.md) 附上精炼的 `pr_project/PR精修指导.md`（聚焦 J/L-Cut 微调、Lumetri 色调统一与 `-16 LUFS` 响度收口）；
   - 更新 `project-tracker` 三档记录（将 `_video_work/` 标为可清理缓存，将 `preview_roughcut.mp4`、`pr_project/`、`shots/` 标为核心交付成品）；
   - 向用户汇总交付清单（全部带可点击 `file://` 链接）、实际消耗总积分与剩余余额，并同步 `open_studio` 方便侧边栏回看。

---

## 档位 R · 已有素材快速搭剪路径

当用户手头已有下载好的扩散镜头或本地录屏/实拍素材，仅要求帮忙质检、预处理并组装成粗剪与 PR 多轨工程时：
1. 直接运行 `video_kit.py probe` 盘点所有本地素材的参数（分辨率、VFR/CFR、时长、有无音轨、响度）；
2. 运行 `video_kit.py qa-strip` 抽帧目检，与用户确认镜头排列顺序、裁剪点及是否配旁白/BGM/字幕；
3. 直接执行上述 **Step 6**（`prep` → `roughcut` + `export-pr-xml` → `validate`），同样满足三轨并行与零脱机硬门禁。
