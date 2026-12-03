#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ValdiOverlayView : UIView

+ (BOOL)isRuntimeLinked;
+ (nullable id)sharedRuntime;
+ (void)normalizeGlassContainersInView:(nullable UIView *)rootView;

@property (nonatomic, copy, nullable) void (^onOpenSourceSettings)(void);
@property (nonatomic, copy, nullable) void (^onCloseOverlay)(void);
@property (nonatomic, copy, nullable) void (^onSaveSource)(NSString *kind, NSString *url);
@property (nonatomic, copy, nullable) void (^onScanQR)(void);
@property (nonatomic, copy, nullable) void (^onConfirmResult)(BOOL confirmed);
@property (nonatomic, copy, nullable) void (^onActionSheetResult)(NSString * _Nullable actionId);
@property (nonatomic, copy, nullable) void (^onWelcomeConnect)(void);
@property (nonatomic, copy, nullable) void (^onWelcomeExplore)(void);
@property (nonatomic, copy, nullable) void (^onWelcomeStyleLab)(void);
@property (nonatomic, copy, nullable) void (^onWelcomeThemePref)(NSString *pref);
@property (nonatomic, copy, nullable) void (^onConnectInboundLink)(NSString *kind, NSString *targetUrl);
@property (nonatomic, copy, nullable) void (^onPrefillSourceUrl)(NSString *sourceUrl);
@property (nonatomic, copy, nullable) void (^onPairingBannerAction)(void);
@property (nonatomic, copy, nullable) void (^onPairingBannerDismiss)(void);

@property (nonatomic, readonly, nullable) UIView *mountedValdiView;

- (void)applyState:(NSDictionary<NSString *, id> *)state
  interactiveModal:(BOOL)interactiveModal
floatingControlVisible:(BOOL)floatingControlVisible;

- (void)presentInboundLink:(NSString *)rawUrl
                  sequence:(NSInteger)sequence
        allowDebugLoopback:(BOOL)allowDebugLoopback
           connectingLabel:(NSString *)connectingLabel
              invalidLabel:(NSString *)invalidLabel
              dismissLabel:(NSString *)dismissLabel
                      dark:(BOOL)dark;

- (void)applyPairingBannerSync:(NSDictionary<NSString *, id> *)pairingProps
                 bannerVisible:(BOOL)bannerVisible
                          dark:(BOOL)dark;

- (void)triggerHapticStyle:(NSString *)style;

@end

NS_ASSUME_NONNULL_END
