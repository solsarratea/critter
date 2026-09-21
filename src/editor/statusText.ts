export type ReviewState =
  | { readonly kind: "no-review" }
  | {
      readonly kind: "review";
      readonly round: number;
      readonly open: number;
      readonly resolved: number;
      readonly story?: string;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

export function statusText(state: ReviewState): string {
  switch (state.kind) {
    case "no-review":
      return "$(comment-discussion) Crit · no review";
    case "review":
      return `$(comment-discussion) Crit · round ${state.round} · ${state.open} open${state.story === undefined ? "" : ` · ${state.story}`}`;
    case "unavailable":
      return "$(comment-discussion) Crit · unavailable";
  }
}

export function statusTooltip(state: ReviewState, folderName: string): string {
  switch (state.kind) {
    case "no-review":
      return `Crit: no review for the current branch of ${folderName} yet. Add a comment to start one.`;
    case "review":
      return `Crit review of ${folderName}: round ${state.round}, ${state.open} open, ${state.resolved} resolved. Click for actions.`;
    case "unavailable":
      return `Crit: ${state.reason}`;
  }
}
