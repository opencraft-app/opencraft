#import "ValdiNativeShellView.h"
#import "ValdiOverlayView.h"

#if defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) && OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK && __has_include(<OpenCraftValdi/SCValdiRuntime.h>)
#define OPENCRAFT_HAS_VALDI_SHELL 1
#import <OpenCraftValdi/SCValdiContextProtocol.h>
#import <OpenCraftValdi/SCValdiFunctionWithBlock.h>
#import <OpenCraftValdi/SCValdiMarshaller.h>
#import <OpenCraftValdi/SCValdiRootViewProtocol.h>
#import <OpenCraftValdi/SCValdiRuntime.h>
#import <OpenCraftValdi/UIView+ValdiObjects.h>
#else
#define OPENCRAFT_HAS_VALDI_SHELL 0
#endif

static const CGFloat kWideSplitBreakpoint = 768.0;
static const CGFloat kWideSidebarWidth = 276.0;

static void PerformShellHaptic(NSString *style) {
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

static UIColor * _Nullable ParseShellCSSColor(NSString * _Nullable raw) {
    if (![raw isKindOfClass:[NSString class]] || raw.length == 0) return nil;
    NSString *trimmed = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([trimmed hasPrefix:@"#"]) {
        NSString *hex = [trimmed substringFromIndex:1];
        if (hex.length == 3) {
            hex = [NSString stringWithFormat:@"%C%C%C%C%C%Cff",
                   [hex characterAtIndex:0], [hex characterAtIndex:0],
                   [hex characterAtIndex:1], [hex characterAtIndex:1],
                   [hex characterAtIndex:2], [hex characterAtIndex:2]];
        } else if (hex.length == 6) {
            hex = [hex stringByAppendingString:@"ff"];
        }
        if (hex.length == 8) {
            unsigned long long rgba = 0;
            NSScanner *scanner = [NSScanner scannerWithString:hex];
            if ([scanner scanHexLongLong:&rgba]) {
                return [UIColor colorWithRed:((rgba >> 24) & 0xff) / 255.0
                                       green:((rgba >> 16) & 0xff) / 255.0
                                        blue:((rgba >> 8) & 0xff) / 255.0
                                       alpha:(rgba & 0xff) / 255.0];
            }
        }
        return nil;
    }
    if ([[trimmed lowercaseString] hasPrefix:@"rgb"]) {
        NSRange open = [trimmed rangeOfString:@"("];
        NSRange close = [trimmed rangeOfString:@")" options:NSBackwardsSearch];
        if (open.location == NSNotFound || close.location == NSNotFound || close.location <= open.location) return nil;
        NSString *body = [trimmed substringWithRange:NSMakeRange(open.location + 1, close.location - open.location - 1)];
        body = [[body stringByReplacingOccurrencesOfString:@"," withString:@" "]
                stringByReplacingOccurrencesOfString:@"/" withString:@" "];
        NSArray<NSString *> *parts = [body componentsSeparatedByCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        NSMutableArray<NSString *> *tokens = [NSMutableArray array];
        for (NSString *p in parts) {
            if (p.length > 0) [tokens addObject:p];
        }
        if (tokens.count == 3 || tokens.count == 4) {
            CGFloat r = [tokens[0] doubleValue] / 255.0;
            CGFloat g = [tokens[1] doubleValue] / 255.0;
            CGFloat b = [tokens[2] doubleValue] / 255.0;
            CGFloat a = (tokens.count == 4) ? [tokens[3] doubleValue] : 1.0;
            return [UIColor colorWithRed:MIN(MAX(r, 0.0), 1.0)
                                   green:MIN(MAX(g, 0.0), 1.0)
                                    blue:MIN(MAX(b, 0.0), 1.0)
                                   alpha:MIN(MAX(a, 0.0), 1.0)];
        }
    }
    return nil;
}

@interface ValdiNativeShellView () <UIGestureRecognizerDelegate>
@end

@implementation ValdiNativeShellView {
    UIView *_stageContainer;
    UIView *_drawerScrimView;
    UIView *_sidebarContainer;
    UIView *_chromeContainer;
    UIView *_modalContainer;

    UIScreenEdgePanGestureRecognizer *_edgeOpenPan;
    UIPanGestureRecognizer *_drawerClosePan;

    BOOL _wideSidebarExpanded;
    BOOL _compactDrawerOpen;
    BOOL _isDraggingDrawer;
    CGFloat _drawerDragProgress;

    BOOL _touchDensity;
    UIColor *_canvasUIColor;
    UIColor *_surfaceUIColor;

    BOOL _standaloneModeActive;
    NSInteger _standaloneCommandSeq;
    NSString *_standaloneCommandJson;
    NSString *_activeStageKind;

    CGFloat _safeTop;
    CGFloat _safeBottom;
    CGFloat _safeLeft;
    CGFloat _safeRight;
    CGFloat _keyboardHeight;
    NSInteger _lastAppliedWideState;

    CGRect _lastReportedStageFrame;

#if OPENCRAFT_HAS_VALDI_SHELL
    UIView<SCValdiRootViewProtocol> *_chromeValdiView;
    UIView<SCValdiRootViewProtocol> *_sidebarValdiView;
    UIView<SCValdiRootViewProtocol> *_stageValdiView;
    UIView<SCValdiRootViewProtocol> *_modalValdiView;
#endif
}

+ (BOOL)isAvailable {
#if OPENCRAFT_HAS_VALDI_SHELL
    return [ValdiOverlayView isRuntimeLinked] && ([ValdiOverlayView sharedRuntime] != nil);
#else
    return NO;
#endif
}

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.opaque = NO;
        _wideSidebarExpanded = YES;
        _compactDrawerOpen = NO;
        _isDraggingDrawer = NO;
        _drawerDragProgress = 0.0;
        _touchDensity = YES;
        _canvasUIColor = [UIColor colorWithRed:0.969 green:0.969 blue:0.969 alpha:1.0];
        _surfaceUIColor = [UIColor whiteColor];
        _lastAppliedWideState = -1;
        _lastReportedStageFrame = CGRectNull;

        _stageContainer = [[UIView alloc] initWithFrame:frame];
        _stageContainer.backgroundColor = _surfaceUIColor;
        _stageContainer.clipsToBounds = YES;
        _stageContainer.hidden = YES;
        [self addSubview:_stageContainer];

        _drawerScrimView = [[UIView alloc] initWithFrame:frame];
        _drawerScrimView.backgroundColor = [UIColor colorWithWhite:0.0 alpha:0.24];
        _drawerScrimView.alpha = 0.0;
        _drawerScrimView.hidden = YES;
        UITapGestureRecognizer *scrimTap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(handleScrimTap)];
        [_drawerScrimView addGestureRecognizer:scrimTap];
        [self addSubview:_drawerScrimView];

        _sidebarContainer = [[UIView alloc] initWithFrame:CGRectMake(0, 0, kWideSidebarWidth, frame.size.height)];
        _sidebarContainer.backgroundColor = _canvasUIColor;
        _sidebarContainer.clipsToBounds = NO;
        [self addSubview:_sidebarContainer];

        _chromeContainer = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 56.0, 52.0)];
        _chromeContainer.backgroundColor = [UIColor clearColor];
        _chromeContainer.clipsToBounds = NO;
        _chromeContainer.hidden = YES;
        [self addSubview:_chromeContainer];

        _modalContainer = [[UIView alloc] initWithFrame:frame];
        _modalContainer.backgroundColor = [UIColor clearColor];
        _modalContainer.hidden = YES;
        [self addSubview:_modalContainer];

        _edgeOpenPan = [[UIScreenEdgePanGestureRecognizer alloc] initWithTarget:self action:@selector(handleEdgeOpenPan:)];
        _edgeOpenPan.edges = UIRectEdgeLeft;
        _edgeOpenPan.delegate = self;
        [self addGestureRecognizer:_edgeOpenPan];

        _drawerClosePan = [[UIPanGestureRecognizer alloc] initWithTarget:self action:@selector(handleDrawerClosePan:)];
        _drawerClosePan.delegate = self;
        [self addGestureRecognizer:_drawerClosePan];

