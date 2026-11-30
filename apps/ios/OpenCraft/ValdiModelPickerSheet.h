#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ValdiModelPickerSheetController : UIViewController

+ (BOOL)isAvailable;

@property (nonatomic, copy, readonly) NSString *sessionId;
@property (nonatomic, copy, nullable) void (^onAction)(NSString *action, NSString * _Nullable value);
@property (nonatomic, copy, nullable) void (^onInteractiveDismiss)(void);

- (nullable instancetype)initWithSessionId:(NSString *)sessionId
                                  rawProps:(NSDictionary<NSString *, id> *)rawProps;

- (void)updateWithRawProps:(NSDictionary<NSString *, id> *)rawProps;

@end

NS_ASSUME_NONNULL_END
