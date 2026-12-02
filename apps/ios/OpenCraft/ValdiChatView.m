#import "ValdiChatView.h"
#import "ValdiOverlayView.h"

#if defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) && OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK && __has_include(<OpenCraftValdi/SCValdiRuntime.h>)
#define OPENCRAFT_HAS_VALDI_CHAT 1
#import <OpenCraftValdi/SCValdiContextProtocol.h>
#import <OpenCraftValdi/SCValdiFunctionWithBlock.h>
#import <OpenCraftValdi/SCValdiMarshaller.h>
#import <OpenCraftValdi/SCValdiRootViewProtocol.h>
#import <OpenCraftValdi/SCValdiRuntime.h>
#import <OpenCraftValdi/UIView+ValdiObjects.h>
#else
#define OPENCRAFT_HAS_VALDI_CHAT 0
#endif

static void TriggerNativeChatHaptic(NSString *style) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([style isEqualToString:@"warning"]) {
            UINotificationFeedbackGenerator *gen = [UINotificationFeedbackGenerator new];
            [gen notificationOccurred:UINotificationFeedbackTypeWarning];
        } else if ([style isEqualToString:@"light"]) {
            UIImpactFeedbackGenerator *gen = [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];
            [gen impactOccurred];
        } else if ([style isEqualToString:@"medium"]) {
            UIImpactFeedbackGenerator *gen = [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleMedium];
            [gen impactOccurred];
        } else {
            UISelectionFeedbackGenerator *gen = [UISelectionFeedbackGenerator new];
            [gen selectionChanged];
        }
    });
}

static UIScrollView * _Nullable FindPrimaryValdiScrollView(UIView *root) {
    if (!root) return nil;
    if ([root isKindOfClass:[UIScrollView class]]) {
        UIScrollView *sv = (UIScrollView *)root;
        if (sv.bounds.size.height > 120.0) {
            return sv;
        }
    }
    for (UIView *sub in root.subviews) {
        UIScrollView *found = FindPrimaryValdiScrollView(sub);
        if (found) return found;
    }
    return nil;
}

@implementation ValdiChatView {
    NSString *_activeSessionId;
    NSDictionary<NSString *, id> *_lastRawProps;
    CGRect _stageRect;
    BOOL _hasStageRect;
    CGFloat _safeTop;
    CGFloat _safeBottom;
    CGFloat _keyboardHeight;
    BOOL _interactiveDismissCommitted;
    NSUInteger _transitionGeneration;
#if OPENCRAFT_HAS_VALDI_CHAT
    UIView<SCValdiRootViewProtocol> *_valdiView;
#endif
}

+ (BOOL)isAvailable {
#if OPENCRAFT_HAS_VALDI_CHAT
    return [ValdiOverlayView isRuntimeLinked] && ([ValdiOverlayView sharedRuntime] != nil);
#else
    return NO;
#endif
}

- (nullable NSString *)activeSessionId {
    return _activeSessionId;
}

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.hidden = YES;
        self.userInteractionEnabled = NO;
        self.opaque = YES;
        self.backgroundColor = [UIColor whiteColor];
        self.layer.shadowColor = [UIColor blackColor].CGColor;
        self.layer.shadowOffset = CGSizeMake(-8.0, 0.0);
        self.layer.shadowRadius = 20.0;
        self.layer.shadowOpacity = 0.0f;
#if OPENCRAFT_HAS_VALDI_CHAT
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleKeyboardNotification:)
                                                     name:UIKeyboardWillChangeFrameNotification
                                                   object:nil];
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleKeyboardNotification:)
                                                     name:UIKeyboardWillHideNotification
                                                   object:nil];
#endif
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)relayoutInContainerBounds:(CGRect)containerBounds {
    CGRect targetFrame = (_hasStageRect && _stageRect.size.width > 1.0 && _stageRect.size.height > 1.0)
        ? CGRectIntersection(containerBounds, _stageRect)
        : containerBounds;
    if (CGAffineTransformIsIdentity(self.transform)) {
        self.frame = targetFrame;
    } else {
        CGAffineTransform saved = self.transform;
        self.transform = CGAffineTransformIdentity;
        self.frame = targetFrame;
        self.transform = saved;
    }
}

