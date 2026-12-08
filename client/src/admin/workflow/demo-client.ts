import type { AdminRole, AdminSnapshot } from "@shared/admin";
import {
  NOTE_LIMITS,
  validateNoteInput,
  validateNoteSubject,
  type OperatorNote,
} from "@shared/workflow/notes";
import {
  REASON_LIMITS,
  validateReasonTemplate,
  type ReasonTemplate,
} from "@shared/workflow/reasons";
import {
  WATCHLIST_LIMITS,
  validateWatchlistTerm,
  type WatchlistTerm,
} from "@shared/workflow/watchlist";
import {
  ANNOUNCEMENT_LIMITS,
  validateAnnouncement,
  type Announcement,
} from "@shared/workflow/announcements";
import {
  DEFAULT_PREFERENCES,
  readPreferences,
  validatePreferencePatch,
  type OperatorPreferences,
} from "@shared/workflow/preferences";
import {
  validateAppealReview,
  type AppealReview,
  type SourceAppealRead,
} from "@shared/workflow/appeals";
import { NUMERIC_ID } from "@shared/workflow/text";
import {
  computeStrikes,
  type StrikeEvent,
  type StrikeSummary,
} from "@shared/workflow/strikes";
import { ATTENTION_HOURS, buildSafetyDigest } from "@shared/workflow/digest";
import { REVIEW_HANDOFF_MAX_OPEN_CLAIMS } from "@shared/enhancements/review-handoffs";
import { createSavedViewId } from "../saved-views";
import type { WorkflowClient, WorkloadReport } from "./client";

export class WorkflowError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "WorkflowError";
    this.status = status;
  }
}

export interface DemoActor {
  operatorId: string;
  name: string;
  role: AdminRole;
}

export interface DemoEnvironment {
  actor: () => DemoActor;
  snapshot: () => AdminSnapshot;
  now?: () => number;
}

export const DEMO_PREFERENCES_KEY = "circles-admin:demo-preferences:v1";

const ALL: readonly AdminRole[] = ["owner", "admin", "moderator", "analyst"];
const ACTORS: readonly AdminRole[] = ["owner", "admin", "moderator"];
const MANAGERS: readonly AdminRole[] = ["owner", "admin"];
const OWNER: readonly AdminRole[] = ["owner"];
const DAY_MS = 86_400_000;

function require(role: AdminRole, allowed: readonly AdminRole[]) {
  if (!allowed.includes(role))
    throw new WorkflowError("Your role cannot do that", 403);
}

function fail(message: string, status = 400): never {
  throw new WorkflowError(message, status);
}

