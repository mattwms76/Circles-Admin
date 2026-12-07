// Author: Grok
import type { AdminRole, PageKey } from "../admin";
import { PAGE_TITLES } from "../admin";

export interface PaletteCommand {
  id: string;
  label: string;
  /** Extra words the query can match, e.g. synonyms. */
  keywords: string;
  group: "Go to" | "Action";
  /** Roles that may see the command; the server still decides what they can do. */
  roles: readonly AdminRole[];
}

const EVERYONE: readonly AdminRole[] = [
  "owner",
  "admin",
  "moderator",
  "analyst",
];
const ACTORS: readonly AdminRole[] = ["owner", "admin", "moderator"];
const MANAGERS: readonly AdminRole[] = ["owner", "admin"];

const PAGE_ROLES: Record<PageKey, readonly AdminRole[]> = {
  overview: EVERYONE,
  users: EVERYONE,
  circles: EVERYONE,
  content: EVERYONE,
  reports: ACTORS,
  live: EVERYONE,
  analytics: EVERYONE,
  team: MANAGERS,
  audit: MANAGERS,
  settings: MANAGERS,
  data: EVERYONE,
};

export const PAGE_COMMAND_PREFIX = "page:";

export function paletteCommands(role: AdminRole): PaletteCommand[] {
  const pages = (Object.keys(PAGE_TITLES) as PageKey[]).map(page => ({
    id: `${PAGE_COMMAND_PREFIX}${page}`,
    label: `Go to ${PAGE_TITLES[page]}`,
    keywords: page,
    group: "Go to" as const,
    roles: PAGE_ROLES[page],
  }));
  const actions: PaletteCommand[] = [
    {
      id: "action:open-reports",
      label: "Open the Reports queue",
      keywords: "triage waiting report queue",
      group: "Action",
      roles: ACTORS,
    },
    {
      id: "action:toggle-theme",
      label: "Switch light or dark theme",
      keywords: "dark light appearance colour",
      group: "Action",
      roles: EVERYONE,
    },
    {
      id: "action:preferences",
      label: "Open my preferences",
      keywords: "settings density landing default queue onboarding",
      group: "Action",
      roles: EVERYONE,
    },
    {
      id: "action:sign-out",
      label: "Sign out",
      keywords: "log out leave",
      group: "Action",
      roles: EVERYONE,
    },
  ];
  return [...pages, ...actions].filter(command => command.roles.includes(role));
}

/** 0 means no match. Higher is better. */
export function scoreCommand(query: string, command: PaletteCommand): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 1;
  const label = command.label.toLowerCase();
  const haystack = `${label} ${command.keywords.toLowerCase()}`;
  if (label === needle) return 100;
  if (label.startsWith(needle)) return 90;
  if (label.split(/\s+/).some(word => word.startsWith(needle))) return 70;
  if (haystack.includes(needle)) return 50;
  const words = needle.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every(word => haystack.includes(word)))
    return 40;
  let at = 0;
  for (const char of needle.replace(/\s+/g, "")) {
    at = haystack.indexOf(char, at);
    if (at === -1) return 0;
    at += 1;
  }
  return 10;
}

export function filterCommands(
  query: string,
  commands: readonly PaletteCommand[]
): PaletteCommand[] {
  return commands
    .map((command, index) => ({
      command,
      index,
      score: scoreCommand(query, command),
    }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(item => item.command);
}

export interface JumpTarget {
  page: PageKey;
  search: string;
}

const JUMP_PAGES: Record<string, PageKey> = {
  user: "users",
  users: "users",
  circle: "circles",
  circles: "circles",
  post: "content",
  posts: "content",
  report: "reports",
  reports: "reports",
  stream: "live",
  live: "live",
};

/**
 * "circle 42", "go to user 7", "post #19": jump to that page with the id as the
 * search. Only a plain numeric id is accepted, so free text is never navigated.
 */
export function parseJump(query: string): JumpTarget | null {
  const match =
    /^(?:go to |open |jump to )?([a-z]+)\s*#?\s*([1-9][0-9]{0,9})$/i.exec(
      query.trim()
    );
  if (!match) return null;
  const page = JUMP_PAGES[match[1]!.toLowerCase()];
  return page ? { page, search: match[2]! } : null;
}

export function canSeePage(role: AdminRole, page: PageKey): boolean {
  return PAGE_ROLES[page].includes(role);
}
