import Foundation

public struct MobileStrings: Sendable {
    public let brand: String
    public let source: String
    public let bundled: String
    public let selfHosted: String
    public let clearInput: String
    public let description: String
    public let consent: String
    public let url: String
    public let privacy: String
    public let apply: String
    public let cancel: String
    public let restore: String
    public let retry: String
    public let loading: String
    public let failed: String
    public let invalid: String
    public let saveFailed: String
    public let readFailed: String
    public let scanQR: String
    public let scanInstructions: String
    public let pasteLink: String
    public let cameraUnavailable: String
    public let invalidQR: String
    public let connectingWorkstation: String
    public let shortcutNewChat: String
    public let shortcutSearch: String
    public let shortcutSettings: String
    public let shortcutToggleSidebar: String
    public let shortcutBack: String
    public let shortcutReload: String

    public static func current(preferredLanguages: [String] = Locale.preferredLanguages) -> MobileStrings {
        for tag in preferredLanguages {
            let normalized = tag.lowercased()
            if normalized.hasPrefix("zh") {
                return .zhCN
            }
            if normalized.hasPrefix("ms") {
                return .msMY
            }
            if normalized.hasPrefix("th") {
                return .thTH
            }
            if normalized.hasPrefix("en") {
                return .enUS
            }
        }
        return .enUS
    }

    public static let enUS = MobileStrings(
        brand: "OpenCraft",
        source: "Workspace source",
        bundled: "Built-in workspace",
        selfHosted: "Self-hosted",
        clearInput: "Clear",
        description: "Use the built-in workspace or open your own OpenCraft website.",
        consent: "Load my self-hosted website",
        url: "HTTPS address",
        privacy: "Sign in on your server. This mode uses a private browsing session and does not receive the built-in workspace's credentials or native bridge. Switching workspaces closes the current view.",
        apply: "Open workspace",
        cancel: "Cancel",
        restore: "Use built-in workspace",
        retry: "Retry",
        loading: "Opening OpenCraft…",
        failed: "The workspace could not open. Retry or choose another source.",
        invalid: "Enter an HTTPS address without credentials, query parameters or a fragment.",
        saveFailed: "The selection could not be saved. Your current workspace has not changed.",
        readFailed: "The saved source could not be read. Retry or explicitly choose the built-in workspace.",
        scanQR: "Scan QR code",
        scanInstructions: "Point the camera at an OpenCraft server QR code, or paste a pairing link.",
        pasteLink: "Paste pairing link",
        cameraUnavailable: "Camera access is unavailable on this device. You can paste a server link below.",
        invalidQR: "No valid OpenCraft server address was found.",
        connectingWorkstation: "Connecting to remote workstation…",
        shortcutNewChat: "New chat",
        shortcutSearch: "Search conversations",
        shortcutSettings: "Settings",
        shortcutToggleSidebar: "Toggle sidebar",
        shortcutBack: "Back",
        shortcutReload: "Reload workspace"
    )

    public static let zhCN = MobileStrings(
        brand: "OpenCraft",
        source: "工作台来源",
        bundled: "内置工作台",
        selfHosted: "自托管服务",
        clearInput: "清除",
        description: "使用内置工作台，或打开你自己的 OpenCraft 网站。",
        consent: "加载我的自托管网站",
        url: "HTTPS 地址",
        privacy: "请在自己的服务器上登录。此模式使用独立的临时浏览会话，不获取内置工作台的凭据或原生能力桥。切换工作台会关闭当前视图。",
        apply: "打开工作台",
        cancel: "取消",
        restore: "使用内置工作台",
        retry: "重试",
        loading: "正在打开 OpenCraft…",
        failed: "工作台无法打开。请重试或选择其他来源。",
        invalid: "请输入不带凭据、查询参数或片段的 HTTPS 地址。",
        saveFailed: "所选内容无法保存，当前工作台未更改。",
        readFailed: "无法读取已保存的来源。请重试，或明确选择内置工作台。",
        scanQR: "扫描二维码",
        scanInstructions: "将摄像头对准 OpenCraft 服务器二维码，或粘贴配对链接。",
        pasteLink: "粘贴配对链接",
        cameraUnavailable: "当前设备无法使用摄像头，可在下方直接粘贴服务器链接。",
        invalidQR: "未识别到有效的 OpenCraft 服务器地址。",
        connectingWorkstation: "正在连接远程工作站…",
        shortcutNewChat: "新建对话",
        shortcutSearch: "搜索会话",
        shortcutSettings: "设置",
        shortcutToggleSidebar: "切换侧边栏",
        shortcutBack: "返回",
        shortcutReload: "重新加载工作台"
    )

