#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

typedef UIViewController * _Nonnull (^ValdiWorkbenchControllerBuilder)(NSString * _Nullable pairingURL);
typedef BOOL (^ValdiCommitSourceHandler)(NSString *kind, NSString *url, NSString * _Nullable * _Nonnull errorOut);

@interface ValdiNativeShellNavigationController : UINavigationController

+ (BOOL)isAvailable;

@property (nonatomic, copy, nullable) ValdiWorkbenchControllerBuilder makeWorkbenchViewController;
@property (nonatomic, copy, nullable) ValdiCommitSourceHandler onCommitSource;
@property (nonatomic, copy, nullable) void (^onRequestScanQR)(BOOL forSelfHostedSource);
@property (nonatomic, copy, nullable) void (^onThemeResolved)(BOOL isDark, UIColor *edgeColor);

- (instancetype)initWithInitialSourceKind:(NSString *)sourceKind
                                sourceURL:(NSString *)sourceURL;

- (void)updateCurrentSourceKind:(NSString *)sourceKind sourceURL:(NSString *)sourceURL;
- (void)deliverScannedPairingServerURL:(NSString *)wsURL;
- (void)presentSourceSettingsWithPrefillURL:(nullable NSString *)prefillURL;

// Programmatic navigation entry points (also used by XCTest verification)
- (void)pushNativePage:(NSString *)page;
- (void)presentNativeModelPickerSheet;
- (NSInteger)mountedNativeValdiPageCount;

@end

NS_ASSUME_NONNULL_END