#if OPENCRAFT_HAS_VALDI_SHELL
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

- (BOOL)isWideSplitLayout {
    return self.bounds.size.width >= kWideSplitBreakpoint;
}

- (BOOL)isSidebarVisible {
    return self.isWideSplitLayout ? _wideSidebarExpanded : _compactDrawerOpen;
}

- (NSString *)activeStageKind {
    return _activeStageKind;
}

- (BOOL)standaloneModeActive {
    return _standaloneModeActive;
}

- (BOOL)hasMountedChromeView {
#if OPENCRAFT_HAS_VALDI_SHELL
    return _chromeValdiView != nil && !_chromeContainer.hidden;
#else
    return NO;
#endif
}

- (BOOL)hasMountedSidebarView {
#if OPENCRAFT_HAS_VALDI_SHELL
    return _sidebarValdiView != nil && _standaloneModeActive;
#else
    return NO;
#endif
}

- (BOOL)hasMountedStageView {
#if OPENCRAFT_HAS_VALDI_SHELL
    return _stageValdiView != nil && !_stageContainer.hidden && _activeStageKind != nil;
#else
    return NO;
#endif
}

- (void)setCanNavigateBack:(BOOL)canNavigateBack {
    if (_canNavigateBack == canNavigateBack) return;
    _canNavigateBack = canNavigateBack;
#if OPENCRAFT_HAS_VALDI_SHELL
    [self refreshChromeViewModel];
    [self refreshStageViewModel];
    [self setNeedsLayout];
#endif
}

