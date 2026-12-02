import Foundation
import Security

public struct SourceKeychainStore: Sendable {
    private let service: String
    private let account: String

    public init(
        service: String = Bundle.main.bundleIdentifier ?? "dev.opencraft.workbench",
        account: String = MobileContentSource.storageKey
    ) {
        self.service = service
        self.account = account
    }

    public func read() throws -> MobileContentSource {
        #if DEBUG
        if let overrideURL = ProcessInfo.processInfo.environment["OPENCRAFT_INITIAL_SOURCE_URL"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !overrideURL.isEmpty {
            if overrideURL == "bundled" {
                return .bundled
            }
            return try MobileContentSource.selfHosted(from: overrideURL, allowDebugLoopback: true)
        }
        #endif

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return .bundled
        }
        #if targetEnvironment(simulator)
        if status == errSecMissingEntitlement {
            let fallbackKey = "\(service).\(account)"
            guard let raw = UserDefaults.standard.string(forKey: fallbackKey) else {
                return .bundled
            }
            return try MobileContentSource.decode(raw)
        }
        #endif
        guard status == errSecSuccess,
              let data = result as? Data,
              let raw = String(data: data, encoding: .utf8)
        else {
            throw ContentSourceError.storageFailed
        }
        return try MobileContentSource.decode(raw)
    }

    public func write(_ source: MobileContentSource) throws {
        let encoded = try source.encode()
        guard let data = encoded.data(using: .utf8) else {
            throw ContentSourceError.storageFailed
        }
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let updateStatus = SecItemUpdate(baseQuery as CFDictionary, attributes as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }
        #if targetEnvironment(simulator)
        if updateStatus == errSecMissingEntitlement {
            let fallbackKey = "\(service).\(account)"
            UserDefaults.standard.set(encoded, forKey: fallbackKey)
            return
        }
        #endif
        if updateStatus == errSecItemNotFound {
            var addQuery = baseQuery
            for (key, value) in attributes {
                addQuery[key] = value
            }
            let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
            #if targetEnvironment(simulator)
            if addStatus == errSecMissingEntitlement {
                let fallbackKey = "\(service).\(account)"
                UserDefaults.standard.set(encoded, forKey: fallbackKey)
                return
            }
            #endif
            guard addStatus == errSecSuccess else {
                throw ContentSourceError.storageFailed
            }
            return
        }
        throw ContentSourceError.storageFailed
    }
}
