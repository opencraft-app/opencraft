#import "ValdiNativeWorkbenchViewController.h"
#import "ValdiModelPickerSheet.h"
#import "ValdiOverlayView.h"

#if defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) && OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK && __has_include(<OpenCraftValdi/SCValdiRuntime.h>)
#define OPENCRAFT_HAS_PURE_VALDI_WORKBENCH 1
#import <OpenCraftValdi/SCValdiContextProtocol.h>
#import <OpenCraftValdi/SCValdiFunctionWithBlock.h>
#import <OpenCraftValdi/SCValdiMarshaller.h>
#import <OpenCraftValdi/SCValdiRootViewProtocol.h>
#import <OpenCraftValdi/SCValdiRuntime.h>
#import <OpenCraftValdi/UIView+ValdiObjects.h>
#else
#define OPENCRAFT_HAS_PURE_VALDI_WORKBENCH 0
#endif

@protocol OCValdiTapTriggerable <NSObject>
- (void)triggerAtLocation:(CGPoint)location forState:(UIGestureRecognizerState)state;
@end

static NSString * const kOCPersistedNativeWorkbenchKey = @"opencraft.native.workbench.v1";

static void TriggerWorkbenchHaptic(NSString *style) {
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

static UIColor * _Nullable ParseHexColor(NSString *hex) {
    if (![hex isKindOfClass:[NSString class]]) return nil;
    NSString *trimmed = [hex stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([trimmed hasPrefix:@"#"]) {
        trimmed = [trimmed substringFromIndex:1];
    }
    if (trimmed.length != 6) return nil;
    unsigned int rgb = 0;
    NSScanner *scanner = [NSScanner scannerWithString:trimmed];
    if (![scanner scanHexInt:&rgb]) return nil;
    CGFloat r = ((rgb >> 16) & 0xFF) / 255.0;
    CGFloat g = ((rgb >> 8) & 0xFF) / 255.0;
    CGFloat b = (rgb & 0xFF) / 255.0;
    return [UIColor colorWithRed:r green:g blue:b alpha:1.0];
}

@interface OCWebSocketBridgeDelegate : NSObject <NSURLSessionWebSocketDelegate, NSURLSessionTaskDelegate>
@property (nonatomic, weak) ValdiNativeWorkbenchViewController *owner;
@end

@interface ValdiNativeWorkbenchViewController ()
- (void)handleSocketDidOpenForTask:(NSURLSessionWebSocketTask *)task;
- (void)handleSocketDidCloseForTask:(NSURLSessionWebSocketTask *)task reason:(nullable NSString *)reason;
- (void)handleSocketDidErrorForTask:(NSURLSessionWebSocketTask *)task message:(NSString *)message;
@end

@implementation OCWebSocketBridgeDelegate

- (void)URLSession:(NSURLSession *)session
     webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask
didOpenWithProtocol:(nullable NSString *)protocol {
    __strong ValdiNativeWorkbenchViewController *strongOwner = self.owner;
    if (!strongOwner) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        [strongOwner handleSocketDidOpenForTask:webSocketTask];
    });
}

- (void)URLSession:(NSURLSession *)session
     webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask
  didCloseWithCode:(NSURLSessionWebSocketCloseCode)closeCode
            reason:(nullable NSData *)reason {
    __strong ValdiNativeWorkbenchViewController *strongOwner = self.owner;
    if (!strongOwner) return;
    NSString *reasonStr = reason ? [[NSString alloc] initWithData:reason encoding:NSUTF8StringEncoding] : nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        [strongOwner handleSocketDidCloseForTask:webSocketTask reason:reasonStr];
    });
}

- (void)URLSession:(NSURLSession *)session
              task:(NSURLSessionTask *)task
