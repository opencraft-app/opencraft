#import "ValdiNativeShell.h"
#import "ValdiOverlayView.h"
#import <UserNotifications/UserNotifications.h>

#if defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) && OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK && __has_include(<OpenCraftValdi/SCValdiRuntime.h>)
#define OPENCRAFT_HAS_NATIVE_VALDI_SHELL 1
#import <OpenCraftValdi/SCValdiContextProtocol.h>
#import <OpenCraftValdi/SCValdiFunctionWithBlock.h>
#import <OpenCraftValdi/SCValdiMarshaller.h>
#import <OpenCraftValdi/SCValdiRootViewProtocol.h>
#import <OpenCraftValdi/SCValdiRuntime.h>
#import <OpenCraftValdi/UIView+ValdiObjects.h>
#else
#define OPENCRAFT_HAS_NATIVE_VALDI_SHELL 0
#endif

static NSString * const kPrefThemeMode = @"opencraft.native.themeMode";
static NSString * const kPrefThemePalette = @"opencraft.native.themePalette";
static NSString * const kPrefTouchMode = @"opencraft.native.touchMode";
static NSString * const kPrefLocale = @"opencraft.native.locale";
static NSString * const kPrefPairedURL = @"opencraft.native.pairedServerURL";
static NSString * const kPrefPairedName = @"opencraft.native.pairedServerName";
static NSString * const kPrefModelId = @"opencraft.native.selectedModelId";
static NSString * const kPrefAgentId = @"opencraft.native.selectedAgentId";
static NSString * const kPrefMachineId = @"opencraft.native.selectedMachineId";
static NSString * const kPrefEffortId = @"opencraft.native.selectedEffortId";
static NSString * const kPrefFastMode = @"opencraft.native.fastMode";
static NSString * const kPrefImmediateFollowUp = @"opencraft.native.immediateFollowUp";
static NSString * const kPrefRightPanel = @"opencraft.native.openRightPanel";
static NSString * const kPrefNotifyEnabled = @"opencraft.native.notifyEnabled";

static void TriggerNativeHaptic(NSString *style) {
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

static BOOL IsChineseLocale(NSString *overrideLocale) {
    if ([overrideLocale hasPrefix:@"zh"]) return YES;
    if ([overrideLocale hasPrefix:@"en"]) return NO;
    NSString *first = [[NSLocale preferredLanguages] firstObject] ?: @"en";
    return [[first lowercaseString] hasPrefix:@"zh"];
}

static NSDictionary<NSString *, NSString *> *PaletteTokensForTheme(NSString *themeId, BOOL dark) {
    if ([themeId isEqualToString:@"frost"]) {
        return dark
            ? @{@"canvas": @"#11161E", @"surface": @"#18202B", @"elevated": @"#202A38", @"accent": @"#4DA3FF"}
            : @{@"canvas": @"#F2F6FC", @"surface": @"#FFFFFF", @"elevated": @"#E7EFFA", @"accent": @"#0A84FF"};
    }
    if ([themeId isEqualToString:@"longing"]) {
        return dark
            ? @{@"canvas": @"#101522", @"surface": @"#171F30", @"elevated": @"#202B42", @"accent": @"#5E9EFF"}
            : @{@"canvas": @"#EEF3FB", @"surface": @"#FAFBFD", @"elevated": @"#E2ECFA", @"accent": @"#2563EB"};
    }
    if ([themeId isEqualToString:@"canvas"]) {
        return dark
            ? @{@"canvas": @"#141413", @"surface": @"#1E1E1C", @"elevated": @"#282826", @"accent": @"#D97757"}
            : @{@"canvas": @"#FAF9F5", @"surface": @"#FFFFFF", @"elevated": @"#F0EEE6", @"accent": @"#C96442"};
    }
    if ([themeId isEqualToString:@"neutral"]) {
        return dark
            ? @{@"canvas": @"#141414", @"surface": @"#1E1E1E", @"elevated": @"#292929", @"accent": @"#0A84FF"}
            : @{@"canvas": @"#F7F7F7", @"surface": @"#FFFFFF", @"elevated": @"#EFEFEF", @"accent": @"#171717"};
    }
    // porcelain (default)
    return dark
        ? @{@"canvas": @"#17171A", @"surface": @"#212126", @"elevated": @"#2C2C33", @"accent": @"#0A84FF"}
        : @{@"canvas": @"#F6F6F8", @"surface": @"#FFFFFF", @"elevated": @"#EEEEF2", @"accent": @"#007AFF"};
}

static UIColor *ColorFromHex(NSString *hex) {
    NSString *clean = [hex stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"#"]];
    unsigned int rgb = 0;
    [[NSScanner scannerWithString:clean] scanHexInt:&rgb];
    return [UIColor colorWithRed:((rgb >> 16) & 0xFF) / 255.0
                           green:((rgb >> 8) & 0xFF) / 255.0
                            blue:(rgb & 0xFF) / 255.0
                           alpha:1.0];
}

#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
@interface OpenCraftValdiPageViewController : UIViewController
@property (nonatomic, strong, readonly) UIView<SCValdiRootViewProtocol> *valdiView;
@property (nonatomic, copy, nullable) void (^onSafeAreaChanged)(void);
- (instancetype)initWithValdiView:(UIView<SCValdiRootViewProtocol> *)valdiView;
@end

@implementation OpenCraftValdiPageViewController

- (instancetype)initWithValdiView:(UIView<SCValdiRootViewProtocol> *)valdiView {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _valdiView = valdiView;
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    _valdiView.frame = self.view.bounds;
    _valdiView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self.view addSubview:_valdiView];
}

- (void)viewSafeAreaInsetsDidChange {
    [super viewSafeAreaInsetsDidChange];
    if (self.onSafeAreaChanged) {
        self.onSafeAreaChanged();
    }
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection {
    [super traitCollectionDidChange:previousTraitCollection];
    [_valdiView updateTraitCollection];
}

@end

@interface ValdiHostedPageEntry : NSObject
@property (nonatomic, copy) NSString *pageKind;
@property (nonatomic, weak) OpenCraftValdiPageViewController *viewController;
@end

@implementation ValdiHostedPageEntry
@end
#endif

@interface ValdiNativeShellNavigationController () <UINavigationControllerDelegate>
@end

@implementation ValdiNativeShellNavigationController {
    NSString *_sourceKind;
    NSString *_sourceURL;
    NSString *_serverError;
    NSString *_serverConnectedBanner;
    NSString *_sourceSheetError;
    NSString *_modelQuery;
    NSString *_modelPickerLayer;
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    NSMutableArray<ValdiHostedPageEntry *> *_hostedEntries;
    __weak OpenCraftValdiPageViewController *_activeSourceOverlayVC;
    __weak OpenCraftValdiPageViewController *_activeModelSheetVC;
#endif
}

+ (BOOL)isAvailable {
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    return [ValdiOverlayView isRuntimeLinked] && ([ValdiOverlayView sharedRuntime] != nil);
#else
    return NO;
#endif
}

- (instancetype)initWithInitialSourceKind:(NSString *)sourceKind
                                sourceURL:(NSString *)sourceURL {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _sourceKind = [sourceKind copy] ?: @"bundled";
        _sourceURL = [sourceURL copy] ?: @"";
        _modelQuery = @"";
        _modelPickerLayer = @"models";
        self.delegate = self;
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
        _hostedEntries = [NSMutableArray array];
        [self registerDefaultsIfNeeded];
        [self syncNotificationStateAsync];
        UIViewController *rootVC = [self buildValdiPageViewController:@"welcome"];
        if (rootVC) {
            [self setViewControllers:@[rootVC] animated:NO];
            [self setNavigationBarHidden:YES animated:NO];
        }
        [self applyResolvedAppearance];
#endif
    }
    return self;
}

