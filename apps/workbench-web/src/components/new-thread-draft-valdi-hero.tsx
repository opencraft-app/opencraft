import {
  NewThreadDraftSurface,
  ValdiSurface,
  triggerBrowserHaptic,
} from "@opencraft/design-system-web/valdi-pages";

export interface NewThreadDraftValdiHeroProps {
  readonly heading: string;
}

export function NewThreadDraftValdiHero({ heading }: NewThreadDraftValdiHeroProps) {
  return (
    <ValdiSurface
      className="new-thread-draft-hero__valdi"
      component={NewThreadDraftSurface}
      viewModel={{
        heading,
        onHaptic: triggerBrowserHaptic,
      }}
    />
  );
}
