import { describe, expect, it } from "vitest";
import { MAX_QUESTION_CHARS } from "./api";
import { withProfileContext } from "./profileContext";

const PROFILE = { industry: "Healthcare", compliance_requirements: ["HIPAA"] };

describe("withProfileContext", () => {
  it("puts the organization's needs in front of the question", () => {
    const question = withProfileContext("Is Claude compliant?", PROFILE);
    expect(question).toMatch(/^\[Context.*Healthcare.*HIPAA.*\]\n\nIs Claude/s);
  });

  it("leaves the question alone without a profile", () => {
    expect(withProfileContext("Is Claude compliant?", null)).toBe(
      "Is Claude compliant?"
    );
  });

  it("shortens the context, never the question", () => {
    const question = "q".repeat(MAX_QUESTION_CHARS - 100);
    const sent = withProfileContext(question, {
      organization_notes: "n".repeat(400),
    });
    expect(sent.length).toBeLessThanOrEqual(MAX_QUESTION_CHARS);
    expect(sent.endsWith(`\n\n${question}`)).toBe(true);
  });

  it("drops the context when there is no room for it", () => {
    const question = "q".repeat(MAX_QUESTION_CHARS - 10);
    expect(withProfileContext(question, PROFILE)).toBe(question);
  });
});