- (void)setInteractiveDrawerTranslation:(CGFloat)translationX {
    if (self.hidden || !_activeSessionId) return;
    CGFloat clamped = MAX(0.0, MIN(self.bounds.size.width * 0.84, translationX));
    // Rubber-banded 1:1 follow up to 280pt so the drawer reveal feels physically weighted.
    CGFloat damped = clamped <= 240.0 ? clamped : 240.0 + (clamped - 240.0) * 0.35;
    self.transform = CGAffineTransformMakeTranslation(damped, 0.0);
    CGFloat progress = MIN(1.0, damped / MAX(1.0, self.bounds.size.width * 0.72));
    self.layer.shadowOpacity = (float)(0.24 * (1.0 - progress * 0.4));
}

- (void)cancelInteractiveDrawerGesture {
    if (self.hidden) return;
    [UIView animateWithDuration:0.32
                          delay:0.0
         usingSpringWithDamping:0.86
          initialSpringVelocity:0.35
                        options:UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                     animations:^{
                         self.transform = CGAffineTransformIdentity;
                         self.alpha = 1.0;
                         self.layer.shadowOpacity = 0.0f;
                     }
                     completion:nil];
}

- (void)completeInteractiveDrawerDismiss {
    _interactiveDismissCommitted = YES;
    self.userInteractionEnabled = NO;
    NSUInteger gen = ++_transitionGeneration;
    CGFloat slideOut = MIN(280.0, MAX(120.0, self.bounds.size.width * 0.74));
    [UIView animateWithDuration:0.22
                          delay:0.0
                        options:UIViewAnimationOptionCurveEaseOut | UIViewAnimationOptionBeginFromCurrentState
                     animations:^{
                         self.transform = CGAffineTransformMakeTranslation(slideOut, 0.0);
                         self.alpha = 0.0;
                         self.layer.shadowOpacity = 0.0f;
                     }
                     completion:^(__unused BOOL finished) {
                         if (self->_transitionGeneration != gen) return;
                         if (!self->_activeSessionId) {
                             self.hidden = YES;
                             self.transform = CGAffineTransformIdentity;
                             self.alpha = 1.0;
                         }
                     }];
}

- (void)presentSession:(NSString *)sessionId
              rawProps:(NSDictionary<NSString *, id> *)rawProps
             stageRect:(CGRect)stageRect
          hasStageRect:(BOOL)hasStageRect {
#if OPENCRAFT_HAS_VALDI_CHAT
    BOOL wasHiddenOrDismissing = self.hidden || _activeSessionId == nil || self.alpha < 0.98;
    _interactiveDismissCommitted = NO;
    NSUInteger gen = ++_transitionGeneration;
    _activeSessionId = [sessionId copy];
    _lastRawProps = [rawProps copy] ?: @{};
    _stageRect = stageRect;
    _hasStageRect = hasStageRect;
    if (self.superview) {
        [self relayoutInContainerBounds:self.superview.bounds];
    }
    [self applyAppearanceFromProps:_lastRawProps];
    [self ensureValdiMounted];
    if (_valdiView && _valdiView.valdiContext) {
        _valdiView.valdiContext.viewModel = [self buildMergedViewModel];
        _valdiView.hidden = NO;
    }
    self.userInteractionEnabled = YES;
    if (wasHiddenOrDismissing) {
        if (self.hidden) {
            self.alpha = 0.0;
            self.transform = CGAffineTransformMakeTranslation(14.0, 0.0);
            self.hidden = NO;
        }
        [UIView animateWithDuration:0.20
                              delay:0.0
                            options:UIViewAnimationOptionCurveEaseOut | UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                         animations:^{
                             self.alpha = 1.0;
                             self.transform = CGAffineTransformIdentity;
                             self.layer.shadowOpacity = 0.0f;
                         }
                         completion:^(__unused BOOL finished) {
                             if (self->_transitionGeneration == gen) {
                                 self.layer.shadowOpacity = 0.0f;
                             }
                         }];
    } else {
        self.hidden = NO;
        self.alpha = 1.0;
        self.transform = CGAffineTransformIdentity;
    }
#endif
}

