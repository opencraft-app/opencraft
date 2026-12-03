import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { systemFont, systemMediumFont } from "valdi_core/src/SystemFont";
import { TouchEventState, type DragEvent, type PinchEvent } from "valdi_tsx/src/GestureEvents";
import { resolveEnvironment } from "./Environment";
import { GlassIconPill } from "./FloatingChrome";
import { triggerHaptic } from "./haptics";

export type MediaLightboxItem = {
  readonly id: string;
  readonly src: string;
  readonly alt?: string;
  readonly caption?: string;
};

export type MediaLightboxProps = {
  readonly open: boolean;
  readonly items: readonly MediaLightboxItem[];
  readonly activeIndex: number;
  readonly touch?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly closeLabel: string;
  readonly previousLabel?: string;
  readonly nextLabel?: string;
  readonly openExternalLabel?: string;
  readonly onChangeIndex?: (index: number) => void;
  readonly onOpenExternal?: (src: string) => void;
  readonly onDismiss: () => void;
};

type MediaLightboxState = {
  entered: boolean;
  dragY: number;
  zoomScale: number;
};

/**
 * Shared full-screen media lightbox overlay with vertical drag-to-dismiss physics,
 * double-tap / pinch zoom, and multi-item navigation pills.
 */
export class MediaLightbox extends StatefulComponent<MediaLightboxProps, MediaLightboxState> {
  state: MediaLightboxState = {
    entered: false,
    dragY: 0,
    zoomScale: 1,
  };

  private basePinchScale = 1;

  onCreate(): void {
    if (this.viewModel.open) {
      this.animateIn();
    }
  }

  onViewModelUpdate(prev?: Readonly<MediaLightboxProps>): void {
    if (this.viewModel.open && !prev?.open) {
      this.basePinchScale = 1;
      this.setState({ entered: false, dragY: 0, zoomScale: 1 });
      this.animateIn();
    } else if (!this.viewModel.open && prev?.open) {
      this.setState({ entered: false, dragY: 0, zoomScale: 1 });
    } else if (this.viewModel.activeIndex !== prev?.activeIndex) {
      this.basePinchScale = 1;
      this.setState({ dragY: 0, zoomScale: 1 });
    }
  }

