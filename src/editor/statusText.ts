export type ReviewState =
  | { readonly kind: "no-review" }
  | {
      readonly kind: "review";
      readonly round: number;
      readonly open: number;
      readonly resolved: number;
      readonly story?: string;
    }
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "restricted" };

export function statusText(state: ReviewState): string {
  switch (state.kind) {
    case "no-review":
      return "$(comment-discussion) Critter · no review";
    case "review":
      return `$(comment-discussion) Critter · round ${state.round} · ${state.open} open${state.story === undefined ? "" : ` · ${state.story}`}`;
    case "unavailable":
      return "$(comment-discussion) Critter · unavailable";
    case "restricted":
      return "$(comment-discussion) Critter · Restricted Mode";
  }
}

export function statusTooltip(state: ReviewState, folderName: string): string {
  switch (state.kind) {
    case "no-review":
      return `Critter: no review for the current branch of ${folderName} yet. Add a comment to start one.`;
    case "review":
      return `Critter review of ${folderName}: round ${state.round}, ${state.open} open, ${state.resolved} resolved. Click for actions.`;
    case "unavailable":
      return `Critter: ${state.reason}`;
    case "restricted":
      return `Critter: ${folderName} is open in Restricted Mode. Trust the folder to let Critter run crit and git in it.`;
  }
}
