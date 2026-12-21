/**
 * Fold the user's org profile into a tight context line that gets
 * prepended to every outbound query. Returns "" when there's nothing
 * worth adding, so the user's question stays unchanged for people
 * who haven't filled in a profile. Kept to one line so the prompt
 * cache line still fits cleanly.
 */
export function formatProfileContext(
  profile: { [k: string]: unknown } | null | undefined,
): string {
  if (!profile) return "";
  const parts: string[] = [];
  const industry = profile.industry as string | undefined;
  const residency = profile.data_residency as string | undefined;
  const compliance =
    (profile.compliance_requirements as string[] | undefined) ?? [];
  const orgNotes = profile.organization_notes as string | undefined;
  const orgName = profile.organization_name as string | undefined;

  if (orgName) parts.push(`Organization: ${orgName}`);
  if (industry) parts.push(`Industry: ${industry}`);
  if (compliance.length) parts.push(`Required compliance: ${compliance.join(", ")}`);
  if (residency && residency !== "any") parts.push(`Data residency: ${residency}`);
  if (orgNotes && orgNotes.trim()) {
    parts.push(`Notes: ${orgNotes.trim().slice(0, 400)}`);
  }
  if (!parts.length) return "";
  return `[Context about the asker's organization — factor in when relevant, ignore otherwise: ${parts.join(" | ")}]`;
}
