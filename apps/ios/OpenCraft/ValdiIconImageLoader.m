#import "ValdiIconImageLoader.h"
#import <CoreGraphics/CoreGraphics.h>
#import <math.h>
#import <stdlib.h>
#import <string.h>
#import <ctype.h>

#if defined(OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK) && OPENCRAFT_ENABLE_VALDI_XCFRAMEWORK && __has_include(<OpenCraftValdi/SCValdiImageLoader.h>)
#define OPENCRAFT_HAS_VALDI_IMAGE_LOADER 1
#import <OpenCraftValdi/SCValdiImage.h>
#else
#define OPENCRAFT_HAS_VALDI_IMAGE_LOADER 0
#endif

typedef struct {
    CGFloat r;
    CGFloat g;
    CGFloat b;
    CGFloat a;
    BOOL valid;
} OCSvgRGBA;

static OCSvgRGBA OCSvgMakeRGBA(CGFloat r, CGFloat g, CGFloat b, CGFloat a) {
    OCSvgRGBA c = { r, g, b, a, YES };
    return c;
}

static int OCSvgHexDigit(char ch) {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if (ch >= 'a' && ch <= 'f') return 10 + (ch - 'a');
    if (ch >= 'A' && ch <= 'F') return 10 + (ch - 'A');
    return -1;
}

static OCSvgRGBA OCSvgParseCSSColor(NSString *raw, OCSvgRGBA fallback) {
    if (raw == nil) return fallback;
    NSString *trimmed = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) return fallback;
    if ([trimmed caseInsensitiveCompare:@"none"] == NSOrderedSame ||
        [trimmed caseInsensitiveCompare:@"transparent"] == NSOrderedSame) {
        OCSvgRGBA none = { 0, 0, 0, 0, NO };
        return none;
    }
    if ([trimmed caseInsensitiveCompare:@"currentColor"] == NSOrderedSame ||
        [trimmed caseInsensitiveCompare:@"black"] == NSOrderedSame) {
        return fallback;
    }
    if ([trimmed caseInsensitiveCompare:@"white"] == NSOrderedSame) {
        return OCSvgMakeRGBA(1.0, 1.0, 1.0, 1.0);
    }
    if ([trimmed hasPrefix:@"#"]) {
        const char *hex = [trimmed UTF8String] + 1;
        size_t len = strlen(hex);
        if (len == 3 || len == 4) {
            int r = OCSvgHexDigit(hex[0]);
            int g = OCSvgHexDigit(hex[1]);
            int b = OCSvgHexDigit(hex[2]);
            int a = (len == 4) ? OCSvgHexDigit(hex[3]) : 15;
            if (r >= 0 && g >= 0 && b >= 0 && a >= 0) {
                return OCSvgMakeRGBA((r * 17) / 255.0, (g * 17) / 255.0, (b * 17) / 255.0, (a * 17) / 255.0);
            }
        } else if (len == 6 || len == 8) {
            int r1 = OCSvgHexDigit(hex[0]), r2 = OCSvgHexDigit(hex[1]);
            int g1 = OCSvgHexDigit(hex[2]), g2 = OCSvgHexDigit(hex[3]);
            int b1 = OCSvgHexDigit(hex[4]), b2 = OCSvgHexDigit(hex[5]);
            int a1 = (len == 8) ? OCSvgHexDigit(hex[6]) : 15;
            int a2 = (len == 8) ? OCSvgHexDigit(hex[7]) : 15;
            if (r1 >= 0 && r2 >= 0 && g1 >= 0 && g2 >= 0 && b1 >= 0 && b2 >= 0 && a1 >= 0 && a2 >= 0) {
                return OCSvgMakeRGBA(((r1 << 4) | r2) / 255.0,
                                     ((g1 << 4) | g2) / 255.0,
                                     ((b1 << 4) | b2) / 255.0,
                                     ((a1 << 4) | a2) / 255.0);
            }
        }
    }
    NSString *lower = [trimmed lowercaseString];
    if ([lower hasPrefix:@"rgba("] || [lower hasPrefix:@"rgb("]) {
        NSRange open = [lower rangeOfString:@"("];
        NSRange close = [lower rangeOfString:@")" options:NSBackwardsSearch];
        if (open.location != NSNotFound && close.location != NSNotFound && close.location > open.location + 1) {
            NSString *inside = [lower substringWithRange:NSMakeRange(open.location + 1, close.location - open.location - 1)];
            NSArray<NSString *> *parts = [inside componentsSeparatedByCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@",/ "]];
            NSMutableArray<NSNumber *> *nums = [NSMutableArray arrayWithCapacity:4];
            for (NSString *part in parts) {
                if (part.length == 0) continue;
                if ([part hasSuffix:@"%"]) {
                    double pct = [[part substringToIndex:part.length - 1] doubleValue] / 100.0;
                    [nums addObject:@(pct)];
                } else {
                    [nums addObject:@([part doubleValue])];
                }
            }
            if (nums.count >= 3) {
                CGFloat r = fmin(1.0, fmax(0.0, [nums[0] doubleValue] / 255.0));
                CGFloat g = fmin(1.0, fmax(0.0, [nums[1] doubleValue] / 255.0));
                CGFloat b = fmin(1.0, fmax(0.0, [nums[2] doubleValue] / 255.0));
                CGFloat a = (nums.count >= 4) ? fmin(1.0, fmax(0.0, [nums[3] doubleValue])) : 1.0;
                return OCSvgMakeRGBA(r, g, b, a);
            }
        }
    }
    return fallback;
}

