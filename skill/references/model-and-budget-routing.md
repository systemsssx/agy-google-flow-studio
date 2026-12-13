# 扩散视频双引擎选型、积分策略与 `gflow batch` 清单规范 (`model-and-budget-routing.md`)

> 本手册沉淀本机 Google Flow（Ultra 档位）实测验证的模型能力、精准积分公式与批处理清单编写范式。底层工具参数全表以 [google-flow SKILL.md](../../../plugins/google-flow/skills/google-flow/SKILL.md) 为准。

---

## 1. 模型选型矩阵（按镜头任务直觉择优）

### 静态资产与首尾帧阶段（始终优先 0 积分锁盘）
| 模型 / CLI 别名 | 分辨率 | Ultra 积分 | 最佳适用场景 |
| :--- | :--- | :--- | :--- |
| `Nano Banana 3` (`nb3`) | `1k` / `2k` / `4k` | **0 积分**（含 4K 超分） | **默认主力**：角色定妆卡、空镜场景卡、风格材质卡、关键首尾帧；支持 `low`/`medium`/`high` 思考深度（构图复杂首尾帧建议 `high`） |
| `Nano Banana Pro` (`nbpro`) | `1k` / `2k` / `4k` | **0 积分** | 写实材质细节、严格构图控制或当 `nb3` 风格偏离时的主力备选 |
| `Nano Banana 2.1` (`nb21`) / `2 Lite` (`nb2lite`) | `1k` / `2k` / `4k` | **0 积分** | 高速多方案构图探索草图 |

### 视频渲染与两段式原生超分阶段
| 模型 / CLI 别名 | 时长 | 原生清晰度 | 超分支持 | Ultra 精准积分公式 | 最佳适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`Omni 1.2 Flash`** (`omni`) | `3s`–`15s` 任意秒数 | `360p` / `720p` | `1080p` (**+0**)<br>`4k` (**+50**) | **`720p`/`1080p`**：`3–10s` 为 **`3` 积分/秒**（`5s=15`, `8s=24`, `10s=30`）；`11–15s` 超出部分 `6` 积分/秒（`15s=60`）。<br>**`360p`**：`3–10s` 为 `1` 积分/秒（`8s=8`），`11–15s` 超出部分 `2` 积分/秒。<br>`4K` 另加 `+50` 积分 | **全局默认主力视频模型**：画面表现力、动作物理变形、长镜头连贯性与多图参考（`ingredients`/`frames`）综合最强，支持 `3–15s` 任意秒数；默认全部扩散视频优先采用本模型（做极速草稿可临时试 `360p`） |
| **`Veo 3.1 - Lite`** (`veo`) | `4s` / `6s` / `8s` | `720p` | `1080p` (**+0**)<br>`4k` (**+50**) | **`5` 积分/条**（`1080p` 总计仅 **5 积分**；`4K` 总计 **55 积分**） | **超省积分备选**：仅在用户明确要求压缩成本、大批量空镜铺底或 `Omni` 风格不合拍时选用 |

---

## 2. 黄金省积分策略（先低后高、免费 1080p 常开、定版精选 4K）

1. **静态零耗前置锁盘**：所有角色、场景与转场首尾帧全部用 `nb3`（0 积分）反复迭代到肉眼挑不出毛病再拍视频，杜绝靠反复抽视频赌脸。
2. **批产默认开 `1080p`**：在 Ultra 档位下，Google Flow 原生 `1080p` 超分完全 **0 积分**；在 `gflow batch` 清单顶层 `defaults` 中写 `"videoRes": "1080p"`（或逐项写 `"res": "1080p"`）、在 `gflow vid` 中传 `--res 1080p`，一步拿到清晰底片且零额外开销。
3. **定版后精选 `4K`**：`4K` 超分每条固定 `+50` 积分。**严禁在初抽批产清单里全片直接开 `4K`**；必须先全片 `1080p` 过完 `video_kit.py qa-strip` 睁眼验片，确认哪几条最终入片且需要大屏母版/裁切放大，再仅对这几条用状态文件中的 `<jobId>` 跑 `gflow upscale <jobId> --res 4k --out ...`（勿传已导出的 `shots/*.mp4` 路径）。
4. **复杂镜头先草稿试拍 & 断点防双扣**：
   - 遇到高难度物理交互或大幅度运镜，拿不准提示词效果时，可先用 `Omni` 360p 5s（5 积分）或 `Veo 3.1 - Lite` 4s（5 积分）低成本试一次动线，验证成立后再上正式 `1080p`；
   - `gflow batch --resume` 自动校验每项配置指纹（`specHash`）：改了提示词或换了参考图后重跑 `--resume`，仅重跑变更项，未变项零消耗跳过；若直出 `4K` 在 Stage-2 超分中断，检查断点中的 `stage1JobId` 直接用 `gflow upscale <jobId> --res 4k` 补超分，**切勿重跑生成扣双倍底片费**。