didCompleteWithError:(nullable NSError *)error {
    if (!error || ![task isKindOfClass:[NSURLSessionWebSocketTask class]]) return;
    __strong ValdiNativeWorkbenchViewController *strongOwner = self.owner;
    if (!strongOwner) return;
    NSString *msg = error.localizedDescription ?: @"Connection closed";
    dispatch_async(dispatch_get_main_queue(), ^{
        [strongOwner handleSocketDidErrorForTask:(NSURLSessionWebSocketTask *)task message:msg];
    });
}

@end

@implementation ValdiNativeWorkbenchViewController {
    NSMutableArray<NSDictionary<NSString *, id> *> *_pendingEvents;
    NSInteger _nextEventSeq;
    NSInteger _shortcutSeq;
    NSString *_shortcutCommand;
    CGFloat _keyboardHeight;
    BOOL _systemDarkOverrideKnown;
    BOOL _lastSystemDark;
    NSString *_persistedStateCache;
    OCWebSocketBridgeDelegate *_wsDelegate;
    NSURLSession *_wsSession;
    NSMutableDictionary<NSString *, NSURLSessionWebSocketTask *> *_tasksByConnId;
    NSMapTable<NSURLSessionWebSocketTask *, NSString *> *_connIdByTask;
    __weak ValdiModelPickerSheetController *_activePickerSheet;
#if OPENCRAFT_HAS_PURE_VALDI_WORKBENCH
    UIView<SCValdiRootViewProtocol> *_valdiRootView;
#endif
}

+ (BOOL)isAvailable {
#if OPENCRAFT_HAS_PURE_VALDI_WORKBENCH
    return [ValdiOverlayView isRuntimeLinked] && ([ValdiOverlayView sharedRuntime] != nil);
#else
    return NO;
#endif
}

+ (BOOL)simulateValdiTapOnView:(UIView *)view {
    if (!view) return NO;
    CGPoint center = CGPointMake(CGRectGetMidX(view.bounds), CGRectGetMidY(view.bounds));
    for (UIGestureRecognizer *gr in view.gestureRecognizers) {
        if ([gr isKindOfClass:[UITapGestureRecognizer class]] &&
            [gr respondsToSelector:@selector(triggerAtLocation:forState:)]) {
            [(id<OCValdiTapTriggerable>)gr triggerAtLocation:center forState:UIGestureRecognizerStateEnded];
            return YES;
        }
    }
    return NO;
}

- (instancetype)initWithNibName:(nullable NSString *)nibNameOrNil bundle:(nullable NSBundle *)nibBundleOrNil {
    self = [super initWithNibName:nibNameOrNil bundle:nibBundleOrNil];
    if (self) {
        _pendingEvents = [NSMutableArray array];
        _nextEventSeq = 1;
        _shortcutSeq = 0;
        _shortcutCommand = @"";
        _persistedStateCache = [[NSUserDefaults standardUserDefaults] stringForKey:kOCPersistedNativeWorkbenchKey] ?: @"";
        _tasksByConnId = [NSMutableDictionary dictionary];
        _connIdByTask = [NSMapTable weakToStrongObjectsMapTable];

        _wsDelegate = [OCWebSocketBridgeDelegate new];
        _wsDelegate.owner = self;
        NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        cfg.timeoutIntervalForRequest = 30.0;
        _wsSession = [NSURLSession sessionWithConfiguration:cfg delegate:_wsDelegate delegateQueue:nil];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    for (NSURLSessionWebSocketTask *task in _tasksByConnId.allValues) {
        [task cancelWithCloseCode:NSURLSessionWebSocketCloseCodeGoingAway reason:nil];
    }
    [_wsSession invalidateAndCancel];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    BOOL sysDark = (self.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark);
    _lastSystemDark = sysDark;
    _systemDarkOverrideKnown = YES;
    self.view.backgroundColor = sysDark
        ? [UIColor colorWithRed:24.0 / 255.0 green:24.0 / 255.0 blue:24.0 / 255.0 alpha:1.0]
        : [UIColor colorWithRed:247.0 / 255.0 green:247.0 / 255.0 blue:247.0 / 255.0 alpha:1.0];

#if OPENCRAFT_HAS_PURE_VALDI_WORKBENCH
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(handleKeyboardNotification:)
                                                 name:UIKeyboardWillChangeFrameNotification
                                               object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(handleKeyboardNotification:)
                                                 name:UIKeyboardWillHideNotification
                                               object:nil];
    [self ensureValdiRootMounted];
#endif
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
#if OPENCRAFT_HAS_PURE_VALDI_WORKBENCH
    if (_valdiRootView) {
        _valdiRootView.frame = self.view.bounds;
    }
    [self refreshValdiViewModel];
#endif
}

