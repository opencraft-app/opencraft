# Cloud Relay、Cloud Hub 与桌面端协同拓扑

状态：目标设计与产品架构契约，依据 2026-11-29 产品与架构对齐整理。本文明确 **Cloud Relay** 与 **Cloud Hub** 两个云端产品的职责边界、桌面端（`opencraft-daemon`）的正交接入模型，以及“统一目录 + 离线置灰、不搞双主同步”的数据所有权规则。文中标注为待实现的连接器与跨端投影切片不代表对应线上能力已全部交付。

[架构索引](../README.md) · [主体与 Hub 协作纲领](../identity/actor-collaboration.md) · [以 Human 为中心的工作台与 Portal](../workbench/human-workbench.md) · [执行所有权](../execution/execution-ownership.md) · [可选 Cloudflare 部署](cloudflare-deployment.md)

---

## 1. 核心裁决：两个独立的云端产品，一个统一的个人入口

OpenCraft 的云端能力按职责与物理约束拆分为两个独立产品，不得在架构、计费或代码命名中混同：

| 维度                    | 产品 1：Cloud Relay（云端中继）                                                                                        | 产品 2：Cloud Hub（云端中枢）                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **核心定位**            | **零业务存储的穿透管道（Reachability Pipe）**                                                                          | **7×24 常驻的身份、协作与云算力空间（Always-On Hub）**                                                                                                            |
| **谁是 Hub 权威**       | **用户的桌面端自身**（`opencraft-daemon`）                                                                             | **云端实例自身**（Node `headless-server` 或 Cloudflare `InstallationCore`）                                                                                       |
| **持有的状态与服务**    | 仅维护隧道连接、流预算与个人设备簿（Passkey 绑定关系与轻量目录投影）；**不存会话历史真源、不运行引擎、不持有模型密钥** | 持有独立身份域（`human://`、`session://`）、成员与权限、原生群聊 / IM 渠道、7×24 托管助理、定时任务、模型账号池（`AccountCore`）与云端沙盒容器（`WorkspaceHost`） |
| **个人电脑合盖/关机后** | 无法在桌面端发起新的模型执行（算力与真源均在本机）                                                                     | 云端群聊、全天候助理、定时任务与云端容器工作区**照常运行**；绑定本机执行的任务呈离线置灰态                                                                        |
| **商业计量维度**        | 穿透并发带宽、外部配对设备数、临时协作分享（Guest Share）配额                                                          | 云端容器运行时长（vCPU / GiB）、托管模型配额、7×24 助理实例数、团队席位（Seats）                                                                                  |

### 1.1 命名纪律与统一 Portal 体验

1. **代码与界面正名**：Cloud Relay 仅承担穿透与设备路由，禁止把纯 Relay 门户操作命名为 `hub`（存量 `hubClaimed` / `open-hub` 等内部命名逐步收敛为 `portal` / `relay-directory`），将 **Hub** 专用于具备独立身份、路由与协作权威的节点。
2. **后端双产品，前端单个人 Portal**：
   - 官方托管形态下，`my.opencraft.app` 作为统一的 **Human Portal**（见 [Human 工作台](../workbench/human-workbench.md)），避免个人用户记忆两套网址或重复配对同一台电脑。
   - **仅使用 Cloud Relay 时**：进入 Portal 直接呈现已绑定的个人电脑并通过 Relay 穿透直连。
   - **开通官方个人 / 团队 Cloud Hub 后**：同一 Portal 原地解锁全天候在线的云端工作空间、群聊与 24h 助理，已绑定的桌面端可直接作为该用户的个人算力节点参与调度。
   - **连接企业私有化部署的 Cloud Hub 时**：作为独立远端实例（如 `https://oc.company.com`）以隔离身份作用域挂载，不与官方个人身份自动合并。

---

## 2. 桌面端的正交拓扑模型

