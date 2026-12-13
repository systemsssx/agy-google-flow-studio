---
name: diffusion-video-maker
description: >-
  End-to-end automated AI diffusion video production engine powered by Google
  Flow (Nano Banana + Veo 3.1 - Lite + Omni 1.2 Flash via gflow CLI and
  google-flow_studio MCP) with ffmpeg/video_kit.py adaptive 5/8/10-frame visual QA and Adobe
  Premiere Pro CC 2018 FCP7 XML + rough-cut packaging. STRICT TRIGGER GUARD:
  Activate ONLY when the user explicitly asks to make a diffusion video
  ("扩散视频", "扩散模型视频", "AI扩散视频") or explicitly names Google Flow,
  Veo, or Omni video generation (or asks to assemble already-generated diffusion
  clips with video_kit.py). Strictly independent from spine-animation (2D
  skeletal animation) — never auto-activate for generic animation, Spine rigs,
  or unspecified video requests.
---

# 扩散视频全自动制片引擎 (`diffusion-video-maker`)

本技能专责接管 **AI 扩散视频（Google Flow: Nano Banana + Omni 1.2 Flash / Veo 3.1 - Lite）** 的全自动轮椅级制片闭环——从前期导演定调与精准积分预算、0 积分静态资产锁盘、`gflow` CLI 批量渲染与断点续跑、本地自适应 `5/8/10` 帧胶片条睁眼验片、免费 `1080p` / 精选 `4K` 超分，到最终三轨并行交付（即时预览粗剪 `.mp4` + 本机 Premiere Pro CC 2018 防脱机立体声多轨 `.xml` + 独立高清原片）。

---

## 1. 严格触发边界与独立性声明（Scope Guard）

- **何时激活（显式触发铁律）：**
  1. 用户明确说出 **「做扩散视频 / 扩散模型视频 / AI 扩散视频」**；
  2. 用户明确点名使用 **Google Flow / `gflow` / Veo / Omni** 生成视频镜头或短片；
  3. 用户明确要求对已生成的扩散视频素材执行 `video_kit.py` 抽帧验片、粗剪预览或 PR CC 2018 多轨 `.xml` 搭剪。
- **与 `spine-animation` 彻底独立（零耦合、不互扰）：**
  - 本技能**不接管、不绑定、也不主动路由** 2D 骨骼角色动画（`spine-animation` 独立运作，互不干扰）。
  - 若用户仅泛泛说“做个视频 / 做段动画 / 动起来”而未明确说明是「扩散视频」还是「2D 骨骼动画」或其他形式，**切勿擅自默认套用本技能**，先一句话确认用户要走扩散视频还是独立骨骼动画（或其它路径）。
- **单一事实源（只读继承，本技能绝不重复抄写细则）：**
  - **视觉审美、视听导演文法与 PR 精修工艺**：只读继承 `creative-studio` 唯一真源：
                - [flow-cinematography.md](./references/flow-cinematography.md)
    - [premiere-local-editing.md](./references/premiere-local-editing.md)
  - **Google Flow 底层驱动与工具命令**：只读继承 `google-flow` 插件手册：
    - [google-flow SKILL.md](../../plugins/google-flow/skills/google-flow/SKILL.md)
  - **项目目录隔离与垃圾清理**：遵循 `project-tracker`（新项目全部落在 `<your-workspace>/<project_name>/`，实时维护三档追踪）。

---

## 2. 本机基础设施与工具链

- **绑定账号与 Flow 项目**：统一 Google 账号 `<your-google-account@gmail.com>`；单镜随手测试复用默认项目 `<your-default-project-id>`，多镜正式短片优先 `gflow projects create "<项目名>"` 开专属项目隔离资产（用户指定复用旧项目时除外）。
- **双通道云端渲染引擎**：
  - 交互式单条生图/生视频 + 侧边栏直放：`google-flow_studio` MCP（`flow_generate` / `flow_upscale` / `flow_get_job` / `open_studio`）；
  - 全自动批量流水线 + `$id` 首尾帧串联 + 定向导出 + 断点续跑：全局 CLI **`gflow`**（`gflow doctor` / `login` / `img` / `vid` / `upscale` / `batch` / `sheet`）。
- **本机视频工程工具包**：[scripts/video_kit.py](./scripts/video_kit.py)（基于系统 Python + Pillow + `ffmpeg`/`ffprobe`，提供 `probe`、`qa-strip`、`prep`、`roughcut`、`export-pr-xml`、`validate` 六大工程能力）。
- **本机专业后期软件（弃用 Google Vids）**：
  - `Adobe Premiere Pro CC 2018`：`Adobe Premiere Pro (CC 2018+)`
  - `Adobe Audition 2020`：`Adobe Audition`
  - `Adobe Media Encoder 2022`：`Adobe Media Encoder`

---

## 3. 三档任务分流与按需手册路由

进入扩散视频任务后，先按规模分流，绝不杀鸡用牛刀，也不拿小流程硬扛大短片：

