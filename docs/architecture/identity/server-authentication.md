# 服务器登录与自然人身份

标准 Headless 分发自带官方账号插件 `opencraft.account` 和通用 OIDC 登录。企业身份 是可选企业身份来源；三者使用核心的稳定 human Actor。用户名、邮箱、显示名相同不会自动合并账号。实例登录与 Workbench 内的下游产品等产品账号分别管理。

入口为 `/__opencraft_auth/`，提供登录、退出、绑定本地账号或 OIDC、解绑。已有身份必须从当前账号中主动绑定；如果目标身份已经属于另一 Actor，会拒绝操作，不能借绑定迁移资源。增加绑定和解绑要求最近十分钟内的登录证明；OIDC 绑定同时要求身份平台重新认证。最后一种登录身份不能解绑。

登录证明记录 Actor generation 和当时的精确绑定代次。解除绑定只退休该绑定的登录证明，使用其他绑定的会话可以继续。即使后来重新绑定同一 provider 和 subject，旧 cookie、缓存请求及在途绑定操作也不能使用新绑定。浏览器会话保存绑定代次，解绑在同一事务中追加 Actor 审计事件。升级前的 cookie 归属原始绑定代次，仍须匹配 Actor 及其原 generation，且只能在该绑定尚无新式解绑事件时使用。

## Browser reconnect after admission expires

The headless Web Workbench checks the existing, selected-server-scoped
`GET /__opencraft_access/admission` before public and SSH AppHost connections.
The read is bounded to five seconds and coalesced only while in flight. It does
not extend sessions or cache an authorization grant. A 401 becomes
`APP_HOST_AUTH_REQUIRED`; a 403 becomes `APP_HOST_ACCESS_DENIED`. Both retain
the existing lifecycle owner's manual-recovery disposition, so foreground hints
cannot keep opening sockets. Network/5xx failures remain automatically retryable;
404 retains compatibility with older servers. Transparent resume retains its
existing bounded budget before full reconnect reaches this check.

The existing conversation recovery surface explains the failure. On confirmed 401 the browser shell
waits for queued local document writes, then reloads its current URL once so the
gateway can run authentication. A per-tab, selected-server sessionStorage fence
survives reload and resets only on confirmed 204 admission. No redirect URL is
accepted from the response and no user write is replayed. Repeated 401, unavailable
tab storage or failed flushing leaves the existing explicit sign-in/retry actions. Permission denial instead asks for administrator access. Session TTLs and
identity scopes are unchanged. Browser popup restrictions and real enterprise
SSO remain platform/external-provider boundaries, not a successful fake login.

`tests/protocol/websocket-app-host-admission.test.ts` covers real Relay cookie
issuance/expiry, the real HTTP/WS gate and relay-connect tunnel, then the actual
browser transport and Workbench owner. The native engine and enterprise provider
are synthetic. Removing the admission hook reproduces ongoing `reconnecting`.
`smoke-auth-expiry.ts` exercises the full Workbench/Composer in a browser with
controlled HTTP and wire responses, including in-place draft/editor preservation.

## Trusted registration and SSH credential adapters

Compiled identity adapters may subscribe to `ActorStore.onHumanRegistered`.
This is a synchronous post-commit notification for a newly created, verified
Human only; later authentication, display-name changes and additional identity
bindings do not emit another registration. Adapters own any credential storage
and provisioning policy. Core does not scan or backfill historical identities.
Adapter failures have sanitized diagnostics and do not undo the independently
committed Human registration.

An optional Headless identity adapter's `sshAccess.publicKeys/authorize` port
resolves current public keys and trusted per-connection authority. The SSH
ingress still verifies the signature, rechecks authority and closes revoked
connections. Its native gateway passes the server-owned submission/Actor context
to AppHost rather than accepting identity fields from client frames. Scoped keys
use an in-process peer factory: only TCP peers opened by that SSH owner can
upgrade the scoped native gateway. An unrelated loopback connection cannot gain
the context by discovering its listener port. Scoped keys
cannot enter the legacy unscoped HTTP bridge. Static SSH configuration remains
available independently; no provider-specific credential policy is built into
core.

Core also ships its own resolver: [personal SSH keys](personal-ssh-keys.md).
Each Human registers public keys in Settings or through the HTTP API, operators
use the offline `ssh-keys` tool, and every change is audited. The ingress asks an
identity adapter's `sshAccess` first and personal keys second; it passes the
offered key blob as a second `publicKeys` argument so a key-indexed resolver need
not list every key.