- (void)registerDefaultsIfNeeded {
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    [ud registerDefaults:@{
        kPrefThemeMode: @"system",
        kPrefThemePalette: @"porcelain",
        kPrefTouchMode: @"auto",
        kPrefLocale: @"auto",
        kPrefModelId: @"deepseek-v4",
        kPrefAgentId: @"dsh",
        kPrefMachineId: @"mac-studio",
        kPrefEffortId: @"high",
        kPrefFastMode: @NO,
        kPrefImmediateFollowUp: @YES,
        kPrefRightPanel: @YES,
        kPrefNotifyEnabled: @NO,
    }];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection {
    [super traitCollectionDidChange:previousTraitCollection];
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    if ([previousTraitCollection hasDifferentColorAppearanceComparedToTraitCollection:self.traitCollection]) {
        [self applyResolvedAppearance];
        [self refreshAllMountedValdiPages];
    }
#endif
}

- (BOOL)resolvedDarkMode {
    NSString *mode = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemeMode] ?: @"system";
    if ([mode isEqualToString:@"dark"]) return YES;
    if ([mode isEqualToString:@"light"]) return NO;
    return self.traitCollection.userInterfaceStyle == UIUserInterfaceStyleDark;
}

- (BOOL)resolvedTouchDensity {
    NSString *touchMode = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefTouchMode] ?: @"auto";
    if ([touchMode isEqualToString:@"off"]) return NO;
    return YES;
}

- (BOOL)isChinese {
    NSString *loc = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefLocale] ?: @"auto";
    return IsChineseLocale(loc);
}

- (void)applyResolvedAppearance {
    NSString *mode = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemeMode] ?: @"system";
    if ([mode isEqualToString:@"dark"]) {
        self.overrideUserInterfaceStyle = UIUserInterfaceStyleDark;
    } else if ([mode isEqualToString:@"light"]) {
        self.overrideUserInterfaceStyle = UIUserInterfaceStyleLight;
    } else {
        self.overrideUserInterfaceStyle = UIUserInterfaceStyleUnspecified;
    }
    BOOL dark = [self resolvedDarkMode];
    NSString *palette = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemePalette] ?: @"porcelain";
    NSDictionary<NSString *, NSString *> *tokens = PaletteTokensForTheme(palette, dark);
    UIColor *canvasColor = ColorFromHex(tokens[@"canvas"] ?: (dark ? @"#17171A" : @"#F6F6F8"));
    self.view.backgroundColor = canvasColor;

    UINavigationBarAppearance *navAppearance = [[UINavigationBarAppearance alloc] init];
    [navAppearance configureWithDefaultBackground];
    self.navigationBar.standardAppearance = navAppearance;
    self.navigationBar.scrollEdgeAppearance = navAppearance;
    self.navigationBar.tintColor = ColorFromHex(tokens[@"accent"] ?: @"#007AFF");

    if (self.onThemeResolved) {
        self.onThemeResolved(dark, canvasColor);
    }
}

- (void)updateCurrentSourceKind:(NSString *)sourceKind sourceURL:(NSString *)sourceURL {
    _sourceKind = [sourceKind copy] ?: @"bundled";
    _sourceURL = [sourceURL copy] ?: @"";
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    [self refreshAllMountedValdiPages];
#endif
}

- (void)deliverScannedPairingServerURL:(NSString *)wsURL {
    if (wsURL.length == 0) return;
    [[NSUserDefaults standardUserDefaults] setObject:wsURL forKey:kPrefPairedURL];
    _serverError = nil;
    _serverConnectedBanner = [self isChinese]
        ? [NSString stringWithFormat:@"已配对服务器：%@", wsURL]
        : [NSString stringWithFormat:@"Paired server: %@", wsURL];
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    [self refreshAllMountedValdiPages];
    [self openWorkbenchCanvasWithPairingURL:wsURL];
#endif
}

- (void)syncNotificationStateAsync {
    [[UNUserNotificationCenter currentNotificationCenter] getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        BOOL authorized = (settings.authorizationStatus == UNAuthorizationStatusAuthorized ||
                           settings.authorizationStatus == UNAuthorizationStatusProvisional);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!authorized) {
                [[NSUserDefaults standardUserDefaults] setBool:NO forKey:kPrefNotifyEnabled];
            }
        });
    }];
}

#pragma mark - UINavigationControllerDelegate

- (void)navigationController:(UINavigationController *)navigationController
      willShowViewController:(UIViewController *)viewController
                    animated:(BOOL)animated {
    BOOL isRoot = (viewController == navigationController.viewControllers.firstObject);
    [navigationController setNavigationBarHidden:isRoot animated:animated];
    navigationController.interactivePopGestureRecognizer.enabled = !isRoot;
    navigationController.interactivePopGestureRecognizer.delegate = nil;
}

#pragma mark - Public Navigation API

- (NSInteger)mountedNativeValdiPageCount {
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    NSInteger count = 0;
    for (UIViewController *vc in self.viewControllers) {
        if ([vc isKindOfClass:[OpenCraftValdiPageViewController class]]) {
            count += 1;
        }
    }
    if (_activeModelSheetVC != nil) {
        count += 1;
    }
    return count;
#else
    return 0;
#endif
}

- (void)pushNativePage:(NSString *)page {
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    if ([page isEqualToString:@"model-picker"]) {
        [self presentNativeModelPickerSheet];
        return;
    }
    if ([page isEqualToString:@"source-settings"]) {
        [self presentSourceSettingsWithPrefillURL:nil];
        return;
    }
    if ([page isEqualToString:@"workbench"]) {
        NSString *savedURL = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedURL];
        [self openWorkbenchCanvasWithPairingURL:savedURL.length > 0 ? savedURL : nil];
        return;
    }
    UIViewController *vc = [self buildValdiPageViewController:page];
    if (vc) {
        [self pushViewController:vc animated:YES];
    }
#endif
}

- (void)openWorkbenchCanvasWithPairingURL:(nullable NSString *)pairingURL {
    if (!self.makeWorkbenchViewController) return;
    UIViewController *workbenchVC = self.makeWorkbenchViewController(pairingURL);
    workbenchVC.title = [self isChinese] ? @"对话画布" : @"Chat Canvas";
    [self pushViewController:workbenchVC animated:YES];
}

- (void)presentNativeModelPickerSheet {
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    _modelPickerLayer = @"models";
    NSDictionary<NSString *, id> *vm = [self buildPageShellViewModelForPage:@"model-picker" vc:nil];
    NSError *error = nil;
    UIView<SCValdiRootViewProtocol> *valdiView =
        [runtime loadViewWithComponentPath:@"MobileNativePageShell@opencraft_design_valdi/src/MobileNativePageShell"
                                     owner:nil
                                 viewModel:vm
                          componentContext:nil
                                     error:&error];
    if (!valdiView) return;
    OpenCraftValdiPageViewController *sheetVC =
        [[OpenCraftValdiPageViewController alloc] initWithValdiView:valdiView];
    sheetVC.modalPresentationStyle = UIModalPresentationPageSheet;
    UISheetPresentationController *sheet = sheetVC.sheetPresentationController;
    if (sheet) {
        sheet.detents = @[
            [UISheetPresentationControllerDetent mediumDetent],
            [UISheetPresentationControllerDetent largeDetent],
        ];
        sheet.prefersGrabberVisible = YES;
        sheet.prefersScrollingExpandsWhenScrolledToEdge = YES;
        sheet.preferredCornerRadius = 24.0;
    }
    _activeModelSheetVC = sheetVC;
    UIViewController *presenter = self.presentedViewController ?: self;
    [presenter presentViewController:sheetVC animated:YES completion:nil];
#endif
}

