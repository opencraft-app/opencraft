#import "ValdiOverlayView.h"
#import "ValdiIconImageLoader.h"

#if !defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) || !OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK
#error "OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK=1 is mandatory for OpenCraft iOS builds."
#endif

#if !__has_include(<OpenCraftValdi/SCValdiRuntime.h>)
#error "OpenCraftValdi.xcframework is missing. Run `npm run build:valdi:ios` before compiling OpenCraft iOS."
#endif

#import <OpenCraftValdi/SCValdiConfiguration.h>
#import <OpenCraftValdi/SCValdiContextProtocol.h>
#import <OpenCraftValdi/SCValdiFunctionWithBlock.h>
#import <OpenCraftValdi/SCValdiMarshaller.h>
#import <OpenCraftValdi/SCValdiRuntime.h>
#import <OpenCraftValdi/SCValdiRuntimeManager.h>
#import <OpenCraftValdi/UIView+ValdiObjects.h>
#import <objc/message.h>
#import <objc/runtime.h>

static BOOL OpenCraftViewHasValdiTapRecognizer(UIView *view) {
    for (UIGestureRecognizer *recognizer in view.gestureRecognizers) {
        NSString *className = NSStringFromClass([recognizer class]);
        if ([className hasPrefix:@"SCValdi"]) {
            return YES;
        }
    }
    return NO;
}

static BOOL OpenCraftSubtreeHasInteractiveControl(UIView *root, UIView *candidate) {
    if (candidate != root) {
        if ([candidate isKindOfClass:[UIControl class]] ||
            [candidate isKindOfClass:[UITextField class]] ||
            [candidate isKindOfClass:[UITextView class]] ||
            OpenCraftViewHasValdiTapRecognizer(candidate)) {
            return YES;
        }
    }
    for (UIView *subview in candidate.subviews) {
        if (OpenCraftSubtreeHasInteractiveControl(root, subview)) {
            return YES;
        }
    }
    return NO;
}

static void OpenCraftNormalizeGlassHierarchy(UIView *view) {
    if (!view) return;
    Class glassEffectClass = NSClassFromString(@"UIGlassEffect");
    if (glassEffectClass && [view isKindOfClass:[UIVisualEffectView class]]) {
        UIVisualEffectView *effectView = (UIVisualEffectView *)view;
        UIVisualEffect *effect = effectView.effect;
        if (effect && [effect isKindOfClass:glassEffectClass] &&
            !OpenCraftViewHasValdiTapRecognizer(effectView) &&
            OpenCraftSubtreeHasInteractiveControl(effectView, effectView)) {
            @try {
                id currentInteractive = [effect valueForKey:@"interactive"];
                if ([currentInteractive respondsToSelector:@selector(boolValue)] && [currentInteractive boolValue]) {
                    UIVisualEffect *updated = [effect copy];
                    [updated setValue:@NO forKey:@"interactive"];
                    effectView.effect = updated;
                }
            } @catch (__unused NSException *exception) {
                // Keep compatibility across SDK builds where UIGlassEffect keys differ.
            }
        }
    }
    for (UIView *subview in view.subviews) {
        OpenCraftNormalizeGlassHierarchy(subview);
    }
}

static void OpenCraftInstallValdiGlassCoexistenceOnClass(NSString *className) {
    Class targetClass = NSClassFromString(className);
    if (!targetClass) return;
    SEL selector = @selector(gestureRecognizer:shouldRecognizeSimultaneouslyWithGestureRecognizer:);
    Method existingMethod = class_getInstanceMethod(targetClass, selector);
    BOOL (*originalImp)(id, SEL, UIGestureRecognizer *, UIGestureRecognizer *) = NULL;
    if (existingMethod) {
        originalImp = (BOOL (*)(id, SEL, UIGestureRecognizer *, UIGestureRecognizer *))method_getImplementation(existingMethod);
    }
    IMP replacement = imp_implementationWithBlock(^BOOL(id selfObj, UIGestureRecognizer *gestureRecognizer, UIGestureRecognizer *otherGestureRecognizer) {
        UIView *ownView = gestureRecognizer.view;
        UIView *otherView = otherGestureRecognizer.view;
        if (ownView && otherView && ownView != otherView && [ownView isDescendantOfView:otherView]) {
            if ([otherView isKindOfClass:[UIVisualEffectView class]] ||
                [NSStringFromClass([otherView class]) containsString:@"Glass"]) {
                return YES;
            }
        }
        if (originalImp) {
            return originalImp(selfObj, selector, gestureRecognizer, otherGestureRecognizer);
        }
        return NO;
    });
    if (existingMethod) {
        if (!class_addMethod(targetClass, selector, replacement, method_getTypeEncoding(existingMethod))) {
            method_setImplementation(existingMethod, replacement);
        }
    } else {
        class_addMethod(targetClass, selector, replacement, "B@:@@");
    }
}