- (void)updateSession:(NSString *)sessionId
             rawProps:(NSDictionary<NSString *, id> *)rawProps
            stageRect:(CGRect)stageRect
         hasStageRect:(BOOL)hasStageRect {
#if OPENCRAFT_HAS_VALDI_CHAT
    if (!_activeSessionId || ![_activeSessionId isEqualToString:sessionId]) {
        return;
    }
    _lastRawProps = [rawProps copy] ?: @{};
    _stageRect = stageRect;
    _hasStageRect = hasStageRect;
    if (self.superview) {
        [self relayoutInContainerBounds:self.superview.bounds];
    }
    [self applyAppearanceFromProps:_lastRawProps];
    [self ensureValdiMounted];
    if (_valdiView && _valdiView.valdiContext) {
        _valdiView.valdiContext.viewModel = [self buildMergedViewModel];
    }
#endif
}

- (void)dismissSession:(nullable NSString *)sessionId {
    if (sessionId != nil && _activeSessionId != nil && ![_activeSessionId isEqualToString:sessionId]) {
        return;
    }
    _activeSessionId = nil;
    _hasStageRect = NO;
    self.userInteractionEnabled = NO;
    [self endEditing:YES];
    if (_interactiveDismissCommitted) {
        _interactiveDismissCommitted = NO;
        return;
    }
    if (self.hidden) {
        return;
    }
    NSUInteger gen = ++_transitionGeneration;
    [UIView animateWithDuration:0.16
                          delay:0.0
                        options:UIViewAnimationOptionCurveEaseOut | UIViewAnimationOptionBeginFromCurrentState
                     animations:^{
                         self.alpha = 0.0;
                         self.layer.shadowOpacity = 0.0f;
                     }
                     completion:^(__unused BOOL finished) {
                         if (self->_transitionGeneration != gen || self->_activeSessionId != nil) {
                             return;
                         }
                         self.hidden = YES;
                         self.alpha = 1.0;
                         self.transform = CGAffineTransformIdentity;
#if OPENCRAFT_HAS_VALDI_CHAT
                         if (self->_valdiView) {
                             self->_valdiView.hidden = YES;
                         }
#endif
                     }];
}

#if OPENCRAFT_HAS_VALDI_CHAT
- (void)applyAppearanceFromProps:(NSDictionary<NSString *, id> *)rawProps {
    BOOL dark = [rawProps[@"dark"] respondsToSelector:@selector(boolValue)] && [rawProps[@"dark"] boolValue];
    self.overrideUserInterfaceStyle = dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
    // Exact OpenCraft dark `canvas` token (#181818) & light `surface` token (#ffffff)
    self.backgroundColor = dark
        ? [UIColor colorWithRed:24.0 / 255.0 green:24.0 / 255.0 blue:24.0 / 255.0 alpha:1.0]
        : [UIColor whiteColor];
}

- (void)ensureValdiMounted {
    if (_valdiView) return;
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    NSError *error = nil;
    _valdiView = [runtime loadViewWithComponentPath:@"MobileNativeChatSurface@opencraft_design_valdi/src/MobileNativeChatSurface"
                                              owner:nil
                                          viewModel:[self buildMergedViewModel]
                                   componentContext:nil
                                              error:&error];
    if (_valdiView) {
        _valdiView.frame = self.bounds;
        _valdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        [self addSubview:_valdiView];
    }
}