## 自部署账号插件

### Headless composition contract

Headless owns admission, Actor authority, local/OIDC login and execution/resource
lifetime. Its public startup closure must not import enterprise verification or
infer human identity from an enterprise provider name or employee identifier.
A trusted server-side composition may supply verified identity providers, a
request presentation service, Thread metadata, a human-qualification predicate
and owned storage diagnostics/disposal. `loginAdmission: { provider, attribute }`
enables the optional core [login admission policy](login-admission.md), which
narrows which verified sign-ins of that provider are admitted; an identity
composition may instead supply its own `admissionPolicy`, never both. This is compiled operator-owned code,
not a browser extension or a module path accepted from private JSON.

The managed site preserves its existing enterprise CLI, verification, allowlist compatibility,
participant presentation and persisted preferences in `products/join/`, outside
the replaceable upstream tree. Managed and standalone packaging select that
entry explicitly; generic builds never search for it in parent directories.
Configured identity errors fail before execution starts. Startup rollback and
normal close retire consumers before identity providers and release every owned
store/lock even when a disposer fails. Implementation and delivery evidence are tracked separately; this boundary
does not imply that private plugin directories or all client dependencies moved.

`opencraft.account` 是随包编译的第一方服务端插件（`@opencraft/plugin-local-account/server`）。每个部署的数据目录独立保存账号和密码摘要，不依赖官方账号中心或联网账号服务；不同部署的同名账号不是同一身份，浏览器登录态也不能跨部署复用。

账号、初始化与邀请页面在 Workbench 启动前由该插件独立呈现，消费
`@opencraft/design-system/document.web` 的主题编译器、字体角色和表单控件，
不加载聊天运行时或账号数据快照。Settings 入口传递当前界面语言；直接访问
使用请求语言，由页面作用域的 IntlRuntime 格式化现有英文与中文文案。
成员与连接操作在原控件内反馈，错误在独立通知层呈现，不挤动表单或清除草稿。

插件拥有用户名规范、密码策略、密码哈希验证及改密/禁用的凭据版本证明。核心通过窄存储端口拥有凭据数据、浏览器登录态、自然人绑定和授权；凭据策略仍归插件。Server 启动将既有 `human-logins.sqlite` v1 数据及其余五类核心数据导入 `opencraft-server.sqlite`，原 SQL/hash 作为不可变来源历史保留。账号、密码摘要、local subject、绑定与权限不重新注册。

**密码哈希。** 新账号、改密和管理员重置一律写 Argon2id（OWASP 最低配置 m=19456 KiB、t=2、p=1，16 字节随机 salt，32 字节输出），以标准 PHC 字符串 `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`（无填充 base64）存入 `local_accounts.password_digest`，`salt` 列为空串；参数随记录保存，不新增迁移。此前写入的 scrypt 记录（非空 salt 文本＋64 位 hex 摘要，N=131072、r=8、p=1）仍按原路径验证，两种形状互不混淆；其他形状按无效记录处理（仍执行一次占位派生，永不匹配）。解析只接受 `argon2id`、`v=19`、规范 base64、salt/摘要 16–64 字节、m≤65536、t≤10、p≤4，防止构造记录造成超量分配。

密码正确且记录是 scrypt 或参数弱于当前值的 Argon2id 时，本次登录在线程池中用当前参数重新哈希，再经 `IdentityWrites.upgradeLocalPassword` 交给 Server owner Worker，在 owner 连接上按"账号仍启用、`version` 与原记录均未变"做 compare-and-set 写回（SQL 只在 Worker 入口装配的 `local-account-upgrade-owner` 中，不在网络主线程上执行），等待提交后再复读 `enabled`/`version` 并签发证明。写回不递增 `version`、不发权限变更通知，既有登录态不受影响；并发改密会递增版本，使这次登录失败且新密码不被覆盖；写回被拒或 owner 失败只保留旧记录，不改变登录结果。错误密码、禁用账号和更强参数的记录都不改写。桌面 Main 同样经 owner 升级：`createDesktopAccountHost` 以 `desktop-account-owner` Worker（`plugins/local-account/src/desktop-account-owner.worker.ts`，打包为 `desktop-account-owner-worker.mjs`）打开 `human-account` 目录的 Server 安装，该 Worker 持有写锁并在其连接上执行同一 `localAccountPasswordUpgrade` compare-and-set，Main 只经异步端口调用；作为 borrower 打开同一目录的 Daemon 不升级。没有 owner 写入端口的组合（Daemon borrower、`auth:account`、Workers 原型）不升级，旧记录继续可验证。浏览器登录态的 `human_logins` 写入仍由原登录签发步骤负责。未知用户名对当前参数的固定占位 PHC 记录执行一次 Argon2id，时间特征与真实账号一致。单进程最多 2 个并发派生（验证与登录升级共用同一名额）和登录尝试上限不变。