- (void)presentSourceSettingsWithPrefillURL:(nullable NSString *)prefillURL {
#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL
    if (_activeSourceOverlayVC != nil) return;
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return;
    _sourceSheetError = nil;
    BOOL zh = [self isChinese];
    BOOL dark = [self resolvedDarkMode];
    NSString *initialURL = prefillURL.length > 0 ? prefillURL : _sourceURL;
    NSString *initialKind = prefillURL.length > 0 ? @"self-hosted" : _sourceKind;

    __weak typeof(self) weakSelf = self;
    NSMutableDictionary<NSString *, id> *vm = [@{
        @"mode": @"source-settings",
        @"dark": @(dark),
        @"safeAreaTop": @(self.view.safeAreaInsets.top),
        @"safeAreaBottom": @(self.view.safeAreaInsets.bottom),
        @"sourceKind": initialKind,
        @"sourceUrl": initialURL ?: @"",
        @"sourceLabel": zh ? @"工作台来源" : @"Workspace source",
        @"sourceDescription": zh ? @"使用内置真原生 Valdi 工作台，或打开你自己的 HTTPS OpenCraft 网站。" : @"Use the built-in native Valdi shell or open your own HTTPS OpenCraft website.",
        @"bundledLabel": zh ? @"内置工作台" : @"Built-in",
        @"selfHostedLabel": zh ? @"自托管 HTTPS" : @"Self-hosted",
        @"urlLabel": zh ? @"HTTPS 地址" : @"HTTPS address",
        @"urlPlaceholder": @"https://opencraft.example.com",
        @"clearLabel": zh ? @"清除" : @"Clear",
        @"privacyHint": zh ? @"自托管站点运行于独立无痕会话，不共享内置凭据。" : @"Self-hosted sites run in an isolated private session.",
        @"applyLabel": zh ? @"应用" : @"Apply",
        @"cancelLabel": zh ? @"取消" : @"Cancel",
        @"onHaptic": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
            NSString *style = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"selection";
            TriggerNativeHaptic(style);
            return YES;
        }],
        @"onCloseOverlay": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (strongSelf && strongSelf->_activeSourceOverlayVC) {
                    [strongSelf->_activeSourceOverlayVC dismissViewControllerAnimated:NO completion:nil];
                    strongSelf->_activeSourceOverlayVC = nil;
                }
            });
            return YES;
        }],
        @"onSaveSource": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
            NSString *kind = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"bundled";
            NSString *url = [SCValdiMarshallerGetString(marshaller, 1) copy] ?: @"";
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (!strongSelf || !strongSelf.onCommitSource) return;
                NSString *errMsg = nil;
                BOOL ok = strongSelf.onCommitSource(kind, url, &errMsg);
                if (ok) {
                    [strongSelf->_activeSourceOverlayVC dismissViewControllerAnimated:NO completion:nil];
                    strongSelf->_activeSourceOverlayVC = nil;
                } else {
                    TriggerNativeHaptic(@"warning");
                    strongSelf->_sourceSheetError = errMsg ?: (zh ? @"请输入合法的 HTTPS 地址。" : @"Enter a valid HTTPS URL.");
                    UIView<SCValdiRootViewProtocol> *root = strongSelf->_activeSourceOverlayVC.valdiView;
                    NSMutableDictionary *updated = [root.valdiContext.viewModel mutableCopy];
                    updated[@"sourceError"] = strongSelf->_sourceSheetError;
                    root.valdiContext.viewModel = updated;
                }
            });
            return YES;
        }],
    } mutableCopy];

    NSError *error = nil;
    UIView<SCValdiRootViewProtocol> *overlayView =
        [runtime loadViewWithComponentPath:@"MobileNativeOverlay@opencraft_design_valdi/src/MobileNativeOverlay"
                                     owner:nil
                                 viewModel:vm
                          componentContext:nil
                                     error:&error];
    if (!overlayView) return;
    overlayView.backgroundColor = [UIColor clearColor];
    overlayView.opaque = NO;
    OpenCraftValdiPageViewController *overlayVC =
        [[OpenCraftValdiPageViewController alloc] initWithValdiView:overlayView];
    overlayVC.view.backgroundColor = [UIColor clearColor];
    overlayVC.modalPresentationStyle = UIModalPresentationOverFullScreen;
    _activeSourceOverlayVC = overlayVC;
    UIViewController *presenter = self.presentedViewController ?: self;
    [presenter presentViewController:overlayVC animated:NO completion:nil];
#endif
}

#if OPENCRAFT_HAS_NATIVE_VALDI_SHELL

- (nullable UIViewController *)buildValdiPageViewController:(NSString *)page {
    SCValdiRuntime *runtime = (SCValdiRuntime *)[ValdiOverlayView sharedRuntime];
    if (!runtime) return nil;

    NSString *componentPath = nil;
    NSDictionary<NSString *, id> *viewModel = nil;
    BOOL zh = [self isChinese];
    NSString *navTitle = @"";

    if ([page isEqualToString:@"welcome"]) {
        componentPath = @"MobileWelcomeSurface@opencraft_design_valdi/src/MobileWelcomeSurface";
        viewModel = [self buildWelcomeViewModelForVC:nil];
        navTitle = @"OpenCraft";
    } else if ([page isEqualToString:@"gallery"]) {
        componentPath = @"Gallery@opencraft_design_valdi/src/Gallery";
        viewModel = [self buildGalleryViewModelForVC:nil];
        navTitle = zh ? @"Valdi 原生组件实验室" : @"Valdi Native UI Kit";
    } else {
        componentPath = @"MobileNativePageShell@opencraft_design_valdi/src/MobileNativePageShell";
        viewModel = [self buildPageShellViewModelForPage:page vc:nil];
        if ([page isEqualToString:@"settings-hub"]) navTitle = zh ? @"设置" : @"Settings";
        else if ([page isEqualToString:@"server-connection"]) navTitle = zh ? @"连接服务器" : @"Connect a Server";
        else if ([page isEqualToString:@"appearance"]) navTitle = zh ? @"外观与主题" : @"Appearance";
        else if ([page isEqualToString:@"chat"]) navTitle = zh ? @"聊天与通知" : @"Chat & Notifications";
        else if ([page isEqualToString:@"machines"]) navTitle = zh ? @"机器管理" : @"Machines";
    }

    NSError *error = nil;
    UIView<SCValdiRootViewProtocol> *valdiView =
        [runtime loadViewWithComponentPath:componentPath
                                     owner:nil
                                 viewModel:viewModel
                          componentContext:nil
                                     error:&error];
    if (!valdiView) {
        return nil;
    }

    OpenCraftValdiPageViewController *vc =
        [[OpenCraftValdiPageViewController alloc] initWithValdiView:valdiView];
    vc.title = navTitle;
    BOOL dark = [self resolvedDarkMode];
    NSString *palette = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemePalette] ?: @"porcelain";
    NSDictionary<NSString *, NSString *> *tokens = PaletteTokensForTheme(palette, dark);
    vc.view.backgroundColor = ColorFromHex(tokens[@"canvas"] ?: (dark ? @"#17171A" : @"#F6F6F8"));
    __weak typeof(self) weakSelf = self;
    vc.onSafeAreaChanged = ^{
        [weakSelf refreshAllMountedValdiPages];
    };

    ValdiHostedPageEntry *entry = [ValdiHostedPageEntry new];
    entry.pageKind = page;
    entry.viewController = vc;
    [_hostedEntries addObject:entry];
    return vc;
}

