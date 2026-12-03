#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ValdiChatView : UIView

@property (nonatomic, copy, readonly, nullable) NSString *activeSessionId;
@property (nonatomic, copy, nullable) void (^onAction)(NSString *sessionId, NSString *action, NSString *payloadJSON);

+ (BOOL)isAvailable;

- (void)presentSession:(NSString *)sessionId
              rawProps:(NSDictionary<NSString *, id> *)rawProps
             stageRect:(CGRect)stageRect
          hasStageRect:(BOOL)hasStageRect;

- (void)updateSession:(NSString *)sessionId
             rawProps:(NSDictionary<NSString *, id> *)rawProps
            stageRect:(CGRect)stageRect
         hasStageRect:(BOOL)hasStageRect;

- (void)dismissSession:(nullable NSString *)sessionId;

- (void)relayoutInContainerBounds:(CGRect)containerBounds;

- (void)setInteractiveDrawerTranslation:(CGFloat)translationX;
- (void)cancelInteractiveDrawerGesture;
- (void)completeInteractiveDrawerDismiss;

@end

NS_ASSUME_NONNULL_END