哈希经 `PasswordHasher` 端口（`@opencraft/plugin-local-account/password-hash`）由组合根选择：Node（Headless、桌面 Main、`auth:account`）用 `password-hash-node`，即原生 `node:crypto.argon2` 回调形式，在 libuv 线程池计算，不占网络主线程，同时保留 scrypt 旧记录验证；Cloudflare 组合用 `password-hash-portable`，即纯 JS `@noble/hashes` Argon2id（无 WebAssembly），不支持 scrypt 旧记录（Cloudflare 安装均为全新安装）。两侧读写同一 PHC 格式。

配置 `local: true` 由服务器启用随包插件；`false` 禁用本地登录并撤销原本地浏览器登录态，OIDC 登录与 Actor 权限独立。普通服务重启保留有效登录态。插件缺失或停用不能关闭成员准入，未完成的密码验证/创建在插件释放后不会写入或签发登录态。服务端激活的 disposer 只退休自身代次并撤销本地登录，不改变其他身份或权限。

本插件包含受信 Server 入口和客户端 Settings 入口（`Accounts and members`），不通过浏览器扩展安装器下载执行。服务器、桌面 Main/Daemon、受管 Web/Linux 包与 `human-account` 恢复命令使用同一套核心 Human、登录和成员权限。凭据插件不能自行授予实例权限；核心的账号管理器编排初始化和邀请。IOA 等企业身份提供方仍可独立装配。

### 新实例的 /setup

新实例可在上述认证 JSON 中加入 `"setupTokenFile": "/absolute/private-setup.json"`。这个文件由安装者创建，拥有者为服务运行用户、权限 `0600`、不可为符号链接，内容为 `{"token":"<32 random bytes encoded as base64url>"}`（43个字符）。例如在私有目录中执行以下命令，只写文件，不向日志输出凭证：

```sh
node --input-type=module -e 'import {writeFileSync} from "node:fs"; import {randomBytes} from "node:crypto"; writeFileSync("/srv/opencraft-private/setup.json",JSON.stringify({token:randomBytes(32).toString("base64url")}),{mode:0o600,flag:"wx"})'
```

配置 `setupTokenFile` 会同时启用实例成员准入。安装者打开 `/setup`，输入私有文件中的初始化凭证、用户名与密码，创建首个 Human 管理员。首个匿名访问者不能抢占管理员。完成后 `/setup` 跳转账号管理；删除初始化凭证配置或停用所有账号均不重新开放初始化。已有 Human、凭据或成员的部署保持关闭，不抢占既有安装。

初始化先持久化模式、用户名和固定凭据 subject，再创建凭据、Human 和成员授权；中断后以原用户名和密码继续，不创建第二个管理员，也不会领用碰巧同名的其他账号。相关记录在统一 `opencraft-server.sqlite`，旧 `account-onboarding.sqlite` 在启动时连同账号和权限导入；沿用受管迁移、备份和中断恢复契约。恢复使用下文操作人命令。

### 邀请和成员管理

`/__opencraft_account/` 提供当前身份、登录绑定入口、邀请接受及管理员成员管理。管理员近期登录后生成24小时内有效的一次性邀请；受邀者凭邀请创建本地账号，成为普通成员。数据库只保存邀请摘要。管理员可撤销/恢复成员访问、重置本地密码，不能撤销自己当前的管理员角色。成员管理不会自动授予其他 Human 的私有资源访问权；资源授权仍由既有核心执行。不实现公开注册或邮件找回。

### 桌面与远端连接

