// Author: Grok
import * as React from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function useCompactNavigation() {
  const query = "(max-width: 760px)";
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  const [compact, setCompact] = React.useState(read);

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia(query);
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  return compact;
}

function focusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    element =>
      !element.hasAttribute("disabled") &&
      element.getAttribute("aria-hidden") !== "true"
  );
}

export interface AccessibleNavigationProps {
  children: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  /** A test seam; production uses the same compact breakpoint as the stylesheet. */
  compact?: boolean;
  /**
   * When false, closing the drawer does not move focus back to the menu
   * button. Use that when another dialog is taking focus in the same update.
   */
  restoreFocus?: boolean;
}

/**
 * Keeps the wide sidebar in document flow while making the compact sidebar a
 * real modal boundary. The sidebar itself retains its existing classes so the
 * visual responsive rules stay in the shared stylesheet.
 */
export function AccessibleNavigation({
  children,
  open,
  onOpenChange,
  triggerRef,
  compact: compactOverride,
  restoreFocus = true,
}: AccessibleNavigationProps) {
  const detectedCompact = useCompactNavigation();
  const compact = compactOverride ?? detectedCompact;
  const navigationRef = React.useRef<HTMLElement>(null);
  const hadOpenModal = React.useRef(false);
  const isModal = compact && open;
  const isClosedCompact = compact && !open;

  React.useEffect(() => {
    if (!compact) {
      hadOpenModal.current = false;
      return;
    }
    if (open) {
      hadOpenModal.current = true;
      focusableElements(navigationRef.current ?? document.body)[0]?.focus();
      return;
    }
    if (hadOpenModal.current) {
      hadOpenModal.current = false;
      if (restoreFocus) triggerRef.current?.focus();
    }
  }, [compact, open, restoreFocus, triggerRef]);

  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);

  const trapFocus = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
        return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;

      const container = navigationRef.current;
      if (!container) return;
      const elements = focusableElements(container);
      if (!elements.length) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [close]
  );

  return (
    <>
      {isModal && (
        <button
          type="button"
          className="mobile-scrim"
          aria-label="Close navigation"
          onClick={close}
        />
      )}
      <aside
        ref={navigationRef}
        id="main-navigation"
        className={`sidebar ${open ? "is-open" : ""}`}
        aria-label="Main navigation"
        aria-hidden={isClosedCompact || undefined}
        aria-modal={isModal || undefined}
        inert={isClosedCompact || undefined}
        role={isModal ? "dialog" : undefined}
        tabIndex={isModal ? -1 : undefined}
        onKeyDown={isModal ? trapFocus : undefined}
        onClick={event => {
          if (
            isModal &&
            (event.target as HTMLElement).closest("a[href], button")
          ) {
            close();
          }
        }}
      >
        {children}
      </aside>
    </>
  );
}
