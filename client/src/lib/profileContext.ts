import { MAX_QUESTION_CHARS } from "./api";

type Profile = Record<string, unknown>;

// Less room than this isn't worth a cut-off sentence.
const MIN_CONTEXT_CHARS = 40;

/**
 * Put the organization's needs in front of a question, so that "is X HIPAA
 * compliant for us?" is answered for this organization. Only the answer
 * service sees this; the saved question stays as asked. The service limits a
 * question's length, so the context gets shortened or dropped to fit.
 */
export function withProfileContext(
  question: string,
  profile: Profile | null | undefined
): string {
  const context = formatProfileContext(profile);
  const room = MAX_QUESTION_CHARS - question.length - "\n\n".length;
  if (!context || room < MIN_CONTEXT_CHARS) return question;
  const fitted =
    context.length <= room
      ? context
      : `${context.slice(0, room - 2).trimEnd()}…]`;
  return `${fitted}\n\n${question}`;
}

/** The profile in one line, or "" when it says nothing useful. */
function formatProfileContext(profile: Profile | null | undefined): string {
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
  if (compliance.length)
    parts.push(`Required compliance: ${compliance.join(", ")}`);
  if (residency && residency !== "any")
    parts.push(`Data residency: ${residency}`);
  if (orgNotes && orgNotes.trim()) {
    parts.push(`Notes: ${orgNotes.trim().slice(0, 400)}`);
  }
  if (!parts.length) return "";
  return `[Context about the asker's organization — factor in when relevant, ignore otherwise: ${parts.join(" | ")}]`;
}