- (void)viewSafeAreaInsetsDidChange {
    [super viewSafeAreaInsetsDidChange];
    [self refreshValdiViewModel];
}

- (void)traitCollectionDidChange:(nullable UITraitCollection *)previousTraitCollection {
    [super traitCollectionDidChange:previousTraitCollection];
    UIUserInterfaceStyle windowStyle = self.view.window
        ? self.view.window.traitCollection.userInterfaceStyle
        : self.traitCollection.userInterfaceStyle;
    BOOL nextSystemDark = (windowStyle == UIUserInterfaceStyleDark);
    if (!_systemDarkOverrideKnown || nextSystemDark != _lastSystemDark) {
        _lastSystemDark = nextSystemDark;
        _systemDarkOverrideKnown = YES;
        [self refreshValdiViewModel];
    }
}

- (BOOL)canBecomeFirstResponder {
    return YES;
}

- (NSArray<UIKeyCommand *> *)keyCommands {
    UIKeyCommand *newChat = [UIKeyCommand commandWithTitle:@"New Chat"
                                                     image:nil
                                                    action:@selector(handleShortcutNewChat)
                                                     input:@"O"
                                             modifierFlags:UIKeyModifierCommand | UIKeyModifierShift
                                              propertyList:nil];
    UIKeyCommand *search = [UIKeyCommand commandWithTitle:@"Search Conversations"
                                                    image:nil
                                                   action:@selector(handleShortcutSearch)
                                                    input:@"k"
                                            modifierFlags:UIKeyModifierCommand
                                             propertyList:nil];
    UIKeyCommand *sidebar = [UIKeyCommand commandWithTitle:@"Toggle Sidebar"
                                                     image:nil
                                                    action:@selector(handleShortcutToggleSidebar)
                                                     input:@"b"
                                             modifierFlags:UIKeyModifierCommand
                                              propertyList:nil];
    UIKeyCommand *settings = [UIKeyCommand commandWithTitle:@"Settings"
                                                      image:nil
                                                     action:@selector(handleShortcutSettings)
                                                      input:@","
                                              modifierFlags:UIKeyModifierCommand
                                               propertyList:nil];
    return @[newChat, search, sidebar, settings];
}

- (void)handleShortcutNewChat {
    _shortcutSeq += 1;
    _shortcutCommand = @"new-chat";
    [self refreshValdiViewModel];
}

- (void)handleShortcutSearch {
    _shortcutSeq += 1;
    _shortcutCommand = @"search";
    [self refreshValdiViewModel];
}

- (void)handleShortcutToggleSidebar {
    _shortcutSeq += 1;
    _shortcutCommand = @"toggle-sidebar";
    [self refreshValdiViewModel];
}

- (void)handleShortcutSettings {
    _shortcutSeq += 1;
    _shortcutCommand = @"settings";
    [self refreshValdiViewModel];
}

- (void)deliverPairingServerURL:(NSString *)url displayName:(nullable NSString *)displayName {
    if (url.length == 0) return;
    NSMutableDictionary<NSString *, id> *ev = [NSMutableDictionary dictionaryWithDictionary:@{
        @"seq": @(_nextEventSeq++),
        @"type": @"pair-server",
        @"url": [url copy],
    }];
    if (displayName.length > 0) {
        ev[@"name"] = [displayName copy];
    }
    [_pendingEvents addObject:ev];
    [self refreshValdiViewModel];
}

