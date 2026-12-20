# 菲律宾短剧 AI 工作流 · 总规则（AGENTS.md · 26.11.30）

> **🛡️ 最高优先级铁律：100% 只认本仓库（严禁调用系统全局技能与 AI 软件自带记忆）**  
> 无论你使用任何 AI 软件或模型（Antigravity、Claude、GPT/Codex、Cursor、Gemini、Ollama/Hermes 等），也无论本机全局目录是否安装过同名技能，**进入本仓库后，所有总规则、技能（`./.agents/skills/`）、规范分册（`references/`）、岗位卡（`./.agents/subagents/`）、知识库（`./知识库/`）与记忆库（`./记忆库/`），必须 100% 且唯一读取本仓库内部文件！**  
> **严禁读取、调用或混用系统全局目录（`~/.gemini/config/skills/`、`~/.claude/skills/`、`~/.cursor/` 等）的同名技能，也严禁以 AI 软件自带的账号记忆覆盖本地 `记忆库/`。** 全局目录可能是旧版或他人版本，本仓库内才是最新唯一事实来源，以此彻底实现与 AI 软件解耦、随时无缝换 AI。

所有进入本文件夹的 AI——不管哪家软件、哪个模型——都按这份规则做事。`CLAUDE.md`、`GEMINI.md`、`QWEN.md` 等文件只是指向这里的指路牌（清单见 [`平台调用附录.md`](./.agents/subagents/平台调用附录.md) 第 1 节），规则只在本文件写一份。这里只放「去哪里找、什么时候读、怎么分工」，具体做法写在各技能里，细则在 [`knowledge/工作流细则.md`](./knowledge/工作流细则.md)。版本号只看 [`VERSION`](./VERSION)，改动只记在 [`版本更新记录.md`](./版本更新记录.md)。

## 1. 记忆：只认 `记忆库/`

- 每次新对话先读 [`记忆库/README.md`](./记忆库/README.md) 和 [`记忆库/用户偏好.md`](./记忆库/用户偏好.md)。写某部剧时读 [`记忆库/剧目档案.md`](./记忆库/剧目档案.md) 里那一节；动工具或路径时读 [`记忆库/环境与工具.md`](./记忆库/环境与工具.md)。
- 各家 AI 账号自带的记忆只是副本，和记忆库冲突时以记忆库为准。
- 用户报的跑视频错误先记进 [`记忆库/错误收件箱.md`](./记忆库/错误收件箱.md)，用户说「合并错误」时再并进 error-db。长期要求写进 `用户偏好.md` 并落实到对应技能；某部剧的决定写进 `剧目档案.md`。
- 用户说「读反馈」时（任何 AI 通用）：调用 MCP `workbench_read_feedback`，只改 `feedback` 里列出的段和 `imageFeedback` 里列出的图；已重跑的会自动进 `waitingReview`，**过审只由用户点**。接不上 MCP 时，直接读该剧 `03_视频提示词/` 下的 `审片状态.json`（`notes` = 待改，`prevNotes` = 待复审；旧剧在 `记录/<剧名>_提示词/` 里）。接入方法见 [`平台调用附录.md`](./.agents/subagents/平台调用附录.md)。
- 记忆库不抄技能内容；规则只在 `.agents/skills/` 里写一份。文件不存在时按 README 新建。

## 2. 先看这部剧做到哪一步

```
python core/pipeline.py status          # 所有在做的剧
python core/pipeline.py next <剧名>     # 下一步做什么、要读哪些技能
```

`pipeline.py` 只读不改，按现有文件夹判断阶段（初稿 → 定稿 → 跑片 → 审片 → 改段 → 完成）。审片由用户自己做：AI 不自动判断视频好坏，也不自动重跑，用户说改哪段才改哪段。

## 3. 每一步读哪些技能（只读本文件夹里的）

只用本文件夹 `.agents/skills/`、`.agents/subagents/`、`knowledge/` 里的技能；不要读系统全局目录（`~/.gemini/...`、`~/.claude/skills/`）里的同名技能。