桌面端内置的 `opencraft-daemon` 同时拥有完整的本地 Server/Hub 数据层（`human-account`、本地 `Collaboration`、本地 `PersonalAssistant`）与本地执行 Host（`local` DSH、`local-codex`）。桌面端与云端的关系**不是互斥的全局模式单选，而是围绕同一个本地守护进程的四个正交能力面**（可按需同时开启）：

```mermaid
flowchart LR
    subgraph External["手机 / 外部浏览器"]
        Portal["Human Portal<br/>(my.opencraft.app)"]
    end

    subgraph RelayProduct["产品 1：Cloud Relay"]
        Relay["relay.opencraft.app<br/>(无状态穿透中继)"]
    end

    subgraph Desktop["OpenCraft 桌面端 (单一 opencraft-daemon 真源)"]
        LocalHub["本地 Hub 核心<br/>(本地身份 / 私有会话库 / 本地助理)"]
        LocalHost["本地执行 Host<br/>(DSH / Codex / 授权目录)"]
        DesktopShell["桌面 Workbench Shell"]
        LocalHub --- LocalHost
        DesktopShell --> LocalHub
    end

    subgraph HubProduct["产品 2：Cloud Hub (个人云 / 团队云)"]
        CloudCore["云端 Hub 核心<br/>(成员 / 群聊 / 24h 助理 / 定时调度)"]
        CloudWorkspace["云端容器工作区<br/>(WorkspaceHost)"]
        CloudCore --- CloudWorkspace
    end

    Portal <-->|"① 主权远控穿透"| Relay
    Relay <-->|"出站 Mux (桌面自身即 Hub)"| LocalHub

    DesktopShell <-->|"② 作为 Client 访问云端空间"| CloudCore
    LocalHost <-->|"③ 作为受限算力设备接入 (Scoped Machine)"| CloudCore
    LocalHub -.->|"④ 跨 Hub 受控委托 (按需演进)"| CloudCore
```

### 2.1 `opencraft-daemon` 单一守护与三类上行器

为保证本地 SQLite、执行引擎与工作区锁的唯一写入者，禁止另起平行后台守护进程。所有云端连接统一收敛在 `opencraft-daemon` 内组装：

1. **`RelaySovereignConnector`（已实现基础：`DaemonRelayEnrollmentService`）**
   - 出站连接 Cloud Relay，服务「桌面自身是唯一 Hub，外部终端穿透连回本机」。
2. **`CloudHubMachineConnector`（待实现核心切片，复用 `@opencraft/relay-protocol` 与 `opencraft/personal-machines`）**
   - 出站连接一个或多个已认证 Cloud Hub 的 `/__opencraft_machines` 反向多路复用通道，将本机受控暴露为当前登录 `Human Actor` 在该 Cloud Hub 下的个人执行设备（`personal:<machineId>`）。
3. **`HubPeerLink`（按需演进，复用 `@opencraft/hub-network` 出站节点模式）**
   - 出站连接支持 `opencraft-hub.v1` 的上级/对等 Hub（`accepting: false` 出站模式无需本机公网 IP 或 TLS 证书）。
   - **产品暴露克制原则**：多跳 Hub 签名邀请、转发策略与源发布仅面向服务端 `Headless` 运维管理员开放；**不在个人桌面端常规设置中让用户二选一“以设备加入还是以子 Hub 加入”**。若未来桌面端开放“允许云端群聊调用指定本地私有助理”，在产品层仅体现为具象授权开关，底层协议由系统自动装配。

---

## 3. 桌面接入 Cloud Hub 的安全与隔离围栏

将个人桌面电脑接入 Cloud Hub（尤其是多人共享的团队/企业 Cloud Hub）时，**绝不等于将该电脑的控制权移交给云端实例管理员**。`CloudHubMachineConnector` 必须在桌面本地强制实施 `ScopedMachineHostFacade` 四重围栏：