static void OCSvgSkipDelimiters(const char **cursor) {
    const char *p = *cursor;
    while (*p != '\0' && (isspace((unsigned char)*p) || *p == ',')) {
        p++;
    }
    *cursor = p;
}

static BOOL OCSvgReadNumber(const char **cursor, CGFloat *outValue) {
    OCSvgSkipDelimiters(cursor);
    const char *p = *cursor;
    if (*p == '\0') return NO;

    const char *start = p;
    if (*p == '+' || *p == '-') p++;
    BOOL hasDigits = NO;
    while (isdigit((unsigned char)*p)) {
        hasDigits = YES;
        p++;
    }
    if (*p == '.') {
        p++;
        while (isdigit((unsigned char)*p)) {
            hasDigits = YES;
            p++;
        }
    }
    if (!hasDigits) return NO;

    if (*p == 'e' || *p == 'E') {
        const char *expStart = p;
        p++;
        if (*p == '+' || *p == '-') p++;
        if (isdigit((unsigned char)*p)) {
            while (isdigit((unsigned char)*p)) p++;
        } else {
            p = expStart;
        }
    }

    char buf[64];
    size_t len = (size_t)(p - start);
    if (len >= sizeof(buf)) len = sizeof(buf) - 1;
    memcpy(buf, start, len);
    buf[len] = '\0';
    *outValue = (CGFloat)strtod(buf, NULL);
    *cursor = p;
    return YES;
}

static BOOL OCSvgReadArcFlag(const char **cursor, BOOL *outFlag) {
    OCSvgSkipDelimiters(cursor);
    const char *p = *cursor;
    if (*p == '0') {
        *outFlag = NO;
        *cursor = p + 1;
        return YES;
    }
    if (*p == '1') {
        *outFlag = YES;
        *cursor = p + 1;
        return YES;
    }
    return NO;
}

static double OCSvgVectorAngle(double ux, double uy, double vx, double vy) {
    double dot = ux * vx + uy * vy;
    double len = sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
    if (len <= 1e-12) return 0.0;
    double ratio = fmin(1.0, fmax(-1.0, dot / len));
    double angle = acos(ratio);
    if (ux * vy - uy * vx < 0.0) {
        angle = -angle;
    }
    return angle;
}