---

## 3. `gflow batch` 清单编写规范（`$id` 依赖串联）

### 示例一：静态定妆与首尾帧清单（`_video_work/assets_manifest.json`，0 积分）
```json
{
  "project": "<专属Flow项目ID或名称>",
  "defaults": {
    "ratio": "16:9",
    "imageRes": "2k",
    "imageModel": "nb3",
    "thinking": "high"
  },
  "items": [
    {
      "id": "char_lead",
      "mode": "image",
      "prompt": "Character turnaround reference on neutral studio grey background #808080, ...",
      "out": "01_char_lead.png"
    },
    {
      "id": "set_atelier",
      "mode": "image",
      "prompt": "Empty quiet wooden craft workshop at blue hour, no people, soft north window light, ...",
      "out": "02_set_atelier.png"
    },
    {
      "id": "shot01_start",
      "mode": "image",
      "refs": ["$char_lead", "$set_atelier"],
      "prompt": "Wide establishing frame combining the character from reference 1 inside the workshop from reference 2, ...",
      "out": "03_shot01_start.png"
    }
  ]
}
```

### 示例二：正式视频批产清单（`_video_work/shots_manifest.json`，自动 `1080p` 超分）
```json
{
  "project": "<专属Flow项目ID或名称>",
  "defaults": {
    "videoRatio": "16:9",
    "videoRes": "1080p",
    "videoModel": "omni"
  },
  "items": [
    {
      "id": "shot_01",
      "mode": "video",
      "videoMode": "frames",
      "duration": 6,
      "start": "../assets/03_shot01_start.png",
      "prompt": "Slow dolly-in, 35mm lens, shallow depth of field. ...",
      "out": "shot_01_1080p.mp4"
    },
    {
      "id": "shot_02",
      "mode": "video",
      "videoMode": "ingredients",
      "duration": 10,
      "refs": ["../assets/01_char_lead.png", "../assets/02_set_atelier.png"],
      "prompt": "Smooth lateral tracking shot, 50mm lens. ...",
      "out": "shot_02_1080p.mp4"
    }
  ]
}
```

---

## 4. 退出码处理与自动熔断纪律

| `gflow` 退出码 | 含义 | Agent 标准处理动作 |
| :--- | :--- | :--- |
| `0` | 成功 | 读取 stdout JSON，核对输出文件后进入下一步（`video_kit.py qa-strip` 验片） |
| `2` | 参数或清单格式错误 | 本地直接修复参数/路径并先 `--dry-run` 校验，绝不带着错参数瞎重试 |
| `10` | `AUTH_REQUIRED` / `CAPTCHA_OR_CHALLENGE` / `PUBLIC_ERROR_UNUSUAL_ACTIVITY` | **立刻停止并保住断点**，温和提示用户运行一次 `gflow login` 过校验，绝不尝试绕过；完成后带 `--resume` 原地续跑 |
| `11` | 网络闪断或 `RECAPTCHA_UNAVAILABLE` | 先 `gflow doctor --json` 检查代理（`gflow proxy set ...`），仅确认网络恢复后再 `--resume` |
| `12` | 余额不足或触发 `--max-total-credits` 预算天花板 | 立刻停手，向用户如实汇报当前已用/预计积分与剩余余额，等待用户调整预算或精简分镜 |