- (NSDictionary<NSString *, id> *)buildMergedViewModel {
    NSMutableDictionary<NSString *, id> *vm = [_lastRawProps mutableCopy] ?: [NSMutableDictionary dictionary];
    UIEdgeInsets insets = self.safeAreaInsets;
    UIWindow *hostWindow = self.window;
    UIView *rootHostView = hostWindow.rootViewController.view;
    UIEdgeInsets winInsets = hostWindow ? hostWindow.safeAreaInsets : insets;
    UIEdgeInsets rootInsets = rootHostView ? rootHostView.safeAreaInsets : insets;
    CGFloat rawTop = fmax(fmax(insets.top, winInsets.top), rootInsets.top);
    CGFloat rawRight = fmax(fmax(insets.right, winInsets.right), rootInsets.right);
    CGFloat rawBottom = fmax(fmax(insets.bottom, winInsets.bottom), rootInsets.bottom);
    CGFloat rawLeft = fmax(fmax(insets.left, winInsets.left), rootInsets.left);
    CGFloat stageOriginX = _hasStageRect ? _stageRect.origin.x : 0.0;
    CGFloat stageOriginY = _hasStageRect ? _stageRect.origin.y : 0.0;
    CGFloat headerLeft = 0.0;
    CGFloat headerRight = 0.0;
    CGFloat headerTop = stageOriginY > 1.0 ? 0.0 : rawTop;

#if defined(__IPHONE_26_0) && __IPHONE_OS_VERSION_MAX_ALLOWED >= __IPHONE_26_0
    if (@available(iOS 26.0, *)) {
        UIViewLayoutRegion *horizRegion =
            [UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisHorizontal];
        UIViewLayoutRegion *vertRegion =
            [UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisVertical];
        UIEdgeInsets horizSelf = [self edgeInsetsForLayoutRegion:horizRegion];
        UIEdgeInsets vertSelf = [self edgeInsetsForLayoutRegion:vertRegion];
        UIEdgeInsets horizWin = hostWindow ? [hostWindow edgeInsetsForLayoutRegion:horizRegion] : horizSelf;
        UIEdgeInsets vertWin = hostWindow ? [hostWindow edgeInsetsForLayoutRegion:vertRegion] : vertSelf;
        UIEdgeInsets horizRoot = rootHostView ? [rootHostView edgeInsetsForLayoutRegion:horizRegion] : horizSelf;
        UIEdgeInsets vertRoot = rootHostView ? [rootHostView edgeInsetsForLayoutRegion:vertRegion] : vertSelf;
        CGFloat totalHorizLeft = fmax(fmax(horizSelf.left, horizWin.left), horizRoot.left);
        CGFloat totalHorizRight = fmax(fmax(horizSelf.right, horizWin.right), horizRoot.right);
        CGFloat totalVertTop = fmax(fmax(vertSelf.top, vertWin.top), vertRoot.top);
        CGFloat totalVertBottom = fmax(fmax(vertSelf.bottom, vertWin.bottom), vertRoot.bottom);
        if (stageOriginY <= 1.0) {
            CGFloat remEdgeLeft = fmax(0.0, rawLeft - stageOriginX);
            headerLeft = fmax(0.0, totalHorizLeft - stageOriginX - remEdgeLeft);
            headerRight = fmax(0.0, totalHorizRight - rawRight);
            headerTop = fmax(rawTop, totalVertTop);
        }
        rawBottom = fmax(rawBottom, totalVertBottom);
    }
#endif

    _safeTop = stageOriginY > 1.0 ? 0.0 : rawTop;
    _safeBottom = rawBottom;
    vm[@"safeAreaTop"] = @(_safeTop);
    vm[@"safeAreaRight"] = @(rawRight);
    vm[@"safeAreaBottom"] = @(_safeBottom);
    vm[@"safeAreaLeft"] = @(fmax(0.0, rawLeft - stageOriginX));
    vm[@"safeHeaderLeft"] = @(headerLeft);
    vm[@"safeHeaderRight"] = @(headerRight);
    vm[@"safeHeaderTop"] = @(headerTop);
    vm[@"keyboardHeight"] = @(_keyboardHeight);

    __weak typeof(self) weakSelf = self;
    vm[@"onHaptic"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *style = [SCValdiMarshallerGetString(m, 0) copy] ?: @"selection";
        TriggerNativeChatHaptic(style);
        return YES;
    }];

    vm[@"onAction"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *action = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        NSString *payloadJSON = [SCValdiMarshallerGetString(m, 1) copy] ?: @"{}";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf || !strongSelf->_activeSessionId || action.length == 0) return;

            if ([action isEqualToString:@"copy-text"] || [action isEqualToString:@"turn-copy"]) {
                NSData *data = [payloadJSON dataUsingEncoding:NSUTF8StringEncoding];
                if (data) {
                    NSDictionary *dict = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                    if ([dict isKindOfClass:[NSDictionary class]]) {
                        NSString *text = dict[@"text"];
                        if ([text isKindOfClass:[NSString class]] && text.length > 0) {
                            [UIPasteboard generalPasteboard].string = text;
                        }
                    }
                }
            }

            if (strongSelf.onAction) {
                strongSelf.onAction(strongSelf->_activeSessionId, action, payloadJSON);
            }
        });
        return YES;
    }];

    return vm;
}