标准桌面首次运行由可信 Main 自动建立本机 Human，不要求注册密码。Main 在私有 loopback 会话中设置 HttpOnly 本机证明和核心登录 cookie；Daemon 校验 Main 传入的核心会话，拒绝 renderer 自报 Human ID。账号管理仍由插件提供；绑定本地密码后，该登录方式属于同一 Human。原始桌面 owner 保留既有客户端草稿命名空间；其他账号的缓存使用 authority + Human 分区。撤权或会话失效会退休原连接。客户端只持久化服务器账号能力的authority标记，不缓存已登录Actor或本机证明；离线首次启动不阻断Shell，但未经确认的身份使用独立空作用域，不展示上次Human的私有副本。联网后重新验证再恢复其缓存。

桌面欢迎页的“连接已有服务器”在当前 Workbench 添加远端连接。Main 使用每个 origin
独立的浏览器 partition，验证 `/appserver` 执行准入，需要登录时显示临时认证窗口。
目标服务器及其身份插件拥有身份与资源授权；桌面不要求某种登录方式、Actor 发现接口或
企业插件私有会话接口。本机 Human 不授予远端权限，也不按同名合并身份。
Main 将当前登录凭据快照绑定到随机的客户端作用域，该标识不声称是 Human 或持久身份。
本地 Renderer 仅保存 origin 与作用域标识，不接收密码或 Cookie；
`opencraft.desktop-server` provider 通过 Main 转发标准 AppServer 协议。
初始化握手通过后才保存 Host 并在当前窗口进入远端新草稿，原草稿保留。
取消或离开欢迎页会终止登录与预检；晚到的结果不能保存或导航。
认证窗口验证后关闭，不在其中继续加载远端 Workbench。应用重新启动或 Renderer 重建时，
从当前浏览器会话重新验证并创建新作用域，不恢复旧作用域的私有缓存或目录根。
短暂断线通过原有连接恢复策略重试，继续使用同一凭据快照，不跟随浏览器 Cookie 切换账号。
授权拒绝会退休原作用域及其投影；重新配置须重新验证。
403、HTML 和执行服务错误均不能作为准入。原生 owner 释放时清除凭据快照与连接。

旧桌面账号页的“连接其他服务器”仍打开独立会话窗口；启动参数 `--server-url=https://workbench.example.com` 则直接进入远端薄客户端，不启动本机 Daemon。每个 Server origin 使用独立浏览器 partition，远端页面没有本机 preload/IPC 权限。目标服务器验证自己的 Human 和成员；不会按名字自动合并本机与远端身份。地址须为 HTTPS origin，回环调试可用 HTTP。

远程多人 WebUI 使用标准 Headless 启动入口和上述 `/setup`，与桌面入口共用插件和核心契约。本次不增加桌面里启停公网 WebUI 的按钮；也不启动另一份进程冒充同一个执行 Host。执行进程、系统用户与容器隔离暂不实施。

## 本地账号初始化

登录能力通过 `--human-auth-config /absolute/private-auth.json` 显式配置。不配置时保留原有匿名本机工作区行为。`--access-control` 独立决定是否要求实例成员资格；配置了登录并不自动关闭匿名访问。

已有前置中继仍执行其显式配置的身份验证。实例的内建登录不自动替换中继认证来源；本指南的标准 Headless 入口可独立完成本地和 OIDC 登录。

### 同机浏览器诊断入口

受管 Web 和 Headless 可以显式共享 `OPENCRAFT_LOCAL_ACCESS_FILE`，恢复仅供本机
操作人使用的匿名工作区。文件必须由运行用户拥有、权限 `0600`、非符号链接，内容为
独立随机的 32 字节密钥（64 个小写十六进制字符）；保存在 Web 根目录之外，不输出到日志。
Headless 也接受 `--local-access-file /absolute/private-file`。默认不启用。

最外层 Web 根据实际 TCP 对端、目标接口地址、监听端口及 IP/localhost Host 核对同机
来源；同端口 SSH/HTTP 分流将原 HTTP socket 交给同进程的 HTTP Server，保留真实
对端、目标与公开端口，不通过重新连接回环端口或转发头恢复来源。SSH 仍代理到私有
鉴权后端。远端访问本机 IP、伪造 Host/forwarded 头或跨站 Origin 都不能取得本机访问证明。
合法请求绕过外部中继登录，由 Web 在私有回环链路内加入短时 HMAC 证明，绑定原始
方法、路径及浏览器 origin；Headless 同时验证证明和回环来源。静态文件准入探针及
WebSocket 使用同一证明。浏览器不接触密钥或证明。

