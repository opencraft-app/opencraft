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

@interface ValdiModelPickerSheetController () <UIAdaptivePresentationControllerDelegate>
@end

@implementation ValdiModelPickerSheetController {
    NSDictionary<NSString *, id> *_lastRawProps;
    CGFloat _keyboardHeight;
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
    [self configureDetentsForProps:_lastRawProps];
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
    [self applySheetAppearanceFromRawProps:_lastRawProps];
    if (![prevLayer isEqualToString:nextLayer]) {
        [self configureDetentsForProps:_lastRawProps];
    }
    [self refreshValdiViewModel];
}

- (void)applySheetAppearanceFromRawProps:(NSDictionary<NSString *, id> *)rawProps {
    BOOL dark = [rawProps[@"dark"] respondsToSelector:@selector(boolValue)] && [rawProps[@"dark"] boolValue];
    self.overrideUserInterfaceStyle = dark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
    self.view.backgroundColor = dark
        ? [UIColor colorWithRed:0.13 green:0.13 blue:0.15 alpha:1.0]
        : [UIColor whiteColor];
}

- (void)configureDetentsForProps:(NSDictionary<NSString *, id> *)rawProps {
    UISheetPresentationController *sheet = self.sheetPresentationController;
    if (!sheet) return;
    NSString *layer = [rawProps[@"layer"] isKindOfClass:[NSString class]] ? rawProps[@"layer"] : @"models";
    sheet.prefersGrabberVisible = YES;
    sheet.prefersScrollingExpandsWhenScrolledToEdge = YES;
    sheet.preferredCornerRadius = 24.0;
    sheet.detents = @[
        [UISheetPresentationControllerDetent mediumDetent],
        [UISheetPresentationControllerDetent largeDetent],
    ];
    [sheet animateChanges:^{
        sheet.selectedDetentIdentifier = [layer isEqualToString:@"effort"]
            ? UISheetPresentationControllerDetentIdentifierMedium
            : UISheetPresentationControllerDetentIdentifierLarge;
    }];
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
    _keyboardHeight = nextHeight;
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
        @"safeAreaTop": @(6.0),
        @"safeAreaBottom": @(MAX(16.0, self.viewLoaded ? self.view.safeAreaInsets.bottom : 16.0)),
        @"keyboardHeight": @(_keyboardHeight),
        @"modelPickerProps": pickerProps,
        @"onHaptic": hapticFn,
    };
}

@end