- (void)safeAreaInsetsDidChange {
    [super safeAreaInsetsDidChange];
    UIEdgeInsets insets = self.safeAreaInsets;
    if (fabs(_safeTop - insets.top) < 0.5 && fabs(_safeBottom - insets.bottom) < 0.5) {
        return;
    }
    _safeTop = insets.top;
    _safeBottom = insets.bottom;
    if (_valdiView && _valdiView.valdiContext && !self.hidden) {
        _valdiView.valdiContext.viewModel = [self buildMergedViewModel];
    }
}

- (void)handleKeyboardNotification:(NSNotification *)note {
    CGRect endFrame = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGFloat nextHeight = 0;
    if (![note.name isEqualToString:UIKeyboardWillHideNotification] && self.window) {
        CGRect localFrame = [self convertRect:endFrame fromView:nil];
        CGRect overlap = CGRectIntersection(self.bounds, localFrame);
        if (!CGRectIsNull(overlap) && overlap.size.height > 0) {
            nextHeight = overlap.size.height;
        }
    }
    CGFloat delta = nextHeight - _keyboardHeight;
    if (fabs(delta) < 0.5) return;
    _keyboardHeight = nextHeight;
    if (!_valdiView || !_valdiView.valdiContext || self.hidden) return;

    NSTimeInterval duration = [note.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    NSUInteger curve = [note.userInfo[UIKeyboardAnimationCurveUserInfoKey] unsignedIntegerValue];
    UIViewAnimationOptions options = (UIViewAnimationOptions)((curve << 16) | UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction);

    UIScrollView *scrollView = FindPrimaryValdiScrollView(_valdiView);
    CGFloat preContentHeight = scrollView ? scrollView.contentSize.height : 0.0;
    CGFloat preViewportHeight = scrollView ? scrollView.bounds.size.height : 0.0;
    CGFloat preMaxOffset = MAX(0.0, preContentHeight - preViewportHeight);
    BOOL wasNearBottom = scrollView != nil && (preMaxOffset - scrollView.contentOffset.y) <= 96.0;

    void (^applyUpdates)(void) = ^{
        self->_valdiView.valdiContext.viewModel = [self buildMergedViewModel];
        [self->_valdiView layoutIfNeeded];
        if (scrollView) {
            [scrollView layoutIfNeeded];
            CGFloat postMaxOffset = MAX(0.0, scrollView.contentSize.height - scrollView.bounds.size.height);
            if (wasNearBottom) {
                scrollView.contentOffset = CGPointMake(scrollView.contentOffset.x, postMaxOffset);
            } else if (delta > 0.0) {
                CGFloat shifted = MIN(postMaxOffset, MAX(0.0, scrollView.contentOffset.y + delta));
                scrollView.contentOffset = CGPointMake(scrollView.contentOffset.x, shifted);
            }
        }
    };

    if (duration > 0.01) {
        [UIView animateWithDuration:duration delay:0.0 options:options animations:applyUpdates completion:nil];
    } else {
        applyUpdates();
    }
}
#endif

@end
