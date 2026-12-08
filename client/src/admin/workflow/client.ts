import type { OperatorNote, NoteInput } from "@shared/workflow/notes";
import type {
  ReasonTemplate,
  ReasonTemplateInput,
} from "@shared/workflow/reasons";
import type {
  WatchlistTerm,
  WatchlistTermInput,
} from "@shared/workflow/watchlist";
import type {
  Announcement,
  AnnouncementInput,
} from "@shared/workflow/announcements";
import type { OperatorPreferences } from "@shared/workflow/preferences";
import type {
  AppealReview,
  AppealReviewInput,
  SourceAppealRead,
} from "@shared/workflow/appeals";
import type { StrikeSummary } from "@shared/workflow/strikes";
import { adminDataFetch } from "../useData";

export interface ReviewerWorkload {
  operatorId: string;
  name: string;
  role: string;
  claimedCases: number;
  oldestClaimAt: string | null;
}

export interface WorkloadReport {
  capacity: number;
  reviewers: ReviewerWorkload[];
}

export interface DigestResult {
  sent: boolean;
  preview: string;
}

/**
 * Everything the workflow screens need from a backend. There are two
 * implementations with identical semantics: the live one calls the server, which
 * authorises every request again; the demo one keeps state in the browser and
 * applies the same validation and role rules so the demo shows what is real.
 */
export interface WorkflowClient {
  readonly mode: "live" | "demo";
  listNotes(kind: string, id: string): Promise<OperatorNote[]>;
  addNote(input: NoteInput): Promise<OperatorNote>;
  listReasons(): Promise<ReasonTemplate[]>;
  saveReason(input: ReasonTemplateInput): Promise<ReasonTemplate>;
  listWatchlist(): Promise<WatchlistTerm[]>;
  saveTerm(input: WatchlistTermInput): Promise<WatchlistTerm>;
  removeTerm(id: string): Promise<void>;
  listAnnouncements(): Promise<Announcement[]>;
  createAnnouncement(input: AnnouncementInput): Promise<Announcement>;
  withdrawAnnouncement(id: string): Promise<void>;
  loadPreferences(): Promise<OperatorPreferences>;
  updatePreferences(
    patch: Partial<OperatorPreferences>
  ): Promise<OperatorPreferences>;
  listAppealReviews(postIds: string[]): Promise<AppealReview[]>;
  readAppealStatus(postId: string): Promise<SourceAppealRead>;
  submitAppealReview(input: AppealReviewInput): Promise<AppealReview[]>;
  loadStrikes(userId: string): Promise<StrikeSummary>;
  loadWorkload(): Promise<WorkloadReport>;
  sendDigest(): Promise<DigestResult>;
}

const BASE = "/api/admin/workflow";

function post<T>(path: string, body: unknown): Promise<T> {
  return adminDataFetch<T>(`${BASE}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-circles-admin": "1" },
    body: JSON.stringify(body),
  });
}

function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  const query = params ? `?${new URLSearchParams(params).toString()}` : "";
  return adminDataFetch<T>(`${BASE}/${path}${query}`);
}

export function createLiveWorkflowClient(): WorkflowClient {
  return {
    mode: "live",
    listNotes: async (kind, id) =>
      (await get<{ notes: OperatorNote[] }>("notes", { kind, id })).notes,
    addNote: input => post<OperatorNote>("notes", input),
    listReasons: async () =>
      (await get<{ reasons: ReasonTemplate[] }>("reasons")).reasons,
    saveReason: input => post<ReasonTemplate>("reasons", input),
    listWatchlist: async () =>
      (await get<{ terms: WatchlistTerm[] }>("watchlist")).terms,
    saveTerm: input => post<WatchlistTerm>("watchlist", input),
    removeTerm: async id => {
      await post("watchlist/remove", { id });
    },
    listAnnouncements: async () =>
      (await get<{ announcements: Announcement[] }>("announcements"))
        .announcements,
    createAnnouncement: input => post<Announcement>("announcements", input),
    withdrawAnnouncement: async id => {
      await post("announcements/withdraw", { id });
    },
    loadPreferences: async () =>
      (await get<{ preferences: OperatorPreferences }>("preferences"))
        .preferences,
    updatePreferences: async patch =>
      (await post<{ preferences: OperatorPreferences }>("preferences", patch))
        .preferences,
    listAppealReviews: async postIds =>
      postIds.length === 0
        ? []
        : (
            await get<{ reviews: AppealReview[] }>("appeal-reviews", {
              postIds: postIds.join(","),
            })
          ).reviews,
    readAppealStatus: postId =>
      get<SourceAppealRead>("appeal-status", { postId }),
    submitAppealReview: async input =>
      (await post<{ reviews: AppealReview[] }>("appeal-reviews", input))
        .reviews,
    loadStrikes: async userId =>
      (await get<{ strikes: StrikeSummary }>("strikes", { userId })).strikes,
    loadWorkload: () => get<WorkloadReport>("workload"),
    sendDigest: () => post<DigestResult>("digest", {}),
  };
}
