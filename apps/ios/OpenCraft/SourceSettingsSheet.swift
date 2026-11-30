import SwiftUI

struct SourceSettingsSheet: View {
    let currentSource: MobileContentSource
    let prefillRemoteURL: String?
    let strings: MobileStrings
    let onClose: () -> Void
    let onScanQR: (() -> Void)?
    let onSave: (MobileContentSource) -> Result<Void, ContentSourceError>

    @State private var useRemote: Bool
    @State private var urlInput: String
    @State private var errorKind: ErrorKind?

    private enum ErrorKind {
        case invalid
        case saveFailed
    }

    init(
        currentSource: MobileContentSource,
        prefillRemoteURL: String? = nil,
        strings: MobileStrings,
        onClose: @escaping () -> Void,
        onScanQR: (() -> Void)? = nil,
        onSave: @escaping (MobileContentSource) -> Result<Void, ContentSourceError>
    ) {
        self.currentSource = currentSource
        self.prefillRemoteURL = prefillRemoteURL
        self.strings = strings
        self.onClose = onClose
        self.onScanQR = onScanQR
        self.onSave = onSave
        if let prefillRemoteURL, !prefillRemoteURL.isEmpty {
            _useRemote = State(initialValue: true)
            _urlInput = State(initialValue: prefillRemoteURL)
        } else {
            switch currentSource {
            case .bundled:
                _useRemote = State(initialValue: false)
                _urlInput = State(initialValue: "")
            case .selfHosted(let url):
                _useRemote = State(initialValue: true)
                _urlInput = State(initialValue: url.absoluteString)
            }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(strings.description)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Toggle(strings.consent, isOn: $useRemote)
                }

                if useRemote {
                    Section {
                        TextField(strings.url, text: $urlInput)
                            .keyboardType(.URL)
                            .textContentType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityLabel(strings.url)

                        if let onScanQR {
                            Button(strings.scanQR) {
                                onScanQR()
                            }
                            .font(.subheadline)
                        }

                        #if DEBUG
                        Button("http://127.0.0.1:5187 (Local Dev)") {
                            urlInput = "http://127.0.0.1:5187"
                            errorKind = nil
                        }
                        .font(.footnote)
                        #endif
                    } header: {
                        Text(strings.url)
                    } footer: {
                        Text(strings.privacy)
                    }
                }

                if let errorKind {
                    Section {
                        Text(errorKind == .invalid ? strings.invalid : strings.saveFailed)
                            .font(.footnote)
                            .foregroundStyle(.red)
                            .accessibilityAddTraits(.isStaticText)
                    }
                }

                Section {
                    Button {
                        applySelection()
                    } label: {
                        Text(strings.apply)
                            .fontWeight(.semibold)
                            .frame(maxWidth: .infinity, alignment: .center)
                    }

                    Button(role: .cancel) {
                        onClose()
                    } label: {
                        Text(strings.cancel)
                            .frame(maxWidth: .infinity, alignment: .center)
                    }
                }
            }
            .navigationTitle(strings.source)
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func applySelection() {
        let nextSource: MobileContentSource
        if useRemote {
            do {
                nextSource = try MobileContentSource.selfHosted(from: urlInput)
            } catch {
                errorKind = .invalid
                return
            }
        } else {
            nextSource = .bundled
        }

        errorKind = nil
        switch onSave(nextSource) {
        case .success:
            break
        case .failure:
            errorKind = .saveFailed
        }
    }
}