- (CGFloat)compactDrawerWidth {
    return MIN(308.0, MAX(248.0, self.bounds.size.width - 48.0));
}

- (BOOL)shouldDisplayStationaryChrome {
    return _standaloneModeActive && (!_stageContainer.hidden || self.isSidebarVisible || _isDraggingDrawer);
}

- (CGRect)currentChromeFrame {
    CGFloat btnSize = _touchDensity ? 40.0 : 32.0;
    CGFloat leftInset = _safeLeft + (_touchDensity ? 8.0 : 12.0);
    CGFloat topInset = _safeTop + (_touchDensity ? 6.0 : 7.0);
    BOOL sidebarOpen = self.isWideSplitLayout ? _wideSidebarExpanded : (_compactDrawerOpen || (_isDraggingDrawer && _drawerDragProgress > 0.5));
    BOOL showBackBtn = _canNavigateBack && !sidebarOpen;
    CGFloat width = leftInset + btnSize + (showBackBtn ? (4.0 + btnSize) : 0.0) + 6.0;
    CGFloat height = topInset + btnSize + 6.0;
    return CGRectMake(0.0, 0.0, width, height);
}

- (CGRect)currentStageFrame {
    CGFloat w = self.bounds.size.width;
    CGFloat h = self.bounds.size.height;
    if (w <= 0.0 || h <= 0.0) return self.bounds;
    if (w >= kWideSplitBreakpoint && _wideSidebarExpanded) {
        CGFloat stageX = MIN(kWideSidebarWidth, MAX(0.0, w - 320.0));
        return CGRectMake(stageX, 0.0, MAX(1.0, w - stageX), h);
    }
    return CGRectMake(0.0, 0.0, w, h);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    [self applyGeometryNotifyStage:YES];
}

- (void)applyGeometryNotifyStage:(BOOL)notify {
    CGFloat w = self.bounds.size.width;
    CGFloat h = self.bounds.size.height;
    if (w <= 0.0 || h <= 0.0) return;

    UIEdgeInsets insets = self.safeAreaInsets;
    BOOL safeChanged = (fabs(_safeTop - insets.top) >= 0.5 || fabs(_safeBottom - insets.bottom) >= 0.5 ||
                        fabs(_safeLeft - insets.left) >= 0.5 || fabs(_safeRight - insets.right) >= 0.5);
    if (safeChanged) {
        _safeTop = insets.top;
        _safeBottom = insets.bottom;
        _safeLeft = insets.left;
        _safeRight = insets.right;
    }

    BOOL wide = (w >= kWideSplitBreakpoint);
    NSInteger nextWideState = wide ? 1 : 0;
    BOOL wideChanged = (_lastAppliedWideState != nextWideState);
    _lastAppliedWideState = nextWideState;

    CGRect stageFrame = [self currentStageFrame];
    _stageContainer.frame = stageFrame;
    _chromeContainer.frame = [self currentChromeFrame];
    _chromeContainer.hidden = ![self shouldDisplayStationaryChrome];
    _modalContainer.frame = self.bounds;
    _drawerScrimView.frame = self.bounds;

    if (wide) {
        _isDraggingDrawer = NO;
        _compactDrawerOpen = NO;
        _drawerScrimView.alpha = 0.0;
        _drawerScrimView.hidden = YES;
        CGFloat sx = _wideSidebarExpanded ? 0.0 : -kWideSidebarWidth;
        _sidebarContainer.frame = CGRectMake(sx, 0.0, kWideSidebarWidth, h);
        _sidebarContainer.layer.shadowOpacity = 0.0f;
        _sidebarContainer.hidden = !_wideSidebarExpanded && CGRectGetMaxX(_sidebarContainer.frame) <= 0.5;
    } else {
        CGFloat drawerW = [self compactDrawerWidth];
        CGFloat progress = _isDraggingDrawer ? _drawerDragProgress : (_compactDrawerOpen ? 1.0 : 0.0);
        progress = MIN(MAX(progress, 0.0), 1.0);
        CGFloat sx = -drawerW + drawerW * progress;
        _sidebarContainer.frame = CGRectMake(sx, 0.0, drawerW, h);
        BOOL visible = progress > 0.005;
        _sidebarContainer.hidden = !visible;
        _drawerScrimView.hidden = !visible;
        _drawerScrimView.alpha = progress;
        _sidebarContainer.layer.shadowColor = [UIColor blackColor].CGColor;
        _sidebarContainer.layer.shadowRadius = 18.0;
        _sidebarContainer.layer.shadowOffset = CGSizeMake(6.0, 0.0);
        _sidebarContainer.layer.shadowOpacity = visible ? (float)(0.22 * progress) : 0.0f;
    }

#if OPENCRAFT_HAS_VALDI_SHELL
    if (_chromeValdiView) _chromeValdiView.frame = _chromeContainer.bounds;
    if (_sidebarValdiView) _sidebarValdiView.frame = _sidebarContainer.bounds;
    if (_stageValdiView) _stageValdiView.frame = _stageContainer.bounds;
    if (_modalValdiView) _modalValdiView.frame = _modalContainer.bounds;
    if (safeChanged) {
        [self refreshAllValdiViewModels];
    } else if (wideChanged) {
        [self refreshChromeViewModel];
        [self refreshStageViewModel];
    }
#endif

    if (notify && !CGRectEqualToRect(_lastReportedStageFrame, stageFrame)) {
        _lastReportedStageFrame = stageFrame;
        if (self.onStageFrameChanged) {
            self.onStageFrameChanged(stageFrame);
        }
    }
}

