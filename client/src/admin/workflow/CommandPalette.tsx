// Author: Grok
import * as React from "react";
import { Search } from "lucide-react";
import type { AdminRole, PageKey } from "@shared/admin";
import {
  PAGE_COMMAND_PREFIX,
  filterCommands,
  paletteCommands,
  parseJump,
  type PaletteCommand,
} from "@shared/workflow/commands";
import { PAGE_TITLES } from "@shared/admin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type PaletteAction =
  "open-reports" | "toggle-theme" | "sign-out" | "preferences";

interface Entry {
  id: string;
  label: string;
  group: string;
  run: () => void;
}

const NO_EXCLUDED: readonly PaletteAction[] = [];

export { THEME_TOGGLE_EVENT_NAME as THEME_TOGGLE_EVENT } from "../ThemeToggle";

/**
 * Keyboard-first navigation. It only offers destinations and actions the role
 * could already reach from the menus, and "circle 42" style jumps accept a plain
 * numeric id only. Choosing an entry navigates; nothing here changes data.
 */
export function CommandPalette({
  role,
  open,
  onOpenChange,
  onGo,
  onAction,
  excludeActions = NO_EXCLUDED,
}: {
  role: AdminRole;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGo: (page: PageKey, search?: string) => void;
  onAction: (action: PaletteAction) => void;
  /** Actions that make no sense here, such as signing out of the demo. */
  excludeActions?: readonly PaletteAction[];
}) {
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const listId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);

  const entries = React.useMemo<Entry[]>(() => {
    const available = paletteCommands(role).filter(
      command =>
        !excludeActions.some(action => command.id === `action:${action}`)
    );
    const commands = filterCommands(query, available);
    const jump = parseJump(query);
    const jumpAllowed =
      jump &&
      paletteCommands(role).some(
        c => c.id === `${PAGE_COMMAND_PREFIX}${jump.page}`
      );
    const result: Entry[] = [];
    if (jump && jumpAllowed)
      result.push({
        id: `jump:${jump.page}:${jump.search}`,
        label: `Find ${PAGE_TITLES[jump.page]} record ${jump.search}`,
        group: "Jump",
        run: () => onGo(jump.page, jump.search),
      });
    for (const command of commands as PaletteCommand[]) {
      result.push({
        id: command.id,
        label: command.label,
        group: command.group,
        run: () => {
          if (command.id.startsWith(PAGE_COMMAND_PREFIX))
            onGo(command.id.slice(PAGE_COMMAND_PREFIX.length) as PageKey);
          else onAction(command.id.slice("action:".length) as PaletteAction);
        },
      });
    }
    return result;
  }, [query, role, onGo, onAction, excludeActions]);

  const clamped = Math.min(active, Math.max(0, entries.length - 1));

  function choose(entry: Entry | undefined) {
    if (!entry) return;
    onOpenChange(false);
    entry.run();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(Math.min(entries.length - 1, clamped + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.max(0, clamped - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(entries[clamped]);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="wf-palette" aria-label="Command palette">
        <DialogHeader>
          <DialogTitle>Command palette</DialogTitle>
          <DialogDescription>
            Type to go to a page or run an action. Try “circle 42” to find a
            record by id.
          </DialogDescription>
        </DialogHeader>
        <div className="wf-palette-input">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            className="input"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={
              entries[clamped] ? `${listId}-${clamped}` : undefined
            }
            aria-label="Search commands"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            autoFocus
          />
        </div>
        <ul
          id={listId}
          role="listbox"
          className="wf-palette-list"
          aria-label="Commands"
        >
          {entries.map((entry, index) => (
            <li
              key={entry.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === clamped}
              data-active={index === clamped}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(entry)}
            >
              <span>{entry.label}</span>
              <span className="table-note">{entry.group}</span>
            </li>
          ))}
        </ul>
        {entries.length === 0 ? (
          <p className="table-note" role="status">
            Nothing matches “{query}”.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
