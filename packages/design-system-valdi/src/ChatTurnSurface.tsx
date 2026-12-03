import { StatefulComponent } from "valdi_core/src/Component";
import {
  ChatActivitySurface,
  ChatResourceSurface,
  ChatThinkingSurface,
  type ChatActivitySurfaceProps,
  type ChatResourceSurfaceProps,
  type ChatThinkingSurfaceProps,
} from "./ChatActivitySurface";
import {
  ChatTurnActionsSurface,
  type ChatTurnActionsSurfaceProps,
} from "./ChatChromeSurface";
import {
  ChatInteractionSurface,
  type ChatInteractionSurfaceProps,
} from "./ChatInteractionSurface";
import {
  ChatMessageSurface,
  type ChatMessageSurfaceProps,
} from "./ChatMessageSurface";
import { registerHapticHandler } from "./haptics";

function isWebRuntime(): boolean {
  return typeof (globalThis as { document?: unknown }).document !== "undefined";
}

export type ChatTurnSegment =
  | {
      readonly kind: "activity";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatActivitySurfaceProps;
    }
  | {
      readonly kind: "message";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatMessageSurfaceProps;
    }
  | {
      readonly kind: "resource";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatResourceSurfaceProps;
    }
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatThinkingSurfaceProps;
    }
  | {
      readonly kind: "interaction";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatInteractionSurfaceProps;
    }
  | {
      readonly kind: "turn-actions";
      readonly key: string;
      readonly anchorId?: string;
      readonly props: ChatTurnActionsSurfaceProps;
    }
  | {
      readonly kind: "web-slot";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly slotName: string;
    };

export interface ChatTurnSurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly gap?: number;
  readonly segments: readonly ChatTurnSegment[];
  readonly onHaptic?: (style: string) => void;
}

type State = Record<string, never>;

/**
 * Unified Turn-scoped Valdi Timeline Surface.
 * Mounts all chronological segments of an Assistant Frame inside a single
 * Valdi component tree (1 ShadowRoot on Web, 1 root container on Native),
 * enabling contiguous cross-segment text selection, O(1) deep search anchors,
 * and named Web fallback slots without per-block ShadowRoot fragmentation.
 */
export class ChatTurnSurface extends StatefulComponent<ChatTurnSurfaceProps, State> {
  state: State = {};

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
  }

  private renderSegmentBody(seg: ChatTurnSegment): void {
    switch (seg.kind) {
      case "activity": {
        <ChatActivitySurface {...seg.props} />;
        break;
      }
      case "message": {
        <ChatMessageSurface {...seg.props} />;
        break;
      }
      case "resource": {
        <ChatResourceSurface {...seg.props} />;
        break;
      }
      case "thinking": {
        <ChatThinkingSurface {...seg.props} />;
        break;
      }
      case "interaction": {
        <ChatInteractionSurface {...seg.props} />;
        break;
      }
      case "turn-actions": {
        <ChatTurnActionsSurface {...seg.props} />;
        break;
      }
      case "web-slot": {
        if (isWebRuntime()) {
          <custom-view webClass="OpenCraftNamedSlot" name={seg.slotName} width="100%" />;
        }
        break;
      }
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const gap = vm.gap ?? 12;
    const onWeb = isWebRuntime();

    <view
      class="oc-chat-turn oc-chat-doc"
      accessibilityId={`oc-turn-${vm.id}`}
      width="100%"
      gap={gap}
    >
      {vm.segments.forEach((seg) => {
        const searchIds =
          onWeb && seg.kind !== "turn-actions" && seg.searchItemIds && seg.searchItemIds.length > 0
            ? seg.searchItemIds
            : null;
        <view
          key={seg.key}
          class="oc-turn-segment oc-chat-block"
          accessibilityId={seg.anchorId ?? `oc-turn-seg-${seg.key}`}
          width="100%"
        >
          {searchIds !== null &&
            searchIds.forEach((itemId) => {
              <view
                key={`s-${itemId}`}
                accessibilityId={`oc-search-item-${itemId}`}
                width={0}
                height={0}
              />;
            })}
          {this.renderSegmentBody(seg)}
        </view>;
      })}
    </view>;
  }
}