static void OCSvgAddArcToPath(CGMutablePathRef path,
                              CGFloat x1,
                              CGFloat y1,
                              CGFloat rxIn,
                              CGFloat ryIn,
                              CGFloat xAxisRotationDeg,
                              BOOL largeArcFlag,
                              BOOL sweepFlag,
                              CGFloat x2,
                              CGFloat y2) {
    if (fabs(x1 - x2) < 1e-7 && fabs(y1 - y2) < 1e-7) {
        return;
    }
    double rx = fabs((double)rxIn);
    double ry = fabs((double)ryIn);
    if (rx < 1e-7 || ry < 1e-7) {
        CGPathAddLineToPoint(path, NULL, x2, y2);
        return;
    }

    double phi = ((double)xAxisRotationDeg) * M_PI / 180.0;
    double cosPhi = cos(phi);
    double sinPhi = sin(phi);

    double dx2 = ((double)x1 - (double)x2) * 0.5;
    double dy2 = ((double)y1 - (double)y2) * 0.5;
    double x1p = cosPhi * dx2 + sinPhi * dy2;
    double y1p = -sinPhi * dx2 + cosPhi * dy2;

    double rxSq = rx * rx;
    double rySq = ry * ry;
    double x1pSq = x1p * x1p;
    double y1pSq = y1p * y1p;

    double lambda = (x1pSq / rxSq) + (y1pSq / rySq);
    if (lambda > 1.0) {
        double scale = sqrt(lambda);
        rx *= scale;
        ry *= scale;
        rxSq = rx * rx;
        rySq = ry * ry;
    }

    double num = rxSq * rySq - rxSq * y1pSq - rySq * x1pSq;
    double den = rxSq * y1pSq + rySq * x1pSq;
    double factor = (den > 1e-12) ? sqrt(fmax(0.0, num / den)) : 0.0;
    if (largeArcFlag == sweepFlag) {
        factor = -factor;
    }

    double cxp = factor * (rx * y1p / ry);
    double cyp = factor * (-ry * x1p / rx);

    double cx = cosPhi * cxp - sinPhi * cyp + ((double)x1 + (double)x2) * 0.5;
    double cy = sinPhi * cxp + cosPhi * cyp + ((double)y1 + (double)y2) * 0.5;

    double ux = (x1p - cxp) / rx;
    double uy = (y1p - cyp) / ry;
    double vx = (-x1p - cxp) / rx;
    double vy = (-y1p - cyp) / ry;

    double theta1 = OCSvgVectorAngle(1.0, 0.0, ux, uy);
    double dtheta = OCSvgVectorAngle(ux, uy, vx, vy);
    if (!sweepFlag && dtheta > 0.0) {
        dtheta -= 2.0 * M_PI;
    } else if (sweepFlag && dtheta < 0.0) {
        dtheta += 2.0 * M_PI;
    }

    int segments = (int)ceil(fabs(dtheta) / (M_PI * 0.5));
    if (segments < 1) segments = 1;
    double delta = dtheta / (double)segments;
    double alpha = (4.0 / 3.0) * tan(delta * 0.25);

    for (int i = 0; i < segments; i++) {
        double t1 = theta1 + (double)i * delta;
        double t2 = t1 + delta;
        double cosT1 = cos(t1), sinT1 = sin(t1);
        double cosT2 = cos(t2), sinT2 = sin(t2);

        double q1x = cosT1 - alpha * sinT1;
        double q1y = sinT1 + alpha * cosT1;
        double q2x = cosT2 + alpha * sinT2;
        double q2y = sinT2 - alpha * cosT2;
        double q3x = cosT2;
        double q3y = sinT2;

        CGFloat cp1x = (CGFloat)(cx + cosPhi * rx * q1x - sinPhi * ry * q1y);
        CGFloat cp1y = (CGFloat)(cy + sinPhi * rx * q1x + cosPhi * ry * q1y);
        CGFloat cp2x = (CGFloat)(cx + cosPhi * rx * q2x - sinPhi * ry * q2y);
        CGFloat cp2y = (CGFloat)(cy + sinPhi * rx * q2x + cosPhi * ry * q2y);
        CGFloat ex = (CGFloat)(cx + cosPhi * rx * q3x - sinPhi * ry * q3y);
        CGFloat ey = (CGFloat)(cy + sinPhi * rx * q3x + cosPhi * ry * q3y);

        CGPathAddCurveToPoint(path, NULL, cp1x, cp1y, cp2x, cp2y, ex, ey);
    }
}

