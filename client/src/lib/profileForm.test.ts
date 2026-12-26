import { describe, expect, it } from "vitest";
import {
  EMPTY_FORM,
  fieldsToSave,
  followProfile,
  type SavedProfile,
} from "./profileForm";

const ada = { id: "user-1", name: "Ada" };
const bob = { id: "user-2", name: "Bob" };

function saved(changes: Partial<SavedProfile> = {}): SavedProfile {
  return { user_id: ada.id, display_name: "Ada L.", ...changes };
}

/** The form after Ada opened it with this profile. */
function opened(profile: SavedProfile | null) {
  return followProfile(null, ada, profile, true)!;
}

describe("followProfile", () => {
  it("fills the form from the saved profile", () => {
    const { form } = opened(
      saved({ region: "Berlin", organization_notes: null, language: null })
    );
    expect(form).toEqual({
      ...EMPTY_FORM,
      display_name: "Ada L.",
      region: "Berlin",
    });
  });

  it("suggests the account's name when there is no profile yet", () => {
    expect(opened(null).form).toEqual({ ...EMPTY_FORM, display_name: "Ada" });
  });

  it("stays closed until fresh data has arrived", () => {
    expect(followProfile(null, ada, undefined, false)).toBeNull();
    expect(followProfile(null, ada, saved(), false)).toBeNull();
  });

  it("shows newer saved data when nothing was edited", () => {
    const newer = saved({ organization_notes: "from my phone" });
    const next = followProfile(opened(saved()), ada, newer, false)!;
    expect(next.form.organization_notes).toBe("from my phone");
    expect(fieldsToSave(next.form, next.filledWith)).toEqual({});
  });

  it("keeps edits when newer data arrives, and saves only them", () => {
    const before = opened(saved({ region: "Berlin" }));
    const edited = { ...before, form: { ...before.form, region: "" } };
    const newer = saved({ region: "Paris", organization_notes: "newer" });
    const next = followProfile(edited, ada, newer, true)!;
    expect(next.form.region).toBe("");
    expect(next.form.organization_notes).toBe("newer");
    expect(fieldsToSave(next.form, next.filledWith)).toEqual({ region: null });
  });

  it("has nothing left to save once the edits are saved", () => {
    const before = opened(saved());
    const edited = { ...before, form: { ...before.form, region: "Rome" } };
    const next = followProfile(edited, ada, saved({ region: "Rome" }), true)!;
    expect(fieldsToSave(next.form, next.filledWith)).toEqual({});
  });

  it("never uses a profile of another user", () => {
    const draft = opened(saved());
    expect(followProfile(null, bob, saved(), true)).toBeNull();
    expect(followProfile(draft, bob, saved(), true)).toBe(draft);
    expect(followProfile(draft, ada, saved({ user_id: bob.id }), true)).toBe(
      draft
    );
  });

  it("starts over for another user, without the old edits", () => {
    const before = opened(saved());
    const edited = { ...before, form: { ...before.form, region: "Rome" } };
    const profile = saved({ user_id: bob.id, display_name: "Bob" });
    expect(followProfile(edited, bob, profile, false)).toBe(edited);
    const next = followProfile(edited, bob, profile, true)!;
    expect(next.userId).toBe(bob.id);
    expect(next.form).toEqual({ ...EMPTY_FORM, display_name: "Bob" });
  });
});

describe("fieldsToSave", () => {
  const form = { ...EMPTY_FORM, region: "Berlin", organization_notes: "old" };

  it("sends only what differs, and null for an emptied text", () => {
    const edited = { ...form, organization_notes: "", industry: "legal" };
    expect(fieldsToSave(edited as typeof form, form)).toEqual({
      organization_notes: null,
      industry: "legal",
    });
  });

  it("compares the compliance list without its order", () => {
    const before = { ...form, compliance_requirements: ["GDPR", "SOX"] };
    const same = { ...form, compliance_requirements: ["SOX", "GDPR"] };
    const fewer = { ...form, compliance_requirements: ["SOX"] };
    expect(fieldsToSave(same as typeof form, before as typeof form)).toEqual({});
    expect(fieldsToSave(fewer as typeof form, before as typeof form)).toEqual({
      compliance_requirements: ["SOX"],
    });
  });
});