function readStoredPreferences(storage: Storage | null): OperatorPreferences {
  try {
    const raw = storage?.getItem(DEMO_PREFERENCES_KEY);
    return raw ? readPreferences(JSON.parse(raw)) : { ...DEFAULT_PREFERENCES };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The browser-only implementation. It runs the same shared validators, role
 * rules and caps as the server, so a demo operator sees exactly what a live
 * operator would be allowed to do. Nothing here leaves the browser.
 */
export function createDemoWorkflowClient(
  env: DemoEnvironment,
  storage: Storage | null = browserStorage()
): WorkflowClient {
  const now = env.now ?? (() => Date.now());
  const notes: OperatorNote[] = [];
  const reasons: ReasonTemplate[] = [
    {
      id: "demo-reason-spam",
      kind: "removal",
      title: "Spam or promotion",
      body: "This post promotes a product or link in a way that is not allowed here.",
      active: true,
    },
    {
      id: "demo-reason-harassment",
      kind: "removal",
      title: "Harassment",
      body: "This post targets a person with abusive or demeaning language.",
      active: true,
    },
    {
      id: "demo-reason-dismiss",
      kind: "dismissal",
      title: "No violation found",
      body: "We reviewed this report and found no breach of the community guidelines.",
      active: true,
    },
    {
      id: "demo-reason-restore",
      kind: "restoration",
      title: "Removed in error",
      body: "On review, this post follows the guidelines and has been restored.",
      active: true,
    },
  ];
  const terms: WatchlistTerm[] = [
    { id: "demo-term-1", term: "free money", wholeWord: true, active: true },
    { id: "demo-term-2", term: "buy followers", wholeWord: true, active: true },
  ];
  const announcements: Announcement[] = [];
  const reviews: AppealReview[] = [];
  let reviewsSeeded = false;

  const actor = () => env.actor();

  function seedReviews() {
    if (reviewsSeeded) return;
    reviewsSeeded = true;
    const snapshot = env.snapshot();
    const post = snapshot.posts.find(item => item.appealPending);
    const teammate = snapshot.team.find(
      member => member.role !== "analyst" && member.status === "active"
    );
    if (!post || !teammate) return;
    reviews.push({
      id: createSavedViewId(),
      postId: post.id,
      reviewerOperatorId: `demo-${teammate.id}`,
      reviewerName: teammate.name,
      stance: "restore",
      note: "The context shows this was a joke between friends.",
      createdAt: new Date(now() - DAY_MS).toISOString(),
    });
  }

  return {
    mode: "demo",

    async listNotes(kind, id) {
      require(actor().role, ALL);
      const subject = validateNoteSubject(kind, id);
      if (!subject.ok) fail(subject.error);
      return notes
        .filter(
          note =>
            note.subjectKind === subject.value.subjectKind &&
            note.subjectId === subject.value.subjectId
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, NOTE_LIMITS.pageSize);
    },

    async addNote(input) {
      require(actor().role, ACTORS);
      const parsed = validateNoteInput(input);
      if (!parsed.ok) fail(parsed.error);
      const { subjectKind, subjectId, body } = parsed.value;
      if (
        notes.filter(
          n => n.subjectKind === subjectKind && n.subjectId === subjectId
        ).length >= NOTE_LIMITS.maxPerSubject
      )
        fail("This record already holds the maximum number of notes", 409);
      const note: OperatorNote = {
        id: createSavedViewId(),
        subjectKind,
        subjectId,
        body,
        authorName: actor().name,
        createdAt: new Date(now()).toISOString(),
      };
      notes.push(note);
      return note;
    },

    async listReasons() {
      require(actor().role, ALL);
      return reasons.map(reason => ({ ...reason }));
    },

    async saveReason(input) {
      require(actor().role, MANAGERS);
      const parsed = validateReasonTemplate(input);
      if (!parsed.ok) fail(parsed.error);
      const value = parsed.value;
      if (
        value.active &&
        reasons.filter(
          r => r.kind === value.kind && r.active && r.id !== value.id
        ).length >= REASON_LIMITS.maxActivePerKind
      )
        fail(
          `At most ${REASON_LIMITS.maxActivePerKind} ${value.kind} reasons can be active; deactivate one first`,
          409
        );
      if (
        reasons.some(
          r =>
            r.kind === value.kind &&
            r.title === value.title &&
            r.id !== value.id
        )
      )
        fail("A reason with that title already exists for this decision", 409);
      if (value.id) {
        const existing = reasons.find(r => r.id === value.id);
        if (!existing) fail("No such reason template", 404);
        Object.assign(existing, {
          kind: value.kind,
          title: value.title,
          body: value.body,
          active: value.active,
        });
        return { ...existing };
      }
      const created: ReasonTemplate = {
        id: createSavedViewId(),
        kind: value.kind,
        title: value.title,
        body: value.body,
        active: value.active,
      };
      reasons.push(created);
      return { ...created };
    },

    async listWatchlist() {
      require(actor().role, ALL);
      return terms.map(term => ({ ...term }));
    },

    async saveTerm(input) {
      require(actor().role, MANAGERS);
      const parsed = validateWatchlistTerm(input);
      if (!parsed.ok) fail(parsed.error);
      const value = parsed.value;
      if (terms.some(t => t.term === value.term && t.id !== value.id))
        fail("That term is already on the watchlist", 409);
      if (value.id) {
        const existing = terms.find(t => t.id === value.id);
        if (!existing) fail("No such watchlist term", 404);
        Object.assign(existing, {
          term: value.term,
          wholeWord: value.wholeWord,
          active: value.active,
        });
        return { ...existing };
      }
      if (terms.length >= WATCHLIST_LIMITS.maxTerms)
        fail(
          `The watchlist is limited to ${WATCHLIST_LIMITS.maxTerms} terms`,
          409
        );
      const created: WatchlistTerm = {
        id: createSavedViewId(),
        term: value.term,
        wholeWord: value.wholeWord,
        active: value.active,
      };
      terms.push(created);
      return { ...created };
    },

    async removeTerm(id) {
      require(actor().role, MANAGERS);
      const index = terms.findIndex(term => term.id === id);
      if (index === -1) fail("No such watchlist term", 404);
      terms.splice(index, 1);
    },

    async listAnnouncements() {
      require(actor().role, ALL);
      return announcements
        .map(a => ({ ...a }))
        .sort((a, b) => b.startsAt.localeCompare(a.startsAt));
    },

    async createAnnouncement(input) {
      require(actor().role, OWNER);
      const parsed = validateAnnouncement(input);
      if (!parsed.ok) fail(parsed.error);
      if (Date.parse(parsed.value.endsAt) <= now())
        fail("The end must be in the future");
      const live = announcements.filter(
        a => !a.withdrawnAt && Date.parse(a.endsAt) > now()
      ).length;
      if (live >= ANNOUNCEMENT_LIMITS.maxActive)
        fail(
          `At most ${ANNOUNCEMENT_LIMITS.maxActive} announcements can be active or scheduled; withdraw one first`,
          409
        );
      const created: Announcement = {
        id: createSavedViewId(),
        ...parsed.value,
        withdrawnAt: null,
        authorName: actor().name,
      };
      announcements.push(created);
      return { ...created };
    },

    async withdrawAnnouncement(id) {
      require(actor().role, OWNER);
      const found = announcements.find(a => a.id === id && !a.withdrawnAt);
      if (!found) fail("No active announcement matches that id", 404);
      found.withdrawnAt = new Date(now()).toISOString();
    },

    async loadPreferences() {
      require(actor().role, ALL);
      return readStoredPreferences(storage);
    },

    async updatePreferences(patch) {
      require(actor().role, ALL);
      const parsed = validatePreferencePatch(patch);
      if (!parsed.ok) fail(parsed.error);
      const next = { ...readStoredPreferences(storage), ...parsed.value };
      try {
        storage?.setItem(DEMO_PREFERENCES_KEY, JSON.stringify(next));
      } catch {
        /* a full or blocked store only means the choice is not remembered */
      }
      return next;
    },

    async listAppealReviews(postIds) {
      require(actor().role, ACTORS);
      seedReviews();
      return reviews.filter(review => postIds.includes(review.postId));
    },

    async readAppealStatus(postId): Promise<SourceAppealRead> {
      require(actor().role, ACTORS);
      if (!NUMERIC_ID.test(postId)) fail("Post id is invalid");
      const post = env.snapshot().posts.find(item => item.id === postId);
      return {
        available: true,
        status: post?.appealPending ? "pending" : "none",
      };
    },

    async submitAppealReview(input) {
      require(actor().role, ACTORS);
      seedReviews();
      const parsed = validateAppealReview(input);
      if (!parsed.ok) fail(parsed.error);
      const me = actor();
      if (
        reviews.some(
          r =>
            r.postId === parsed.value.postId &&
            r.reviewerOperatorId === me.operatorId
        )
      )
        fail("You have already reviewed this appeal", 409);
      reviews.push({
        id: createSavedViewId(),
        postId: parsed.value.postId,
        reviewerOperatorId: me.operatorId,
        reviewerName: me.name,
        stance: parsed.value.stance,
        note: parsed.value.note,
        createdAt: new Date(now()).toISOString(),
      });
      return reviews.filter(r => r.postId === parsed.value.postId);
    },

    async loadStrikes(userId): Promise<StrikeSummary> {
      require(actor().role, ACTORS);
      const events: StrikeEvent[] = env
        .snapshot()
        .reports.filter(report => report.subjectUserId === userId)
        .map(report => ({
          kind:
            report.status === "resolved"
              ? ("report_actioned" as const)
              : report.status === "dismissed"
                ? ("report_dismissed" as const)
                : ("report_open" as const),
          at: report.createdAt,
        }));
      return computeStrikes(events, now());
    },

    async loadWorkload(): Promise<WorkloadReport> {
      require(actor().role, MANAGERS);
      const snapshot = env.snapshot();
      return {
        capacity: REVIEW_HANDOFF_MAX_OPEN_CLAIMS,
        reviewers: snapshot.team
          .filter(m => m.status === "active" && m.role !== "analyst")
          .map(member => {
            const held = snapshot.reports.filter(
              report =>
                report.status === "reviewing" && report.reviewer === member.name
            );
            const oldest = held
              .map(report => Date.parse(report.createdAt))
              .filter(Number.isFinite)
              .sort((a, b) => a - b)[0];
            return {
              operatorId: member.id,
              name: member.name,
              role: member.role,
              claimedCases: held.length,
              oldestClaimAt:
                oldest === undefined ? null : new Date(oldest).toISOString(),
            };
          })
          .sort(
            (a, b) =>
              b.claimedCases - a.claimedCases || a.name.localeCompare(b.name)
          ),
      };
    },

    async sendDigest() {
      require(actor().role, MANAGERS);
      const snapshot = env.snapshot();
      const open = snapshot.reports.filter(r => r.status === "open");
      const cutoff = now() - ATTENTION_HOURS * 3_600_000;
      const held = snapshot.reports.filter(r => r.status === "reviewing");
      const preview = buildSafetyDigest({
        generatedAt: new Date(now()).toISOString(),
        openReports: open.length,
        openReportsNeedingAttention: open.filter(
          r => Date.parse(r.createdAt) <= cutoff
        ).length,
        attentionDays: Math.round(ATTENTION_HOURS / 24),
        claimedCases: held.length,
        assigneesWithCases: new Set(held.map(r => r.reviewer)).size,
      });
      return { sent: false, preview };
    },
  };
}