- (void)refreshAllMountedValdiPages {
    BOOL dark = [self resolvedDarkMode];
    NSString *palette = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemePalette] ?: @"porcelain";
    NSDictionary<NSString *, NSString *> *tokens = PaletteTokensForTheme(palette, dark);
    UIColor *canvasColor = ColorFromHex(tokens[@"canvas"] ?: (dark ? @"#17171A" : @"#F6F6F8"));

    NSMutableArray<ValdiHostedPageEntry *> *alive = [NSMutableArray array];
    for (ValdiHostedPageEntry *entry in _hostedEntries) {
        OpenCraftValdiPageViewController *vc = entry.viewController;
        if (!vc || !vc.valdiView) continue;
        [alive addObject:entry];
        vc.view.backgroundColor = canvasColor;
        if ([entry.pageKind isEqualToString:@"welcome"]) {
            vc.valdiView.valdiContext.viewModel = [self buildWelcomeViewModelForVC:vc];
        } else if ([entry.pageKind isEqualToString:@"gallery"]) {
            vc.valdiView.valdiContext.viewModel = [self buildGalleryViewModelForVC:vc];
        } else {
            vc.valdiView.valdiContext.viewModel = [self buildPageShellViewModelForPage:entry.pageKind vc:vc];
        }
    }
    _hostedEntries = alive;

    if (_activeModelSheetVC && _activeModelSheetVC.valdiView) {
        _activeModelSheetVC.view.backgroundColor = canvasColor;
        _activeModelSheetVC.valdiView.valdiContext.viewModel = [self buildPageShellViewModelForPage:@"model-picker" vc:_activeModelSheetVC];
    }
}

#pragma mark - Typed ViewModel Builders for Compiled Valdi Surfaces

- (SCValdiFunctionWithBlock *)hapticFunction {
    return [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
        NSString *style = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"selection";
        TriggerNativeHaptic(style);
        return YES;
    }];
}

- (NSDictionary<NSString *, id> *)buildWelcomeViewModelForVC:(nullable UIViewController *)vc {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    BOOL zh = [self isChinese];
    NSString *pairedURL = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedURL] ?: @"";
    NSString *selectedModel = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefModelId] ?: @"deepseek-v4";
    UIEdgeInsets insets = vc ? vc.view.safeAreaInsets : self.view.safeAreaInsets;
    CGFloat safeTop = MAX(48.0, insets.top);
    CGFloat safeBottom = MAX(20.0, insets.bottom);

    __weak typeof(self) weakSelf = self;
    return @{
        @"dark": @(dark),
        @"touch": @(touch),
        @"safeAreaTop": @(safeTop),
        @"safeAreaBottom": @(safeBottom),
        @"hasSourceSettings": @YES,
        @"brandLabel": @"OpenCraft",
        @"nativeEngineBadge": zh ? @"真原生 Valdi · 120Hz UIKit" : @"Native Valdi · 120Hz UIKit",
        @"title": zh ? @"欢迎使用 OpenCraft" : @"Welcome to OpenCraft",
        @"subtitle": zh
            ? @"当前界面由 Snapchat Valdi C++ 排版引擎直接渲染为原生 UIView，支持 120Hz 原生导航与液态玻璃。"
            : @"Rendered directly to native UIKit UIViews by the Valdi C++ layout engine with 120Hz navigation.",
        @"connectGroupTitle": zh ? @"开始使用" : @"Application",
        @"connectServerTitle": zh ? @"连接服务器" : @"Connect a server",
        @"connectServerDetail": pairedURL.length > 0 ? (zh ? @"已配对" : @"Paired") : (zh ? @"扫码 / HTTPS" : @"QR / HTTPS"),
        @"openWorkbenchTitle": zh ? @"进入对话画布" : @"Open chat canvas",
        @"openWorkbenchDetail": pairedURL.length > 0 ? @"WSS" : (zh ? @"编辑器" : @"Composer"),
        @"exploreOfflineTitle": zh ? @"原生设置与主题" : @"Settings & appearance",
        @"exploreOfflineDetail": zh ? @"UIKit 栈" : @"Native stack",
        @"sourceSettingsTitle": zh ? @"工作台来源" : @"Workspace source",
        @"sourceSettingsDetail": [_sourceKind isEqualToString:@"self-hosted"] ? @"HTTPS" : @"Liquid Glass",
        @"styleLabGroupTitle": zh ? @"真原生高频组件" : @"Native Valdi Surfaces",
        @"openModelPickerTitle": zh ? @"模型与推理强度抽屉" : @"Model & reasoning sheet",
        @"openModelPickerDetail": selectedModel,
        @"openStyleLabBtn": zh ? @"Valdi 原生控件与弹簧实验室" : @"Valdi UI Kit & Spring Lab",
        @"styleLabDetail": @"120Hz",
        @"onHaptic": [self hapticFunction],
        @"onConnect": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf pushNativePage:@"server-connection"]; });
            return YES;
        }],
        @"onOpenWorkbench": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf pushNativePage:@"workbench"]; });
            return YES;
        }],
        @"onExplore": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf pushNativePage:@"settings-hub"]; });
            return YES;
        }],
        @"onOpenSourceSettings": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf presentSourceSettingsWithPrefillURL:nil]; });
            return YES;
        }],
        @"onOpenModelPicker": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf presentNativeModelPickerSheet]; });
            return YES;
        }],
        @"onOpenStyleLab": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf pushNativePage:@"gallery"]; });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildGalleryViewModelForVC:(nullable UIViewController *)vc {
    BOOL dark = [self resolvedDarkMode];
    BOOL zh = [self isChinese];
    UIEdgeInsets insets = vc ? vc.view.safeAreaInsets : self.view.safeAreaInsets;
    CGFloat safeTop = MAX(96.0, insets.top);
    CGFloat safeBottom = MAX(16.0, insets.bottom);
    __weak typeof(self) weakSelf = self;
    return @{
        @"dark": @(dark),
        @"locale": zh ? @"zh-CN" : @"en-US",
        @"layoutMode": @"auto",
        @"safeAreaTop": @(safeTop),
        @"safeAreaBottom": @(safeBottom),
        @"onHaptic": [self hapticFunction],
        @"onThemeChange": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
            BOOL nextDark = SCValdiMarshallerGetBool(marshaller, 0);
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:(nextDark ? @"dark" : @"light") forKey:kPrefThemeMode];
                [weakSelf applyResolvedAppearance];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildPageShellViewModelForPage:(NSString *)page vc:(nullable UIViewController *)vc {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    NSString *palette = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemePalette] ?: @"porcelain";
    NSDictionary<NSString *, NSString *> *paletteColors = PaletteTokensForTheme(palette, dark);
    UIEdgeInsets insets = vc ? vc.view.safeAreaInsets : self.view.safeAreaInsets;
    BOOL isSheet = [page isEqualToString:@"model-picker"];
    CGFloat safeTop = isSheet ? 8.0 : MAX(96.0, insets.top);
    CGFloat safeBottom = MAX(20.0, insets.bottom);

    NSMutableDictionary<NSString *, id> *vm = [@{
        @"page": page,
        @"dark": @(dark),
        @"touch": @(touch),
        @"safeAreaTop": @(safeTop),
        @"safeAreaBottom": @(safeBottom),
        @"paletteColors": paletteColors,
        @"onHaptic": [self hapticFunction],
    } mutableCopy];

    if ([page isEqualToString:@"settings-hub"]) {
        vm[@"hubProps"] = [self buildSettingsHubProps];
    } else if ([page isEqualToString:@"server-connection"]) {
        vm[@"serverProps"] = [self buildServerConnectionProps];
    } else if ([page isEqualToString:@"appearance"]) {
        vm[@"appearanceProps"] = [self buildAppearanceProps];
    } else if ([page isEqualToString:@"chat"]) {
        vm[@"chatProps"] = [self buildChatSettingsProps];
    } else if ([page isEqualToString:@"machines"]) {
        vm[@"machinesProps"] = [self buildMachinesProps];
    } else if ([page isEqualToString:@"model-picker"]) {
        vm[@"modelPickerProps"] = [self buildModelPickerProps];
    }
    return vm;
}

