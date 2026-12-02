#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ValdiNativeWorkbenchViewController : UIViewController

+ (BOOL)isAvailable;
+ (BOOL)simulateValdiTapOnView:(UIView *)view NS_SWIFT_NAME(simulateValdiTap(on:));

@property (nonatomic, copy, nullable) NSString *initialRouteHint;
@property (nonatomic, strong, nullable) NSNumber *testSafeHeaderLeftOverride;
@property (nonatomic, strong, nullable) NSNumber *testSafeHeaderRightOverride;
@property (nonatomic, strong, nullable) NSNumber *testSafeHeaderTopOverride;
@property (nonatomic, copy, nullable) void (^onOpenSourceSettings)(void);
@property (nonatomic, copy, nullable) void (^onOpenQRScanner)(void);
@property (nonatomic, copy, nullable) void (^onNotifyAppearance)(NSString *resolvedTheme, NSString *edgeHex, NSString *uiDensity);
@property (nonatomic, copy, nullable) void (^onSwitchToWebWorkbench)(NSString *composerEngine, NSString *timelineEngine, NSString *activeServerUrl);
@property (nonatomic, copy, nullable) void (^onTestNotification)(NSString *title, NSString *body);

- (void)deliverPairingServerURL:(NSString *)url displayName:(nullable NSString *)displayName;

@end

NS_ASSUME_NONNULL_END
