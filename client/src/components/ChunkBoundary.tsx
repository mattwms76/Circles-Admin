// Author: Grok
import { Component, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";

interface Props {
  /** What failed to load, in the operator's words, e.g. "Secure sign-in". */
  label: string;
  children: ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * Contains a failed lazy chunk to the panel that needed it, so one missing
 * file shows an inline retry instead of replacing the whole console with the
 * global error page.
 */
export class ChunkBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="chunk-error" role="alert">
        <p>{this.props.label} could not load. Reload the page to try again.</p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => window.location.reload()}
        >
          <RotateCcw aria-hidden="true" size={16} />
          Reload page
        </button>
      </div>
    );
  }
}