static void OpenCraftInstallValdiGlassGestureCompatibility(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        OpenCraftInstallValdiGlassCoexistenceOnClass(@"SCValdiTapGestureRecognizer");
        OpenCraftInstallValdiGlassCoexistenceOnClass(@"SCValdiFastDoubleTapGestureRecognizer");
    });
}

static void PerformSystemHaptic(NSString *style) {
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

static SCValdiRuntime *OpenCraftValdiMainRuntime(void) {
    static SCValdiRuntimeManager *manager;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        OpenCraftInstallValdiGlassGestureCompatibility();
        manager = [SCValdiRuntimeManager new];
        [manager updateConfiguration:^(SCValdiConfiguration *configuration) {
            configuration.imageLoaders = @[[ValdiIconImageLoader sharedLoader]];
#if DEBUG
            BOOL enableHotReload = [[[NSProcessInfo processInfo] environment][@"OPENCRAFT_VALDI_HOTRELOAD"] isEqualToString:@"1"];
            configuration.enableDebuggerService = enableHotReload;
            configuration.disableHotReloader = !enableHotReload;
            if (enableHotReload) {
                configuration.debuggerServicePort = 8171;
            }
#else
            configuration.enableDebuggerService = NO;
            configuration.disableHotReloader = YES;
#endif
        }];
    });
    return manager.mainRuntime;
}

@implementation ValdiOverlayView {
    UIView *_valdiContent;
    NSDictionary<NSString *, id> *_lastState;
    NSDictionary<NSString *, id> *_pairingProps;
    CGFloat _safeTop;
    CGFloat _safeBottom;
    CGFloat _safeRight;
    CGFloat _keyboardHeight;
    BOOL _interactiveModal;
    BOOL _floatingControlVisible;
    BOOL _pairingBannerVisible;
}

+ (BOOL)isRuntimeLinked {
    return YES;
}

+ (id)sharedRuntime {
    return OpenCraftValdiMainRuntime();
}

- (UIView *)mountedValdiView {
    return _valdiContent;
}

+ (void)normalizeGlassContainersInView:(UIView *)rootView {
    if (!rootView) return;
    OpenCraftNormalizeGlassHierarchy(rootView);
    __weak UIView *weakRoot = rootView;
    dispatch_async(dispatch_get_main_queue(), ^{
        OpenCraftNormalizeGlassHierarchy(weakRoot);
    });
}

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.opaque = NO;
        self.userInteractionEnabled = NO;
        _lastState = @{@"mode": @"idle"};
        _pairingProps = @{};
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleKeyboardNotification:)
                                                     name:UIKeyboardWillChangeFrameNotification
                                                   object:nil];
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleKeyboardNotification:)
                                                     name:UIKeyboardWillHideNotification
                                                   object:nil];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)triggerHapticStyle:(NSString *)style {
    PerformSystemHaptic(style ?: @"selection");
}