  private animateIn(): void {
    this.animate({ duration: 0.2, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ entered: true });
    });
  }

  private handleDrag = (event: DragEvent): void => {
    if (this.state.zoomScale > 1.05) return;
    if (event.state === TouchEventState.Started || event.state === TouchEventState.Changed) {
      this.setState({ dragY: event.deltaY });
      return;
    }
    const shouldDismiss = Math.abs(event.deltaY) >= 76 || Math.abs(event.velocityY) >= 520;
    if (shouldDismiss) {
      triggerHaptic("light");
      this.viewModel.onDismiss();
    } else {
      this.animate({ duration: 0.22, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
        this.setState({ dragY: 0 });
      });
    }
  };

  private handlePinch = (event: PinchEvent): void => {
    if (event.state === TouchEventState.Started) {
      this.basePinchScale = this.state.zoomScale;
    }
    const next = Math.max(0.85, Math.min(3.5, this.basePinchScale * event.scale));
    if (event.state === TouchEventState.Ended && next < 1) {
      this.basePinchScale = 1;
      this.animate({ duration: 0.18, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
        this.setState({ zoomScale: 1 });
      });
      return;
    }
    this.setState({ zoomScale: next });
  };

  private handleDoubleTap = (): void => {
    triggerHaptic("selection");
    const target = this.state.zoomScale > 1.1 ? 1 : 2.15;
    this.basePinchScale = target;
    this.animate({ duration: 0.2, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ zoomScale: target, dragY: 0 });
    });
  };

  onRender(): void {
    const vm = this.viewModel;
    if (!vm.open || vm.items.length === 0) return;

    const { touch } = resolveEnvironment(this);
    const pillSpacer = touch ? 42 : 34;
    const clampedIndex = Math.max(0, Math.min(vm.items.length - 1, vm.activeIndex));
    const active = vm.items[clampedIndex]!;
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const dragRatio = Math.min(1, Math.abs(this.state.dragY) / 260);
    const backdropAlpha = this.state.entered ? Math.max(0.32, 0.94 * (1 - dragRatio * 0.62)) : 0;
    const dragScale = 1 - dragRatio * 0.14;
    const combinedScale = (this.state.entered ? 1 : 0.94) * dragScale * this.state.zoomScale;
    const titleText =
      vm.items.length > 1
        ? `${clampedIndex + 1} / ${vm.items.length}${active.alt ? ` · ${active.alt}` : ""}`
        : (active.alt ?? "");

    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      zIndex={150}
      backgroundColor={`rgba(10, 10, 12, ${backdropAlpha.toFixed(3)})`}
      justifyContent="center"
      alignItems="center"
      onDrag={this.handleDrag}
      onPinch={this.handlePinch}
      onDoubleTap={this.handleDoubleTap}
      accessibilityId="oc-media-lightbox"
    >
      <view
        width="100%"
        height="100%"
        justifyContent="center"
        alignItems="center"
        paddingLeft={8}
        paddingRight={8}
        paddingTop={safeTop + (touch ? 60 : 50)}
        paddingBottom={safeBottom + (touch ? 60 : 50)}
        translationY={this.state.dragY}
        scaleX={combinedScale}
        scaleY={combinedScale}
        opacity={this.state.entered ? 1 : 0}
      >
        <image
          src={active.src}
          width="100%"
          height="100%"
          objectFit="contain"
          accessibilityLabel={active.alt ?? vm.closeLabel}
        />
      </view>

      {/* Top floating chrome */}
      <layout
        position="absolute"
        top={Math.max(12, safeTop + 8)}
        left={14}
        right={14}
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
        gap={12}
      >
        <GlassIconPill
          id="oc-lightbox-close"
          label={vm.closeLabel}
          icon="close"
          dark={true}
          touch={touch}
          onPress={vm.onDismiss}
        />

        {titleText.length > 0 && (
          <label
            value={titleText}
            font={systemMediumFont(touch ? 14 : 13)}
            color="rgba(255, 255, 255, 0.88)"
            numberOfLines={1}
            textAlign="center"
            flexGrow={1}
            flexShrink={1}
          />
        )}

        {vm.onOpenExternal && vm.openExternalLabel ? (
          <GlassIconPill
            id="oc-lightbox-external"
            label={vm.openExternalLabel}
            icon="external"
            dark={true}
            touch={touch}
            onPress={() => vm.onOpenExternal?.(active.src)}
          />
        ) : (
          <layout width={pillSpacer} height={pillSpacer} />
        )}
      </layout>

      {/* Bottom caption & gallery arrows */}
      {(active.caption || vm.items.length > 1) && (
        <layout
          position="absolute"
          bottom={Math.max(16, safeBottom + 12)}
          left={16}
          right={16}
          alignItems="center"
          gap={10}
        >
          {active.caption && (
            <label
              value={active.caption}
              font={systemFont(touch ? 13.5 : 12.5)}
              color="rgba(255, 255, 255, 0.82)"
              textAlign="center"
              numberOfLines={3}
            />
          )}
          {vm.items.length > 1 && vm.onChangeIndex && (
            <layout flexDirection="row" alignItems="center" gap={14}>
              <GlassIconPill
                id="oc-lightbox-prev"
                label={vm.previousLabel ?? `${clampedIndex}`}
                icon="chevronLeft"
                dark={true}
                touch={touch}
                disabled={clampedIndex <= 0}
                onPress={() => vm.onChangeIndex?.(clampedIndex - 1)}
              />
              <GlassIconPill
                id="oc-lightbox-next"
                label={vm.nextLabel ?? `${clampedIndex + 2}`}
                icon="chevronRight"
                dark={true}
                touch={touch}
                disabled={clampedIndex >= vm.items.length - 1}
                onPress={() => vm.onChangeIndex?.(clampedIndex + 1)}
              />
            </layout>
          )}
        </layout>
      )}
    </view>;
  }
}
