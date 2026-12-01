#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ValdiNativeShellView : UIView

+ (BOOL)isAvailable;

@property (nonatomic, readonly) CGRect currentStageFrame;
@property (nonatomic, readonly) CGRect currentChromeFrame;
@property (nonatomic, readonly, nullable) NSString *activeStageKind;
@property (nonatomic, readonly) BOOL standaloneModeActive;
@property (nonatomic, readonly) BOOL hasMountedChromeView;
@property (nonatomic, readonly) BOOL hasMountedSidebarView;
@property (nonatomic, readonly) BOOL hasMountedStageView;
@property (nonatomic, readonly) BOOL isWideSplitLayout;
@property (nonatomic, readonly) BOOL isSidebarVisible;

@property (nonatomic, assign) BOOL canNavigateBack;
@property (nonatomic, copy, nullable) NSString *sidebarAccessibilityLabel;
@property (nonatomic, copy, nullable) NSString *backAccessibilityLabel;

@property (nonatomic, copy, nullable) void (^onStageFrameChanged)(CGRect stageFrame);
@property (nonatomic, copy, nullable) void (^onStandaloneShellEvent)(NSDictionary<NSString *, id> *event);
@property (nonatomic, copy, nullable) void (^onNavigateBack)(void);

- (void)bootstrapStandaloneWithPayload:(NSDictionary<NSString *, id> *)payload;
- (void)sendStandaloneCommand:(NSDictionary<NSString *, id> *)command;
- (void)handleShellMessageJSON:(NSString *)rawJSON expectedRuntimeId:(NSString *)expectedRuntimeId;
- (void)toggleSidebarAnimated:(BOOL)animated;
- (void)dismissCompactDrawerAnimated:(BOOL)animated;
- (void)resetForFreshRuntime;

@end

NS_ASSUME_NONNULL_END
