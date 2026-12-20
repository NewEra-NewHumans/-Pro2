# 菲律宾短剧 AI 工作流

写 FB 菲律宾短剧（Taglish 台词、9:16 竖屏）→ 出图 → 定稿 → 转 MiniMax H3 提示词 → 用「视频工作台 Pro」批量跑视频。

**第一次用、或者要教新同事**：看 [`knowledge/新手喂饭级全流程教程.md`](./knowledge/新手喂饭级全流程教程.md)，从解压到跑出第一段视频，一步一步写好了。

---

## 每天怎么开始

| 想做什么 | 怎么做 |
|---|---|
| 写剧本 / 出提示词 | 用任何能打开文件夹的 AI 软件（Antigravity、Claude、Codex、Cursor、Gemini、千问等）打开整个文件夹，直接说要写什么 |
| 只有网页版 AI（读不到文件夹） | 运行 `python core/make_chat_pack.py <岗位代号> --drama <剧名>`，把生成的一个 .md 上传给它 |
| 跑视频 | 双击 `视频工作台 Pro.exe`（Mac：`Mac启动/视频工作台 Pro.command`） |
| 看每部剧做到哪一步 | 双击 `启动_工作流控制台.bat` → 选 2；或运行 `python core/pipeline.py status` |
| 部署、登录账号、导出分享包、桌面快捷方式 | 双击 `启动_工作流控制台.bat`，按菜单选（Mac：`Mac启动/工作流控制台.command`） |

## 根目录有什么

| 位置 | 是什么 |
|---|---|
| `AGENTS.md` | 给 AI 看的总规则（每次对话自动读）；`CLAUDE.md`、`GEMINI.md`、`QWEN.md` 等是指向它的指路牌 |
| `.agents/subagents/` | 岗位卡：生图、看图、定稿、审稿、转提示词、拆片六个岗位怎么分工（所有 AI 通用） |
| `.agents/skills/` | 各个环节的技能：写剧本、出图、H3 提示词、批量跑等 |
| `知识库/` | 从爆款参考片拆出来的拍法卡片，写定稿时搜（用法见 `知识库/README.md`） |
| `记忆库/` | 所有 AI 共用的记忆：你的偏好、剧目档案、环境、错误收件箱 |
| `workspace_data/` | 你的作品：剧本、分镜图、提示词、成片 |
| `core/` | 程序：视频工作台、打包、部署、流水线状态 |
| `knowledge/` | 说明文档：新手教程、团队标准、技能设计规范 |
| `Mac启动/` | Mac 电脑用的双击启动文件（Windows 用不到） |
| `_sandbox/` | 版本备份和实验，平时不用管 |
| `版本更新记录.md`、`VERSION` | 每次升级改了什么 |

## 出问题时

- 双击 `.bat` 没反应：确认用的是最新的 `启动_工作流控制台.bat`（26.11.09.4 起已修好）；还不行就右键「在终端中打开」，运行 `powershell -ExecutionPolicy Bypass -File core\scripts\workflow_console.ps1`，看报错。
- 改坏了想退回：`_sandbox/_版本备份/` 里按日期存着修改前的文件。