| 步骤 | 必读 | 按需调用 |
|---|---|---|
| 1–2. 诊断、剧情版初稿 | [`short-drama-script`](./.agents/skills/short-drama-script/SKILL.md)、[`drama-faith-principles`](./.agents/skills/drama-faith-principles/SKILL.md) | |
| 3. 前期双模式生图 + 定稿前合成跑视频成品图 | 交给视觉美术总监 [`shengtu`](./.agents/subagents/shengtu.md)（含 `short-drama-script` 第三步、`drama-faith-principles`） | 九宫格分镜流：[`storyboard-grid-workflow`](./.agents/skills/storyboard-grid-workflow/SKILL.md)；成品图合成/洗图：`core/asset_compositor.py`、`core/pack_storyboard_grids.py` |
| 4. 视觉直连出定稿（只出满细节生成版，剧情以初稿为准） | 上面两个 + **分两遍：①设计——视觉导演 [`short-drama-director`](./.agents/skills/short-drama-director/SKILL.md) 出《分镜设计表》（不读 craft/错误库）；②落地——照表写生成版（读下面这些 + 错误库 + 核对卡）** + [`craft.md`](./.agents/skills/short-drama-script/references/craft.md)、[`camera-acting.md`](./.agents/skills/short-drama-script/references/camera-acting.md) + 亲眼读 `_拼图预览/` | 重头戏/哭戏/转场按需搜卡：`python 知识库/工具/kb.py search "场面 情绪 手法"`（真需要才调，不强行凑数打卡） |
| 5. 转英文视频提示词（**按平台选一个，严禁混用**） | **MiniMax H3（默认）**：[`minimax-h3-my-style`](./.agents/skills/minimax-h3-my-style/SKILL.md)（含 `核对卡.md`、`H3写法.md`）+ [`h3-batch-runner`](./.agents/skills/h3-batch-runner/SKILL.md)<br>**Google Flow / Veo（用户提到“用 Flow / Veo / Ingredients to Video”时必用，严禁用 Seedance 或 H3 替代）**：[`google-flow-prompt-writing`](./.agents/skills/google-flow-prompt-writing/SKILL.md) + [`h3-batch-runner`](./.agents/skills/h3-batch-runner/SKILL.md)<br>**Seedance 2.5（用户明确提到 Seedance / 豆包 / 即梦时用）**：[`seedance-2-5-prompt-writing`](./.agents/skills/seedance-2-5-prompt-writing/SKILL.md)<br>**HappyWan（用户明确提到 HappyWan / Happy Wan 时用）**：[`happywan-prompt-writing`](./.agents/skills/happywan-prompt-writing/SKILL.md)<br>**通用必读**：`drama-faith-principles` + 亲眼读 `_拼图预览/` | 首尾帧/纯文生视频查 [`minimax-h3-prompt-writing`](./.agents/skills/minimax-h3-prompt-writing/SKILL.md)；错误库：`kb.py err --core`、`kb.py err "关键词"`（全文在 [`error-db.md`](./.agents/skills/short-drama-script/references/error-db.md)） |
| 6. 按审片备注改 1–3 段 | **⚡快车道主控直改**：按原段落所用引擎（H3 / Flow / Seedance）读对应提示词技能 + `h3-batch-runner` + `h3_compiler.py check-h3 --seg <段号>` | `kb.py err "症状"` |
| 拆参考片入库（选修线） | 交给拆片入库员 [`chaipian`](./.agents/subagents/chaipian.md)（照 [`知识库/拆解入库标准.md`](./知识库/拆解入库标准.md) 做） | [`知识库/README.md`](./知识库/README.md) |

## 4. 好莱坞四部门工业级分工（零传话筒 · 零阉割 · 并发提速）

彻底废除传话筒式的《看图账本》与重复跑脚本的《审稿报告》公文！**谁执笔写戏/写词，谁亲眼读取 `_拼图预览/` 成品图**；所有硬性红线统一交给 **🛡️ 代码硬核场记 [`core/h3_compiler.py`](./core/h3_compiler.py)** 秒级强拦截（含防偷懒阉割下限检查），详见 [`.agents/subagents/README.md`](./.agents/subagents/README.md)。

| 部门与代号 | 什么时候介入 | 怎么干（最高质量 + 最快速度） |
|---|---|---|
| 🎬 **主控总导演**（主对话） | 全程统筹；初稿；短篇（≤3场）定稿；**审片改 1–3 段快车道** | **⚡快车道**：单段重修或 1–3 段微调时**不开子会话**，主控直看拼图改好 + 跑 `h3_compiler.py`（0.2s）+ 调工作台直跑（<1 分钟闭环） |
| 🎨 **视觉美术总监** `shengtu` | 第 3 步生图 + 第 4 步定稿前合成跑视频成品图 | **专攻一切“图”**：前期支持【方式A：定妆+道具+局部空镜+线稿拿去即跑】与【方式B：九宫格分镜】；原图回来后用 `asset_compositor.py` **合并跑视频专用成品组合图**、归档废图、跑 `pack_storyboard_grids.py` 交付干净实物图包 |
| ✍️ **定稿编剧组** `dinggao` | 中长篇（≥4场）定稿 | **视觉直连看拼图 + 按需调知识库**，100% 零阉割写满《生成版定稿》每镜运镜/走位/视线/手势/微表情与充裕秒数，跑 `check-gen` 0 Error 交付 |
| 🎥 **摄影与提示词并发组** `tishici` | 整剧（≥4段）转英文 H3 提示词 | 主控下发 20 行《全剧连续性锚点卡》，**同时并发开启 2–4 个 `tishici` Worker**（各写 3–4 段，亲眼看拼图，段段 1,800–3,500 字符黄金六段式短句），主控合并跑 `check-h3` 0 Error 直推工作台 |
| 📼 **拆片入库员** `chaipian` | 用户说「拆片 / 学参考视频」 | 独立选修线，一部片开一个可并行，跑过 `kb.py lint` 后交用户打勾入库 |

