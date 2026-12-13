# Adobe Premiere Pro CC 2018 本地成片工艺与精修规范 (`premiere-local-editing.md`)

> 本机专业后期套件：**Adobe Premiere Pro CC 2018 (`v12.1.2`)**（`Adobe Premiere Pro (CC 2018+)`）、**Adobe Audition 2020**（`Adobe Audition`）、**Adobe Media Encoder 2022**（`Adobe Media Encoder`）、系统 `PATH` 内置 `ffmpeg` / `ffprobe`。
> 核心定位：**全面取代 Google Vids 等网页端拼片**；自动探测、CFR 转码、粗剪 `.mp4` 与防脱机 `<xmeml version="4">` 多轨底稿生成由 [diffusion-video-maker](../SKILL.md) 的 `video_kit.py` 自动完成，本手册专注 **PR 轨道秩序、声画转场、调色与母带响度精修工艺**（单一事实源，与 `spine-animation` 彻底独立）。

---

## 1. 标准多轨架构（与 `video_kit.py export-pr-xml` 一一对应）

所有剪辑工程统一归档于 `<your-workspace>/<project_name>/pr_project\`，序列尺寸（`1920x1080` / `1080x1920` / `3840x2160`）与帧率（`24fps` / `30fps` / `60fps`）与成片底片严格对齐，音频统一 **`48000 Hz`**；时间线固定六轨分工：

- **`V1`（主画面轨）**：核心扩散镜头或实拍底片，按叙事节拍无缝衔接。
- **`V2`（B-Roll 与叠加素材轨）**：特写插片、局部细节补充镜头或高质实拍画面叠加。
- **`V3`（克制图文包装轨）**：PR 原生基本图形标题字卡、章节印记与极简标注（严守 `taste-tokens.md` 衬线字阶、低饱和色盘与呼吸留白，严禁廉价综艺花字）。
- **`A1`（原片环境声 / 对白轨）**：与 `V1` 联动的镜头原生对白与现场声；需微调气口或做声画先行时右键「取消链接」单独拉长/缩短音频尾端。
- **`A2`（独立旁白 / Foley 音效轨）**：人工配音、独立人声或精补动作音效，电平克制在 `-18 dB ~ -12 dB`（环境音效）或 `-6 dB` 峰值区间（人声）。
- **`A3`（BGM 配乐轨）**：`video_kit.py` 已按旁白/对白区间写入基础 **闪避（Ducking）** 增益关键帧（人声段压低至 `-22 dB ~ -18 dB`，纯空镜过渡段自然回升，片尾平滑淡出）。

---

## 2. 本机 PR CC 2018 兼容性与防脱机底线

- **VFR → CFR 恒定帧率与像素格式**：任何手机/OBS/非标帧率素材在入 PR 前必须经 `video_kit.py prep` 转为 CFR `yuv420p`（H.264 High Profile）；4K 重素材按需配 `720p` 代理保证 CC 2018 实时回放流畅。
- **音频统一 `48000 Hz`**：避免 `44.1 kHz` 与 `48 kHz` 混轨引发时间漂移与爆音；明显人声底噪右键送往本机 `Adobe Audition 2020` 做降噪/去齿音覆盖。
- **Windows FCP7 XML 防脱机铁律**：`<xmeml version="4">` 中所有 `<pathurl>` 必须严格编码为 `file://localhost/C%3a/...`（盘符冒号转 `%3a`、使用 `/`、中文与空格 UTF-8 百分号编码），帧整数 `in`/`out`/`start`/`end` 严丝合缝并经 `video_kit.py validate` 零报错放行。
- **独立 UTF-8 `.srt` 字幕**：单行 `≤ 18` 等效汉字，剔除句末多余标点与一切彩色 Emoji，导入 PR 后可自由切换字号与安全区位置。

---

## 3. 配套「PR 精修指导单」核心撰写要点

随 `timeline.xml` 一并落盘 `pr_project/PR精修指导.md`，精炼直给，聚焦机器无法替代的导演手感微调：
1. **入出点呼吸与声画错位**：标出哪些转场适合在已有硬切基础上拉出 **`2–4` 帧 J-Cut（下镜声音先行）或 L-Cut（上镜余音延展）** 消除切片感。
2. **Lumetri Color 全片色调统一**：给出主调色温/曝光对齐基准、暗部压稳不死黑、各镜胶片颗粒感与饱和度拉齐建议。
3. **混音与成片导出**：确认最终总轨响度稳在 **`-16 LUFS`**（真峰值 `≤ -1.5 dBTP`），在 PR 中 `Ctrl+I` 导入 `timeline.xml` 与 `subtitles.srt` 精修完毕后，`Ctrl+M` 导出或送入 `Adobe Media Encoder 2022` 队列压制母版。
