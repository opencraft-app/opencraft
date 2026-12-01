import { Component } from "valdi_core/src/Component";
import { VALDI_ICON_DATA_URIS, type IconName } from "./icons.generated";

export type { IconName } from "./icons.generated";

type Props = {
  name: IconName;
  size?: number;
  color: string;
};

/**
 * Single-source OpenCraft SVG icon rendered natively via Skia SkSVGDOM
 * (`Valdi::SVGRenderer::rasterizeSVG` + `UIImageRenderingModeAlwaysTemplate`)
 * on iOS/Android and `<img>` tinting on Web.
 */
export class Icon extends Component<Props> {
  onRender(): void {
    const { name, size = 20, color } = this.viewModel;
    const src = VALDI_ICON_DATA_URIS[name] ?? VALDI_ICON_DATA_URIS.info;
    <image
      src={src}
      width={size}
      height={size}
      objectFit="contain"
      tint={color}
      accessibilityNavigation="ignored"
    />;
  }
}