- (void)toggleSidebarAnimated:(BOOL)animated {
    if (self.isWideSplitLayout) {
        _wideSidebarExpanded = !_wideSidebarExpanded;
        if (_wideSidebarExpanded) _sidebarContainer.hidden = NO;
    } else {
        _compactDrawerOpen = !_compactDrawerOpen;
        if (_compactDrawerOpen) {
            _sidebarContainer.hidden = NO;
            _drawerScrimView.hidden = NO;
        }
    }
#if OPENCRAFT_HAS_VALDI_SHELL
    [self refreshChromeViewModel];
    [self refreshStageViewModel];
#endif
    if (!animated) {
        [self applyGeometryNotifyStage:YES];
        return;
    }
    [UIView animateWithDuration:0.28
                          delay:0.0
         usingSpringWithDamping:0.88
          initialSpringVelocity:0.0
                        options:UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                     animations:^{
        [self applyGeometryNotifyStage:YES];
    } completion:^(BOOL finished) {
        [self applyGeometryNotifyStage:NO];
    }];
}

- (void)dismissCompactDrawerAnimated:(BOOL)animated {
    if (self.isWideSplitLayout || (!_compactDrawerOpen && !_isDraggingDrawer)) return;
    _isDraggingDrawer = NO;
    _compactDrawerOpen = NO;
#if OPENCRAFT_HAS_VALDI_SHELL
    [self refreshChromeViewModel];
#endif
    if (!animated) {
        [self applyGeometryNotifyStage:NO];
        return;
    }
    [UIView animateWithDuration:0.24
                          delay:0.0
         usingSpringWithDamping:0.90
          initialSpringVelocity:0.0
                        options:UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                     animations:^{
        [self applyGeometryNotifyStage:NO];
    } completion:^(BOOL finished) {
        [self applyGeometryNotifyStage:NO];
    }];
}

- (void)handleScrimTap {
    PerformShellHaptic(@"selection");
    [self dismissCompactDrawerAnimated:YES];
}

#pragma mark - Edge & Drawer Gestures

- (BOOL)gestureRecognizerShouldBegin:(UIGestureRecognizer *)gestureRecognizer {
    if (self.isWideSplitLayout || !_modalContainer.hidden) {
        return NO;
    }
    if (gestureRecognizer == _edgeOpenPan) {
        return !_compactDrawerOpen && !_canNavigateBack && _standaloneModeActive;
    }
    if (gestureRecognizer == _drawerClosePan) {
        if (!_compactDrawerOpen) return NO;
        CGPoint vel = [_drawerClosePan velocityInView:self];
        return fabs(vel.x) > fabs(vel.y) && vel.x < 40.0;
    }
    return YES;
}

