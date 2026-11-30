import Foundation

public enum ContentSourceError: Error, Equatable {
    case invalid
    case storageFailed
}

public enum MobileContentSource: Equatable, Sendable {
    case bundled
    case selfHosted(URL)

    public static let storageKey = "opencraft.mobile.content-source.v1"

    public var identity: String {
        switch self {
        case .bundled:
            return "bundled"
        case .selfHosted(let url):
            return url.absoluteString
        }
    }

    public static func selfHosted(from rawInput: String, allowDebugLoopback: Bool = defaultAllowDebugLoopback) throws -> MobileContentSource {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.utf8.count <= 2048 else {
            throw ContentSourceError.invalid
        }
        guard !trimmed.contains("@"),
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(),
              !host.isEmpty,
              components.user == nil,
              components.password == nil,
              components.query == nil,
              components.fragment == nil
        else {
            throw ContentSourceError.invalid
        }

        let isHTTPS = scheme == "https"
        let isDebugLoopback = allowDebugLoopback && scheme == "http" && (host == "127.0.0.1" || host == "localhost")
        guard isHTTPS || isDebugLoopback else {
            throw ContentSourceError.invalid
        }

        var normalized = components
        normalized.scheme = scheme
        normalized.host = host
        if normalized.path.isEmpty {
            normalized.path = "/"
        }
        guard let url = normalized.url else {
            throw ContentSourceError.invalid
        }
        return .selfHosted(url)
    }

    public static var defaultAllowDebugLoopback: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }

    public static func decode(_ raw: String?, allowDebugLoopback: Bool = defaultAllowDebugLoopback) throws -> MobileContentSource {
        guard let raw else {
            return .bundled
        }
        guard let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let version = json["version"] as? Int,
              version == 1,
              let kind = json["kind"] as? String
        else {
            throw ContentSourceError.invalid
        }
        switch kind {
        case "bundled":
            return .bundled
        case "self-hosted":
            guard let urlString = json["url"] as? String else {
                throw ContentSourceError.invalid
            }
            return try selfHosted(from: urlString, allowDebugLoopback: allowDebugLoopback)
        default:
            throw ContentSourceError.invalid
        }
    }

    public func encode() throws -> String {
        var payload: [String: Any] = ["version": 1]
        switch self {
        case .bundled:
            payload["kind"] = "bundled"
        case .selfHosted(let url):
            payload["kind"] = "self-hosted"
            payload["url"] = url.absoluteString
        }
        let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        guard let string = String(data: data, encoding: .utf8) else {
            throw ContentSourceError.storageFailed
        }
        return string
    }
}

public struct SelfHostedAuthentication: Equatable, Sendable {
    public let siteOrigin: String
    public let authOrigin: String

    public init?(site: String?, auth: String?) {
        guard let siteOrigin = Self.parseHTTPSOrigin(site),
              let authOrigin = Self.parseHTTPSOrigin(auth),
              siteOrigin != authOrigin
        else {
            return nil
        }
        self.siteOrigin = siteOrigin
        self.authOrigin = authOrigin
    }

    public static func fromBundle(_ bundle: Bundle = .main) -> SelfHostedAuthentication? {
        let site = bundle.object(forInfoDictionaryKey: "OpenCraftSelfHostedSiteOrigin") as? String
        let auth = bundle.object(forInfoDictionaryKey: "OpenCraftSelfHostedAuthOrigin") as? String
        return SelfHostedAuthentication(site: site, auth: auth)
    }

    fileprivate static func parseHTTPSOrigin(_ input: String?) -> String? {
        guard let trimmed = input?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty,
              trimmed.range(of: #"^https://[^/?#\\@\s]+/?$"#, options: [.regularExpression, .caseInsensitive]) != nil
        else {
            return nil
        }
        return navigationOrigin(trimmed, allowDebugLoopback: false)
    }
}

public func navigationOrigin(_ input: String, allowDebugLoopback: Bool = MobileContentSource.defaultAllowDebugLoopback) -> String? {
    guard let components = URLComponents(string: input),
          let scheme = components.scheme?.lowercased(),
          let host = components.host?.lowercased(),
          !host.isEmpty,
          components.user == nil,
          components.password == nil,
          !input.contains("@") || (input.components(separatedBy: "/").prefix(3).joined(separator: "/").contains("@") == false)
    else {
        return nil
    }
    let isHTTPS = scheme == "https"
    let isLoopbackHTTP = allowDebugLoopback && scheme == "http" && (host == "127.0.0.1" || host == "localhost")
    guard isHTTPS || isLoopbackHTTP else {
        return nil
    }
    let defaultPort = isHTTPS ? 443 : 80
    if let port = components.port, port != defaultPort {
        return "\(scheme)://\(host):\(port)"
    }
    return "\(scheme)://\(host)"
}

public func isSelfHostedNavigation(
    source: MobileContentSource,
    targetURL: String,
    authentication: SelfHostedAuthentication? = nil,
    allowDebugLoopback: Bool = MobileContentSource.defaultAllowDebugLoopback
) -> Bool {
    guard case .selfHosted(let siteURL) = source,
          let sourceOrigin = navigationOrigin(siteURL.absoluteString, allowDebugLoopback: allowDebugLoopback),
          let targetOrigin = navigationOrigin(targetURL, allowDebugLoopback: allowDebugLoopback)
    else {
        return false
    }
    if targetOrigin == sourceOrigin {
        return true
    }
    if let authentication, authentication.siteOrigin == sourceOrigin, targetOrigin == authentication.authOrigin {
        return true
    }
    return false
}