static CGPathRef OCSvgCreatePathFromD(NSString *dString) {
    CGMutablePathRef path = CGPathCreateMutable();
    const char *p = [dString UTF8String];
    if (p == NULL) return path;

    CGFloat curX = 0, curY = 0;
    CGFloat subX = 0, subY = 0;
    CGFloat lastCtrlX = 0, lastCtrlY = 0;
    char prevCmd = 0;
    char cmd = 0;

    while (*p != '\0') {
        OCSvgSkipDelimiters(&p);
        if (*p == '\0') break;

        if (isalpha((unsigned char)*p)) {
            cmd = *p;
            p++;
        } else if (cmd == 0) {
            break;
        }

        switch (cmd) {
            case 'M':
            case 'm': {
                CGFloat x = 0, y = 0;
                if (!OCSvgReadNumber(&p, &x) || !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                if (cmd == 'm') { x += curX; y += curY; }
                CGPathMoveToPoint(path, NULL, x, y);
                curX = subX = x;
                curY = subY = y;
                prevCmd = cmd;
                cmd = (cmd == 'M') ? 'L' : 'l';
                break;
            }
            case 'L':
            case 'l': {
                CGFloat x = 0, y = 0;
                if (!OCSvgReadNumber(&p, &x) || !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                if (cmd == 'l') { x += curX; y += curY; }
                CGPathAddLineToPoint(path, NULL, x, y);
                curX = x; curY = y;
                prevCmd = cmd;
                break;
            }
            case 'H':
            case 'h': {
                CGFloat x = 0;
                if (!OCSvgReadNumber(&p, &x)) { cmd = 0; break; }
                if (cmd == 'h') x += curX;
                CGPathAddLineToPoint(path, NULL, x, curY);
                curX = x;
                prevCmd = cmd;
                break;
            }
            case 'V':
            case 'v': {
                CGFloat y = 0;
                if (!OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                if (cmd == 'v') y += curY;
                CGPathAddLineToPoint(path, NULL, curX, y);
                curY = y;
                prevCmd = cmd;
                break;
            }
            case 'C':
            case 'c': {
                CGFloat x1 = 0, y1 = 0, x2 = 0, y2 = 0, x = 0, y = 0;
                if (!OCSvgReadNumber(&p, &x1) || !OCSvgReadNumber(&p, &y1) ||
                    !OCSvgReadNumber(&p, &x2) || !OCSvgReadNumber(&p, &y2) ||
                    !OCSvgReadNumber(&p, &x) || !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                if (cmd == 'c') {
                    x1 += curX; y1 += curY;
                    x2 += curX; y2 += curY;
                    x += curX; y += curY;
                }
                CGPathAddCurveToPoint(path, NULL, x1, y1, x2, y2, x, y);
                lastCtrlX = x2; lastCtrlY = y2;
                curX = x; curY = y;
                prevCmd = cmd;
                break;
            }
            case 'S':
            case 's': {
                CGFloat x2 = 0, y2 = 0, x = 0, y = 0;
                if (!OCSvgReadNumber(&p, &x2) || !OCSvgReadNumber(&p, &y2) ||
                    !OCSvgReadNumber(&p, &x) || !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                CGFloat x1 = (prevCmd == 'C' || prevCmd == 'c' || prevCmd == 'S' || prevCmd == 's')
                    ? (2.0 * curX - lastCtrlX)
                    : curX;
                CGFloat y1 = (prevCmd == 'C' || prevCmd == 'c' || prevCmd == 'S' || prevCmd == 's')
                    ? (2.0 * curY - lastCtrlY)
                    : curY;
                if (cmd == 's') {
                    x2 += curX; y2 += curY;
                    x += curX; y += curY;
                }
                CGPathAddCurveToPoint(path, NULL, x1, y1, x2, y2, x, y);
                lastCtrlX = x2; lastCtrlY = y2;
                curX = x; curY = y;
                prevCmd = cmd;
                break;
            }
            case 'Q':
            case 'q': {
                CGFloat x1 = 0, y1 = 0, x = 0, y = 0;
                if (!OCSvgReadNumber(&p, &x1) || !OCSvgReadNumber(&p, &y1) ||
                    !OCSvgReadNumber(&p, &x) || !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                if (cmd == 'q') {
                    x1 += curX; y1 += curY;
                    x += curX; y += curY;
                }
                CGPathAddQuadCurveToPoint(path, NULL, x1, y1, x, y);
                lastCtrlX = x1; lastCtrlY = y1;
                curX = x; curY = y;
                prevCmd = cmd;
                break;
            }
            case 'T':
            case 't': {
                CGFloat x = 0, y = 0;
                if (!OCSvgReadNumber(&p, &x) || !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                CGFloat x1 = (prevCmd == 'Q' || prevCmd == 'q' || prevCmd == 'T' || prevCmd == 't')
                    ? (2.0 * curX - lastCtrlX)
                    : curX;
                CGFloat y1 = (prevCmd == 'Q' || prevCmd == 'q' || prevCmd == 'T' || prevCmd == 't')
                    ? (2.0 * curY - lastCtrlY)
                    : curY;
                if (cmd == 't') {
                    x += curX; y += curY;
                }
                CGPathAddQuadCurveToPoint(path, NULL, x1, y1, x, y);
                lastCtrlX = x1; lastCtrlY = y1;
                curX = x; curY = y;
                prevCmd = cmd;
                break;
            }
            case 'A':
            case 'a': {
                CGFloat rx = 0, ry = 0, rot = 0, x = 0, y = 0;
                BOOL largeArc = NO, sweep = NO;
                if (!OCSvgReadNumber(&p, &rx) || !OCSvgReadNumber(&p, &ry) ||
                    !OCSvgReadNumber(&p, &rot) || !OCSvgReadArcFlag(&p, &largeArc) ||
                    !OCSvgReadArcFlag(&p, &sweep) || !OCSvgReadNumber(&p, &x) ||
                    !OCSvgReadNumber(&p, &y)) { cmd = 0; break; }
                if (cmd == 'a') {
                    x += curX; y += curY;
                }
                OCSvgAddArcToPath(path, curX, curY, rx, ry, rot, largeArc, sweep, x, y);
                curX = x; curY = y;
                prevCmd = cmd;
                break;
            }
            case 'Z':
            case 'z': {
                CGPathCloseSubpath(path);
                curX = subX; curY = subY;
                prevCmd = cmd;
                cmd = 0;
                break;
            }
            default:
                cmd = 0;
                p++;
                break;
        }
    }

    return path;
}

static NSDictionary<NSString *, NSString *> *OCSvgParseAttributes(NSString *attrText) {
    NSMutableDictionary<NSString *, NSString *> *dict = [NSMutableDictionary dictionary];
    static NSRegularExpression *attrRegex;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        attrRegex = [NSRegularExpression regularExpressionWithPattern:@"([a-zA-Z_:][a-zA-Z0-9_.:-]*)\\s*=\\s*\"([^\"]*)\""
                                                              options:0
                                                                error:nil];
    });
    NSArray<NSTextCheckingResult *> *matches = [attrRegex matchesInString:attrText options:0 range:NSMakeRange(0, attrText.length)];
    for (NSTextCheckingResult *match in matches) {
        NSString *key = [attrText substringWithRange:[match rangeAtIndex:1]];
        NSString *val = [attrText substringWithRange:[match rangeAtIndex:2]];
        dict[key] = val;
    }
    return dict;
}

static void OCSvgApplyTransform(CGContextRef ctx, NSString *transformStr) {
    if (transformStr.length == 0) return;
    static NSRegularExpression *fnRegex;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        fnRegex = [NSRegularExpression regularExpressionWithPattern:@"([a-zA-Z]+)\\s*\\(([^)]*)\\)"
                                                            options:0
                                                              error:nil];
    });
    NSArray<NSTextCheckingResult *> *matches = [fnRegex matchesInString:transformStr options:0 range:NSMakeRange(0, transformStr.length)];
    for (NSTextCheckingResult *match in matches) {
        NSString *fn = [[transformStr substringWithRange:[match rangeAtIndex:1]] lowercaseString];
        const char *args = [[transformStr substringWithRange:[match rangeAtIndex:2]] UTF8String];
        if ([fn isEqualToString:@"translate"]) {
            CGFloat tx = 0, ty = 0;
            if (OCSvgReadNumber(&args, &tx)) {
                OCSvgReadNumber(&args, &ty);
                CGContextTranslateCTM(ctx, tx, ty);
            }
        } else if ([fn isEqualToString:@"scale"]) {
            CGFloat sx = 1, sy = 1;
            if (OCSvgReadNumber(&args, &sx)) {
                if (!OCSvgReadNumber(&args, &sy)) sy = sx;
                CGContextScaleCTM(ctx, sx, sy);
            }
        } else if ([fn isEqualToString:@"rotate"]) {
            CGFloat deg = 0, cx = 0, cy = 0;
            if (OCSvgReadNumber(&args, &deg)) {
                BOOL hasCenter = OCSvgReadNumber(&args, &cx) && OCSvgReadNumber(&args, &cy);
                if (hasCenter) CGContextTranslateCTM(ctx, cx, cy);
                CGContextRotateCTM(ctx, deg * M_PI / 180.0);
                if (hasCenter) CGContextTranslateCTM(ctx, -cx, -cy);
            }
        }
    }
}

@implementation ValdiIconImageLoader {
    NSCache<NSString *, id> *_cache;
    dispatch_queue_t _queue;
}

+ (instancetype)sharedLoader {
    static ValdiIconImageLoader *shared;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        shared = [ValdiIconImageLoader new];
    });
    return shared;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _cache = [NSCache new];
        _cache.countLimit = 512;
        _queue = dispatch_queue_create("com.opencraft.valdi.IconImageLoader",
                                       dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_CONCURRENT, QOS_CLASS_USER_INTERACTIVE, 0));
    }
    return self;
}