- (void)handleEdgeOpenPan:(UIScreenEdgePanGestureRecognizer *)pan {
    CGFloat drawerW = [self compactDrawerWidth];
    CGFloat tx = [pan translationInView:self].x;
    CGFloat vx = [pan velocityInView:self].x;
    switch (pan.state) {
        case UIGestureRecognizerStateBegan:
            _isDraggingDrawer = YES;
            _drawerDragProgress = 0.0;
            _sidebarContainer.hidden = NO;
            _drawerScrimView.hidden = NO;
            break;
        case UIGestureRecognizerStateChanged:
            _drawerDragProgress = MIN(MAX(tx / MAX(drawerW, 1.0), 0.0), 1.0);
            [self applyGeometryNotifyStage:NO];
            break;
        case UIGestureRecognizerStateEnded:
        case UIGestureRecognizerStateCancelled: {
            BOOL shouldOpen = (pan.state == UIGestureRecognizerStateEnded) && (_drawerDragProgress > 0.36 || vx > 420.0);
            _isDraggingDrawer = NO;
            _compactDrawerOpen = shouldOpen;
#if OPENCRAFT_HAS_VALDI_SHELL
            [self refreshChromeViewModel];
#endif
            [UIView animateWithDuration:0.25
                                  delay:0.0
                 usingSpringWithDamping:0.88
                  initialSpringVelocity:0.0
                                options:UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                             animations:^{
                [self applyGeometryNotifyStage:NO];
            } completion:^(BOOL finished) {
                [self applyGeometryNotifyStage:NO];
            }];
            break;
        }
        default:
            break;
    }
}

- (void)handleDrawerClosePan:(UIPanGestureRecognizer *)pan {
    CGFloat drawerW = [self compactDrawerWidth];
    CGFloat tx = [pan translationInView:self].x;
    CGFloat vx = [pan velocityInView:self].x;
    switch (pan.state) {
        case UIGestureRecognizerStateBegan:
            _isDraggingDrawer = YES;
            _drawerDragProgress = 1.0;
            break;
        case UIGestureRecognizerStateChanged:
            _drawerDragProgress = MIN(MAX(1.0 + (tx / MAX(drawerW, 1.0)), 0.0), 1.0);
            [self applyGeometryNotifyStage:NO];
            break;
        case UIGestureRecognizerStateEnded:
        case UIGestureRecognizerStateCancelled: {
            BOOL shouldClose = (pan.state == UIGestureRecognizerStateEnded) && (_drawerDragProgress < 0.68 || vx < -380.0);
            _isDraggingDrawer = NO;
            _compactDrawerOpen = !shouldClose;
#if OPENCRAFT_HAS_VALDI_SHELL
            [self refreshChromeViewModel];
#endif
            [UIView animateWithDuration:0.24
                                  delay:0.0
                 usingSpringWithDamping:0.90
                  initialSpringVelocity:0.0
                                options:UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                             animations:^{
                [self applyGeometryNotifyStage:NO];
            } completion:^(BOOL finished) {
                [self applyGeometryNotifyStage:NO];
            }];
            break;
        }
        default:
            break;
    }
}

#pragma mark - Hit Testing

- (BOOL)pointInside:(CGPoint)point withEvent:(UIEvent *)event {
#if OPENCRAFT_HAS_VALDI_SHELL
    if (self.hidden || !self.userInteractionEnabled) return NO;
    if (!_modalContainer.hidden) return YES;
    if (!_chromeContainer.hidden && CGRectContainsPoint(_chromeContainer.frame, point)) {
        return YES;
    }
    if (!self.isWideSplitLayout && (_compactDrawerOpen || _isDraggingDrawer)) {
        return YES;
    }
    if (!_sidebarContainer.hidden && CGRectGetMaxX(_sidebarContainer.frame) > 0.5 && CGRectContainsPoint(_sidebarContainer.frame, point)) {
        return YES;
    }
    if (!_stageContainer.hidden && CGRectContainsPoint(_stageContainer.frame, point)) {
        return YES;
    }
    if (!self.isWideSplitLayout && !_compactDrawerOpen && !_canNavigateBack && _standaloneModeActive && point.x <= 20.0) {
        return YES;
    }
#endif
    return NO;
}

#pragma mark - Safe Area & Lifecycle

- (void)safeAreaInsetsDidChange {
    [super safeAreaInsetsDidChange];
    UIEdgeInsets insets = self.safeAreaInsets;
    if (fabs(_safeTop - insets.top) < 0.5 && fabs(_safeBottom - insets.bottom) < 0.5 &&
        fabs(_safeLeft - insets.left) < 0.5 && fabs(_safeRight - insets.right) < 0.5) {
        return;
    }
    _safeTop = insets.top;
    _safeBottom = insets.bottom;
    _safeLeft = insets.left;
    _safeRight = insets.right;
#if OPENCRAFT_HAS_VALDI_SHELL
    [self refreshAllValdiViewModels];
#endif
}

- (void)resetForFreshRuntime {
    [self dismissCompactDrawerAnimated:NO];
    if (!_standaloneModeActive) {
        _stageContainer.hidden = YES;
        _chromeContainer.hidden = YES;
        _modalContainer.hidden = YES;
    }
}