这只恢复当前实例的匿名工作区，不创建员工身份或 human Actor，不授予成员管理、
Hub 管理或 Session 的资源授权。外部访问保持原中继及实例准入策略。启用或撤回需
同时更新两个受管服务；替换私有文件并重启这两个入口后，旧证明失效，业务数据不变。

服务器数据目录要求同一运行用户持有、权限 `0700`；认证配置及临时密码 JSON 文件要求同一用户持有、普通文件、权限 `0600`，不允许符号链接。不要将它们提交到仓库或放入 Web 根目录。通过私有文件提供密码，避免放进命令参数和历史。

本地配置示例（HTTPS 由部署入口提供；HTTP 仅允许回环地址）：

```json
{
  "origin": "https://workbench.example.com",
  "local": true,
  "oidc": []
}
```

`origin` 必须是浏览器实际访问的固定 origin。反向代理保留该 Host；服务不从客户端的 forwarded headers 推导可信 origin。本地调试可用 `http://127.0.0.1:10000`。

用私有编辑器创建临时密码文件，格式为 `{"password":"REPLACE_WITH_A_PRIVATE_LONG_PASSWORD"}`，实际密码至少十二个字符，最多 1024 UTF-8 字节。然后由本机操作人执行：

```sh
# 源码 checkout：npm run auth:account -- <以下参数>
# 受管 Web 包：node runtime/human-account.mjs <以下参数>
# Linux tar 包：bin/node runtime/human-account.mjs <以下参数>
node runtime/human-account.mjs /srv/opencraft-data create admin /srv/opencraft-private/password.json
node runtime/human-account.mjs /srv/opencraft-data grant admin admin
```

`create` 只创建本地凭据，不授予实例权限。`grant USER admin|member` 显式将权限授予该账号对应的 Actor；这也是已初始化实例的本机恢复入口。没有安装者证明的访客不能初始化管理员。初始化完成后移除临时密码文件。已有自然人希望添加本地登录时，应在登录页选择“设置新的本地账号”，以保留原 Actor；不要另建账号并先独立登录。

启动 Headless：

```sh
bin/opencraft-server --data-dir /srv/opencraft-data --host 0.0.0.0 --port 10000 \
  --human-auth-config /srv/opencraft-private/auth.json --access-control
```

受管部署在既有 Headless 私有配置的 `argv` 中加入相同参数。继续使用固定聚合版本及受管升级流程，不另起一个进程占用原数据目录。

账号维护命令：

```sh
node runtime/human-account.mjs /srv/opencraft-data password admin /srv/opencraft-private/new-password.json
node runtime/human-account.mjs /srv/opencraft-data disable admin
node runtime/human-account.mjs /srv/opencraft-data enable admin
node runtime/human-account.mjs /srv/opencraft-data revoke admin
```

修改密码、禁用及重新启用账号均使该本地账号的旧浏览器登录态失效。其他已绑定方式可以继续证明同一个人。`revoke` 撤销 Actor 的实例成员资格，所有登录方式都失去该实例权限。禁用整个 Actor 则沿用主体管理接口。恢复操作由本机操作人执行，本轮没有邮件找回、公开注册或跨 Actor 合并流程。

## 配置 OIDC

在身份平台注册 Web 客户端，配置精确回调地址：

```text
https://workbench.example.com/__opencraft_auth/oidc/callback/company
```

在上述私有配置中追加：

```json
{
  "origin": "https://workbench.example.com",
  "local": true,
  "oidc": [{
    "id": "company",
    "label": "企业账号",
    "issuer": "https://identity.example.com",
    "clientId": "opencraft-web",
    "clientSecret": "REPLACE_LOCALLY",
    "tokenEndpointAuthMethod": "client_secret_basic"
  }]
}
```

支持 discovery、Authorization Code、PKCE S256、state、nonce、JWKS 签名验证及 issuer/audience/有效期检查。支持 `client_secret_basic`、`client_secret_post` 和 `none`；无 secret 时默认 `none`，有 secret 时默认 `client_secret_post`。修改配置后通过部署流程重启认证 owner 生效。某个身份平台不可用不会阻止本地密码登录。

