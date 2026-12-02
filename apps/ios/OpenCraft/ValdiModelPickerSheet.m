#import "ValdiModelPickerSheet.h"
#import "ValdiOverlayView.h"

#if !defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) || !OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK
#error "OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK=1 is mandatory for OpenCraft iOS builds."
#endif

#if !__has_include(<OpenCraftValdi/SCValdiRuntime.h>)
#error "OpenCraftValdi.xcframework is missing. Run `npm run build:valdi:ios` before compiling OpenCraft iOS."
#endif

#import <OpenCraftValdi/SCValdiContextProtocol.h>
#import <OpenCraftValdi/SCValdiFunctionWithBlock.h>
#import <OpenCraftValdi/SCValdiMarshaller.h>
#import <OpenCraftValdi/SCValdiRootViewProtocol.h>
#import <OpenCraftValdi/SCValdiRuntime.h>
#import <OpenCraftValdi/UIView+ValdiObjects.h>

static NSString * const kOCDetentEffortIdentifier = @"com.opencraft.detent.modelpicker.effort";
static NSString * const kOCDetentModelsFitIdentifier = @"com.opencraft.detent.modelpicker.modelsFit";

static void TriggerSheetHaptic(NSString *style) {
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

static CGFloat EstimatePickerContentHeight(NSDictionary<NSString *, id> *rawProps) {
    NSString *layer = [rawProps[@"layer"] isKindOfClass:[NSString class]] ? rawProps[@"layer"] : @"models";
    if ([layer isEqualToString:@"effort"]) {
        return 190.0;
    }

    CGFloat height = 18.0; // grabber + top inset
    NSArray *machineTabs = [rawProps[@"machineTabs"] isKindOfClass:[NSArray class]] ? rawProps[@"machineTabs"] : nil;
    if (machineTabs.count > 1) {
        height += 48.0;
    }
    NSArray *agentTabs = [rawProps[@"agentTabs"] isKindOfClass:[NSArray class]] ? rawProps[@"agentTabs"] : nil;
    if (agentTabs.count > 0) {
        height += 53.0;
    }
    if ([rawProps[@"crossMachineNotice"] isKindOfClass:[NSString class]] && [rawProps[@"crossMachineNotice"] length] > 0) {
        height += 54.0;
    }
    if ([rawProps[@"handoffNotice"] isKindOfClass:[NSString class]] && [rawProps[@"handoffNotice"] length] > 0) {
        height += 54.0;
    }
    height += 47.0; // flush inline search row + divider

    NSArray *families = [rawProps[@"families"] isKindOfClass:[NSArray class]] ? rawProps[@"families"] : nil;
    NSUInteger familyCount = families.count;
    if (familyCount > 0) {
        height += 24.0 + (CGFloat)familyCount * 46.0;
    } else {
        height += 56.0;
    }

    if ([rawProps[@"statusMessage"] isKindOfClass:[NSString class]] && [rawProps[@"statusMessage"] length] > 0) {
        height += 44.0;
    }
    if ([rawProps[@"configureLabel"] isKindOfClass:[NSString class]] && [rawProps[@"configureLabel"] length] > 0) {
        height += 58.0;
    }

    height += 20.0; // bottom breathing room
    return height;
}

@interface ValdiModelPickerSheetController () <UIAdaptivePresentationControllerDelegate>
@end

@implementation ValdiModelPickerSheetController {
    NSDictionary<NSString *, id> *_lastRawProps;
    CGFloat _keyboardHeight;
    CGFloat _lastEstimatedHeight;
    UIView<SCValdiRootViewProtocol> *_valdiView;
}

+ (BOOL)isAvailable {
    return [ValdiOverlayView isRuntimeLinked] && ([ValdiOverlayView sharedRuntime] != nil);
}

- (nullable instancetype)initWithSessionId:(NSString *)sessionId
                                  rawProps:(NSDictionary<NSString *, id> *)rawProps {
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return nil;

    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _sessionId = [sessionId copy];
        _lastRawProps = [rawProps copy] ?: @{};
        self.modalPresentationStyle = UIModalPresentationPageSheet;

        NSDictionary<NSString *, id> *shellVM = [self buildShellViewModelFromRawProps:_lastRawProps];
        NSError *error = nil;
        _valdiView = [runtime loadViewWithComponentPath:@"MobileNativePageShell@opencraft_design_valdi/src/MobileNativePageShell"
                                                  owner:nil
                                              viewModel:shellVM
                                       componentContext:nil
                                                  error:&error];
        if (!_valdiView) {
            return nil;
        }
        [self applySheetAppearanceFromRawProps:_lastRawProps];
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

- (void)viewDidLoad {
    [super viewDidLoad];
    self.presentationController.delegate = self;
    if (_valdiView) {
        _valdiView.frame = self.view.bounds;
        _valdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        [self.view addSubview:_valdiView];
        [ValdiOverlayView normalizeGlassContainersInView:_valdiView];
    }
    [self configureDetentsForProps:_lastRawProps animated:NO];
}

- (void)viewSafeAreaInsetsDidChange {
    [super viewSafeAreaInsetsDidChange];
    [self refreshValdiViewModel];
}

- (void)presentationControllerDidDismiss:(UIPresentationController *)presentationController {
    if (self.onInteractiveDismiss) {
        self.onInteractiveDismiss();
    }
}

- (void)updateWithRawProps:(NSDictionary<NSString *, id> *)rawProps {
    NSString *prevLayer = [_lastRawProps[@"layer"] isKindOfClass:[NSString class]] ? _lastRawProps[@"layer"] : @"models";
    _lastRawProps = [rawProps copy] ?: @{};
    NSString *nextLayer = [_lastRawProps[@"layer"] isKindOfClass:[NSString class]] ? _lastRawProps[@"layer"] : @"models";
    CGFloat nextEstimate = EstimatePickerContentHeight(_lastRawProps);
    [self applySheetAppearanceFromRawProps:_lastRawProps];
    if (![prevLayer isEqualToString:nextLayer] || fabs(nextEstimate - _lastEstimatedHeight) > 8.0) {
        [self configureDetentsForProps:_lastRawProps animated:YES];
    }
    [self refreshValdiViewModel];
}

- (void)applySheetAppearanceFromRawProps:(NSDictionary<NSString *, id> *)rawProps {
    BOOL dark = [rawProps[@"dark"] respondsToSelector:@selector(boolValue)] && [rawProps[@"dark"] boolValue];
    self.overrideUserInterfaceStyle = dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
    // Match OpenCraft themeColors(dark).surface (#ffffff light / #242424 dark)
    self.view.backgroundColor = dark
        ? [UIColor colorWithRed:36.0 / 255.0 green:36.0 / 255.0 blue:36.0 / 255.0 alpha:1.0]
        : [UIColor whiteColor];
}

- (void)configureDetentsForProps:(NSDictionary<NSString *, id> *)rawProps animated:(BOOL)animated {
    UISheetPresentationController *sheet = self.sheetPresentationController;
    if (!sheet) return;

    NSString *layer = [rawProps[@"layer"] isKindOfClass:[NSString class]] ? rawProps[@"layer"] : @"models";
    CGFloat estimated = EstimatePickerContentHeight(rawProps);
    _lastEstimatedHeight = estimated;

    sheet.prefersGrabberVisible = YES;
    sheet.prefersScrollingExpandsWhenScrolledToEdge = YES;
    sheet.preferredCornerRadius = 26.0;

    BOOL isEffort = [layer isEqualToString:@"effort"];
    NSArray *families = [rawProps[@"families"] isKindOfClass:[NSArray class]] ? rawProps[@"families"] : nil;
    BOOL needsExpandableLarge = !isEffort && (families.count > 5 || _keyboardHeight > 0.0);
    BOOL selectLarge = !isEffort && (_keyboardHeight > 0.0);

    void (^applyBlock)(void) = ^{
        if (isEffort) {
            UISheetPresentationControllerDetent *effortDetent =
                [UISheetPresentationControllerDetent customDetentWithIdentifier:kOCDetentEffortIdentifier
                                                                       resolver:^CGFloat(id<UISheetPresentationControllerDetentResolutionContext> context) {
                return fmin(context.maximumDetentValue, 194.0);
            }];
            sheet.detents = @[effortDetent];
            sheet.selectedDetentIdentifier = kOCDetentEffortIdentifier;
        } else {
            CGFloat targetHeight = estimated;
            UISheetPresentationControllerDetent *fitDetent =
                [UISheetPresentationControllerDetent customDetentWithIdentifier:kOCDetentModelsFitIdentifier
                                                                       resolver:^CGFloat(id<UISheetPresentationControllerDetentResolutionContext> context) {
                CGFloat maxInitial = context.maximumDetentValue * 0.70;
                return fmin(maxInitial, fmax(250.0, targetHeight));
            }];
            if (needsExpandableLarge) {
                sheet.detents = @[fitDetent, [UISheetPresentationControllerDetent largeDetent]];
            } else {
                sheet.detents = @[fitDetent];
            }
            sheet.selectedDetentIdentifier = selectLarge
                ? UISheetPresentationControllerDetentIdentifierLarge
                : kOCDetentModelsFitIdentifier;
        }
        [sheet invalidateDetents];
    };

    if (animated && self.viewIfLoaded.window != nil) {
        [sheet animateChanges:applyBlock];
    } else {
        applyBlock();
    }
}

- (void)handleKeyboardNotification:(NSNotification *)note {
    CGRect endFrame = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGFloat nextHeight = 0;
    if (![note.name isEqualToString:UIKeyboardWillHideNotification] && self.view.window) {
        CGRect localFrame = [self.view convertRect:endFrame fromView:nil];
        CGRect overlap = CGRectIntersection(self.view.bounds, localFrame);
        if (!CGRectIsNull(overlap) && overlap.size.height > 0) {
            nextHeight = overlap.size.height;
        }
    }
    if (fabs(_keyboardHeight - nextHeight) < 0.5) return;
    BOOL keyboardVisibilityChanged = (_keyboardHeight <= 0.5) != (nextHeight <= 0.5);
    _keyboardHeight = nextHeight;
    if (keyboardVisibilityChanged) {
        [self configureDetentsForProps:_lastRawProps animated:YES];
    }
    [self refreshValdiViewModel];
}

- (void)refreshValdiViewModel {
    if (_valdiView && _valdiView.valdiContext) {
        _valdiView.valdiContext.viewModel = [self buildShellViewModelFromRawProps:_lastRawProps];
        [ValdiOverlayView normalizeGlassContainersInView:_valdiView];
    }
}

- (NSDictionary<NSString *, id> *)buildShellViewModelFromRawProps:(NSDictionary<NSString *, id> *)rawProps {
    BOOL dark = [rawProps[@"dark"] respondsToSelector:@selector(boolValue)] && [rawProps[@"dark"] boolValue];
    BOOL touch = ![rawProps[@"touch"] respondsToSelector:@selector(boolValue)] || [rawProps[@"touch"] boolValue];

    NSMutableDictionary<NSString *, id> *pickerProps = [NSMutableDictionary dictionaryWithDictionary:rawProps];
    __weak typeof(self) weakSelf = self;

    SCValdiFunctionWithBlock *hapticFn = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *style = [SCValdiMarshallerGetString(m, 0) copy] ?: @"selection";
        TriggerSheetHaptic(style);
        return YES;
    }];

    void (^emit)(NSString *, NSString * _Nullable) = ^(NSString *action, NSString * _Nullable val) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onAction) {
                strongSelf.onAction(action, val);
            }
        });
    };

    pickerProps[@"onHaptic"] = hapticFn;
    pickerProps[@"onSwitchToModels"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        emit(@"switch-to-models", nil);
        return YES;
    }];
    pickerProps[@"onSelectEffort"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        emit(@"select-effort", val);
        return YES;
    }];
    pickerProps[@"onToggleFastMode"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        emit(@"toggle-fast-mode", nil);
        return YES;
    }];
    pickerProps[@"onResetEffort"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        emit(@"reset-effort", nil);
        return YES;
    }];
    pickerProps[@"onSelectMachine"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        emit(@"select-machine", val);
        return YES;
    }];
    pickerProps[@"onSelectAgent"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        emit(@"select-agent", val);
        return YES;
    }];
    pickerProps[@"onQueryChange"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        emit(@"query-change", val);
        return YES;
    }];
    pickerProps[@"onSelectFamily"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        emit(@"select-family", val);
        return YES;
    }];
    if (rawProps[@"retryLabel"] != nil) {
        pickerProps[@"onRetry"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            emit(@"retry", nil);
            return YES;
        }];
    }
    if (rawProps[@"configureLabel"] != nil) {
        pickerProps[@"onConfigure"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            emit(@"configure", nil);
            return YES;
        }];
    }

    return @{
        @"page": @"model-picker",
        @"dark": @(dark),
        @"touch": @(touch),
        @"safeAreaTop": @(8.0),
        @"safeAreaBottom": @(MAX(12.0, self.viewLoaded ? self.view.safeAreaInsets.bottom : 12.0)),
        @"keyboardHeight": @(_keyboardHeight),
        @"modelPickerProps": pickerProps,
        @"onHaptic": hapticFn,
    };
}

@end