- (void)bootstrapStandaloneWithPayload:(NSDictionary<NSString *, id> *)payload {
#if OPENCRAFT_HAS_VALDI_SHELL
    if (![ValdiNativeShellView isAvailable]) return;
    _standaloneModeActive = YES;
    if (!_activeStageKind) {
        _activeStageKind = @"mobile-welcome";
    }
    _stageContainer.hidden = NO;
    _chromeContainer.hidden = NO;
    NSMutableDictionary<NSString *, id> *cmd = [NSMutableDictionary dictionaryWithDictionary:payload ?: @{}];
    cmd[@"type"] = @"bootstrap";
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:cmd options:0 error:nil];
    _standaloneCommandSeq += 1;
    _standaloneCommandJson = jsonData ? [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding] : @"{}";
    [self ensureSidebarMountedAndRefresh];
    [self ensureStageMountedAndRefresh];
    [self ensureChromeMountedAndRefresh];
    [self ensureModalMountedAndRefresh];
    [self setNeedsLayout];
#endif
}

- (void)sendStandaloneCommand:(NSDictionary<NSString *, id> *)command {
#if OPENCRAFT_HAS_VALDI_SHELL
    if (!_standaloneModeActive || ![command isKindOfClass:[NSDictionary class]]) return;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
    if (!jsonData) return;
    _standaloneCommandSeq += 1;
    _standaloneCommandJson = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
    [self ensureSidebarMountedAndRefresh];
#endif
}

- (void)applyThemeMode:(NSString *)mode tokens:(NSDictionary<NSString *, id> *)tokens touch:(BOOL)touch {
    _touchDensity = touch;
    BOOL isDark = [mode isKindOfClass:[NSString class]] && [mode isEqualToString:@"dark"];
    UIColor *parsedCanvas = ParseShellCSSColor(tokens[@"canvas"]);
    UIColor *parsedSurface = ParseShellCSSColor(tokens[@"surface"]);
    _canvasUIColor = parsedCanvas ?: (isDark ? [UIColor colorWithRed:0.094 green:0.094 blue:0.094 alpha:1.0] : [UIColor colorWithRed:0.969 green:0.969 blue:0.969 alpha:1.0]);
    _surfaceUIColor = parsedSurface ?: (isDark ? [UIColor colorWithRed:0.141 green:0.141 blue:0.141 alpha:1.0] : [UIColor whiteColor]);
    _sidebarContainer.backgroundColor = _canvasUIColor;
    _stageContainer.backgroundColor = _surfaceUIColor;
    _drawerScrimView.backgroundColor = [UIColor colorWithWhite:0.0 alpha:(isDark ? 0.44 : 0.24)];
}

- (void)handleShellMessageJSON:(NSString *)rawJSON expectedRuntimeId:(NSString *)expectedRuntimeId {
#if OPENCRAFT_HAS_VALDI_SHELL
    if (rawJSON.length == 0 || expectedRuntimeId.length == 0) return;
    NSData *data = [rawJSON dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return;
    NSDictionary<NSString *, id> *msg = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![msg isKindOfClass:[NSDictionary class]]) return;
    NSString *runtimeId = [msg[@"runtimeId"] isKindOfClass:[NSString class]] ? msg[@"runtimeId"] : @"";
    if (![runtimeId isEqualToString:expectedRuntimeId]) return;

    NSString *type = [msg[@"type"] isKindOfClass:[NSString class]] ? msg[@"type"] : @"";
    if ([type isEqualToString:@"toggle-sidebar"]) {
        [self toggleSidebarAnimated:YES];
    } else if ([type isEqualToString:@"dismiss-drawer"]) {
        [self dismissCompactDrawerAnimated:YES];
    }
#endif
}

#if OPENCRAFT_HAS_VALDI_SHELL
- (SCValdiFunctionWithBlock *)makeHapticBlock {
    return [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *style = [SCValdiMarshallerGetString(m, 0) copy] ?: @"selection";
        PerformShellHaptic(style);
        return YES;
    }];
}