+ (nullable UIImage *)rasterizeSVG:(NSString *)svgMarkup
                         pointSize:(CGFloat)pointSize
                       colorString:(nullable NSString *)colorString
                             scale:(CGFloat)scale {
    if (svgMarkup.length == 0 || pointSize <= 0.0) {
        return nil;
    }
    CGFloat resolvedScale = (scale > 0.0) ? scale : 3.0;
    size_t pixelW = (size_t)fmax(1.0, ceil(pointSize * resolvedScale));
    size_t pixelH = (size_t)fmax(1.0, ceil(pointSize * resolvedScale));

    CGFloat vbMinX = 0.0, vbMinY = 0.0, vbWidth = 24.0, vbHeight = 24.0;
    BOOL rootFillNone = YES;
    NSString *rootStroke = nil;
    CGFloat rootStrokeWidth = 1.65;
    CGLineCap rootLineCap = kCGLineCapRound;
    CGLineJoin rootLineJoin = kCGLineJoinRound;

    static NSRegularExpression *tagRegex;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        tagRegex = [NSRegularExpression regularExpressionWithPattern:@"<(svg|path|rect|circle|ellipse|line)\\b([^>]*)/?>"
                                                             options:NSRegularExpressionCaseInsensitive
                                                               error:nil];
    });

    NSArray<NSTextCheckingResult *> *tags = [tagRegex matchesInString:svgMarkup options:0 range:NSMakeRange(0, svgMarkup.length)];
    if (tags.count == 0) return nil;

    for (NSTextCheckingResult *match in tags) {
        NSString *tagName = [[svgMarkup substringWithRange:[match rangeAtIndex:1]] lowercaseString];
        if ([tagName isEqualToString:@"svg"]) {
            NSDictionary<NSString *, NSString *> *attrs = OCSvgParseAttributes([svgMarkup substringWithRange:[match rangeAtIndex:2]]);
            NSString *vb = attrs[@"viewBox"];
            if (vb.length > 0) {
                const char *vbp = [vb UTF8String];
                CGFloat x = 0, y = 0, w = 24, h = 24;
                if (OCSvgReadNumber(&vbp, &x) && OCSvgReadNumber(&vbp, &y) &&
                    OCSvgReadNumber(&vbp, &w) && OCSvgReadNumber(&vbp, &h) && w > 0 && h > 0) {
                    vbMinX = x; vbMinY = y; vbWidth = w; vbHeight = h;
                }
            }
            NSString *svgFill = attrs[@"fill"];
            if (svgFill != nil) {
                rootFillNone = ([svgFill caseInsensitiveCompare:@"none"] == NSOrderedSame);
            }
            if (attrs[@"stroke"]) rootStroke = attrs[@"stroke"];
            if (attrs[@"stroke-width"]) rootStrokeWidth = (CGFloat)[attrs[@"stroke-width"] doubleValue];
            break;
        }
    }

    OCSvgRGBA baseColor = OCSvgParseCSSColor(colorString, OCSvgMakeRGBA(0.09, 0.09, 0.11, 1.0));
    if (!baseColor.valid) {
        baseColor = OCSvgMakeRGBA(0.09, 0.09, 0.11, 1.0);
    }

    CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL,
                                             pixelW,
                                             pixelH,
                                             8,
                                             pixelW * 4,
                                             colorSpace,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(colorSpace);
    if (ctx == NULL) return nil;

    CGContextSetAllowsAntialiasing(ctx, true);
    CGContextSetShouldAntialias(ctx, true);
    CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);

    CGContextTranslateCTM(ctx, 0.0, (CGFloat)pixelH);
    CGContextScaleCTM(ctx, (CGFloat)pixelW / vbWidth, -(CGFloat)pixelH / vbHeight);
    CGContextTranslateCTM(ctx, -vbMinX, -vbMinY);

    for (NSTextCheckingResult *match in tags) {
        NSString *tagName = [[svgMarkup substringWithRange:[match rangeAtIndex:1]] lowercaseString];
        if ([tagName isEqualToString:@"svg"]) continue;

        NSDictionary<NSString *, NSString *> *attrs = OCSvgParseAttributes([svgMarkup substringWithRange:[match rangeAtIndex:2]]);
        CGPathRef shapePath = NULL;

        if ([tagName isEqualToString:@"path"]) {
            NSString *d = attrs[@"d"];
            if (d.length > 0) {
                shapePath = OCSvgCreatePathFromD(d);
            }
        } else if ([tagName isEqualToString:@"rect"]) {
            CGFloat x = attrs[@"x"] ? (CGFloat)[attrs[@"x"] doubleValue] : 0.0;
            CGFloat y = attrs[@"y"] ? (CGFloat)[attrs[@"y"] doubleValue] : 0.0;
            CGFloat w = attrs[@"width"] ? (CGFloat)[attrs[@"width"] doubleValue] : 0.0;
            CGFloat h = attrs[@"height"] ? (CGFloat)[attrs[@"height"] doubleValue] : 0.0;
            CGFloat rx = attrs[@"rx"] ? (CGFloat)[attrs[@"rx"] doubleValue] : 0.0;
            CGFloat ry = attrs[@"ry"] ? (CGFloat)[attrs[@"ry"] doubleValue] : rx;
            if (rx <= 0 && ry > 0) rx = ry;
            if (w > 0 && h > 0) {
                rx = fmin(rx, w * 0.5);
                ry = fmin(ry, h * 0.5);
                if (rx > 0 && ry > 0) {
                    shapePath = CGPathCreateWithRoundedRect(CGRectMake(x, y, w, h), rx, ry, NULL);
                } else {
                    shapePath = CGPathCreateWithRect(CGRectMake(x, y, w, h), NULL);
                }
            }
        } else if ([tagName isEqualToString:@"circle"]) {
            CGFloat cx = attrs[@"cx"] ? (CGFloat)[attrs[@"cx"] doubleValue] : 0.0;
            CGFloat cy = attrs[@"cy"] ? (CGFloat)[attrs[@"cy"] doubleValue] : 0.0;
            CGFloat r = attrs[@"r"] ? (CGFloat)[attrs[@"r"] doubleValue] : 0.0;
            if (r > 0) {
                shapePath = CGPathCreateWithEllipseInRect(CGRectMake(cx - r, cy - r, r * 2.0, r * 2.0), NULL);
            }
        } else if ([tagName isEqualToString:@"ellipse"]) {
            CGFloat cx = attrs[@"cx"] ? (CGFloat)[attrs[@"cx"] doubleValue] : 0.0;
            CGFloat cy = attrs[@"cy"] ? (CGFloat)[attrs[@"cy"] doubleValue] : 0.0;
            CGFloat rx = attrs[@"rx"] ? (CGFloat)[attrs[@"rx"] doubleValue] : 0.0;
            CGFloat ry = attrs[@"ry"] ? (CGFloat)[attrs[@"ry"] doubleValue] : 0.0;
            if (rx > 0 && ry > 0) {
                shapePath = CGPathCreateWithEllipseInRect(CGRectMake(cx - rx, cy - ry, rx * 2.0, ry * 2.0), NULL);
            }
        } else if ([tagName isEqualToString:@"line"]) {
            CGFloat x1 = attrs[@"x1"] ? (CGFloat)[attrs[@"x1"] doubleValue] : 0.0;
            CGFloat y1 = attrs[@"y1"] ? (CGFloat)[attrs[@"y1"] doubleValue] : 0.0;
            CGFloat x2 = attrs[@"x2"] ? (CGFloat)[attrs[@"x2"] doubleValue] : 0.0;
            CGFloat y2 = attrs[@"y2"] ? (CGFloat)[attrs[@"y2"] doubleValue] : 0.0;
            CGMutablePathRef line = CGPathCreateMutable();
            CGPathMoveToPoint(line, NULL, x1, y1);
            CGPathAddLineToPoint(line, NULL, x2, y2);
            shapePath = line;
        }

        if (shapePath == NULL) continue;

        CGContextSaveGState(ctx);
        if (attrs[@"transform"]) {
            OCSvgApplyTransform(ctx, attrs[@"transform"]);
        }

        CGFloat elemOpacity = attrs[@"opacity"] ? (CGFloat)[attrs[@"opacity"] doubleValue] : 1.0;
        CGFloat fillOpacity = attrs[@"fill-opacity"] ? (CGFloat)[attrs[@"fill-opacity"] doubleValue] : 1.0;
        CGFloat strokeOpacity = attrs[@"stroke-opacity"] ? (CGFloat)[attrs[@"stroke-opacity"] doubleValue] : 1.0;

        NSString *fillAttr = attrs[@"fill"];
        OCSvgRGBA fillColor = { 0, 0, 0, 0, NO };
        if (fillAttr != nil) {
            fillColor = OCSvgParseCSSColor(fillAttr, baseColor);
        } else if (!rootFillNone) {
            fillColor = baseColor;
        }

        NSString *strokeAttr = attrs[@"stroke"] ?: rootStroke;
        OCSvgRGBA strokeColor = { 0, 0, 0, 0, NO };
        if (strokeAttr != nil) {
            strokeColor = OCSvgParseCSSColor(strokeAttr, baseColor);
        }

        if (fillColor.valid) {
            CGContextAddPath(ctx, shapePath);
            CGContextSetRGBFillColor(ctx, fillColor.r, fillColor.g, fillColor.b, fillColor.a * elemOpacity * fillOpacity);
            NSString *fillRule = attrs[@"fill-rule"];
            if (fillRule && [fillRule caseInsensitiveCompare:@"evenodd"] == NSOrderedSame) {
                CGContextEOFillPath(ctx);
            } else {
                CGContextFillPath(ctx);
            }
        }

        if (strokeColor.valid) {
            CGFloat sw = attrs[@"stroke-width"] ? (CGFloat)[attrs[@"stroke-width"] doubleValue] : rootStrokeWidth;
            if (sw > 0.0) {
                CGLineCap cap = rootLineCap;
                NSString *capStr = attrs[@"stroke-linecap"];
                if ([capStr isEqualToString:@"butt"]) cap = kCGLineCapButt;
                else if ([capStr isEqualToString:@"square"]) cap = kCGLineCapSquare;

                CGLineJoin join = rootLineJoin;
                NSString *joinStr = attrs[@"stroke-linejoin"];
                if ([joinStr isEqualToString:@"miter"]) join = kCGLineJoinMiter;
                else if ([joinStr isEqualToString:@"bevel"]) join = kCGLineJoinBevel;

                CGContextAddPath(ctx, shapePath);
                CGContextSetLineWidth(ctx, sw);
                CGContextSetLineCap(ctx, cap);
                CGContextSetLineJoin(ctx, join);
                CGContextSetRGBStrokeColor(ctx, strokeColor.r, strokeColor.g, strokeColor.b, strokeColor.a * elemOpacity * strokeOpacity);
                CGContextStrokePath(ctx);
            }
        }

        CGContextRestoreGState(ctx);
        CGPathRelease(shapePath);
    }

    CGImageRef cgImg = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    if (cgImg == NULL) return nil;

    UIImage *uiImage = [UIImage imageWithCGImage:cgImg scale:resolvedScale orientation:UIImageOrientationUp];
    CGImageRelease(cgImg);
    return uiImage;
}