- (NSDictionary<NSString *, id> *)buildSettingsHubProps {
    BOOL zh = [self isChinese];
    NSString *palette = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefThemePalette] ?: @"porcelain";
    NSString *pairedURL = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedURL] ?: @"";
    BOOL notifyOn = [[NSUserDefaults standardUserDefaults] boolForKey:kPrefNotifyEnabled];
    NSString *modelId = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefModelId] ?: @"deepseek-v4";

    __weak typeof(self) weakSelf = self;
    return @{
        @"title": zh ? @"设置" : @"Settings",
        @"subtitle": zh ? @"基于 UINavigationController 与 SCValdiDefaultContainerViewController 的纯原生页面栈，支持 120Hz 侧滑返回。" : @"Pure UIKit UINavigationController + SCValdiDefaultContainerViewController stack with 120Hz swipe-back.",
        @"appGroupTitle": zh ? @"应用与偏好" : @"Application",
        @"connectTitle": zh ? @"连接服务器" : @"Connect a server",
        @"connectDetail": pairedURL.length > 0 ? (zh ? @"已连接" : @"Connected") : @"HTTPS / QR",
        @"appearanceTitle": zh ? @"外观与主题" : @"Appearance & themes",
        @"appearanceDetail": [palette capitalizedString],
        @"chatTitle": zh ? @"聊天与系统通知" : @"Chat & notifications",
        @"chatDetail": notifyOn ? (zh ? @"已开启" : @"Enabled") : (zh ? @"原生通知" : @"UNNotification"),
        @"modelPickerTitle": zh ? @"模型选择菜单 Sheet" : @"Model picker sheet",
        @"modelPickerDetail": modelId,
        @"workspaceGroupTitle": zh ? @"运行与容器" : @"Run & Workspace",
        @"machinesTitle": zh ? @"机器管理列表" : @"Machines",
        @"machinesDetail": @"2",
        @"sourceTitle": zh ? @"工作台来源（Liquid Glass）" : @"Workspace source (Liquid Glass)",
        @"sourceDetail": [_sourceKind isEqualToString:@"self-hosted"] ? @"HTTPS" : (zh ? @"内置" : @"Built-in"),
        @"workbenchTitle": zh ? @"打开对话画布" : @"Open chat canvas",
        @"workbenchDetail": @"WKWebView",
        @"labGroupTitle": zh ? @"设计系统" : @"Design System",
        @"galleryTitle": zh ? @"Valdi 原生组件与物理曲线实验室" : @"Valdi Native UI Kit & Spring Lab",
        @"galleryDetail": @"120Hz",
        @"onNavigate": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
            NSString *dest = [SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"";
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf pushNativePage:dest];
            });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildServerConnectionProps {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    BOOL zh = [self isChinese];
    NSString *pairedURL = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedURL] ?: @"";
    NSString *pairedName = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedName] ?: @"";

    __weak typeof(self) weakSelf = self;
    NSMutableDictionary<NSString *, id> *props = [@{
        @"dark": @(dark),
        @"touch": @(touch),
        @"compact": @NO,
        @"badgeLabel": @"HTTPS / WSS",
        @"title": zh ? @"连接 OpenCraft 服务器" : @"Connect an OpenCraft server",
        @"subtitle": zh ? @"输入 HTTPS 或 WSS 服务器地址，或使用后置相机扫描配对二维码。" : @"Enter your HTTPS or WSS server address, or scan a pairing QR code with the camera.",
        @"groupTitle": zh ? @"服务器连接" : @"Server endpoint",
        @"addressLabel": zh ? @"服务器地址" : @"Server address",
        @"addressPlaceholder": @"https://opencraft.example.com",
        @"addressHint": zh ? @"输入 https:// 地址会自动转换为安全的 wss://.../appserver 连接。" : @"HTTPS URLs automatically resolve to wss://.../appserver.",
        @"nameLabel": zh ? @"显示名称（可选）" : @"Display name (optional)",
        @"namePlaceholder": zh ? @"例如：工作室 Mac Studio" : @"e.g. Studio Mac",
        @"clearLabel": zh ? @"清除" : @"Clear",
        @"privacyTitle": zh ? @"端到端直连" : @"Direct connection",
        @"privacyMessage": zh ? @"配对地址仅保存在本机安全配置中，连接后可直接进入对话画布。" : @"Server credentials stay on your device and connect directly to your host.",
        @"connectLabel": zh ? @"连接并进入对话" : @"Connect & open chat",
        @"connectingLabel": zh ? @"正在连接…" : @"Connecting…",
        @"scanQrLabel": zh ? @"扫描二维码" : @"Scan QR code",
        @"initialUrl": pairedURL,
        @"initialName": pairedName,
        @"onHaptic": [self hapticFunction],
        @"onInputChange": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (strongSelf && strongSelf->_serverError) {
                    strongSelf->_serverError = nil;
                    [strongSelf refreshAllMountedValdiPages];
                }
            });
            return YES;
        }],
        @"onScanQr": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (strongSelf && strongSelf.onRequestScanQR) {
                    strongSelf.onRequestScanQR(NO);
                }
            });
            return YES;
        }],
        @"onConnect": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *marshaller) {
            NSString *rawURL = [[SCValdiMarshallerGetString(marshaller, 0) copy] ?: @"" stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            NSString *displayName = [[SCValdiMarshallerGetString(marshaller, 1) copy] ?: @"" stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (!strongSelf) return;
                NSURLComponents *comp = [NSURLComponents componentsWithString:rawURL];
                NSString *scheme = [comp.scheme lowercaseString];
                NSString *host = [comp.host lowercaseString];
                BOOL valid = (host.length > 0 && comp.user == nil && comp.password == nil &&
                              ([scheme isEqualToString:@"https"] || [scheme isEqualToString:@"wss"] ||
                               (([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"ws"]) &&
                                ([host isEqualToString:@"127.0.0.1"] || [host isEqualToString:@"localhost"]))));
                if (!valid) {
                    TriggerNativeHaptic(@"warning");
                    strongSelf->_serverError = zh ? @"请输入合法的 https:// 或 wss:// 服务器地址。" : @"Enter a valid https:// or wss:// server URL.";
                    [strongSelf refreshAllMountedValdiPages];
                    return;
                }
                if ([scheme isEqualToString:@"https"]) comp.scheme = @"wss";
                else if ([scheme isEqualToString:@"http"]) comp.scheme = @"ws";
                if (comp.path.length == 0 || [comp.path isEqualToString:@"/"]) comp.path = @"/appserver";
                NSString *resolvedWS = comp.URL.absoluteString ?: rawURL;
                [[NSUserDefaults standardUserDefaults] setObject:resolvedWS forKey:kPrefPairedURL];
                [[NSUserDefaults standardUserDefaults] setObject:displayName forKey:kPrefPairedName];
                strongSelf->_serverError = nil;
                strongSelf->_serverConnectedBanner = zh
                    ? [NSString stringWithFormat:@"已保存并连接：%@", resolvedWS]
                    : [NSString stringWithFormat:@"Connected to %@", resolvedWS];
                [strongSelf refreshAllMountedValdiPages];
                [strongSelf openWorkbenchCanvasWithPairingURL:resolvedWS];
            });
            return YES;
        }],
    } mutableCopy];

    if (_serverError.length > 0) props[@"error"] = _serverError;
    if (_serverConnectedBanner.length > 0) props[@"connectedMessage"] = _serverConnectedBanner;
    return props;
}

