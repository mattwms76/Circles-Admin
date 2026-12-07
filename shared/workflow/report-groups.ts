// Author: Grok
export interface GroupableReport {
  id: number | string;
  targetType: string;
  targetId: number | string;
  createdAt: string;
  reason: string;
}

export interface ReportGroup<T extends GroupableReport = GroupableReport> {
  key: string;
  targetType: string;
  targetId: string;
  count: number;
  oldestAt: string | null;
  newestAt: string | null;
  /** Distinct reasons, most frequent first. */
  reasons: Array<{ reason: string; count: number }>;
  reports: T[];
}

/**
 * Collapses reports about the same target into one case so it is handled once.
 * Order: biggest group first, then the longest-waiting. Reports with an unreadable
 * date stay in their group but never set its oldest or newest time.
 */
export function groupReportsByTarget<T extends GroupableReport>(
  reports: readonly T[]
): ReportGroup<T>[] {
  const groups = new Map<string, ReportGroup<T>>();
  for (const report of reports) {
    const key = `${report.targetType}:${report.targetId}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        targetType: report.targetType,
        targetId: String(report.targetId),
        count: 0,
        oldestAt: null,
        newestAt: null,
        reasons: [],
        reports: [],
      };
      groups.set(key, group);
    }
    group.count += 1;
    group.reports.push(report);
    const at = Date.parse(report.createdAt);
    if (Number.isFinite(at)) {
      if (group.oldestAt === null || at < Date.parse(group.oldestAt))
        group.oldestAt = new Date(at).toISOString();
      if (group.newestAt === null || at > Date.parse(group.newestAt))
        group.newestAt = new Date(at).toISOString();
    }
    const reason = report.reason.trim() || "No reason given";
    const entry = group.reasons.find(item => item.reason === reason);
    if (entry) entry.count += 1;
    else group.reasons.push({ reason, count: 1 });
  }
  const out = [...groups.values()];
  for (const group of out)
    group.reasons.sort(
      (a, b) => b.count - a.count || a.reason.localeCompare(b.reason)
    );
  out.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const aOld = a.oldestAt === null ? Infinity : Date.parse(a.oldestAt);
    const bOld = b.oldestAt === null ? Infinity : Date.parse(b.oldestAt);
    return aOld - bOld || a.key.localeCompare(b.key);
  });
  return out;
}