- (NSDictionary<NSString *, id> *)buildMergedViewModel {
    NSMutableDictionary<NSString *, id> *vm = [_lastState mutableCopy] ?: [NSMutableDictionary dictionary];
    if (_pairingProps.count > 0) {
        [vm addEntriesFromDictionary:_pairingProps];
    }
    vm[@"safeAreaTop"] = @(_safeTop);
    vm[@"safeAreaBottom"] = @(_safeBottom);
    vm[@"safeAreaRight"] = @(_safeRight);
    vm[@"keyboardHeight"] = @(_keyboardHeight);

    __weak typeof(self) weakSelf = self;
    vm[@"onHaptic"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *style = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"selection";
        PerformSystemHaptic(style);
        return YES;
    }];
    vm[@"onOpenSourceSettings"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onOpenSourceSettings) {
                strongSelf.onOpenSourceSettings();
            }
        });
        return YES;
    }];
    vm[@"onCloseOverlay"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onCloseOverlay) {
                strongSelf.onCloseOverlay();
            }
        });
        return YES;
    }];
    vm[@"onSaveSource"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *kind = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"bundled";
        NSString *url = [SCValdiMarshallerGetString(marshaller, 1) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onSaveSource) {
                strongSelf.onSaveSource(kind, url);
            }
        });
        return YES;
    }];
    vm[@"onScanQr"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onScanQR) {
                strongSelf.onScanQR();
            }
        });
        return YES;
    }];
    vm[@"onConfirmResult"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        BOOL confirmed = SCValdiMarshallerGetBool(marshaller, 0);
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onConfirmResult) {
                strongSelf.onConfirmResult(confirmed);
            }
        });
        return YES;
    }];
    vm[@"onActionSheetResult"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *raw = [SCValdiMarshallerGetString(marshaller, 0) copy];
        NSString *resolved = (raw.length > 0) ? raw : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onActionSheetResult) {
                strongSelf.onActionSheetResult(resolved);
            }
        });
        return YES;
    }];
    vm[@"onWelcomeConnect"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onWelcomeConnect) {
                strongSelf.onWelcomeConnect();
            }
        });
        return YES;
    }];
    vm[@"onWelcomeExplore"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onWelcomeExplore) {
                strongSelf.onWelcomeExplore();
            }
        });
        return YES;
    }];
    vm[@"onWelcomeStyleLab"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onWelcomeStyleLab) {
                strongSelf.onWelcomeStyleLab();
            }
        });
        return YES;
    }];
    vm[@"onWelcomeThemePref"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *pref = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"system";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onWelcomeThemePref) {
                strongSelf.onWelcomeThemePref(pref);
            }
        });
        return YES;
    }];
    vm[@"onConnectInboundLink"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *kind = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"";
        NSString *targetUrl = [SCValdiMarshallerGetString(marshaller, 1) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onConnectInboundLink) {
                strongSelf.onConnectInboundLink(kind, targetUrl);
            }
        });
        return YES;
    }];
    vm[@"onPrefillSourceUrl"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *sourceUrl = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf) {
                strongSelf->_pairingBannerVisible = NO;
                [strongSelf refreshDisplayVisibility];
                if (strongSelf.onPrefillSourceUrl) {
                    strongSelf.onPrefillSourceUrl(sourceUrl);
                }
            }
        });
        return YES;
    }];
    vm[@"onPairingBannerAction"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf) {
                strongSelf->_pairingBannerVisible = NO;
                [strongSelf refreshDisplayVisibility];
                if (strongSelf.onPairingBannerAction) {
                    strongSelf.onPairingBannerAction();
                }
            }
        });
        return YES;
    }];
    vm[@"onPairingBannerDismiss"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf) {
                strongSelf->_pairingBannerVisible = NO;
                [strongSelf refreshDisplayVisibility];
                if (strongSelf.onPairingBannerDismiss) {
                    strongSelf.onPairingBannerDismiss();
                }
            }
        });
        return YES;
    }];
    return vm;
}

- (void)ensureValdiMounted {
    if (_valdiContent) return;
    NSError *error = nil;
    _valdiContent = [OpenCraftValdiMainRuntime() loadViewWithComponentPath:@"MobileNativeOverlay@opencraft_design_valdi/src/MobileNativeOverlay"
                                                                     owner:nil
                                                                 viewModel:[self buildMergedViewModel]
                                                          componentContext:nil
                                                                     error:&error];
    if (_valdiContent) {
        _valdiContent.frame = self.bounds;
        _valdiContent.backgroundColor = [UIColor clearColor];
        _valdiContent.opaque = NO;
        _valdiContent.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        [self addSubview:_valdiContent];
    }
}
- (void)refreshDisplayVisibility {
    BOOL needsDisplay = _interactiveModal || _floatingControlVisible || _pairingBannerVisible;
    if (needsDisplay) {
        [self ensureValdiMounted];
    }
    if (_valdiContent) {
        _valdiContent.valdiContext.viewModel = [self buildMergedViewModel];
        _valdiContent.hidden = !needsDisplay;
        if (needsDisplay) {
            [ValdiOverlayView normalizeGlassContainersInView:_valdiContent];
        }
    }
    self.userInteractionEnabled = needsDisplay;
}

- (void)applyState:(NSDictionary<NSString *, id> *)state
  interactiveModal:(BOOL)interactiveModal
floatingControlVisible:(BOOL)floatingControlVisible {
    _lastState = [state copy] ?: @{};
    _interactiveModal = interactiveModal;
    _floatingControlVisible = floatingControlVisible;
    BOOL dark = [_lastState[@"dark"] respondsToSelector:@selector(boolValue)] && [_lastState[@"dark"] boolValue];
    self.overrideUserInterfaceStyle = dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
    [self refreshDisplayVisibility];
}