    public static let msMY = MobileStrings(
        brand: "OpenCraft",
        source: "Sumber ruang kerja",
        bundled: "Ruang kerja terbina dalam",
        selfHosted: "Hos sendiri",
        clearInput: "Kosongkan",
        description: "Gunakan ruang kerja terbina dalam atau buka laman OpenCraft anda sendiri.",
        consent: "Muatkan laman hos sendiri saya",
        url: "Alamat HTTPS",
        privacy: "Log masuk pada pelayan anda. Mod ini menggunakan sesi peribadi sementara tanpa kelayakan atau jambatan natif ruang kerja terbina dalam. Menukar ruang kerja menutup paparan semasa.",
        apply: "Buka ruang kerja",
        cancel: "Batal",
        restore: "Gunakan ruang kerja terbina dalam",
        retry: "Cuba lagi",
        loading: "Membuka OpenCraft…",
        failed: "Ruang kerja tidak dapat dibuka. Cuba lagi atau pilih sumber lain.",
        invalid: "Masukkan alamat HTTPS tanpa kelayakan, parameter pertanyaan atau fragmen.",
        saveFailed: "Pilihan tidak dapat disimpan. Ruang kerja semasa tidak berubah.",
        readFailed: "Sumber tersimpan tidak dapat dibaca. Cuba lagi atau pilih ruang kerja terbina dalam.",
        scanQR: "Imbas kod QR",
        scanInstructions: "Halakan kamera ke kod QR pelayan OpenCraft, atau tampal pautan gandingan.",
        pasteLink: "Tampal pautan gandingan",
        cameraUnavailable: "Akses kamera tidak tersedia pada peranti ini. Anda boleh menampal pautan pelayan di bawah.",
        invalidQR: "Tiada alamat pelayan OpenCraft yang sah ditemui.",
        connectingWorkstation: "Menyambung ke stesen kerja jauh…",
        shortcutNewChat: "Sembang baharu",
        shortcutSearch: "Cari perbualan",
        shortcutSettings: "Tetapan",
        shortcutToggleSidebar: "Togol bar sisi",
        shortcutBack: "Kembali",
        shortcutReload: "Muat semula ruang kerja"
    )

    public static let thTH = MobileStrings(
        brand: "OpenCraft",
        source: "แหล่งพื้นที่ทำงาน",
        bundled: "พื้นที่ทำงานในตัว",
        selfHosted: "โฮสต์เอง",
        clearInput: "ล้าง",
        description: "ใช้พื้นที่ทำงานในตัว หรือเปิดเว็บไซต์ OpenCraft ของคุณเอง",
        consent: "โหลดเว็บไซต์ที่โฮสต์เองของฉัน",
        url: "ที่อยู่ HTTPS",
        privacy: "ลงชื่อเข้าใช้บนเซิร์ฟเวอร์ของคุณ โหมดนี้ใช้เซสชันส่วนตัวชั่วคราวและไม่ได้รับข้อมูลรับรองหรือบริดจ์เนทีฟของพื้นที่ทำงานในตัว การสลับพื้นที่ทำงานจะปิดมุมมองปัจจุบัน",
        apply: "เปิดพื้นที่ทำงาน",
        cancel: "ยกเลิก",
        restore: "ใช้พื้นที่ทำงานในตัว",
        retry: "ลองอีกครั้ง",
        loading: "กำลังเปิด OpenCraft…",
        failed: "ไม่สามารถเปิดพื้นที่ทำงานได้ ลองอีกครั้งหรือเลือกแหล่งอื่น",
        invalid: "ป้อนที่อยู่ HTTPS โดยไม่มีข้อมูลรับรอง พารามิเตอร์คิวรี หรือส่วนย่อย",
        saveFailed: "ไม่สามารถบันทึกตัวเลือกได้ พื้นที่ทำงานปัจจุบันของคุณไม่เปลี่ยนแปลง",
        readFailed: "ไม่สามารถอ่านแหล่งที่บันทึกไว้ได้ ลองอีกครั้งหรือเลือกพื้นที่ทำงานในตัวอย่างชัดเจน",
        scanQR: "สแกนคิวอาร์โค้ด",
        scanInstructions: "เล็งกล้องไปที่คิวอาร์โค้ดเซิร์ฟเวอร์ OpenCraft หรือวางลิงก์จับคู่",
        pasteLink: "วางลิงก์จับคู่",
        cameraUnavailable: "ไม่สามารถใช้กล้องบนอุปกรณ์นี้ได้ คุณสามารถวางลิงก์เซิร์ฟเวอร์ด้านล่าง",
        invalidQR: "ไม่พบที่อยู่เซิร์ฟเวอร์ OpenCraft ที่ถูกต้อง",
        connectingWorkstation: "กำลังเชื่อมต่อกับเวิร์กสเตชันระยะไกล…",
        shortcutNewChat: "แชทใหม่",
        shortcutSearch: "ค้นหาการสนทนา",
        shortcutSettings: "การตั้งค่า",
        shortcutToggleSidebar: "สลับแถบด้านข้าง",
        shortcutBack: "ย้อนกลับ",
        shortcutReload: "โหลดพื้นที่ทำงานใหม่"
    )
}
