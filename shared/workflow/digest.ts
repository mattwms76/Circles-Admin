// Author: Grok
/** How long an open report may wait before it is flagged for attention. */
export const ATTENTION_HOURS = 72;

export interface DigestFacts {
  generatedAt: string;
  openReports: number;
  /** Open reports that have waited at least the attention threshold. */
  openReportsNeedingAttention: number;
  attentionDays: number;
  claimedCases: number;
  assigneesWithCases: number;
}

/**
 * The webhook text. Counts only: no operator names, emails, report text or reporter
 * identity ever leave the console in a digest.
 */
export function buildSafetyDigest(facts: DigestFacts): string {
  const plural = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? "" : "s"}`;
  const lines = [
    `Circles admin safety digest, ${facts.generatedAt.slice(0, 16).replace("T", " ")} UTC`,
    `Open platform safety reports: ${facts.openReports}.`,
    facts.openReportsNeedingAttention > 0
      ? `${plural(facts.openReportsNeedingAttention, "open report")} ${facts.openReportsNeedingAttention === 1 ? "has" : "have"} waited ${facts.attentionDays} days or longer.`
      : `No open report has waited ${facts.attentionDays} days or longer.`,
    `Claimed review cases: ${facts.claimedCases} across ${plural(facts.assigneesWithCases, "reviewer")}.`,
  ];
  return lines.join("\n");
}
