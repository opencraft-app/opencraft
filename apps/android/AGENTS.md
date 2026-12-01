# Android 原生容器细则

`apps/android` 只承载两类能力：

1. **随包内置模式（`Bundled`）**：从 APK `assets/WebBundle/` 零拷贝读取 `.ocasset` 模块清单，向受信任源 `https://opencraft.invalid` 注入冻结的 `window.opencraftMobile`、`window.opencraftMobileHost` 与 `window.__opencraftNativeReadResource`，并通过 `OpenCraftValdi_android.aar` 渲染原生 Valdi 弹窗、工作台来源抽屉与 120Hz 模型选择面板。
2. **自托管多人 Hub 模式（`SelfHosted`）**：在隔离浏览上下文打开用户显式保存的 HTTPS OpenCraft 地址，绝不注入内置特权桥或读取 `.ocasset`；仅允许同源及显式声明的 OAuth 登录源在视图内导航。

## 关键约束

- `OpenCraftValdi_android.aar` 是强制编译输入（`npm run build:valdi:android`），严禁静默降级或绕过。
- 应用内 APK 升级（`AndroidApkUpdater.kt`）必须在流式下载时完成精确字节数与 SHA-256 校验，安装前再次复核缓存文件摘要，且只在 `DIRECT_RELEASE_APK` 构建中启用 `REQUEST_INSTALL_PACKAGES`。
- `MainActivity` 保留 `configChanges` 连续性配置，确保折叠屏展开／收起、分屏缩放与外接键盘切换不销毁 WebView 会话与草稿。