OIDC 身份键为完整 `[issuer, sub]` 元组的 SHA-256，避免不透明 sub 或 URL 的字符限制，不截断标识，不依赖 provider 显示名称、邮件或配置中的按钮 ID。绑定须先登录原账号，再选择“绑定企业账号”；独立登录一个此前未绑定的身份会注册独立 Actor。

## 登录态、权限与撤销

浏览器使用 host-only、HttpOnly、SameSite=Lax 的不透明 cookie；HTTPS 配置加 Secure。数据库只保存 token 摘要，登录最长八小时，OIDC 登录还受 ID Token 到期约束。每个 Actor 最多保留最近三十二个浏览器登录态。退出撤销当前 OpenCraft 登录态；企业 SSO 平台的会话由该平台管理。

OIDC 事务保存在认证 owner 内存中，十分钟过期、绑定发起浏览器且只能消费一次；取消、退出、原账号变化或服务重启均不能通过迟到回调建立绑定。写接口要求精确同源 JSON，密码验证有全局并发上限，并在任何派生前按全局、来源地址与登录名计数尝试（`@opencraft/identity-core/login-attempts`；Node 进程内、Cloudflare 存于登录 DO），密码使用 Argon2id（m=19456 KiB、t=2、p=1、独立随机 salt，见上文“密码哈希”），旧 scrypt 记录在下次成功登录时升级。实际部署仍需可信 TLS 入口。Cloudflare InstallationCore 上同一哈希与登录态格式的本地验证结果见 [登录入口原型结果](../platform/gateway-split.md#34-登录入口原型结果)。

**HTTP 处理端口。** 登录（`HumanAuth.handle`／`issueSession`）、账号与初始化（`LocalAccountApplication.handle`）、成员管理（`InstanceAccess.handle`）与 Actor 管理（`ActorAccess.handle`）只依赖运行时中立的 HTTP 交换端口（中立平台包 `@opencraft/http-exchange`，经 `@opencraft/identity-core/http-exchange` 把请求视图固定为 `IdentityRequest`；见[网关拆分 §4.2](../platform/gateway-split.md#42-需要成为端口的部分)）：处理器读取 `HttpExchangeRequest`（`method`、`path`、小写单值 `headers`、原始头列表 `rawHeaders`、传输层给出的 `clientAddress`、按字节流式计数并在超限即停的 `readBody(limit)`、客户端断开时触发的 `signal`，以及交给身份提供方认证的 `identity` 视图），返回 `{status, headers: [name, value][], body}`；可有多条 `set-cookie`，`issueSession` 返回登录 Cookie 而不写应答，未拥有路由时返回 `null`。`identity` 是传输层的同一请求对象（Node 即 `IncomingMessage`），因此一次性中继断言、准入与 Actor 的每请求缓存仍与网关其余部分共用同一键。适配器各一份：`@opencraft/http-exchange/node`（Headless 网关与桌面 Main 的本机账号监听使用；按列表顺序 `setHeader` 后 `writeHead`／`end`，超限请求流在应答写出后释放）和 `@opencraft/http-exchange/fetch`（`Request`／`Response`；`host` 取路由 URL，客户端地址由组合根从可信边缘提供，例如 Cloudflare 的 `CF-Connecting-IP`）。处理器抛出 `HttpExchangeAborted` 表示已提交的应答无法完成：Node 断开连接，Fetch 让请求失败。两个适配器共用 `tests/server/http-exchange-conformance.test.ts`。同源 JSON、拒绝 `Authorization`、字段白名单、16 KiB 正文上限、尝试次数上限与 Cookie 属性（HTTPS 加 `Secure`）都在处理器内，换适配器不改变；迁移前后 Headless 网关对 77 个请求的原始应答字节（归一化日期、随机 token 与 nonce 后）完全一致。身份产品的 `WorkbenchRequestIdentity.handle` 仍是 `node:http` 形状的下游装配端口，未迁移。

身份绑定、凭据与浏览器会话、Actor 成员资格在 `opencraft-server.sqlite` 的独立领域表中，由同一 Server storage owner 管理连接和迁移；旧六库只作为已记录的迁入来源。旧身份级授权在可信身份首次使用时导入 Actor，旧授权不覆盖已有 Actor 撤权。兼容 `access-admin` 和成员 HTTP API 可按旧稳定身份更新对应 Actor；新 API 也接受 `{actorId, role, enabled}`。资源权限、Session Actor 凭据及业务资源 owner 保持各自权威。

登录退出、账号禁用、Actor 解绑/禁用和成员撤权在持续连接上重新校验并退役 WebSocket。Session Actor bearer 不能调用登录或绑定接口，也不能借此进入旧的无资源范围执行 API。

服务端身份来源通过受信的 `WorkbenchRequestIdentity` 装配端口提供请求准入、
连接 sender/期限和自有 HTTP 路由；通用网关不解释 企业身份 字段或时钟容差。
核心的成员、Actor 和资源授权仍独立生效。可选的[登录准入策略](login-admission.md)按
`{provider, attribute}` 比对已验证登录属性（允许列表、通配模式、属性相等条件，以及在
QuickJS 沙盒中运行、仅管理员可写的 `admit(input)` 函数），写入为 CAS 并审计；无法
判定时拒绝。静态网页导航探针使用
`GET /__opencraft_access/admission`：通过当前准入返回 204，否则返回相应拒绝，
未配置准入的匿名部署保持可用。WS 连接在成员证明或身份上下文任一较早期限
到达时关闭，证明缺失/过期或验证异常不建立连接。旧 企业身份 探针别名只由配置的
企业身份 插件兼容；没有该插件的私有 API 返回 404，不返回网页 HTML。

SQLite 升级遵循[生命周期契约](../server/sqlite-lifecycle.md)。成员库追加 v2，保留 v1 checksum 与业务数据；旧程序不识别 v2 时会拒绝打开，不能靠覆盖数据库回退。优先向前修复；确需恢复迁移前备份时，先按受管流程停止写入并核对恢复范围，避免丢失新数据。

## 主体协作入口

自然人和 Session 可通过[主体协作接口](actor-collaboration-api.md)共用持久消息与显式 queue / steer 请求。登录成功或创建 Session 不授予这些动作；需要目标 Actor 的具体 grant，运行绑定由 registry 管理者设置。此接口未放开 Session bearer 对旧共享入口的访问，也不改变各产品账号或既有匿名策略。

管理命令与服务启动共享安装 fence。运行 `human-account` 或 `access-admin` 前先停止同数据目录的 Headless Server；命令自动完成存量导入并操作统一核心库。原 `access-admin /absolute/memberships.sqlite ...` 参数保留为同目录兼容入口，不再写旧成员库。


## Owner-published permission projections

Repositories borrowing the fenced Server storage owner load a complete in-memory
projection of Actor state, bindings, membership, credential validity metadata
(excluding token digests), and grants. Delivery checks, including missing rows,
read this projection without SQLite calls, version probes or read-through misses.
Generation, expiration and provider-policy decisions remain live. Verified-login
bootstrap and compatibility membership import run at request admission, not in
repeated role checks.

The synchronous permission writer marks all projections of its owner unavailable,
commits or rolls back, stages fresh projections on the control path, then publishes
them before returning. Failed refreshes reject reads; they never serve an older
authorization view or fall back to SQL. Each projection admits at most 100,000
entries and 32 MiB of serialized key/row data; overflow fails closed. Close releases
rows and detaches the owner view. Asynchronous continuations read the current
published projection rather than a retained authorization decision.

This optimization relies on the existing exclusive Server writer: all live
permission mutations use its store APIs. Offline management still stops the
Server before opening its owner. Legacy string-path repositories with independent
writers retain live SQLite reads; they cannot safely adopt this projection without
one write owner or a synchronous invalidation channel. No timer, TTL or filesystem
watch is used as an authorization freshness guarantee.

### Anonymous Agent handoff

When no identity adapter, human login, instance membership or Hub enrollment is
configured, Headless permits Agent handoff under an internal deployment operator.
The browser remains anonymous: this authority is used only for the handoff
reference and source-metadata RPCs and execution delegation, and does not establish
a login or grant membership administration. Its resource checks use the existing anonymous Thread
ACL, so private conversations remain unavailable. Initializing collaboration
spaces withdraws this authority. Each server start fences previous operator
execution delegations; starting with identity configured disables the operator.
Authenticated deployments, including requests without a login and explicit local
access bypasses, never inherit this authority. Execution CLI credentials retain
their Thread, input and execution scope and require the native Turn binding.
