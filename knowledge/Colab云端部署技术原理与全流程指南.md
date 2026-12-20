# 🚀 MiniMax H3 × Google Colab 云端部署技术原理与全流程指南

> **文档定位**：本文档面向团队成员、技术合作伙伴与外部使用者，全面拆解 **《视频工作台 Pro》× Google Colab (G4 96GB / L4 / A100) 云端算力池** 的底层技术原理、系统架构、八大工程防坑机制，以及从零部署到多人协同跑片的完整操作流程。

---

## 📑 目录

1. [一、 为什么采用这套架构？（演进背景与核心优势）](#一-为什么采用这套架构演进背景与核心优势)
2. [二、 核心技术原理与系统架构全景](#二-核心技术原理与系统架构全景)
   - [2.1 四层架构全景图](#21-四层架构全景图)
   - [2.2 本地双协议网关原理（18188 端口零侵入适配）](#22-本地双协议网关原理18188-端口零侵入适配)
   - [2.3 Google 云盘分布式文件队列协议（7 大信箱目录设计）](#23-google-云盘分布式文件队列协议7-大信箱目录设计)
   - [2.4 单条视频从提交到成片落盘的全生命周期时序](#24-单条视频从提交到成片落盘的全生命周期时序)
3. [三、 八大关键工程机制详解（为什么稳、为什么快、为什么不封号）](#三-八大关键工程机制详解为什么稳为什么快为什么不封号)
   - [3.1 零隧道、零前端回调与原厂 G4 内核锁死](#31-零隧道零前端回调与原厂-g4-内核锁死)
   - [3.2 防半截文件损坏：原子写锁（`.tmp` ➔ `fsync` ➔ `rename` + `.done`）](#32-防半截文件损坏原子写锁tmp--fsync--rename--done)
   - [3.3 参考图与音频 SHA-1 指纹级去重缓存（`assets_cache`）](#33-参考图与音频-sha-1-指纹级去重缓存assets_cache)
   - [3.4 跨账号零风控共享 + 组内 1:1 交替接单 + 多盘弹性并发退让](#34-跨账号零风控共享--组内-11-交替接单--多盘弹性并发退让)
   - [3.5 容器 NVMe SSD 高速直拉与防 DriveFS 写缓存爆盘](#35-容器-nvme-ssd-高速直拉与防-drivefs-写缓存爆盘)
   - [3.6 G4 96GB 大显存四大无损提速与双槽预热（1跑+1预备）](#36-g4-96gb-大显存四大无损提速与双槽预热1跑1预备)
   - [3.7 影视级三轨去背景音乐节点（`H3CleanBGMKeepSFX`）](#37-影视级三轨去背景音乐节点h3cleanbgmkeepsfx)
   - [3.8 成片 12 秒阅后即焚与双保险自动断电省算力（`runtime.unassign()`）](#38-成片-12-秒阅后即焚与双保险自动断电省算力runtimeunassign)
4. [四、 详细部署与使用步骤流程（喂饭级实操手册）](#四-详细部署与使用步骤流程喂饭级实操手册)
   - [4.1 团队算力编组方案（以 5 个 Ultra 账号 × 10 人团队为例）](#41-团队算力编组方案以-5-个-ultra-账号--10-人团队为例)
   - [4.2 第一步：全员安装 Google Drive 官方桌面客户端（2 分钟）](#42-第一步全员安装-google-drive-官方桌面客户端2-分钟)
   - [4.3 第二步：「主号号主」一键初始化云盘目录与启动器](#43-第二步主号号主一键初始化云盘目录与启动器)
   - [4.4 第三步：「同组搭档」挂载共享快捷方式与一键接入](#44-第三步同组搭档挂载共享快捷方式与一键接入)
   - [4.5 第四步：日常 1 秒开机、批量跑片、审片重跑与远程关机](#45-第四步日常-1-秒开机批量跑片审片重跑与远程关机)
5. [五、 附录：ComfyUI 核心节点映射表与常见问题排查（FAQ）](#五-附录comfyui-核心节点映射表与常见问题排查faq)

---

## 一、 为什么采用这套架构？（演进背景与核心优势）

在将 **MiniMax H3（101 节点完整版音画同出工作流）** 部署到 Google Colab 云端显卡（特别是配备 **96GB GDDR7 显存的 NVIDIA RTX PRO 6000 Blackwell (G4)**）供多人团队高频跑片时，传统方案通常会踩中三大致命深坑：

| 传统方案痛点 | 触发原因 | 我们的解决方案（Google 云盘安全直通桥接架构 `gdrive://pool`） |
| :--- | :--- | :--- |
| **1. 账号被风控/封禁 Colab 权限** | 在 Colab 容器内运行 `cloudflared` / `ngrok` 内网穿透隧道暴露 Web 服务，或用 Selenium/Playwright 脚本模拟鼠标自动点击网页，触发 Google 反滥用与 WebDriver 指纹探针。 | **0 隧道 · 0 自动化注入**：彻底剥离外部穿透隧道与浏览器代点脚本，100% 走 Google 官方桌面云盘（Google Drive for Desktop）文件同步 + 人工按一下 `Ctrl+F9`（1 秒开机），**0% 封号风险**。 |
| **2. 多人共用账号异地登录锁号** | 多名团队成员在不同电脑、不同 IP 同时登录同一个 Google Ultra / Pro+ 账号跑 Colab。 | **主号独享登录 + 云盘文件夹共享**：每个付费主号固定由 1 名「号主」在固定 IP 登录并开机；同组搭档只登录自己的普通免费 Gmail，通过 Google Drive 官方「共享文件夹」提交任务与收片。 |
| **3. 跑片中途假死、爆盘或断连** | ① 42GB 模型写入 `/content/drive` 触发 DriveFS 双倍本地写缓存撑爆 110GB 容器盘；② 调用 `google.colab.output.eval_js` 反向通信导致浏览器标签页休眠即断连；③ 忘关机一夜烧光算力单元（CU）。 | **NVMe 本地直拉 + 零前端依赖 + 自动断电**：模型走 Colab 万兆内网 16 线程直拉容器高速 SSD（3 分钟就绪，不占云盘）；零前端 JS 调用（关掉网页照样后台跑）；闲置满 30 分钟自动调用 `runtime.unassign()` 释放显卡停扣算力。 |

---

## 二、 核心技术原理与系统架构全景

### 2.1 四层架构全景图

整个系统由 **本地工作台客户端层**、**双协议网关与云盘桥接引擎层**、**Google Drive 云端文件状态机层** 以及 **Colab GPU 容器推理层** 四部分组成：

```mermaid
flowchart TB
    subgraph Client["💻 本地电脑端（无需安装 Python，开箱即用）"]
        UI["🎬 视频工作台 Pro (Electron 主进程/渲染进程)<br/>剧本解析 · 分镜卡片监控 · 审片与重跑控制"]
        GW["⚡ 内置 18188 双协议网关 (colab_gateway_builtin.cjs)<br/>将 RunningHub OpenAPI 100% 翻译为 ComfyUI DAG 工作流"]
        Engine["🛡️ 云盘桥接引擎 (gdrive_bridge_engine.cjs)<br/>SHA-1 去重 · 原子写锁 · 多盘负载均衡 · 12s 成片回收"]
        GDriveLocal["📁 Google Drive Desktop 本地流式虚拟盘 (G:\My Drive\H3-1 ~ H3-5)"]
        
        UI <-->|"HTTP (127.0.0.1:18188)<br/>/task/openapi/*"| GW
        GW <-->|"gdrive://pool 协议调用"| Engine
        Engine <-->|"POSIX / Win32 原子文件读写"| GDriveLocal
    end

    subgraph CloudSync["☁️ Google 官方云端硬盘同步骨干网 (0 隧道 · 100% 合规)"]
        GDriveCloud["🗂️ Google Drive 云端共享目录 (H3-1 ~ H3-5)<br/>inbox/ · outbox/ · progress/ · cancel/ · commands/ · presence/ · assets_cache/"]
    end

    subgraph ColabVM["🚀 Google Colab GPU 容器 (G4: RTX PRO 6000 96GB / L4 / A100)"]
        DriveMount["📂 /content/drive/MyDrive/H3-X<br/>智能寻址引擎 _resolve_h3_bridge_dir()"]
        Daemon["🐍 Colab 云盘接单守护进程 (_launch_h3_gdrive_daemon)<br/>1:1 公平轮询 · 双槽预热 · 日志嗅探 · 不死鸟自愈 · 闲置断电"]
        Comfy["🎨 内部 ComfyUI 推理引擎 (127.0.0.1:8188)<br/>Qwen3-VL-32B + MiniMax-H3 + SelfLift 二阶段放大 + HDemucs 去BGM"]
        NVMe["⚡ 容器本地高速 NVMe SSD (/content/ComfyUI_H3)<br/>aria2c 16线程万兆直拉 42GB 模型 · 零云盘写缓存占用"]

        DriveMount <-->|"轮询任务 / 回写进度与 MP4"| Daemon
        Daemon <-->|"本地回环 HTTP :8188"| Comfy
        NVMe -->|"SAFETENSORS_FAST_GPU=1<br/>零拷贝秒级加载"| Comfy
    end

    GDriveLocal <==>|"Google 官方 DriveFS 实时双向同步"| GDriveCloud
    GDriveCloud <==>|"Colab 官方 drive.mount 原生挂载"| DriveMount
```

---

### 2.2 本地双协议网关原理（18188 端口零侵入适配）

《视频工作台 Pro》最初是为 RunningHub 云端 OpenAPI 设计的批量生产工具。为了让工作台**无需改动任何上层业务逻辑**就能无缝切换或混跑自建 Colab 算力，我们在软件内部内嵌了监听 `http://127.0.0.1:18188` 的双协议网关（`colab_gateway_builtin.cjs`，同时也提供 Python 独立版 `core/colab_rh_api_gateway.py`）：

1. **协议无感翻译**：
   - 当工作台请求 `/task/openapi/upload` 上传参考图或配音时，网关拦截 multipart 二进制流，提取出纯净的图片/音频文件。
   - 当工作台请求 `/task/openapi/create` 并传入 `nodeInfoList`（提示词 `#263`、时长 `#259`、步数 `#261`、参考图 `#51,#49...` 等参数）时，网关读取本地 `YZ金鱼-MiniMax_H3_终极篇-文武双全v2_API格式.json`（101 节点完整拓扑模板），将动态参数精准注入对应节点，自动剥离未使用的 `"None"` 空图片槽位和音频槽位，生成可直接供 ComfyUI 执行的 `comfyPrompt` JSON。
   - 当工作台轮询 `/task/openapi/status` 与 `/task/openapi/outputs` 时，网关自动读取云盘桥接目录回传的实时采样进度与 `.mp4` 成片路径，包装为标准 RunningHub 响应返回给界面。
2. **动态去 BGM 旁路逻辑**：
   - 普通短剧对白镜头：网关默认保持 `#254 (VAEDecodeAudio)` ➔ `#450 (H3CleanBGMKeepSFX)` ➔ `#364 (VHS_VideoCombine)` 链路，彻底剥离 AI 生成的配乐，100% 保留人声对白、呼吸声、打耳光/摔盘子等环境动作音效。
   - 唱歌/外部配音对口型镜头：一旦网关检测到 `#48 (LoadAudio)` 挂载了有效外部音频，自动将 `#364` 的音频输入直接连回 `#254` 并移除 `#450` 去 BGM 节点，确保歌曲伴奏 100% 原汁原味保留。

---

### 2.3 Google 云盘分布式文件队列协议（7 大信箱目录设计）

每一个云盘算力节点对应 Google 云盘中的一个文件夹（例如 `H3-1`、`H3-2` ... `H3-5`）。该文件夹本质上是一个**基于文件系统同步的分布式消息队列与状态中心**，其标准目录结构如下：

```text
H3-1/                                  # 云盘桥接根目录（支持共享给同组搭档）
├── YZ金鱼_H3_云盘安全启动器_H3-1.ipynb  # 预填好 H3-1 编号的专属 Colab 启动器
├── node_status.json                   # [Colab -> 本地] 节点实时心跳、GPU型号、CU消耗、运行中任务列表
├── node_config.json                   # [本地 -> Colab] 动态配置（最大并发槽位数 maxSlots、闲置断电分钟数）
├── assets_cache/                      # [本地 -> Colab] SHA-1 指纹级去重素材池（定妆图/场景图整剧只传1次）
│   └── sha1_a8f9c2...91b.png
├── inbox/                             # [本地 -> Colab] 待执行任务收件箱（按任务 ID 独立建子目录）
│   └── gd_1794491089425_Window_535c28/
│       ├── task.json                  # 包含完整 comfyPrompt、clientId、userLabel、requiredAssets 清单
│       └── task.done                  # 原子写完校验信标（记录 task.json 精确字节数与时间戳）
├── progress/                          # [Colab -> 本地] 单任务实时进度回传（就地更新，防 .tmp 阻塞同步）
│   └── gd_1794491089425_Window_535c28.json  # 状态(QUEUED/RUNNING/SUCCESS/FAILED)、百分比、阶段文字
├── outbox/                            # [Colab -> 本地] 渲染完成的 MP4 成片发件箱（按 clientId 隔离）
│   └── client_7f3a9b/
│       ├── gd_1794491089425_Window_535c28.mp4   # 渲染完成的高清视频
│       └── gd_1794491089425_Window_535c28.done  # 成片写完校验锁（记录 MP4 精确字节数与耗时）
├── cancel/                            # [本地 -> Colab] 单镜停止/立即全停信标
│   └── gd_1794491089425_Window_535c28.flag
├── commands/                          # [本地 -> Colab] 远程控制信标（如一键远程断电关机）
│   └── shutdown_1794492000.flag
└── presence/                          # [本地 <-> 本地] 团队成员在线心跳（用于计算单人多占 vs 多人公平收缩）
    └── client_7f3a9b.json
```

---

### 2.4 单条视频从提交到成片落盘的全生命周期时序

```mermaid
sequenceDiagram
    autonumber
    participant User as 🎬 视频工作台 Pro
    participant Bridge as 🛡️ 本地云盘桥接引擎<br/>(gdrive_bridge_engine)
    participant GDrive as ☁️ Google Drive<br/>(H3-X 共享目录)
    participant Colab as 🐍 Colab 守护进程<br/>(_launch_h3_gdrive_daemon)
    participant Comfy as 🎨 内部 ComfyUI<br/>(127.0.0.1:8188)

    User->>Bridge: 点击「开始生成」提交分镜 (含参考图 + H3提示词)
    Bridge->>Bridge: 计算参考图 SHA-1 指纹
    alt assets_cache 中不存在该图片
        Bridge->>GDrive: 原子写入 assets_cache/sha1_xxx.png (.tmp -> fsync -> rename)
    else 已存在同指纹图片
        Bridge-->>Bridge: 0 字节秒级复用已有缓存
    end
    Bridge->>GDrive: 原子写入 inbox/<taskId>/task.json 与 task.done (含文件大小校验值)
    Bridge-->>User: 返回 taskId，卡片显示「☁️ 云盘队列等待接单...」

    loop 每 2 秒轮询 inbox/
        Colab->>GDrive: 扫描 inbox/，校验 task.done 存在且字节大小 100% 匹配
        Colab->>GDrive: 校验 requiredAssets 在 assets_cache/ 中已同步完整
    end

    Colab->>Colab: 按 clientId 1:1 公平交替挑出任务 (最多预热 2 槽)
    Colab->>Comfy: 拷贝参考图至 ComfyUI/input/，按显存自适应优化工作流并 POST /prompt
    Colab->>GDrive: 就地写入 progress/<taskId>.json (status="RUNNING", pct=30%)

    loop 显卡推理采样期间 (Tail /content/comfyui.log)
        Comfy-->>Colab: 输出采样日志 (一阶段 Step X/Y -> 二阶段精修 -> HDemucs去BGM -> MP4封装)
        Colab->>GDrive: 节流更新 progress/<taskId>.json (30% -> 58% -> 89% -> 92% -> 95%)
        GDrive-->>Bridge: 桌面云盘实时同步进度 JSON
        Bridge-->>User: 分镜卡片丝滑更新进度条与阶段文字
    end

    Comfy-->>Colab: 渲染完成，生成 output/xxx.mp4
    Colab->>GDrive: 拷入 outbox/<clientId>/<taskId>.mp4 (fsync) 并写入 <taskId>.done
    Colab->>GDrive: 更新 progress/<taskId>.json (status="SUCCESS", pct=100%)，删除 inbox/<taskId>
    Colab->>Colab: 删除容器本地 output/ 临时视频释放 SSD

    GDrive-->>Bridge: 检测到 outbox/<clientId>/<taskId>.done 且 MP4 字节大小与 done 一致
    Bridge->>User: 通过 18188/view 流式拉取 MP4 落盘至本剧成片目录，卡片变绿「已完成」
    Bridge->>GDrive: 延迟 12 秒自动清理 outbox/ 下的 MP4、.done 与 progress/ 记录
```

---

## 三、 八大关键工程机制详解（为什么稳、为什么快、为什么不封号）

### 3.1 零隧道、零前端回调与原厂 G4 内核锁死
- **彻底告别 `await connected: disconnected` 报错**：
  经过多轮真机压测排查，Colab G4 机型（RTX PRO 6000 96GB）的 `.ipynb` 笔记本头部 `metadata.colab` 必须严格保持为：
  ```json
  "colab": {
    "provenance": [],
    "gpuType": "G4"
  }
  ```
  **严禁**添加 G4 机型不支持的 `"machine_shape": "hm"`（会导致与后台旧会话规格冲突拒绝连接），也**严禁**在代码中调用 `google.colab.output.eval_js` 反向呼叫浏览器前端 JS。
- **关掉网页也能跑**：现在的 v5 云盘安全启动器采用 100% 纯后端 Python 循环读写 `/content/drive`，即使浏览器标签页被最小化、休眠甚至不小心关掉，Colab 容器里的 ComfyUI 依然会继续稳定渲染并把成片存回云盘。

### 3.2 防半截文件损坏：原子写锁（`.tmp` ➔ `fsync` ➔ `rename` + `.done`）
- **问题根源**：Google Drive 桌面客户端在同步一个几百 KB 的 JSON 或 20MB 的 MP4 视频时，文件会先在对方电脑/容器里创建，再分块写入数据。如果对方刚看到文件名就立刻读取，会读到只有一半字节的损坏文件（导致 JSON 解析报错或产出 0 秒坏视频）。
- **双重防损锁**：
  1. **系统级原子重命名**：所有关键文件（`task.json`、素材图片、最终 `.mp4`）一律先写入带随机后缀的临时文件 `xxx.tmp_pid_rand`，调用操作系统底层 `fsync()` 强制刷入物理磁盘后，再通过原子操作 `rename / os.replace` 改名为正式文件。
  2. **`.done` 字节数契约校验**：正式文件写完后，再单独写入一个极小的 `.done` 信标文件，里面明确记录正式文件的精确字节数（`size`）。接收方必须同时看到正式文件和 `.done` 文件，且 **`os.path.getsize(正式文件) == done["size"]`（且 MP4 大于 4KB）** 时，才认定传输 100% 完整。

### 3.3 参考图与音频 SHA-1 指纹级去重缓存（`assets_cache`）
- 一部短剧通常有 20~40 个视频分段，但男女主角的定妆图、核心道具图、主场景空镜图在全剧中会被反复挂载数十次。
- 本地桥接引擎在上传任何图片或音频前，会先对二进制内容计算 **SHA-1 哈希值**，命名为 `sha1_<40位哈希>.png` 存入云盘节点的 `assets_cache/` 目录：
  - 若 `assets_cache/` 中已存在同名且字节数一致的文件，**直接跳过上传（0 字节网络开销）**，仅在 `task.json` 的 `requiredAssets` 列表中引用该文件名。
  - 实测一部 30 段的短剧，除前 2~3 段需要同步几张新图外，后面 20 多段提交任务仅需同步一个十几 KB 的 `task.json`，瞬间入列！

### 3.4 跨账号零风控共享 + 组内 1:1 交替接单 + 多盘弹性并发退让
1. **智能寻址共享快捷目录（`_resolve_h3_bridge_dir`）**：
   当搭档通过个人 Gmail 将号主分享的 `H3-1` 添加为云盘快捷方式时，Windows 本地路径可能位于 `G:\.shortcut-targets-by-id\<随机ID>\H3-1`。本地扫描器与 Colab 启动器均内置了多级智能寻址算法，按「是否有待办 `inbox` 任务 ➔ 是否有活跃 `presence` ➔ 是否有 `node_config.json`」自动打分锁定真实物理目录，并在界面上人性化显示为 `G:\[Google 云盘共享快捷目录] ▸ H3-1`。
2. **Colab 端 1:1 绝对公平交替接单（Round-Robin）**：
   Colab 守护进程记录上一次服务的客户端 ID（`last_served_client`）。当号主 A1（一次交了 20 条）和搭档 B1（刚交了 3 条）同时往 `H3-1/inbox` 塞任务时，Colab 每次挑任务会优先选择与上一条不同 `clientId` 的任务——严格实现 **「你 1 条、我 1 条」交替渲染**，绝不会出现先点的人把后点的人堵死半小时的情况。
3. **单人吃满 10 路 ↔ 多人在线动态公平收缩**：
   每个工作台每 10 秒向各云盘节点的 `presence/<clientId>.json` 写入在线心跳：
   - **平时各用各组**：每台 Colab 稳定跑 2 个槽位。
   - **赶剧单人吃满**：某位同事将 `H3-1` ~ `H3-5` 全部加入工作台，当检测到其他节点没有别的同事活跃跑片时，他一个人可同时吃满 5 台机器 × 2 槽 = **10 路并发**。
   - **平滑无损退让**：一旦其他组的同事上线点生成，系统自动收缩单人跨组占用的配额；已经在跑的镜头绝不强行掐断，跑完当前镜头释放槽位后自动让回给对应同事。

### 3.5 容器 NVMe SSD 高速直拉与防 DriveFS 写缓存爆盘
- **为什么默认不把 42GB 模型回写到 Google Drive？**
  Colab 容器自带约 110GB~200GB 的本地磁盘空间。如果在容器里下载 42GB 模型后再拷入 `/content/drive/MyDrive`，Google DriveFS 会在容器本地磁盘生成同等大小的写缓存块（`40GB 系统镜像 + 42GB 本地模型 + 42GB DriveFS 缓存 > 124GB`），直接触发 `No space left on device` 导致容器死机断连！
- **万兆内网 16 线程直拉本地 SSD**：
  Colab 虚拟机位于 Google 数据中心骨干网内，通过 `aria2c -x 16 -s 16 -k 1M` 从 HuggingFace 直接拉取 12 个核心模型到容器本地 `/content/ComfyUI_H3/models`（NVMe SSD），仅需 **3~4 分钟**，且剩余磁盘高达 **190GB+**，加载进显存仅需十余秒。若用户云盘中此前已有现成的 `H3_Models_Cache`，脚本也会根据磁盘安全水位智能创建零占盘软链接（`os.symlink`）。

### 3.6 G4 96GB 大显存四大无损提速与双槽预热（1跑+1预备）
当 Colab 守护进程检测到当前 GPU 显存 `>= 45GB`（如 G4 96GB 或 A100 80GB）时，`adapt_workflow_for_vram()` 会自动对工作流执行四项无损加速改造：
1. **自动旁路小显存切块节点 `#401` 与 `#403`**：跳过给 24GB 显卡防爆显存用的 `MiniMaxChunkFeedForward` 与 `MiniMaxLowVRAMAttention`，直接将 `#333 (MiniMaxH3SigmaShift)` 连入采样器，矩阵全量并行运算**提速 25%~35%，画质 100% 零损失**。
2. **自动剥离 `#329` 每步实时预览解码**：后台批量跑片无需在网页画布渲染每一步的模糊预览图，省去大量 CPU/GPU 同步开销。
3. **潜空间 3D 放大模型常驻显存（`upscaler_unload = False`）**：让 `#397 (SelfLiftH3Sampler)` 的二阶段放大模型常驻 96GB 显存，跑完一条不卸载，下一条省去重新读盘耗时。
4. **单机双槽流水线预热（`maxSlots = 2`）**：Colab 守护进程最多同时从云盘接取 **2 个任务**送入本地 ComfyUI（1 个在 GPU 满血采样，第 2 个已完成素材拷贝在本地预备槽排队）。第 1 个视频刚封装完 MP4 的同一毫秒，第 2 个视频立即无缝接管 GPU，**消除云盘跨网传输带来的显卡空转等待**。

### 3.7 影视级三轨去背景音乐节点（`H3CleanBGMKeepSFX`）
MiniMax H3 原生音频解码器（`#254 VAEDecodeAudio`）在生成激动、悲伤或冲突戏份时，往往会自作主张混入钢琴或弦乐背景音乐（BGM），导致后期剪辑无法无缝拼接。
为此，启动器内置并自动安装了自研节点 **`H3CleanBGMKeepSFX`（节点 `#450`）**，串接在 `#254` 与 `#364` 之间：
- **第一步（HDemucs 四轨分离）**：利用 `HDEMUCS_HIGH_MUSDB_PLUS` 将 44.1kHz 双声道音频分离为 `vocals`（人声）、`drums`（瞬态打击/动作音）、`bass`（低音伴奏）、`other`（旋律乐器+环境声）。
- **第二步（STFT 二维中值滤波谐波提取）**：对 `other` 与 `bass` 轨进行短时傅里叶变换（STFT），沿时间轴与频率轴分别做二维中值滤波，精准区分出 **「持续稳定的乐器音符谐波（纯 BGM）」** 与 **「宽频环境底噪（雨声/风声）+ 瞬态动作余响（打耳光/摔盘子/脚步声）」**。
- **第三步（反向相位相消 + `-0.5dBFS` 防爆音限幅）**：从原始波形中精准减去纯 BGM 谐波并补偿瞬态动作音效，实现 **100% 干净人声对白 + 100% 真实打耳光/摔东西音效 + 自然环境声 + 0 背景音乐**。

### 3.8 成片 12 秒阅后即焚与双保险自动断电省算力（`runtime.unassign()`）
- **云盘永不爆满（三重自洁）**：
  1. Colab 产出 `.mp4` 拷入云盘 `outbox/` 后，立即 `os.remove()` 删除容器本地临时视频；
  2. 本地《视频工作台 Pro》拉取 `.mp4` 落盘到电脑剧集目录并校验文件大于 10KB 后，**12 秒后自动删除云盘 `outbox/` 里的 `.mp4`、`.done` 和 `progress/` 文件**；
  3. 每次节点启动或运行期间，自动清理超过 12 小时的历史陈旧缓存文件。
- **双保险断电防漏扣费**：
  1. **闲置超时自动断电**：当 `inflight`（运行中）与 `ready_tasks`（待办）均为空，且连续闲置达到设定时间（默认 **30 分钟**，可在工作台随时改），Colab 自动写入 `OFFLINE` 状态并执行 `from google.colab import runtime; runtime.unassign()`，**立刻销毁虚拟机释放 GPU，停止扣除 CU 算力**。
  2. **工作台一键远程关机**：下班前无需打开浏览器找网页，直接在《视频工作台 Pro》的「🔗 Colab 连接」面板点击 **`🛑 远程关机` ➔ `⚠️ 确认断电?`**，本地立即在云盘写入 `commands/shutdown_xxx.flag`，Colab 3 秒内感应并安全断电下线。

---

## 四、 详细部署与使用步骤流程（喂饭级实操手册）

### 4.1 团队算力编组方案（以 5 个 Ultra 账号 × 10 人团队为例）

推荐采用 **「2 人固定 1 组（1 名号主 + 1 名搭档）+ 紧急时多盘共享借用」** 的标准编制：

| 编组 | 负责 Google 账号 | 云盘桥接文件夹 | 组内成员分工 | 默认单机并发 |
| :--- | :--- | :--- | :--- | :--- |
| **第 1 组** | Ultra 1 号 | `H3-1` | **号主 A1**（登主号负责开机） + **搭档 B1**（仅登个人 Gmail） | 2 槽（1跑 + 1预备） |
| **第 2 组** | Ultra 2 号 | `H3-2` | **号主 A2**（登主号负责开机） + **搭档 B2**（仅登个人 Gmail） | 2 槽（1跑 + 1预备） |
| **第 3 组** | Ultra 3 号 | `H3-3` | **号主 A3**（登主号负责开机） + **搭档 B3**（仅登个人 Gmail） | 2 槽（1跑 + 1预备） |
| **第 4 组** | Ultra 4 号 | `H3-4` | **号主 A4**（登主号负责开机） + **搭档 B4**（仅登个人 Gmail） | 2 槽（1跑 + 1预备） |
| **第 5 组** | Ultra 5 号 | `H3-5` | **号主 A5**（登主号负责开机） + **搭档 B5**（仅登个人 Gmail） | 2 槽（1跑 + 1预备） |

---

### 4.2 第一步：全员安装 Google Drive 官方桌面客户端（2 分钟）

所有使用云端算力的成员，电脑上只需安装 Google 官方云端硬盘客户端（**无需安装 Python、无需配置命令行**）：

1. 访问官方下载页：https://www.google.com/drive/download/ ，点击 **`Download Drive for desktop`** 下载并安装。
2. **关键设置（开启流式传输，不占 C 盘空间）**：
   - 点击电脑右下角任务栏的 **Google Drive 三角形图标** ➔ 右上角 **⚙️ 设置齿轮** ➔ **「偏好设置 (Preferences)」**。
   - 切换到左侧 **「Google 云端硬盘 (Google Drive)」** 选项卡，确认勾选 **「流式传输文件 (Stream files)」**（不要选镜像文件）。
   - 保存后，打开 Windows「此电脑」，会看到多出一个 **`G:\` 盘（Google Drive）**，里面有 `My Drive`（或 `我的云端硬盘`）。

---

### 4.3 第二步：「主号号主」一键初始化云盘目录与启动器

每位管主号的同事（A1~A5）只需在初次部署时执行一次以下操作（以第 1 组 `H3-1` 为例）：

1. **固定环境登录主号**：
   - 在固定 Chrome 浏览器分身与固定代理节点 IP 下登录 **Ultra 1 号**；在右下角 **Google Drive 桌面版** 中同样登录该 **Ultra 1 号**。
2. **在《视频工作台 Pro》一键生成桥接目录与启动器**：
   - 打开《视频工作台 Pro》，点击顶部或右侧工具栏的 **「🚀 Colab 一键部署」**。
   - 软件会自动识别本机挂载的 `G:\My Drive`（或 `G:\我的云端硬盘`）。
   - 节点编号下拉框选择 **`H3-1`**，点击绿色按钮 **「✨ 一键在云盘生成桥接文件夹 + 专属安全启动器 (.ipynb)」**。
   - 此时软件会自动在 `G:\My Drive\H3-1\` 下创建好 `inbox`、`outbox`、`assets_cache` 等全套 7 个子目录，并生成一份已经预填好 `H3-1` 编号的 **`YZ金鱼_H3_云盘安全启动器_H3-1.ipynb`**。
3. **将 `H3-1` 文件夹共享给同组搭档**：
   - 打开浏览器访问 https://drive.google.com （当前为 Ultra 1 号）。
   - 找到刚刚同步上去的 **`H3-1`** 文件夹 ➔ **右键点击 `H3-1` ➔「共享 (Share)」➔「共享」**。
   - 输入同组搭档（以及需要跨组借用算力的同事）的 **个人普通 Gmail 邮箱**，权限务必设为 **「编辑者 (Editor)」**，点击发送。
4. **首次在 Colab 打开启动器并保存一键开机链接**：
   - 在 Google Drive 网页端双击进入 `H3-1` 文件夹，双击打开 **`YZ金鱼_H3_云盘安全启动器_H3-1.ipynb`**。
   - 在 Colab 顶部菜单点击 **`代码执行程序 (Runtime)` ➔ `更改运行时类型 (Change runtime type)`**，硬件加速器选择 **GPU（G4 / L4 / A100）**，点击保存。
   - 直接按键盘 **`Ctrl + F9`**（或点左侧第一个播放按钮 `▶`），弹窗点「允许访问 Google 云端硬盘」。等待约 3~4 分钟即可看到 `🟢 Google 云盘安全直通引擎已上线接单！节点: H3-1`。
   - 复制浏览器地址栏当前的 `https://colab.research.google.com/...` 链接，回到《视频工作台 Pro》点击 **「🔗 Colab 连接」** ➔ 在 `H3-1` 卡片上点 **`🔗 绑链接`** 粘贴保存。

---

### 4.4 第三步：「同组搭档」挂载共享快捷方式与一键接入

同组搭档（B1~B5）**全程只登录自己的个人普通 Gmail**，严禁登录公司的 Ultra 主号：

1. **在网页端将共享文件夹添加为快捷方式（必做！）**：
   > ⚠️ **原理说明**：别人共享给你的文件夹默认在网页的「与我共享」里，不会自动出现在本地电脑的 `G:\My Drive` 中，必须点一次「添加快捷方式」才能被本地桌面云盘同步。
   - 用浏览器登录自己的个人 Gmail，打开 https://drive.google.com 。
   - 点击左侧菜单 **「与我共享 (Shared with me)」**，找到号主分享过来的 **`H3-1`** 文件夹。
   - **右键点击 `H3-1` ➔ 选择「整理 (Organize)」➔「添加快捷方式 (Add shortcut)」**。
   - 在弹窗中点击 **「所有位置」➔ 双击「我的云端硬盘 (My Drive)」➔ 点击「添加 (Add)」**。
   - 等待 5 秒钟，打开电脑的 `G:\My Drive`，即可看到 `H3-1` 文件夹已映射到本地！
2. **在《视频工作台 Pro》一键扫描连通**：
   - 打开《视频工作台 Pro》 ➔ 点击 **「🔗 Colab 连接」**。
   - 在「📁 已添加的 Google 云盘算力文件夹」顶栏点击 **「🔍 自动扫描云盘」**（或点 `➕ 添加文件夹` 手动选中 `G:\My Drive\H3-1`）。
   - 在顶部 **「👤 我的署名」** 填入自己的名字（如 `小美`），点击底部 **「🚀 一键启用 Google 云盘安全通道」** 即可开始跑片！

---

### 4.5 第四步：日常 1 秒开机、批量跑片、审片重跑与远程关机

```mermaid
flowchart LR
    A["🌅 早上到岗 / 准备跑片"] --> B["号主在工作台点『🌐 去网页开机』<br/>浏览器按一下 Ctrl+F9 (1秒完成)"]
    B --> C["🎬 号主与搭档在工作台加载剧本<br/>点『开始生成』批量提交"]
    C --> D["⚡ 云盘队列自动去重分发<br/>卡片实时显示 Step 进度与耗时"]
    D --> E["👀 视频自动落盘至完成目录<br/>工作台内审片 (过审标绿 / 重跑单段)"]
    E --> F["🌙 下班或跑完闲置<br/>点『🛑 远程关机』或满30分钟自动断电"]
```

1. **支持「先交任务、后开机」离线排队**：
   早上如果搭档先到公司而号主还没开机，搭档可以直接在工作台点「开始生成」。所有任务包会自动安全存入 `H3-1/inbox/` 队列并显示 `☁️ 云盘队列等待 Colab 开机...`。等号主按一下 `Ctrl + F9` 开机后，Colab 会自动把队列里的任务全部接走渲染，一条不丢。
2. **工作流与通道混跑调度**：
   在工作台顶部算力开关中，可同时点亮 **`Colab`** 与 **`RH网页 / RH·API`** 混合跑片，也可为单个镜头单独指定工作流（如前面文戏用 `干爽去BGM终极版` `10~12步 / 低分0.5 / Shift 12`，唱歌镜头自动旁路去 BGM 节点保留伴奏）。
3. **单镜秒级中断与防误重跑保护**：
   - 点击正在渲染镜头的 **「⏹ 停止」** 或顶部 **「⏹ 立即全停」**，本地立即在 `cancel/` 写入 `.flag` 信标，Colab 端 2 秒内向 ComfyUI 发送 `/interrupt` 强行中断当前采样并释放槽位。
   - 已经标为 `已完成` 的分镜受硬护栏保护，批量开跑时自动跳过，只有人工点选重跑时才重新生成并以 `1-1-1.mp4`、`1-1-2.mp4` 递增命名保留历史版本。

---

## 五、 附录：ComfyUI 核心节点映射表与常见问题排查（FAQ）

### 5.1 `YZ金鱼-MiniMax_H3_终极篇-文武双全v2` 核心节点 ID 映射表

供二次开发或自定义调试工作流 JSON 时参考：

| 节点 ID | 节点类型 (`class_type`) | 核心字段 (`inputs`) | 功能说明与推荐参数 |
| :--- | :--- | :--- | :--- |
| **`51,49,50,43,19,23,199,200,201`** | `LoadImage` | `image` | 9 个参考图输入槽（对应 `<Picture 1>` ~ `<Picture 9>`），未使用槽位由网关自动剥离 |
| **`48`** | `LoadAudio` | `audio` | 外部唱歌/配音参考音频（对应 `<Audio 1>`），挂载时自动驱动口型并旁路 `#450` 保留伴奏 |
| **`263`** | `Text` | `text` | H3 英文六段式视频提示词（支持 `[Shot N]` 切镜与 `<d>[Filipino] ...</d>` 台词） |
| **`259`** | `PrimitiveFloat` | `value` | 视频生成时长（秒，黄金区间 `6 ~ 12s`，硬上限 `15s`） |
| **`252`** | `ResolutionSelector` | `aspect_ratio`, `megapixels` | 画幅默认 `"9:16 (Portrait Widescreen)"`；总像素 `1.0`（768×1344 超清）或 `0.8` |
| **`261`** | `BasicScheduler` | `steps` | 总去噪采样步数：`干爽去BGM终极版` 推荐 `10 ~ 12` 步 |
| **`333`** | `MiniMaxH3SigmaShift` | `shift` | 采样偏移量：`干爽去BGM终极版` 推荐 `12`（普通 8 步工作流推荐 `5 ~ 7`） |
| **`397`** | `SelfLiftH3Sampler` | `transition_step`, `lowres_scale`, `seed` | 二阶段潜空间高清采样器：一阶段低分缩放推荐 `0.5 ~ 0.7`，G4 下 `upscaler_unload=False` |
| **`332`** | `BlockSparseAttention` | `selection.tau` | 块稀疏注意力加速阈值，默认 `1.3` |
| **`254`** | `VAEDecodeAudio` | `samples` | H3 原生音频潜空间解码器 |
| **`450`** | `H3CleanBGMKeepSFX` | `bgm_remove_strength`, `keep_sfx_and_slaps` | 影视三轨去背景音乐节点（默认剥离强度 `1.0`，100% 留人声对白、打耳光摔盘子与环境音） |
| **`364`** | `VHS_VideoCombine` | `frame_rate`, `crf` | 最终音画合成输出节点，帧率固定 `24`（防音画不同步），画质 `crf = 19` |

---

### 5.2 常见问题排查（FAQ）

#### Q1：为什么有时 Colab 网页里明明还在正常打印采样步数，本地工作台却曾经显示过「离线」？
- **原因与已实装根治方案**：跨账号共享云盘快捷目录（`.shortcut-targets-by-id`）在 Google Drive 桌面端同步偶尔会有 30~60 秒的批次合并延迟。我们在 `v5` 架构中已将本地 `gdrive_bridge_engine.cjs` 的心跳容忍窗口放宽至 **`180 秒`**，并将 Colab 端的 `node_status.json` 改为每 10 秒**就地轻量覆盖写**（不再每 2.5 秒制造 `.tmp` 临时文件阻塞云盘队列），彻底消除了假离线误报。

#### Q2：Colab 首次开机后报错 `No space left on device` 是什么原因？
- **原因与解决方案**：这是早期开启了「将 42GB 模型回写备份到云盘」触发了 DriveFS 本地双倍写缓存导致的。现在的 `v5` 启动器已默认将 **`启用_42GB模型云盘永久缓存 = False`**，100% 走容器本地高速 NVMe SSD，装完所有模型后容器依然有 **190GB+** 剩余空间，绝不爆盘。

#### Q3：搭档在工作台点「🔍 自动扫描云盘」扫不到 `H3-1` 怎么办？
- **排查两步法**：
  1. 检查搭档是否已在 Google Drive 网页端的「与我共享」里右键 `H3-1` 执行了 **「整理 ➔ 添加快捷方式 ➔ 我的云端硬盘」**；
  2. 打开电脑资源管理器看 `G:\My Drive\H3-1` 是否存在；若盘符不是默认位置，直接在工作台「🔗 Colab 连接」面板点击 **`➕ 添加文件夹`** 手动选中该目录即可。

#### Q4：如果 Colab 内部 ComfyUI 因为某个极端超长镜头显存波动退出了，需要人工去网页重启吗？
- **不需要！** Colab 守护进程内置了 **「不死鸟自愈机制」**：主循环每 2 秒检查一次 `comfy.poll()`，一旦发现内部 `8188` 端口的 ComfyUI 子进程异常退出，会在 2 秒内自动清理残留进程并重新拉起 ComfyUI，无需重新下载模型、无需人工干预，约 15 秒自动恢复接单。