- (NSDictionary<NSString *, id> *)buildAppearanceProps {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    BOOL zh = [self isChinese];
    BOOL narrow = self.view.bounds.size.width < 520.0;
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    NSString *localeVal = [ud stringForKey:kPrefLocale] ?: @"auto";
    NSString *touchVal = [ud stringForKey:kPrefTouchMode] ?: @"auto";
    NSString *modeVal = [ud stringForKey:kPrefThemeMode] ?: @"system";
    NSString *themeId = [ud stringForKey:kPrefThemePalette] ?: @"porcelain";

    NSArray<NSDictionary<NSString *, id> *> *themes = @[
        @{
            @"id": @"porcelain",
            @"label": @"Porcelain",
            @"description": zh ? @"纯净白底与柔和灰阶导航" : @"Clean white surface with soft gray navigation.",
            @"sidebarBg": @"#F2F2F6", @"headerBg": @"#FFFFFF", @"canvasBg": @"#FFFFFF", @"pillBg": @"#1C1C1E", @"previewBorder": @"#D8D8DF",
        },
        @{
            @"id": @"neutral",
            @"label": @"Neutral",
            @"description": zh ? @"中性灰阶明暗对比调色板" : @"Balanced neutral palette across light and dark.",
            @"sidebarBg": @"#EFEFEF", @"headerBg": @"#FAFAFA", @"canvasBg": @"#FFFFFF", @"pillBg": @"#171717", @"previewBorder": @"#D4D4D4",
        },
        @{
            @"id": @"canvas",
            @"label": @"Canvas",
            @"description": zh ? @"温润纸感暖色调画布" : @"Warm paper-toned editorial canvas.",
            @"sidebarBg": @"#F0EEE6", @"headerBg": @"#FAF9F5", @"canvasBg": @"#FFFFFF", @"pillBg": @"#C96442", @"previewBorder": @"#DFDDD2",
        },
        @{
            @"id": @"frost",
            @"label": @"Frost",
            @"description": zh ? @"清透冷蓝半透明侧边材质" : @"Cool translucent frost tint with crisp borders.",
            @"sidebarBg": @"#E7EFFA", @"headerBg": @"#F5F8FD", @"canvasBg": @"#FFFFFF", @"pillBg": @"#0A84FF", @"previewBorder": @"#C9D8EE",
        },
        @{
            @"id": @"longing",
            @"label": @"Longing",
            @"description": zh ? @"深海蓝玻璃通透层次" : @"Blue glass navigation and soft transitions.",
            @"sidebarBg": @"#DCE7FA", @"headerBg": @"#EEF3FB", @"canvasBg": @"#FAFBFD", @"pillBg": @"#2563EB", @"previewBorder": @"#C2D4F2",
        },
    ];

    __weak typeof(self) weakSelf = self;
    return @{
        @"dark": @(dark),
        @"touch": @(touch),
        @"narrow": @(narrow),
        @"title": zh ? @"外观" : @"Appearance",
        @"subtitle": zh ? @"实时切换真原生 Valdi UIView 树的语言、触控密度、明暗模式与主题色板。" : @"Customize language, touch density, appearance mode, and semantic palettes across native Valdi UIViews.",
        @"interfaceGroupTitle": zh ? @"界面" : @"Interface",
        @"interfaceGroupDescription": zh ? @"修改后立即同步到当前 UINavigationController 页面栈。" : @"Changes apply immediately across the native UIKit navigation stack.",
        @"languageTitle": zh ? @"语言" : @"Language",
        @"languageValue": localeVal,
        @"languageOptions": @[
            @{@"id": @"auto", @"title": zh ? @"跟随系统" : @"Automatic"},
            @{@"id": @"zh-CN", @"title": @"简体中文"},
            @{@"id": @"en-US", @"title": @"English"},
        ],
        @"touchTitle": zh ? @"触控体验" : @"Touch experience",
        @"touchDescription": zh ? @"触控模式下放大点击热区与行高，支持手动覆盖。" : @"Larger touch targets and spacing, or compact desktop metrics.",
        @"touchValue": touchVal,
        @"touchOptions": @[
            @{@"id": @"auto", @"title": zh ? @"自动" : @"Auto"},
            @{@"id": @"on", @"title": zh ? @"开启" : @"On"},
            @{@"id": @"off", @"title": zh ? @"紧凑" : @"Compact"},
        ],
        @"showMobileSource": @YES,
        @"mobileSourceTitle": zh ? @"工作台来源" : @"Workspace source",
        @"mobileSourceDescription": zh ? @"打开原生 Liquid Glass 抽屉切换内置工作台或自托管 HTTPS 站点。" : @"Open the native Liquid Glass sheet to switch workspace source.",
        @"mobileSourceActionLabel": zh ? @"工作台来源" : @"Workspace source",
        @"modeTitle": zh ? @"明暗外观" : @"Appearance",
        @"modeDescription": zh ? @"跟随 iOS 系统或固定为浅色／深色。" : @"Follow iOS system appearance or lock light/dark.",
        @"modeValue": modeVal,
        @"modeOptions": @[
            @{@"id": @"light", @"title": zh ? @"浅色" : @"Light"},
            @{@"id": @"dark", @"title": zh ? @"深色" : @"Dark"},
            @{@"id": @"system", @"title": zh ? @"系统" : @"System"},
        ],
        @"themeTitle": zh ? @"主题色板" : @"Theme",
        @"themeDescription": zh ? @"切换后整个原生 Valdi 视图层级立即重绘对应语义色。" : @"Semantic palettes update every native Valdi surface and border.",
        @"themeId": themeId,
        @"themes": themes,
        @"showUiKit": @YES,
        @"uiKitTitle": @"Valdi Native UI Kit",
        @"uiKitDescription": zh ? @"查看所有真原生 UIView 组件、液态玻璃与弹簧物理曲线。" : @"Inspect every native UIKit Valdi control, glass material, and spring curve.",
        @"uiKitActionLabel": zh ? @"打开组件实验室" : @"Open UI Kit Lab",
        @"onHaptic": [self hapticFunction],
        @"onChangeLanguage": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"auto";
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:val forKey:kPrefLocale];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onChangeTouch": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"auto";
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:val forKey:kPrefTouchMode];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onOpenMobileSource": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf presentSourceSettingsWithPrefillURL:nil];
            });
            return YES;
        }],
        @"onChangeMode": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"system";
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:val forKey:kPrefThemeMode];
                [weakSelf applyResolvedAppearance];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onChangeTheme": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *val = [SCValdiMarshallerGetString(m, 0) copy] ?: @"porcelain";
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:val forKey:kPrefThemePalette];
                [weakSelf applyResolvedAppearance];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onOpenUiKit": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf pushNativePage:@"gallery"];
            });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildChatSettingsProps {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    BOOL zh = [self isChinese];
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    BOOL followUp = [ud boolForKey:kPrefImmediateFollowUp];
    BOOL rightPanel = [ud boolForKey:kPrefRightPanel];
    BOOL notifyEnabled = [ud boolForKey:kPrefNotifyEnabled];

    __weak typeof(self) weakSelf = self;
    return @{
        @"dark": @(dark),
        @"touch": @(touch),
        @"badgeLabel": @"UNUserNotificationCenter",
        @"title": zh ? @"聊天与系统通知" : @"Chat & Notifications",
        @"subtitle": zh ? @"配置对话交互行为，并通过 iOS 原生 UNUserNotificationCenter 接收任务完成横幅。" : @"Configure response behavior and native iOS UNUserNotificationCenter banners.",
        @"behaviorGroupTitle": zh ? @"回复与面板" : @"Responses & Panels",
        @"followUpTitle": zh ? @"运行中立即发送追问" : @"Immediate follow-up while running",
        @"followUpDescription": zh ? @"Agent 思考过程中发送新消息时立即插入当前轮次。" : @"Deliver follow-up messages immediately during an active turn.",
        @"immediateFollowUp": @(followUp),
        @"rightPanelTitle": zh ? @"宽屏在右侧分栏打开详情" : @"Open artifacts in split panel",
        @"rightPanelDescription": zh ? @"在 iPad 横屏与大屏窗口中保持对话与产物并排显示。" : @"Keep conversation and artifact inspector side-by-side on wide screens.",
        @"openPagesInRightPanel": @(rightPanel),
        @"notificationsGroupTitle": zh ? @"iOS 原生本地通知" : @"Native iOS Notifications",
        @"notifyTitle": zh ? @"响应结束时推送系统通知" : @"Notify when a response ends",
        @"notifyDescription": zh ? @"当后台流式回合完成、失败或中止时弹出 iOS 原生灵动岛／通知横幅。" : @"Present native iOS banners when a turn finishes, fails, or stops.",
        @"notifyEnabled": @(notifyEnabled),
        @"showTestNotification": @(notifyEnabled),
        @"testNotifyLabel": zh ? @"测试本机灵动岛横幅推送" : @"Test native iOS banner delivery",
        @"testNotifyActionLabel": zh ? @"发送测试通知" : @"Send test banner",
        @"onHaptic": [self hapticFunction],
        @"onChangeImmediateFollowUp": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            BOOL next = SCValdiMarshallerGetBool(m, 0);
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setBool:next forKey:kPrefImmediateFollowUp];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onChangeOpenPagesInRightPanel": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            BOOL next = SCValdiMarshallerGetBool(m, 0);
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setBool:next forKey:kPrefRightPanel];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onChangeNotifyEnabled": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            BOOL next = SCValdiMarshallerGetBool(m, 0);
            if (!next) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    [[NSUserDefaults standardUserDefaults] setBool:NO forKey:kPrefNotifyEnabled];
                    [weakSelf refreshAllMountedValdiPages];
                });
                return YES;
            }
            UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
            [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                                  completionHandler:^(BOOL granted, NSError * _Nullable err) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    [[NSUserDefaults standardUserDefaults] setBool:granted forKey:kPrefNotifyEnabled];
                    if (!granted) TriggerNativeHaptic(@"warning");
                    [weakSelf refreshAllMountedValdiPages];
                });
            }];
            return YES;
        }],
        @"onTestNotification": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            UNMutableNotificationContent *content = [UNMutableNotificationContent new];
            content.title = zh ? @"OpenCraft · 原生通知已接通" : @"OpenCraft · Native notifications active";
            content.body = zh ? @"来自真原生 Valdi 设置页的 iOS 本地横幅测试。" : @"Delivered directly via UNUserNotificationCenter from native Valdi.";
            content.sound = [UNNotificationSound defaultSound];
            NSString *reqId = [NSString stringWithFormat:@"opencraft-turn:test-%@", [[NSUUID UUID] UUIDString]];
            UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:reqId content:content trigger:nil];
            [[UNUserNotificationCenter currentNotificationCenter] addNotificationRequest:req withCompletionHandler:nil];
            TriggerNativeHaptic(@"light");
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildMachinesProps {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    BOOL zh = [self isChinese];
    NSString *pairedURL = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedURL] ?: @"";
    NSString *pairedName = [[NSUserDefaults standardUserDefaults] stringForKey:kPrefPairedName] ?: @"";

    NSMutableArray<NSDictionary<NSString *, id> *> *machines = [NSMutableArray array];
    if (pairedURL.length > 0) {
        [machines addObject:@{
            @"id": @"paired-host",
            @"title": pairedName.length > 0 ? pairedName : (zh ? @"已配对工作站" : @"Paired Workstation"),
            @"description": pairedURL,
            @"statusLabel": zh ? @"已配对" : @"Paired",
            @"statusTone": @"active",
            @"icon": @"server",
            @"cloud": @NO,
        }];
    }
    [machines addObject:@{
        @"id": @"mac-studio",
        @"title": @"Mac Studio · M4 Max",
        @"description": zh ? @"本机 Agent Host · DSH / Codex / Claude Code" : @"Local Agent Host · DSH / Codex / Claude Code",
        @"statusLabel": zh ? @"就绪" : @"Online",
        @"statusTone": @"active",
        @"icon": @"laptop",
        @"cloud": @NO,
    }];
    [machines addObject:@{
        @"id": @"cloud-sandbox",
        @"title": zh ? @"云端隔离沙盒" : @"Cloud Sandbox",
        @"description": @"Ubuntu 24.04 · Container Pool",
        @"statusLabel": zh ? @"待机" : @"Standby",
        @"statusTone": @"inactive",
        @"icon": @"cloud",
        @"cloud": @YES,
    }];

    __weak typeof(self) weakSelf = self;
    return @{
        @"dark": @(dark),
        @"touch": @(touch),
        @"title": zh ? @"机器管理" : @"Machines",
        @"connectServerLabel": zh ? @"连接新服务器" : @"Connect server",
        @"openLabel": zh ? @"打开" : @"Open",
        @"updateLabel": zh ? @"更新" : @"Update",
        @"updatingLabel": zh ? @"更新中…" : @"Updating…",
        @"cloudSectionTitle": zh ? @"云端沙盒主机" : @"Cloud Hosts",
        @"personalSectionTitle": zh ? @"个人开发机" : @"Personal Machines",
        @"personalSectionDescription": zh ? @"点击任意机器直接进入对话画布。" : @"Tap any machine to open its conversation canvas.",
        @"emptyTitle": zh ? @"暂无已连接机器" : @"No machines connected yet",
        @"machines": machines,
        @"pendingMachines": @[],
        @"onHaptic": [self hapticFunction],
        @"onConnectServer": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf pushNativePage:@"server-connection"];
            });
            return YES;
        }],
        @"onOpenMachine": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [weakSelf pushNativePage:@"workbench"];
            });
            return YES;
        }],
    };
}