| 围栏维度                      | 强制规则                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. 单一自然人绑定**         | 设备注册严格绑定当前登录该 Cloud Hub 的具体 `(hubId, ownerActorId)`。团队管理员及其他成员在目录、RPC 与隧道转发层均不可见、不可调度他人的个人电脑。                                                                |
| **2. 工作目录物理隔离**       | 来自某 Cloud Hub 的无项目任务固定落在隔离根目录 `~/OpenCraft/hubs/<hubId>/`；有项目任务仅允许访问用户在桌面端为该 Cloud Hub **显式勾选授权的本地文件夹白名单**，拒绝任意路径穿越、软硬链接越界与系统隐私目录读取。 |
| **3. 本地权限封顶**           | 桌面端独立持有对该 Cloud Hub 的最高权限策略（例如封顶为 `Accept edits / On-request` 交互审批或受限沙盒）。云端请求携带的权限档位与本机封顶策略取交集，云端无法单方面下发无沙盒 `Full access`。                     |
| **4. 本地随时熔断与宿主联动** | 桌面托盘实时展示活跃的 Cloud Relay 与 Cloud Hub 算力接入状态，共用防休眠锁（`powerSaveBlocker`）与 `Cmd+Q` 退出保护；用户在桌面端关闭开关或云端撤销成员资格时，立即同步吊销本机执行租约并断开隧道。                |

---

## 4. 统一任务列表与离线置灰：零双主同步、零体感分裂

为彻底消除“云端任务与桌面任务割裂”的体验，同时避开分布式双主复制（Dual-Master Sync）导致的状态撕裂与权限泄漏，采用 **「目录投影聚合、正文唯一归属、离线置灰只读」** 模型：

### 4.1 单一物理真源（不搞正文双写）