- (void)enqueueEvent:(NSDictionary<NSString *, id> *)payload {
    NSMutableDictionary<NSString *, id> *ev = [payload mutableCopy];
    ev[@"seq"] = @(_nextEventSeq++);
    [_pendingEvents addObject:ev];
    [self refreshValdiViewModel];
}

- (void)connectSocketWithId:(NSString *)connId urlString:(NSString *)urlString {
    if (connId.length == 0 || urlString.length == 0) return;
    NSURL *url = [NSURL URLWithString:urlString];
    NSString *scheme = url.scheme.lowercaseString;
    if (!url || (![scheme isEqualToString:@"ws"] && ![scheme isEqualToString:@"wss"])) {
        [self enqueueEvent:@{
            @"type": @"ws-error",
            @"connId": connId,
            @"message": @"Invalid WebSocket URL",
        }];
        return;
    }

    NSURLSessionWebSocketTask *existing = _tasksByConnId[connId];
    if (existing) {
        [_connIdByTask removeObjectForKey:existing];
        [existing cancelWithCloseCode:NSURLSessionWebSocketCloseCodeGoingAway reason:nil];
        [_tasksByConnId removeObjectForKey:connId];
    }

    NSURLSessionWebSocketTask *task = [_wsSession webSocketTaskWithURL:url];
    _tasksByConnId[connId] = task;
    [_connIdByTask setObject:connId forKey:task];
    [task resume];
    [self receiveNextMessageForConnId:connId task:task];
}

- (void)receiveNextMessageForConnId:(NSString *)connId task:(NSURLSessionWebSocketTask *)task {
    __weak typeof(self) weakSelf = self;
    __weak NSURLSessionWebSocketTask *weakTask = task;
    [task receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage * _Nullable message, NSError * _Nullable error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            __strong NSURLSessionWebSocketTask *strongTask = weakTask;
            if (!strongSelf || !strongTask) return;
            NSString *mappedConn = [strongSelf->_connIdByTask objectForKey:strongTask];
            if (!mappedConn || ![mappedConn isEqualToString:connId]) return;

            if (error) {
                [strongSelf enqueueEvent:@{
                    @"type": @"ws-error",
                    @"connId": connId,
                    @"message": error.localizedDescription ?: @"Receive error",
                }];
                return;
            }

            NSString *text = nil;
            if (message.type == NSURLSessionWebSocketMessageTypeString) {
                text = message.string;
            } else if (message.type == NSURLSessionWebSocketMessageTypeData && message.data) {
                text = [[NSString alloc] initWithData:message.data encoding:NSUTF8StringEncoding];
            }
            if (text.length > 0) {
                [strongSelf enqueueEvent:@{
                    @"type": @"ws-message",
                    @"connId": connId,
                    @"data": text,
                }];
            }
            [strongSelf receiveNextMessageForConnId:connId task:strongTask];
        });
    }];
}

- (void)sendSocketPayload:(NSString *)payload forConnId:(NSString *)connId {
    NSURLSessionWebSocketTask *task = _tasksByConnId[connId];
    if (!task || payload.length == 0) return;
    NSURLSessionWebSocketMessage *msg = [[NSURLSessionWebSocketMessage alloc] initWithString:payload];
    __weak typeof(self) weakSelf = self;
    [task sendMessage:msg completionHandler:^(NSError * _Nullable error) {
        if (!error) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            [strongSelf enqueueEvent:@{
                @"type": @"ws-error",
                @"connId": connId,
                @"message": error.localizedDescription ?: @"Send failed",
            }];
        });
    }];
}

- (void)closeSocketForConnId:(NSString *)connId {
    NSURLSessionWebSocketTask *task = _tasksByConnId[connId];
    if (!task) return;
    [_connIdByTask removeObjectForKey:task];
    [_tasksByConnId removeObjectForKey:connId];
    [task cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];
}