- (void)handleStandaloneEventJSON:(NSString *)rawJSON {
    if (rawJSON.length == 0) return;
    NSData *data = [rawJSON dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return;
    NSDictionary<NSString *, id> *ev = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![ev isKindOfClass:[NSDictionary class]]) return;
    NSString *type = [ev[@"type"] isKindOfClass:[NSString class]] ? ev[@"type"] : @"";

    if ([type isEqualToString:@"toggle-sidebar"]) {
        [self toggleSidebarAnimated:YES];
        return;
    }
    if ([type isEqualToString:@"dismiss-drawer"]) {
        [self dismissCompactDrawerAnimated:YES];
        return;
    }
    if ([type isEqualToString:@"shell-state"]) {
        NSString *resolvedTheme = [ev[@"resolvedTheme"] isKindOfClass:[NSString class]] ? ev[@"resolvedTheme"] : @"light";
        NSDictionary<NSString *, id> *tokens = [ev[@"themeTokens"] isKindOfClass:[NSDictionary class]] ? ev[@"themeTokens"] : @{};
        BOOL touch = ![ev[@"touch"] respondsToSelector:@selector(boolValue)] || [ev[@"touch"] boolValue];
        [self applyThemeMode:resolvedTheme tokens:tokens touch:touch];

        BOOL nextBack = [ev[@"canGoBack"] respondsToSelector:@selector(boolValue)] && [ev[@"canGoBack"] boolValue];
        BOOL backChanged = (_canNavigateBack != nextBack);
        _canNavigateBack = nextBack;

        BOOL nativeStageActive = ![ev[@"nativeStageActive"] respondsToSelector:@selector(boolValue)] || [ev[@"nativeStageActive"] boolValue];
        id rawKind = ev[@"activeStageKind"];
        _activeStageKind = [rawKind isKindOfClass:[NSString class]] ? [rawKind copy] : nil;
        _stageContainer.hidden = !nativeStageActive;
        _chromeContainer.hidden = ![self shouldDisplayStationaryChrome];

        BOOL modalActive = [ev[@"modalActive"] respondsToSelector:@selector(boolValue)] && [ev[@"modalActive"] boolValue];
        _modalContainer.hidden = !modalActive;
        if (modalActive) {
            [self ensureModalMountedAndRefresh];
        }
        [self refreshChromeViewModel];
        if (backChanged && !_stageContainer.hidden) {
            [self refreshStageViewModel];
        }
        [self setNeedsLayout];
    }
    if (self.onStandaloneShellEvent) {
        self.onStandaloneShellEvent(ev);
    }
}

- (NSDictionary<NSString *, id> *)buildChromeViewModel {
    BOOL sidebarOpen = self.isWideSplitLayout ? _wideSidebarExpanded : (_compactDrawerOpen || (_isDraggingDrawer && _drawerDragProgress > 0.5));
    BOOL showBackBtn = _canNavigateBack && !sidebarOpen;
    __weak typeof(self) weakSelf = self;
    return @{
        @"sidebarOpen": @(sidebarOpen),
        @"showBackButton": @(showBackBtn),
        @"safeAreaTop": @(_safeTop),
        @"safeAreaLeft": @(_safeLeft),
        @"onHaptic": [self makeHapticBlock],
        @"onToggleSidebar": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf toggleSidebarAnimated:YES];
            });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildSidebarViewModel {
    __weak typeof(self) weakSelf = self;
    return @{
        @"commandJson": _standaloneCommandJson ?: @"",
        @"commandSeq": @(_standaloneCommandSeq),
        @"safeAreaTop": @(_safeTop),
        @"safeAreaBottom": @(_safeBottom),
        @"safeAreaLeft": @(_safeLeft),
        @"onHaptic": [self makeHapticBlock],
        @"onShellEvent": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *eventJson = [SCValdiMarshallerGetString(m, 0) copy];
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf handleStandaloneEventJSON:eventJson];
            });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildStageViewModel {
    BOOL isWide = self.isWideSplitLayout;
    CGFloat stageSafeLeft = (isWide && _wideSidebarExpanded) ? 0.0 : _safeLeft;
    return @{
        @"safeAreaTop": @(_safeTop),
        @"safeAreaBottom": @(_safeBottom),
        @"safeAreaLeft": @(stageSafeLeft),
        @"safeAreaRight": @(_safeRight),
        @"keyboardHeight": @(_keyboardHeight),
        @"compactLayout": @(!isWide),
        @"onHaptic": [self makeHapticBlock],
    };
}

- (NSDictionary<NSString *, id> *)buildModalViewModel {
    return @{
        @"safeAreaTop": @(_safeTop),
        @"safeAreaBottom": @(_safeBottom),
        @"keyboardHeight": @(_keyboardHeight),
        @"onHaptic": [self makeHapticBlock],
    };
}

- (void)ensureChromeMountedAndRefresh {
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    NSDictionary<NSString *, id> *vm = [self buildChromeViewModel];
    if (!_chromeValdiView) {
        NSError *error = nil;
        _chromeValdiView = [runtime loadViewWithComponentPath:@"MobileNativeChromeHost@opencraft_design_valdi/src/MobileNativeShell"
                                                        owner:nil
                                                    viewModel:vm
                                             componentContext:nil
                                                        error:&error];
        if (_chromeValdiView) {
            _chromeValdiView.frame = _chromeContainer.bounds;
            _chromeValdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
            [_chromeContainer addSubview:_chromeValdiView];
        }
    } else {
        _chromeValdiView.valdiContext.viewModel = vm;
    }
}