- (void)presentInboundLink:(NSString *)rawUrl
                  sequence:(NSInteger)sequence
        allowDebugLoopback:(BOOL)allowDebugLoopback
           connectingLabel:(NSString *)connectingLabel
              invalidLabel:(NSString *)invalidLabel
              dismissLabel:(NSString *)dismissLabel
                      dark:(BOOL)dark {
    NSMutableDictionary<NSString *, id> *next = [_pairingProps mutableCopy] ?: [NSMutableDictionary dictionary];
    next[@"inboundSequence"] = @(sequence);
    next[@"inboundRawUrl"] = rawUrl ?: @"";
    next[@"allowDebugLoopback"] = @(allowDebugLoopback);
    next[@"pairingConnectingLabel"] = connectingLabel ?: @"";
    next[@"pairingInvalidLabel"] = invalidLabel ?: @"";
    next[@"pairingDismissLabel"] = dismissLabel ?: @"";
    _pairingProps = [next copy];

    NSMutableDictionary<NSString *, id> *base = [_lastState mutableCopy] ?: [NSMutableDictionary dictionary];
    base[@"dark"] = @(dark);
    _lastState = [base copy];
    _pairingBannerVisible = YES;
    [self refreshDisplayVisibility];
}

- (void)applyPairingBannerSync:(NSDictionary<NSString *, id> *)pairingProps
                 bannerVisible:(BOOL)bannerVisible
                          dark:(BOOL)dark {
    NSMutableDictionary<NSString *, id> *next = [_pairingProps mutableCopy] ?: [NSMutableDictionary dictionary];
    [next addEntriesFromDictionary:(pairingProps ?: @{})];
    _pairingProps = [next copy];

    NSMutableDictionary<NSString *, id> *base = [_lastState mutableCopy] ?: [NSMutableDictionary dictionary];
    base[@"dark"] = @(dark);
    _lastState = [base copy];
    _pairingBannerVisible = bannerVisible;
    [self refreshDisplayVisibility];
}

- (BOOL)pointInside:(CGPoint)point withEvent:(UIEvent *)event {
    if (!self.userInteractionEnabled || self.hidden) {
        return NO;
    }
    if (_interactiveModal) {
        return [super pointInside:point withEvent:event];
    }
    if (_floatingControlVisible) {
        CGFloat pillSize = 56.0;
        CGRect hitRect = CGRectMake(
            MAX(0.0, self.bounds.size.width - _safeRight - 10.0 - pillSize),
            (self.bounds.size.height - pillSize) * 0.5,
            pillSize + 10.0,
            pillSize
        );
        if (CGRectContainsPoint(hitRect, point)) {
            return YES;
        }
    }
    if (_pairingBannerVisible) {
        CGFloat rightMargin = MAX(16.0, _safeRight + 16.0);
        CGFloat bottomMargin = MAX(16.0, MAX(_safeBottom + 14.0, _keyboardHeight > 0.0 ? _keyboardHeight + 12.0 : 0.0));
        CGFloat cardWidth = MIN(372.0, MAX(120.0, self.bounds.size.width - 32.0));
        CGFloat cardHeight = 132.0;
        CGRect bannerRect = CGRectMake(
            MAX(8.0, self.bounds.size.width - rightMargin - cardWidth),
            MAX(8.0, self.bounds.size.height - bottomMargin - cardHeight),
            cardWidth,
            cardHeight
        );
        if (CGRectContainsPoint(bannerRect, point)) {
            return YES;
        }
    }
    return NO;
}

- (void)safeAreaInsetsDidChange {
    [super safeAreaInsetsDidChange];
    UIEdgeInsets insets = self.safeAreaInsets;
    if (fabs(_safeTop - insets.top) < 0.5 && fabs(_safeBottom - insets.bottom) < 0.5 && fabs(_safeRight - insets.right) < 0.5) {
        return;
    }
    _safeTop = insets.top;
    _safeBottom = insets.bottom;
    _safeRight = insets.right;
    if (_valdiContent) {
        _valdiContent.valdiContext.viewModel = [self buildMergedViewModel];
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
    if (fabs(_keyboardHeight - nextHeight) < 0.5) return;
    _keyboardHeight = nextHeight;
    if (_valdiContent) {
        _valdiContent.valdiContext.viewModel = [self buildMergedViewModel];
    }
}

@end