- (void)handleSocketDidOpenForTask:(NSURLSessionWebSocketTask *)task {
    NSString *connId = [_connIdByTask objectForKey:task];
    if (!connId) return;
    [self enqueueEvent:@{
        @"type": @"ws-open",
        @"connId": connId,
    }];
}

- (void)handleSocketDidCloseForTask:(NSURLSessionWebSocketTask *)task reason:(nullable NSString *)reason {
    NSString *connId = [_connIdByTask objectForKey:task];
    if (!connId) return;
    [_connIdByTask removeObjectForKey:task];
    [_tasksByConnId removeObjectForKey:connId];
    [self enqueueEvent:@{
        @"type": @"ws-close",
        @"connId": connId,
        @"reason": reason ?: @"",
    }];
}

- (void)handleSocketDidErrorForTask:(NSURLSessionWebSocketTask *)task message:(NSString *)message {
    NSString *connId = [_connIdByTask objectForKey:task];
    if (!connId) return;
    [_connIdByTask removeObjectForKey:task];
    [_tasksByConnId removeObjectForKey:connId];
    [self enqueueEvent:@{
        @"type": @"ws-error",
        @"connId": connId,
        @"message": message ?: @"Connection failed",
    }];
}

- (void)presentNativeModelPickerWithSessionId:(NSString *)sessionId propsJson:(NSString *)propsJson {
    NSData *data = [propsJson dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return;
    NSDictionary *rawProps = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![rawProps isKindOfClass:[NSDictionary class]]) return;

    if (_activePickerSheet) {
        [_activePickerSheet updateWithRawProps:rawProps];
        return;
    }

    ValdiModelPickerSheetController *sheet =
        [[ValdiModelPickerSheetController alloc] initWithSessionId:sessionId rawProps:rawProps];
    if (!sheet) return;

    __weak typeof(self) weakSelf = self;
    NSString *copiedSession = [sessionId copy];
    sheet.onAction = ^(NSString *action, NSString * _Nullable value) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        NSMutableDictionary<NSString *, id> *ev = [NSMutableDictionary dictionaryWithDictionary:@{
            @"type": @"model-picker-action",
            @"sessionId": copiedSession,
            @"action": action ?: @"",
        }];
        if (value) ev[@"value"] = value;
        [strongSelf enqueueEvent:ev];
    };
    sheet.onInteractiveDismiss = ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        [strongSelf enqueueEvent:@{
            @"type": @"model-picker-dismissed",
            @"sessionId": copiedSession,
        }];
    };

    _activePickerSheet = sheet;
    [self presentViewController:sheet animated:YES completion:nil];
}

