// Author: Grok
import * as React from "react";
import { Eye } from "lucide-react";
import { matchWatchlist } from "@shared/workflow/watchlist";
import { Badge } from "../ui";
import { useOptionalWorkflow } from "./WorkflowProvider";

/**
 * Terms from the shared watchlist found in a piece of text. A flag asks a human
 * to look; it never removes, hides or reports anything by itself.
 */
export function useWatchlistHits(text: string) {
  const workflow = useOptionalWorkflow();
  const terms = workflow?.watchlist;
  return React.useMemo(
    () => (terms && text ? matchWatchlist(text, terms) : []),
    [terms, text]
  );
}

export function WatchlistFlags({ text }: { text: string }) {
  const hits = useWatchlistHits(text);
  if (hits.length === 0) return null;
  return (
    <p className="wf-flags" role="note">
      <Eye aria-hidden="true" size={14} />
      <span>
        Watchlist:{" "}
        {hits.map(hit => (
          <Badge key={hit.id} tone="amber">
            {hit.term}
          </Badge>
        ))}
      </span>
      <span className="table-note">
        A flag to look closer. Nothing is removed automatically.
      </span>
    </p>
  );
}
