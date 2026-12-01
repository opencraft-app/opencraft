# OpenCraft Android (Jetpack Compose + Valdi + WebView)

`apps/android` 是 OpenCraft Android 原生容器，采用纯 Kotlin + Jetpack Compose + `OpenCraftValdi_android.aar`（QuickJS C++ 引擎）+ 系统 `WebView` 承载随包预制的 `@opencraft/packaged-workbench` 工作台，零 Expo / React Native / Hermes / Metro 依赖。

## 手机端路线

- **自测安装 APK（`dev.opencraft.workbench`）**：运行 `npm run build:android:apk`（底层执行 `apps/android/scripts/build-apk.sh`），输出 `apps/android/release/OpenCraft-android-internal.apk`。使用开发签名与独立包名，可与正式包并存且互不共享私有数据。
- **正式发布 APK（`app.opencraft`）**：在 `main` 分支经 `Android release APK` 工作流（或本地提供生产 PKCS12 证书后运行 `npm run build:android:release`）构建，输出 `apps/android/release/OpenCraft-app.opencraft-android-release.apk` 及其备案摘要文件。直装渠道开启 `REQUEST_INSTALL_PACKAGES` 与 `FileProvider` 应用内 SHA-256 校验覆盖升级。

## Android Release APK

正式包与备案信息全部从最终签名的 APK 核对生成：

```bash
OPENCRAFT_ANDROID_RELEASE_KEYSTORE=/secure/path/opencraft-release.p12 \
OPENCRAFT_ANDROID_RELEASE_PASSWORD_FILE=/secure/path/password.txt \
OPENCRAFT_ANDROID_RELEASE_KEY_ALIAS=opencraft-release \
OPENCRAFT_ANDROID_VERSION_CODE="$(node scripts/release/android-version-code.mjs v0.3.0)" \
npm run build:android:release
```

产物位于 `apps/android/release/`：
- `OpenCraft-app.opencraft-android-release.apk`（正式安装包）
- `OpenCraft-app.opencraft-android-release.apk.sha256`（SHA-256 摘要）
- `OpenCraft-app.opencraft-filing.txt`（包名、签名证书 MD5、APK MD5 与 Base64 DER SPKI 公钥）

局域网临时下载只开放单个 APK 路径，不暴露备案文本或源码目录：

```bash
python3 apps/android/scripts/serve-android-release-apk.py \
  --apk apps/android/release/OpenCraft-app.opencraft-android-release.apk
```