| 档位 | 适用场景 | 核心执行路径 | 必读手册 |
| :--- | :--- | :--- | :--- |
| **档位 S · 单镜直出** | 1–2 个独立扩散镜头、壁纸动效、单条测试/空镜 | 润色镜头提示词（含画幅对齐的 0 积分首帧；遇原地变形/精确终态须同时锁 0 积分首尾双帧）→ 走 MCP `flow_generate` 或 `gflow vid`（全局默认 `Omni 1.2 Flash` + `1080p` 免费超分，按需 `4K`）→ `video_kit.py qa-strip` 睁眼过反作弊验片 → `open_studio` 侧边栏播片 + 返回 `file://` 链接与积分消耗 | [flow-cinematography.md](./references/flow-cinematography.md) + [references/model-and-budget-routing.md](./references/model-and-budget-routing.md) |
| **档位 M · 多镜短片全自动闭环（主力）** | 3–12 个镜头的完整扩散短片、剧情片、广告/产品展示、MV | 走**轮椅六步闭环**：① 体检 + `剧本逻辑.txt`/`分镜与预算表.txt` 拍板 → ② 0 积分静态资产锁盘 + 拼版校样门禁 → ③ `gflow batch --dry-run` 核账 + 自动批产 `1080p` + 断点续跑 → ④ `video_kit.py qa-strip` 自适应 `5/8/10` 帧睁眼验片与定向重抽 → ⑤ 定版精选镜头按需 `4K` 超分 → ⑥ `video_kit.py` 一键交付粗剪 `.mp4` + PR CC 2018 `.xml` + `.srt` + 原片 + 精修单 | [references/video-autopilot.md](./references/video-autopilot.md) + [references/model-and-budget-routing.md](./references/model-and-budget-routing.md) + [flow-cinematography.md](./references/flow-cinematography.md) + [premiere-local-editing.md](./references/premiere-local-editing.md) |
| **档位 R · 已有素材智能搭剪** | 已有下载好的扩散镜头（或本地实拍/录屏素材），仅需预处理、抽帧验片与 PR 搭轨 | 跳过 Flow 生成阶段，直走 `video_kit.py`：`probe` → `qa-strip` → `prep`（CFR + 48kHz WAV）→ `roughcut` + `export-pr-xml` + `validate` | [references/video-autopilot.md](./references/video-autopilot.md)（Step 4 & Step 6）+ [premiere-local-editing.md](./references/premiere-local-editing.md) |

---

## 4. 全局预算、安全与完成度铁律（硬约束，零妥协）

1. **先算账、设天花板，绝不盲烧积分**：
   - 多镜批产执行前**必须**先跑 `gflow batch <manifest.json> --dry-run --json` 拿到精确积分账单给用户拍板，并在真实运行命令中强制传入 `--max-total-credits <预算>` 硬天花板；
   - 默认批产只开 **0 积分 `1080p` 超分**，**严禁在未完成睁眼验片定版前直接批量开 `4K`（+50 积分/条）**；
   - 验片不通过定向重抽单镜时，**每镜自动重抽封顶 2 次**，超过即停手汇报并给出修改首尾帧或切换模型的建议，严禁后台死循环耗光积分。
2. **零盲交与反 AI 偷懒铁律（100% 睁眼看自适应胶片条）**：
   - 交付任何扩散视频前，**必须**用 `video_kit.py qa-strip` 按时长自动加密抽帧（`≤6s` 抽 5 帧、`7–10s` 抽 8 帧、`11–15s` 抽 10 帧）生成胶片条 PNG，并由主笔调用 `read_file` **100% 逐镜亲眼对比参考照/首帧审查**；
   - 一票否决 **AI 偷懒捷径（如原肢体归位 + 画外伸出/凭空多长替代物）、多余衍生器官、平台静默换脸、穿模伪文字与意外静音**；不达标绝不粉饰放行，优先升级为 0 积分锁首尾双帧（`start + end`）定向重抽。
   - **听觉盲区诚实标注**：`qa-strip` 仅能检测电平与静音，凡含对白或强音画卡点的镜头，交付时主动提醒用户抽听核验。
3. **三轨可编辑交付铁律**：
   - 档位 M / R 交付时，严禁只交一个不可编辑的硬压死 `.mp4` 或只丢一堆散乱原片让用户手工排轨；必须并列交付 **① 即点即看粗剪 `.mp4`** + **② 经 `video_kit.py validate` 零报错验收的 PR CC 2018 多轨 `.xml` & UTF-8 `.srt`** + **③ 独立高清原片与精修单**。
4. **严格人机验证与凭证安全边界（绝不绕过）**：
   - 遇到登录墙（`AUTH_REQUIRED`）、2FA（`NEEDS_ATTENTION`）、交互式 CAPTCHA 或 `PUBLIC_ERROR_UNUSUAL_ACTIVITY`（`CAPTCHA_OR_CHALLENGE` / `gflow` 退出码 `10`）时，**必须立即安全暂停并保留断点**，请用户手动执行 `gflow login`（或在侧边栏独立窗口登录）完成验证后再带 `--resume` 原地续跑；严禁尝试绕过校验，严禁在日志、清单或回复中暴露 Cookie 或 Token。