遵循 [执行所有权 EXO-14](../execution/execution-ownership.md#不变量)：每个会话的持久身份 `(serverId, threadId)`、原生历史日志（Codex rollout / DSH log / Pi SQLite）与 Turn 执行权永远只有一个物理 Owner：

- 在 `☁️ 云端工作区` 执行的会话，真源由云端 `WorkspaceHost` 持有；
- 在 `💻 个人桌面` 执行的会话，真源由桌面 `opencraft-daemon` 持有。

### 4.2 侧边栏统一时间线与离线置灰体验

工作台侧边栏消费多来源聚合目录（复用 `DurableThreadCatalog` 与轻量目录索引投影），在同一列表按更新时间呈现并标注算力落点：

1. **桌面在线时**：
   - `☁️ 云端工作区` 任务与 `💻 我的电脑` 任务同列可点、秒开读写、正常发起新 Turn 或打开终端；
   - Composer 底部的 `Work in` 选择器并列提供 `☁️ 云端工作区（全天候在线）` 与 `💻 <桌面名称>`。
2. **桌面合盖 / 断网离线时**：
   - **列表保留、状态置灰**：跑在桌面端的任务**不从侧边栏消失**，保留原位置并呈现清晰的离线置灰标识（如 `💻 MacBook Pro · 离线`）；
   - **尾轮摘要离线可读（可选增强）**：桌面在线期间可向所属个人 Cloud Hub / Portal 提交有界的首屏与最近终态 Turn 只读摘要快照（与 [Cloudflare 休眠容器首屏快照](cloudflare-deployment.md) 同构）。电脑离线时用户点开置灰任务，仍可只读查阅最后结论与代码 diff；
   - **输入诚实阻断与分支续接**：离线桌面任务的输入框置灰并提示 _“电脑当前离线，唤醒联网后可继续执行”_；对于已缓存可读上下文的会话，可提供显式动作 _“在云端工作区创建分支继续”_（生成归属云端的新 Thread，不篡改原桌面会话历史）。
3. **桌面唤醒重连后**：
   - 隧道恢复后自动对账目录水位，置灰任务原地恢复可交互状态，无需刷新整个应用。

### 4.3 个人 Cloud Hub 与团队 Cloud Hub 的目录隐私边界

本机自建任务的目录索引是否向 Cloud Hub 投影，严格取决于目标空间属性：

| 目标空间类型                     | 目录可见与投影规则                                                                                                                                                                             | 隐私保证                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **个人 Cloud Hub / 个人 Portal** | **全量聚合**：桌面端在「本机」直接新建的任务与从云端指定本机执行的任务，统一向该自然人自己的个人空间同步轻量目录索引，离线一致置灰。                                                           | 同一自然人跨手机、网页、桌面拥有完全连续的个人任务视图，零分裂感。     |
| **团队 / 企业共享 Cloud Hub**    | **严格按空间作用域隔离**：仅展示在该团队 Cloud Hub 作用域下创建并指定 `Work in: 我的电脑` 的工作会话（支持离线置灰）；用户在桌面「本机」自建的私人会话目录**绝不上传或暴露**给团队 Cloud Hub。 | 员工借用个人电脑算力处理公司项目时，本机私人对话标题与私人目录零泄漏。 |

---

## 5. 核心不变量

| ID         | 不变量契约                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CHR-01** | Cloud Relay 不持久化会话正文、模型凭据或成员角色；关闭或迁移 Relay 不改变桌面本地会话与身份真源。                                                             |
| **CHR-02** | 桌面端只能运行唯一 `opencraft-daemon` 实例同时承接本地 UI、Cloud Relay 与 Cloud Hub 上行，不得启动多套守护进程竞争同一数据目录。                              |
| **CHR-03** | 个人桌面通过 `CloudHubMachineConnector` 接入多人 Cloud Hub 时，执行与目录可见权仅绑定该 `ownerActorId` 本人，实例管理员不自动获得他人个人设备的访问或执行权。 |
| **CHR-04** | 跨 Cloud Hub 调度本机执行必须经过本机 `ScopedMachineHostFacade` 的目录白名单与权限封顶复核；未授权路径与超限沙盒请求在引擎启动前拒绝。                        |
| **CHR-05** | 不同 Cloud Hub 在本机创建的无项目工作区按 `hubId` 物理隔离，不得混入本机默认私有工作区或跨 Hub 共享目录。                                                     |
| **CHR-06** | 个人桌面在本机自建的私有会话目录索引，不得发布到非个人独占的团队/企业 Cloud Hub。                                                                             |
| **CHR-07** | 桌面离线时，已获准可见的桌面会话行保留在目录中并标为离线不可执行，不得静默清空列表，也不得在未知连接状态下自动重放用户写入。                                  |
| **CHR-08** | 桌面端任意云上行链路（Cloud Relay 或 Cloud Hub 算力接入）处于活跃或有本地运行中任务时，统一纳入宿主防休眠策略与 `Cmd+Q` 退出保护。                            |

---

## 6. 分阶段演进路径

1. **阶段一：术语收敛与 Portal 入口对齐**
   - 清理远控设置与协议投影中混用 `hub` 指代 Cloud Relay 的文案与内部字段，确立 `Cloud Relay（远程直连中继）` 与 `Cloud Hub（全天候云端空间）` 的清晰分野。
2. **阶段二：桌面一键作为受限算力设备接入 Cloud Hub（核心闭环）**
   - 在 `opencraft-daemon` 实现 `CloudHubMachineConnector` 与 `ScopedMachineHostFacade`（目录白名单、按 `hubId` 隔离工作区、权限封顶、托盘状态与防休眠联动）；
   - 在桌面端已连接的服务器（Cloud Hub）设置卡片中提供「允许此云端空间使用本机算力」一键绑定开关，复用 `opencraft/personal-machines` 协议接入 `Work in` 选择器；
   - 在 Cloudflare 部署形态中补齐 `RelayHubDO` 对 `PersonalMachines` 反向多路复用隧道的承载。
3. **阶段三：个人空间全量目录投影与离线尾轮只读快照**
   - 打通个人 Cloud Hub / Portal 的桌面目录增量投影与有界尾轮只读摘要缓存，实现手机/网页在电脑合盖离线时“列表置灰可见、最后结论可读、唤醒无缝续跑”。
4. **阶段四：受控的本地助理跨空间协同（按需推进）**
   - 在不向个人桌面用户暴露复杂多跳网络配置的前提下，基于既有 Actor 协作协议支持将指定的本地私有 Assistant 受控授权给所属 Cloud Hub 接收异步任务委托。