- (NSDictionary<NSString *, id> *)buildModelPickerProps {
    BOOL dark = [self resolvedDarkMode];
    BOOL touch = [self resolvedTouchDensity];
    BOOL zh = [self isChinese];
    NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
    NSString *selectedMachine = [ud stringForKey:kPrefMachineId] ?: @"mac-studio";
    NSString *selectedAgent = [ud stringForKey:kPrefAgentId] ?: @"dsh";
    NSString *selectedModel = [ud stringForKey:kPrefModelId] ?: @"deepseek-v4";
    NSString *selectedEffort = [ud stringForKey:kPrefEffortId] ?: @"high";
    BOOL fastMode = [ud boolForKey:kPrefFastMode];
    NSString *q = [_modelQuery lowercaseString];

    NSArray<NSDictionary<NSString *, id> *> *allFamilies = @[
        @{@"id": @"deepseek-v4", @"label": @"DeepSeek V4", @"backupLabel": @"128K · Reasoning"},
        @{@"id": @"claude-sonnet-4-6", @"label": @"Claude Sonnet 4.6", @"backupLabel": @"200K · Agentic"},
        @{@"id": @"claude-opus-4-6", @"label": @"Claude Opus 4.6", @"backupLabel": @"200K · Deep Research"},
        @{@"id": @"gpt-5-4", @"label": @"GPT-5.4", @"backupLabel": @"Omni · Fast Tooling"},
        @{@"id": @"gemini-3-1-pro", @"label": @"Gemini 3.1 Pro", @"backupLabel": @"1M Context · Multimodal"},
    ];
    NSMutableArray<NSDictionary<NSString *, id> *> *filtered = [NSMutableArray array];
    NSString *currentModelLabel = @"DeepSeek V4";
    for (NSDictionary<NSString *, id> *item in allFamilies) {
        BOOL isSelected = [item[@"id"] isEqualToString:selectedModel];
        if (isSelected) currentModelLabel = item[@"label"];
        if (q.length > 0 && [[item[@"label"] lowercaseString] rangeOfString:q].location == NSNotFound) {
            continue;
        }
        NSMutableDictionary *copy = [item mutableCopy];
        copy[@"selected"] = @(isSelected);
        [filtered addObject:copy];
    }

    __weak typeof(self) weakSelf = self;
    return @{
        @"dark": @(dark),
        @"touch": @(touch),
        @"layer": _modelPickerLayer ?: @"models",
        @"reasoningLabel": zh ? @"推理强度" : @"Reasoning effort",
        @"activeEffortId": selectedEffort,
        @"activeEffortDisplayLabel": [selectedEffort capitalizedString],
        @"effortOptions": @[
            @{@"id": @"low", @"label": zh ? @"低" : @"Low"},
            @{@"id": @"medium", @"label": zh ? @"中" : @"Medium"},
            @{@"id": @"high", @"label": zh ? @"高" : @"High"},
            @{@"id": @"max", @"label": zh ? @"最高" : @"Max"},
        ],
        @"currentModelLabel": currentModelLabel,
        @"changeModelAriaLabel": zh ? @"切换思考强度或模型" : @"Switch reasoning effort or model",
        @"fastModeAvailable": @YES,
        @"fastModeActive": @(fastMode),
        @"fastModeLabel": zh ? @"极速模式" : @"Fast mode",
        @"machineSectionLabel": zh ? @"目标机器" : @"Target Machine",
        @"machineTabs": @[
            @{@"id": @"mac-studio", @"label": @"Mac Studio", @"badgeLabel": @"Local", @"icon": @"laptop", @"activeTarget": @([selectedMachine isEqualToString:@"mac-studio"])},
            @{@"id": @"cloud-sandbox", @"label": @"Cloud Sandbox", @"badgeLabel": @"Cloud", @"icon": @"cloud", @"activeTarget": @([selectedMachine isEqualToString:@"cloud-sandbox"])},
        ],
        @"selectedMachineId": selectedMachine,
        @"agentSectionLabel": @"Agent",
        @"agentTabs": @[
            @{@"id": @"dsh", @"label": @"DSH", @"icon": @"sparkles", @"currentConversation": @([selectedAgent isEqualToString:@"dsh"])},
            @{@"id": @"codex", @"label": @"Codex", @"icon": @"terminal", @"currentConversation": @([selectedAgent isEqualToString:@"codex"])},
            @{@"id": @"claude", @"label": @"Claude Code", @"icon": @"bot", @"currentConversation": @([selectedAgent isEqualToString:@"claude"])},
        ],
        @"selectedAgentId": selectedAgent,
        @"searchLabel": zh ? @"搜索模型…" : @"Search models…",
        @"clearSearchLabel": zh ? @"清除" : @"Clear",
        @"query": _modelQuery ?: @"",
        @"modelsHeading": zh ? @"可用模型（真原生 UIView）" : @"Available Models (Native UIView)",
        @"families": filtered,
        @"emptySearchText": zh ? @"未找到匹配的模型" : @"No matching models",
        @"onHaptic": [self hapticFunction],
        @"onSwitchToModels": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (!strongSelf) return;
                strongSelf->_modelPickerLayer = [strongSelf->_modelPickerLayer isEqualToString:@"models"] ? @"effort" : @"models";
                [strongSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onSelectEffort": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *eff = [SCValdiMarshallerGetString(m, 0) copy] ?: @"high";
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (!strongSelf) return;
                [[NSUserDefaults standardUserDefaults] setObject:eff forKey:kPrefEffortId];
                strongSelf->_modelPickerLayer = @"models";
                [strongSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onToggleFastMode": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            dispatch_async(dispatch_get_main_queue(), ^{
                BOOL cur = [[NSUserDefaults standardUserDefaults] boolForKey:kPrefFastMode];
                [[NSUserDefaults standardUserDefaults] setBool:!cur forKey:kPrefFastMode];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onSelectMachine": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *mid = [SCValdiMarshallerGetString(m, 0) copy] ?: @"mac-studio";
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:mid forKey:kPrefMachineId];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onSelectAgent": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *aid = [SCValdiMarshallerGetString(m, 0) copy] ?: @"dsh";
            dispatch_async(dispatch_get_main_queue(), ^{
                [[NSUserDefaults standardUserDefaults] setObject:aid forKey:kPrefAgentId];
                [weakSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onQueryChange": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *qVal = [SCValdiMarshallerGetString(m, 0) copy] ?: @"";
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (!strongSelf) return;
                strongSelf->_modelQuery = qVal;
                [strongSelf refreshAllMountedValdiPages];
            });
            return YES;
        }],
        @"onSelectFamily": [SCValdiFunctionWithBlock functionWithBlock:^BOOL(SCValdiMarshaller *m) {
            NSString *fid = [SCValdiMarshallerGetString(m, 0) copy] ?: @"deepseek-v4";
            dispatch_async(dispatch_get_main_queue(), ^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (!strongSelf) return;
                [[NSUserDefaults standardUserDefaults] setObject:fid forKey:kPrefModelId];
                [strongSelf refreshAllMountedValdiPages];
                if (strongSelf->_activeModelSheetVC) {
                    [strongSelf->_activeModelSheetVC dismissViewControllerAnimated:YES completion:nil];
                    strongSelf->_activeModelSheetVC = nil;
                }
            });
            return YES;
        }],
    };
}

#endif

@end
