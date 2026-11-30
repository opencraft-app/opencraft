import SwiftUI

@main
struct OpenCraftApp: App {
    init() {
        MobileNotificationCenter.shared.install()
    }

    var body: some Scene {
        WindowGroup {
            MobileShellView()
        }
    }
}