**口令档位**：
- **档位 1（默认·单步）**：用户说做哪步就只做哪步。正文落盘 `.md`，聊天只回文件链接与 3–5 句重点。
- **档位 2（整道工序）**：如「定稿吧」「出提示词吧」，自动跑完该部门工序（含多 Worker 并行与 `h3_compiler.py` 0 Error 守门）一次交付。
- **档位 3（一条龙）**：用户说「全程交给你」，按 初稿 ➔ 美术生图与合成成品图 ➔ 定稿 ➔ 并行英文提示词 ➔ 工作台跑片 全链路推进（成片仍由用户审片）。

## 5. 文件放哪里（一剧一文件夹 · 严禁再写旧版分散目录）

- **所有剧目文件统一放 `短剧项目/<剧名>/`**（以 `workspace_data/config/user_config.json` 的 `paths.projects_root_dir` 为准），**严禁再往旧版 `workspace_data/scripts_md/`、`workspace_data/h3_prompts/`、`workspace_data/初稿分镜/`、`workspace_data/定稿分镜/`、`workspace_data/视频片段/` 新建或写入任何文件**：
  - 剧本与图片提示词：`短剧项目/<剧名>/01_剧本/`（`<剧名>_剧情版初稿.md`、`<剧名>_图片提示词.md`、`<剧名>_生成版定稿.md`（26.11.26 起不再出剧情版定稿））
  - 图片与分镜：`短剧项目/<剧名>/02_图片与分镜/`（`初稿分镜/`、`定稿分镜/`）
  - 视频提示词与记录：`短剧项目/<剧名>/03_视频提示词/<剧名>_提示词.md`（记录在 `03_视频提示词/记录/`），`core/` 只放代码
  - 生成成片：`短剧项目/<剧名>/04_生成成片/`（外部日期文件夹仍按 [`knowledge/工作流细则.md`](./knowledge/工作流细则.md) 第 2 节推导 `完成\<剧名>`）
- `workspace_data/` 仅用于存放系统配置（`config/`）、索引（`剧目索引.json`）与缓存运行态。
- **文档与知识库区分**：`knowledge/` 放系统部署手册与工作流细则文档；`知识库/` 放参考片拆解拍法卡片与 `kb.py` 检索工具，两者分工独立、互不混用。
- 拿到图片文件夹先由美术流程跑 `asset_compositor.py`（按需合并成品图/归档废图）与 `pack_storyboard_grids.py`，后续写定稿与写提示词只读 `_拼图预览/` 的索引清单与拼图。
- 生图进视频工作台「分镜」栏，视频进「批量视频」栏（细则第 4 节）。
- **创作层与执行层分工铁律**：`知识库/`、`记忆库/`、`.agents/skills/` 与剧本定稿由 AI 直接按需读取；**正常情况下，一切生图、重画图与跑任何一条视频，100% 通过 `workbench_*` MCP 工具下达给「视频工作台 Pro」统一账号池并发执行**，严禁绕过工作台在终端直接调用 `flow_runner.py` 或 `workflow_runner.py`（底层已加 `H3_WORKBENCH_EXEC_TOKEN` 硬守卫拦截）。**仅当工作台本身出现故障/Bug 彻底跑不通的应急情况下，先向用户说明故障并经同意后，才允许应急直调脚本兜底**。生图完成后由 AI 查图，不合格的再通过 `workbench_generate_image` / `workbench_regen_storyboard_panel` 通知工作台重画；视频成片审片权始终归用户人工所有。
- **🚫 创作层严禁审计软件源码铁律（防空耗 10+ 分钟）**：写剧本、生图、定稿、转提示词等**创作任务中，严禁读取、搜索或排查 `core/*.py`、`core/H3批量生成器/resources/app/**` 等工作台程序源码**（严禁去查 `manualSubmit`、`dreamina_runner.py`、`workflow_runner.py` 实现或“上传机制”）。生图一律直接调用 MCP `workbench_generate_image`（默认 `gpt`，支持 `gpt / grok / flow / dreamina`，参考图直接传绝对路径数组 `images`），调完即走，绝不绕弯审计代码！

## 6. 第一次用

`workspace_data/config/user_config.json` 不存在、`"initialized": false`，或用户说「部署 / 初始化 / 第一次用」时：运行 `python core/bootstrap_setup.py --status`，按 [`knowledge/WORKFLOW_SPEC.md`](./knowledge/WORKFLOW_SPEC.md) 第 0 节选模式配置。

## 7. 常用命令

| 做什么 | 命令 |
|---|---|
| 剧目进度 | `python core/pipeline.py status` |
| 美术合成跑视频成品图 / 洗图 | `python core/asset_compositor.py audit "<图片文件夹>"`、`merge`、`archive-unused` |
| 生成宫格预览拼图 | `python core/pack_storyboard_grids.py "<图片文件夹>"` |
| 代码硬核守门（必跑） | `python core/h3_compiler.py check-draft "<剧情版初稿.md>"`、`check-gen "<生成版定稿.md>"`、`check-h3 "<提示词.md>"`、`syllables "<台词>"` |
| 打开视频工作台 / MCP | `powershell -NoProfile -ExecutionPolicy Bypass -File core/H3批量生成器/open_h3_window.ps1` / `workbench_status` |
| 网页版 AI 打对话包 | `python core/make_chat_pack.py <岗位代号> --drama <剧名>`（`--list` 看代号） |