- (void)ensureSidebarMountedAndRefresh {
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    NSDictionary<NSString *, id> *vm = [self buildSidebarViewModel];
    if (!_sidebarValdiView) {
        NSError *error = nil;
        _sidebarValdiView = [runtime loadViewWithComponentPath:@"MobileNativeSidebarHost@opencraft_design_valdi/src/MobileNativeShell"
                                                          owner:nil
                                                      viewModel:vm
                                               componentContext:nil
                                                          error:&error];
        if (_sidebarValdiView) {
            _sidebarValdiView.frame = _sidebarContainer.bounds;
            _sidebarValdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
            [_sidebarContainer addSubview:_sidebarValdiView];
        }
    } else {
        _sidebarValdiView.valdiContext.viewModel = vm;
    }
}

- (void)ensureStageMountedAndRefresh {
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    NSDictionary<NSString *, id> *vm = [self buildStageViewModel];
    if (!_stageValdiView) {
        NSError *error = nil;
        _stageValdiView = [runtime loadViewWithComponentPath:@"MobileNativeStageHost@opencraft_design_valdi/src/MobileNativeShell"
                                                        owner:nil
                                                    viewModel:vm
                                             componentContext:nil
                                                        error:&error];
        if (_stageValdiView) {
            _stageValdiView.frame = _stageContainer.bounds;
            _stageValdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
            [_stageContainer addSubview:_stageValdiView];
        }
    } else {
        _stageValdiView.valdiContext.viewModel = vm;
    }
}

- (void)ensureModalMountedAndRefresh {
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    NSDictionary<NSString *, id> *vm = [self buildModalViewModel];
    if (!_modalValdiView) {
        NSError *error = nil;
        _modalValdiView = [runtime loadViewWithComponentPath:@"MobileNativeModalHost@opencraft_design_valdi/src/MobileNativeShell"
                                                        owner:nil
                                                    viewModel:vm
                                             componentContext:nil
                                                        error:&error];
        if (_modalValdiView) {
            _modalValdiView.frame = _modalContainer.bounds;
            _modalValdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
            [_modalContainer addSubview:_modalValdiView];
        }
    } else {
        _modalValdiView.valdiContext.viewModel = vm;
    }
}

- (void)refreshChromeViewModel {
    _chromeContainer.frame = [self currentChromeFrame];
    _chromeContainer.hidden = ![self shouldDisplayStationaryChrome];
    if (_chromeValdiView) {
        _chromeValdiView.frame = _chromeContainer.bounds;
        _chromeValdiView.valdiContext.viewModel = [self buildChromeViewModel];
    }
}

- (void)refreshStageViewModel {
    if (_stageValdiView && !_stageContainer.hidden) {
        _stageValdiView.valdiContext.viewModel = [self buildStageViewModel];
    }
}

- (void)refreshAllValdiViewModels {
    if (_chromeValdiView) {
        _chromeContainer.frame = [self currentChromeFrame];
        _chromeValdiView.frame = _chromeContainer.bounds;
        _chromeValdiView.valdiContext.viewModel = [self buildChromeViewModel];
    }
    if (_sidebarValdiView && _standaloneModeActive) {
        _sidebarValdiView.valdiContext.viewModel = [self buildSidebarViewModel];
    }
    if (_stageValdiView && !_stageContainer.hidden) {
        _stageValdiView.valdiContext.viewModel = [self buildStageViewModel];
    }
    if (_modalValdiView && !_modalContainer.hidden) {
        _modalValdiView.valdiContext.viewModel = [self buildModalViewModel];
    }
}

- (void)handleKeyboardNotification:(NSNotification *)note {
    CGRect endFrame = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGFloat nextHeight = 0.0;
    if (![note.name isEqualToString:UIKeyboardWillHideNotification] && self.window) {
        CGRect localFrame = [self convertRect:endFrame fromView:nil];
        CGRect overlap = CGRectIntersection(self.bounds, localFrame);
        if (!CGRectIsNull(overlap) && overlap.size.height > 0.0) {
            nextHeight = overlap.size.height;
        }
    }
    if (fabs(_keyboardHeight - nextHeight) < 0.5) return;
    _keyboardHeight = nextHeight;
    [self refreshStageViewModel];
    if (_modalValdiView && !_modalContainer.hidden) {
        _modalValdiView.valdiContext.viewModel = [self buildModalViewModel];
    }
}
#endif

@end
