#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

#if defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) && OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK && __has_include(<OpenCraftValdi/SCValdiImageLoader.h>)
#import <OpenCraftValdi/SCValdiImageLoader.h>
#define OPENCRAFT_VALDI_ICON_LOADER_PROTOCOLS <SCValdiImageLoader>
#else
#define OPENCRAFT_VALDI_ICON_LOADER_PROTOCOLS
#endif

NS_ASSUME_NONNULL_BEGIN

/**
 * Native CoreGraphics 24x24 / 20x20 vector SVG rasterizer for Valdi `<Icon>` on iOS.
 * Supports custom URL scheme `ocsvg://v1/<name>?size=<pt>&color=<cssColor>&svg=<markup>`.
 */
@interface ValdiIconImageLoader : NSObject OPENCRAFT_VALDI_ICON_LOADER_PROTOCOLS

+ (instancetype)sharedLoader;

+ (nullable UIImage *)rasterizeSVG:(NSString *)svgMarkup
                         pointSize:(CGFloat)pointSize
                       colorString:(nullable NSString *)colorString
                             scale:(CGFloat)scale;

@end

NS_ASSUME_NONNULL_END
