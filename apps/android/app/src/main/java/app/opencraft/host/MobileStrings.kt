package app.opencraft.host

import java.util.Locale

data class MobileStrings(
    val brand: String,
    val source: String,
    val bundled: String,
    val description: String,
    val consent: String,
    val url: String,
    val privacy: String,
    val apply: String,
    val cancel: String,
    val restore: String,
    val retry: String,
    val loading: String,
    val failed: String,
    val invalid: String,
    val saveFailed: String,
    val readFailed: String,
    val scanQR: String,
    val scanInstructions: String,
    val pasteLink: String,
    val cameraUnavailable: String,
    val invalidQR: String,
) {
    companion object {
        fun current(locale: Locale = Locale.getDefault()): MobileStrings {
            val lang = locale.language.lowercase(Locale.ROOT)
            return when {
                lang.startsWith("zh") -> zhCN
                lang.startsWith("ms") -> msMY
                lang.startsWith("th") -> thTH
                else -> enUS
            }
        }

        val enUS = MobileStrings(
            brand = "OpenCraft",
            source = "Workspace source",
            bundled = "Built-in workspace",
            description = "Use the built-in workspace or open your own OpenCraft website.",
            consent = "Load my self-hosted website",
            url = "HTTPS address",
            privacy = "Sign in on your server. This mode uses an isolated browsing session and does not receive the built-in workspace's credentials or native bridge. Switching workspaces closes the current view.",
            apply = "Open workspace",
            cancel = "Cancel",
            restore = "Use built-in workspace",
            retry = "Retry",
            loading = "Opening OpenCraft…",
            failed = "The workspace could not open. Retry or choose another source.",
            invalid = "Enter an HTTPS address without credentials, query parameters or a fragment.",
            saveFailed = "The selection could not be saved. Your current workspace has not changed.",
            readFailed = "The saved source could not be read. Retry or explicitly choose the built-in workspace.",
            scanQR = "Scan QR code",
            scanInstructions = "Point the camera at an OpenCraft server QR code, or paste a pairing link.",
            pasteLink = "Paste pairing link",
            cameraUnavailable = "Camera access is unavailable on this device. You can paste a server link below.",
            invalidQR = "No valid OpenCraft server address was found.",
        )

        val zhCN = MobileStrings(
            brand = "OpenCraft",
            source = "工作台来源",
            bundled = "内置工作台",
            description = "使用内置工作台，或打开你自己的 OpenCraft 网站。",
            consent = "加载我的自托管网站",
            url = "HTTPS 地址",
            privacy = "请在自己的服务器上登录。此模式使用独立的隔离浏览会话，不获取内置工作台的凭据或原生能力桥。切换工作台会关闭当前视图。",
            apply = "打开工作台",
            cancel = "取消",
            restore = "使用内置工作台",
            retry = "重试",
            loading = "正在打开 OpenCraft…",
            failed = "工作台无法打开。请重试或选择其他来源。",
            invalid = "请输入不带凭据、查询参数或片段的 HTTPS 地址。",
            saveFailed = "所选内容无法保存，当前工作台未更改。",
            readFailed = "无法读取已保存的来源。请重试，或明确选择内置工作台。",
            scanQR = "扫描二维码",
            scanInstructions = "将摄像头对准 OpenCraft 服务器二维码，或粘贴配对链接。",
            pasteLink = "粘贴配对链接",
            cameraUnavailable = "当前设备无法使用摄像头，可在下方直接粘贴服务器链接。",
            invalidQR = "未识别到有效的 OpenCraft 服务器地址。",
        )

        val msMY = MobileStrings(
            brand = "OpenCraft",
            source = "Sumber ruang kerja",
            bundled = "Ruang kerja terbina dalam",
            description = "Gunakan ruang kerja terbina dalam atau buka laman OpenCraft anda sendiri.",
            consent = "Muatkan laman hos sendiri saya",
            url = "Alamat HTTPS",
            privacy = "Log masuk pada pelayan anda. Mod ini menggunakan sesi terpencil tanpa kelayakan atau jambatan natif ruang kerja terbina dalam. Menukar ruang kerja menutup paparan semasa.",
            apply = "Buka ruang kerja",
            cancel = "Batal",
            restore = "Gunakan ruang kerja terbina dalam",
            retry = "Cuba lagi",
            loading = "Membuka OpenCraft…",
            failed = "Ruang kerja tidak dapat dibuka. Cuba lagi atau pilih sumber lain.",
            invalid = "Masukkan alamat HTTPS tanpa kelayakan, parameter pertanyaan atau fragmen.",
            saveFailed = "Pilihan tidak dapat disimpan. Ruang kerja semasa tidak berubah.",
            readFailed = "Sumber tersimpan tidak dapat dibaca. Cuba lagi atau pilih ruang kerja terbina dalam.",
            scanQR = "Imbas kod QR",
            scanInstructions = "Halakan kamera ke kod QR pelayan OpenCraft, atau tampal pautan gandingan.",
            pasteLink = "Tampal pautan gandingan",
            cameraUnavailable = "Akses kamera tidak tersedia pada peranti ini. Anda boleh menampal pautan pelayan di bawah.",
            invalidQR = "Tiada alamat pelayan OpenCraft yang sah ditemui.",
        )

        val thTH = MobileStrings(
            brand = "OpenCraft",
            source = "แหล่งพื้นที่ทำงาน",
            bundled = "พื้นที่ทำงานในตัว",
            description = "ใช้พื้นที่ทำงานในตัว หรือเปิดเว็บไซต์ OpenCraft ของคุณเอง",
            consent = "โหลดเว็บไซต์ที่โฮสต์เองของฉัน",
            url = "ที่อยู่ HTTPS",
            privacy = "ลงชื่อเข้าใช้บนเซิร์ฟเวอร์ของคุณ โหมดนี้ใช้เซสชันที่แยกออกจากกันและไม่ได้รับข้อมูลรับรองหรือบริดจ์เนทีฟของพื้นที่ทำงานในตัว การสลับพื้นที่ทำงานจะปิดมุมมองปัจจุบัน",
            apply = "เปิดพื้นที่ทำงาน",
            cancel = "ยกเลิก",
            restore = "ใช้พื้นที่ทำงานในตัว",
            retry = "ลองอีกครั้ง",
            loading = "กำลังเปิด OpenCraft…",
            failed = "ไม่สามารถเปิดพื้นที่ทำงานได้ ลองอีกครั้งหรือเลือกแหล่งอื่น",
            invalid = "ป้อนที่อยู่ HTTPS โดยไม่มีข้อมูลรับรอง พารามิเตอร์คิวรี หรือส่วนย่อย",
            saveFailed = "ไม่สามารถบันทึกตัวเลือกได้ พื้นที่ทำงานปัจจุบันของคุณไม่เปลี่ยนแปลง",
            readFailed = "ไม่สามารถอ่านแหล่งที่บันทึกไว้ได้ ลองอีกครั้งหรือเลือกพื้นที่ทำงานในตัวอย่างชัดเจน",
            scanQR = "สแกนคิวอาร์โค้ด",
            scanInstructions = "เล็งกล้องไปที่คิวอาร์โค้ดเซิร์ฟเวอร์ OpenCraft หรือวางลิงก์จับคู่",
            pasteLink = "วางลิงก์จับคู่",
            cameraUnavailable = "ไม่สามารถใช้กล้องบนอุปกรณ์นี้ได้ คุณสามารถวางลิงก์เซิร์ฟเวอร์ด้านล่าง",
            invalidQR = "ไม่พบที่อยู่เซิร์ฟเวอร์ OpenCraft ที่ถูกต้อง",
        )
    }
}
