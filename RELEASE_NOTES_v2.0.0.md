# AGY Google Flow Studio v2.0.0

本版本打包交付经过真机实测与全面脱敏的 **Google Flow Studio 插件（MCP + `gflow` CLI）** 与 **独立 `diffusion-video-maker` 扩散视频技能包**。

## 核心更新

- **Borderless Atelier 侧边栏重绘**：弃用旧表单堆栈，提供暗/亮双主题无边界画廊、底部浮窗参数条、实时积分报价与全屏灯箱超分/复用工具坞。
- **原生 1080p & 4K 超分打通**：图片支持 `1K / 2K / 4K`，视频支持 `720p`、0 积分免费 `1080p` 超分与按需 `+50` 积分 `4K` 超分，配套 `--max-credits` 硬天花板防超支。
- **全自动 `gflow` 命令行与 `specHash` 智能断点**：覆盖 `doctor / login / status / models / projects / img / vid / upscale / sync / batch / sheet / proxy / jobs`；声明式清单支持 `$id` 首尾帧串联、参数改动级联失效与 Stage-1 产出保留。
- **底层高危 Bug 根治**：
  - 修复 Google Flow 上传素材插在第 0 行未选中导致 `Start/End` 永远错绑上一张旧图的 N-1 偏移 Bug，并增加提交前双帧顺序硬校验；
  - 兼容 `Nano Banana 3` 新异步提交 RPC `Z9cAtf`，全量过滤已有 DOM 与参考图 UUID 防止把参考图当成品捕获；
  - 校准 `Omni 1.2 Flash` 0 起始时长滑条（`3–15s`）与 ProseMirror 尾端焦点插入；
  - 新增 `flow_release_browser` MCP 工具避免 MCP 与 CLI 争抢浏览器锁。
- **独立 `diffusion-video-maker` 技能 & `video_kit.py`**：
  - 彻底与 2D 骨骼动画解耦，仅在明确要求扩散视频或点名 Flow/Veo/Omni 时触发；
  - 确立「单镜首尾双帧纯正向一镜到底 + 原生 24fps 直出」铁律，彻底移除插中间帧硬拼法；
  - `video_kit.py` 内置自适应 5/8/10 帧暗房质检胶片条（修复尾帧 EOF 夹取边界）、CFR 预处理、立体声 Premiere Pro CC 2018 `<xmeml version="4">` + UTF-8 `.srt` 导出，以及 `validate --plan` 防慢放 / 防 `24→30` 抽帧预警。

## 发行包与校验

| 文件 | 大小 | SHA256 |
| :--- | :--- | :--- |
| `agy-google-flow-studio-v2.0.0.zip` | `1.93 MB` (`2,024,501 bytes`) | `11E0668655ADB516813C36AA8FA76947CEEC24DA10A03E9D6CA1B02E8A93DCFC` |
| `SHA256SUMS.txt` | `102 bytes` | 校验清单文本 |

## 专题展示站

在线查看交互式积分试算台、实机暗/亮对照与完整上手文档：[https://systemsssx.github.io/agy-google-flow-studio/](https://systemsssx.github.io/agy-google-flow-studio/)