#if OPENCRAFT_HAS_VALDI_IMAGE_LOADER

- (NSArray<NSString *> *)supportedURLSchemes {
    return @[@"ocsvg"];
}

- (id)requestPayloadWithURL:(NSURL *)imageURL error:(NSError *__autoreleasing _Nullable *)error {
    if (imageURL == nil) {
        if (error) {
            *error = [NSError errorWithDomain:@"com.opencraft.valdi.icon"
                                         code:1
                                     userInfo:@{NSLocalizedDescriptionKey: @"Invalid ocsvg URL"}];
        }
        return nil;
    }
    return imageURL;
}

- (nullable SCValdiImage *)renderValdiImageForURL:(NSURL *)url parameters:(SCValdiAssetRequestParameters)parameters {
    NSString *cacheKey = url.absoluteString;
    if (cacheKey.length > 0) {
        SCValdiImage *cached = [_cache objectForKey:cacheKey];
        if (cached != nil) {
            return cached;
        }
    }

    NSURLComponents *components = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    NSString *svg = nil;
    NSString *color = nil;
    CGFloat pointSize = 20.0;
    for (NSURLQueryItem *item in components.queryItems) {
        if ([item.name isEqualToString:@"svg"]) {
            svg = item.value;
        } else if ([item.name isEqualToString:@"color"]) {
            color = item.value;
        } else if ([item.name isEqualToString:@"size"] && item.value.length > 0) {
            CGFloat parsed = (CGFloat)[item.value doubleValue];
            if (parsed > 0.0) pointSize = parsed;
        }
    }

    if (svg.length == 0) {
        return nil;
    }

    CGFloat scale = 3.0;
    if (parameters.preferredWidth > 0 && pointSize > 0.0) {
        CGFloat impliedScale = (CGFloat)parameters.preferredWidth / pointSize;
        if (impliedScale >= 2.0 && impliedScale <= 4.0) {
            scale = ceil(impliedScale);
        }
    }

    UIImage *uiImage = [ValdiIconImageLoader rasterizeSVG:svg
                                                pointSize:pointSize
                                              colorString:color
                                                    scale:scale];
    if (uiImage == nil) {
        return nil;
    }

    Class valdiImageClass = NSClassFromString(@"SCValdiImage");
    SCValdiImage *valdiImage = (valdiImageClass != Nil) ? [valdiImageClass imageWithUIImage:uiImage] : nil;
    if (valdiImage != nil && cacheKey.length > 0) {
        [_cache setObject:valdiImage forKey:cacheKey];
    }
    return valdiImage;
}

- (id<SCValdiCancelable>)loadImageWithRequestPayload:(id)requestPayload
                                          parameters:(SCValdiAssetRequestParameters)parameters
                                          completion:(SCValdiImageLoaderCompletion)completion {
    NSURL *url = [requestPayload isKindOfClass:[NSURL class]] ? (NSURL *)requestPayload : nil;
    if (url == nil) {
        NSError *err = [NSError errorWithDomain:@"com.opencraft.valdi.icon"
                                           code:2
                                       userInfo:@{NSLocalizedDescriptionKey: @"Missing ocsvg URL payload"}];
        completion(nil, err);
        return nil;
    }

    SCValdiImage *cached = [_cache objectForKey:url.absoluteString];
    if (cached != nil) {
        completion(cached, nil);
        return nil;
    }

    SCValdiImage *rendered = [self renderValdiImageForURL:url parameters:parameters];
    if (rendered != nil) {
        completion(rendered, nil);
    } else {
        NSError *err = [NSError errorWithDomain:@"com.opencraft.valdi.icon"
                                           code:3
                                       userInfo:@{NSLocalizedDescriptionKey: @"Failed to rasterize ocsvg"}];
        completion(nil, err);
    }
    return nil;
}

#endif

@end