- (void)updateNativeModelPickerWithPropsJson:(NSString *)propsJson {
    if (!_activePickerSheet) return;
    NSData *data = [propsJson dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return;
    NSDictionary *rawProps = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if ([rawProps isKindOfClass:[NSDictionary class]]) {
        [_activePickerSheet updateWithRawProps:rawProps];
    }
}

- (void)dismissNativeModelPicker {
    if (_activePickerSheet && !_activePickerSheet.beingDismissed) {
        [_activePickerSheet dismissViewControllerAnimated:YES completion:nil];
    }
    _activePickerSheet = nil;
}

- (void)handleKeyboardNotification:(NSNotification *)note {
    CGRect endFrame = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGFloat nextHeight = 0.0;
    if (![note.name isEqualToString:UIKeyboardWillHideNotification] && self.view.window) {
        CGRect localFrame = [self.view convertRect:endFrame fromView:nil];
        CGRect overlap = CGRectIntersection(self.view.bounds, localFrame);
        if (!CGRectIsNull(overlap) && overlap.size.height > 0.0) {
            nextHeight = overlap.size.height;
        }
    }
    if (fabs(_keyboardHeight - nextHeight) < 0.5) return;
    _keyboardHeight = nextHeight;
    [self refreshValdiViewModel];
}

#if OPENCRAFT_HAS_PURE_VALDI_WORKBENCH
- (void)ensureValdiRootMounted {
    if (_valdiRootView) return;
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;

    NSError *error = nil;
    NSDictionary<NSString *, id> *vm = [self buildValdiViewModel];
    _valdiRootView = [runtime loadViewWithComponentPath:@"MobileNativeWorkbenchApp@opencraft_design_valdi/src/MobileNativeWorkbenchApp"
                                                  owner:nil
                                              viewModel:vm
                                       componentContext:nil
                                                  error:&error];
    if (_valdiRootView) {
        _valdiRootView.frame = self.view.bounds;
        _valdiRootView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
        [self.view addSubview:_valdiRootView];
    }
}

- (void)refreshValdiViewModel {
    if (_valdiRootView && _valdiRootView.valdiContext) {
        _valdiRootView.valdiContext.viewModel = [self buildValdiViewModel];
    }
}

- (NSDictionary<NSString *, id> *)buildValdiViewModel {
    CGSize boundsSize = self.view.bounds.size;
    CGFloat width = boundsSize.width > 1.0 ? boundsSize.width : [UIScreen mainScreen].bounds.size.width;
    CGFloat height = boundsSize.height > 1.0 ? boundsSize.height : [UIScreen mainScreen].bounds.size.height;
    UIEdgeInsets viewInsets = self.view.safeAreaInsets;
    UIWindow *hostWindow = self.view.window;
    UIView *rootHostView = hostWindow.rootViewController.view;
    UIEdgeInsets winInsets = hostWindow ? hostWindow.safeAreaInsets : viewInsets;
    UIEdgeInsets rootInsets = rootHostView ? rootHostView.safeAreaInsets : viewInsets;
    CGFloat safeTop = fmax(fmax(viewInsets.top, winInsets.top), rootInsets.top);
    CGFloat safeRight = fmax(fmax(viewInsets.right, winInsets.right), rootInsets.right);
    CGFloat safeBottom = fmax(fmax(viewInsets.bottom, winInsets.bottom), rootInsets.bottom);
    CGFloat safeLeft = fmax(fmax(viewInsets.left, winInsets.left), rootInsets.left);
    CGFloat safeHeaderLeft = 0.0;
    CGFloat safeHeaderRight = 0.0;
    CGFloat safeHeaderTop = safeTop;

#if defined(__IPHONE_26_0) && __IPHONE_OS_VERSION_MAX_ALLOWED >= __IPHONE_26_0
    if (@available(iOS 26.0, *)) {
        UIViewLayoutRegion *horizRegion =
            [UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisHorizontal];
        UIViewLayoutRegion *vertRegion =
            [UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisVertical];
        UIEdgeInsets horizView = [self.view edgeInsetsForLayoutRegion:horizRegion];
        UIEdgeInsets vertView = [self.view edgeInsetsForLayoutRegion:vertRegion];
        UIEdgeInsets horizWin = hostWindow ? [hostWindow edgeInsetsForLayoutRegion:horizRegion] : horizView;
        UIEdgeInsets vertWin = hostWindow ? [hostWindow edgeInsetsForLayoutRegion:vertRegion] : vertView;
        UIEdgeInsets horizRoot = rootHostView ? [rootHostView edgeInsetsForLayoutRegion:horizRegion] : horizView;
        UIEdgeInsets vertRoot = rootHostView ? [rootHostView edgeInsetsForLayoutRegion:vertRegion] : vertView;
        CGFloat totalHorizLeft = fmax(fmax(horizView.left, horizWin.left), horizRoot.left);
        CGFloat totalHorizRight = fmax(fmax(horizView.right, horizWin.right), horizRoot.right);
        CGFloat totalVertTop = fmax(fmax(vertView.top, vertWin.top), vertRoot.top);
        CGFloat totalVertBottom = fmax(fmax(vertView.bottom, vertWin.bottom), vertRoot.bottom);
        safeHeaderLeft = fmax(0.0, totalHorizLeft - safeLeft);
        safeHeaderRight = fmax(0.0, totalHorizRight - safeRight);
        safeHeaderTop = fmax(safeTop, totalVertTop);
        safeBottom = fmax(safeBottom, totalVertBottom);
    }
#endif

    if (self.testSafeHeaderLeftOverride != nil) {
        safeHeaderLeft = fmax(0.0, self.testSafeHeaderLeftOverride.doubleValue);
    }
    if (self.testSafeHeaderRightOverride != nil) {
        safeHeaderRight = fmax(0.0, self.testSafeHeaderRightOverride.doubleValue);
    }
    if (self.testSafeHeaderTopOverride != nil) {
        safeHeaderTop = fmax(safeTop, self.testSafeHeaderTopOverride.doubleValue);
    }

    NSString *preferredLang = [NSLocale preferredLanguages].firstObject ?: @"zh-CN";

    NSString *eventsJson = @"";
    if (_pendingEvents.count > 0) {
        NSData *data = [NSJSONSerialization dataWithJSONObject:_pendingEvents options:0 error:nil];
        if (data) {
            eventsJson = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
        }
    }

    __weak typeof(self) weakSelf = self;

    NSMutableDictionary<NSString *, id> *vm = [NSMutableDictionary dictionaryWithDictionary:@{
        @"systemDark": @(_lastSystemDark),
        @"deviceTouchCapable": @YES,
        @"systemLocale": preferredLang,
        @"viewportWidth": @(width),
        @"viewportHeight": @(height),
        @"safeAreaTop": @(safeTop),
        @"safeAreaRight": @(safeRight),
        @"safeAreaBottom": @(safeBottom),
        @"safeAreaLeft": @(safeLeft),
        @"safeHeaderLeft": @(safeHeaderLeft),
        @"safeHeaderRight": @(safeHeaderRight),
        @"safeHeaderTop": @(safeHeaderTop),
        @"keyboardHeight": @(_keyboardHeight),
        @"initialPersistedJson": _persistedStateCache ?: @"",
        @"initialRouteHint": self.initialRouteHint ?: @"",
        @"pendingEventsJson": eventsJson,
        @"shortcutSeq": @(_shortcutSeq),
        @"shortcutCommand": _shortcutCommand ?: @"",
    }];

    vm[@"onHaptic"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *style = [SCValdiMarshallerGetString(m, 0) copy] ?: @"selection";
        TriggerWorkbenchHaptic(style);
        return YES;
    }];

    vm[@"onAckEvents"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSInteger ackSeq = (NSInteger)SCValdiMarshallerGetDouble(m, 0);
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf || strongSelf->_pendingEvents.count == 0) return;
            NSMutableIndexSet *toRemove = [NSMutableIndexSet indexSet];
            [strongSelf->_pendingEvents enumerateObjectsUsingBlock:^(NSDictionary<NSString *,id> *obj, NSUInteger idx, BOOL *stop) {
                NSInteger seq = [obj[@"seq"] integerValue];
                if (seq <= ackSeq) {
                    [toRemove addIndex:idx];
                }
            }];
            if (toRemove.count > 0) {
                [strongSelf->_pendingEvents removeObjectsAtIndexes:toRemove];
            }
        });
        return YES;
    }];

    vm[@"onSavePersistedState"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *json = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf) {
                strongSelf->_persistedStateCache = json;
            }
            [[NSUserDefaults standardUserDefaults] setObject:json forKey:kOCPersistedNativeWorkbenchKey];
        });
        return YES;
    }];

    vm[@"onWsConnect"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *connId = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        NSString *urlStr = [SCValdiMarshallerGetString(m, 1) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            [strongSelf connectSocketWithId:connId urlString:urlStr];
        });
        return YES;
    }];

    vm[@"onWsSend"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *connId = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        NSString *payload = [SCValdiMarshallerGetString(m, 1) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            [strongSelf sendSocketPayload:payload forConnId:connId];
        });
        return YES;
    }];

    vm[@"onWsClose"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *connId = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            [strongSelf closeSocketForConnId:connId];
        });
        return YES;
    }];

    vm[@"onPresentModelPicker"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *sessionId = [SCValdiMarshallerGetString(m, 0) copy] ?: @"picker";
        NSString *propsJson = [SCValdiMarshallerGetString(m, 1) copy] ?: @"{}";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            [strongSelf presentNativeModelPickerWithSessionId:sessionId propsJson:propsJson];
        });
        return YES;
    }];

    vm[@"onUpdateModelPicker"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *propsJson = [SCValdiMarshallerGetString(m, 1) copy] ?: @"{}";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            [strongSelf updateNativeModelPickerWithPropsJson:propsJson];
        });
        return YES;
    }];

    vm[@"onDismissModelPicker"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            [strongSelf dismissNativeModelPicker];
        });
        return YES;
    }];

    vm[@"onOpenSourceSettings"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onOpenSourceSettings) {
                strongSelf.onOpenSourceSettings();
            }
        });
        return YES;
    }];

    vm[@"onOpenQrScanner"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onOpenQRScanner) {
                strongSelf.onOpenQRScanner();
            }
        });
        return YES;
    }];

    vm[@"onOpenExternalUrl"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *rawUrl = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            NSURL *url = [NSURL URLWithString:rawUrl];
            NSString *scheme = url.scheme.lowercaseString;
            if (url && ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) {
                [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
            }
        });
        return YES;
    }];

    vm[@"onCopyText"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *text = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            [UIPasteboard generalPasteboard].string = text;
        });
        return YES;
    }];

    vm[@"onNotifyAppearance"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *resolvedTheme = [SCValdiMarshallerGetString(m, 0) copy] ?: @"light";
        NSString *edgeHex = [SCValdiMarshallerGetString(m, 1) copy] ?: @"#ffffff";
        NSString *uiDensity = [SCValdiMarshallerGetString(m, 2) copy] ?: @"touch";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            BOOL isDark = [resolvedTheme isEqualToString:@"dark"];
            strongSelf.overrideUserInterfaceStyle = isDark ? UIUserInterfaceStyleDark : UIUserInterfaceStyleLight;
            UIColor *parsedBg = ParseHexColor(edgeHex);
            if (parsedBg) {
                strongSelf.view.backgroundColor = parsedBg;
            }
            if (strongSelf.onNotifyAppearance) {
                strongSelf.onNotifyAppearance(resolvedTheme, edgeHex, uiDensity);
            }
        });
        return YES;
    }];

    vm[@"onSwitchToWebWorkbench"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *composerEngine = [SCValdiMarshallerGetString(m, 0) copy] ?: @"web";
        NSString *timelineEngine = [SCValdiMarshallerGetString(m, 1) copy] ?: @"web";
        NSString *activeServerUrl = [SCValdiMarshallerGetString(m, 2) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onSwitchToWebWorkbench) {
                strongSelf.onSwitchToWebWorkbench(composerEngine, timelineEngine, activeServerUrl);
            }
        });
        return YES;
    }];

    vm[@"onTestNotification"] = [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
        NSString *title = [SCValdiMarshallerGetString(m, 0) copy] ?: @"OpenCraft";
        NSString *body = [SCValdiMarshallerGetString(m, 1) copy] ?: @"";
        dispatch_async(dispatch_get_main_queue(), ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf && strongSelf.onTestNotification) {
                strongSelf.onTestNotification(title, body);
            }
        });
        return YES;
    }];

    return vm;
}
#else
- (void)refreshValdiViewModel {
}
#endif

@end
