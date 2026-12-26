/** What the profile form shows, and what of it has to be saved. */
import type { inferRouterInputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type ProfileInput = inferRouterInputs<AppRouter>["profiles"]["upsert"];
type Value<Field extends keyof ProfileInput> = NonNullable<ProfileInput[Field]>;

/** Named like the saved fields. An empty string means "not set". */
export type ProfileForm = {
  display_name: string;
  usage_intent: Value<"usage_intent"> | "";
  usage_intent_note: string;
  language: string;
  region: string;
  notifications_enabled: boolean;
  organization_name: string;
  industry: Value<"industry"> | "";
  organization_size: Value<"organization_size"> | "";
  compliance_requirements: Value<"compliance_requirements">;
  data_residency: Value<"data_residency"> | "";
  organization_notes: string;
};

export type SavedProfile = { user_id: string } & {
  [Field in keyof ProfileForm]?: ProfileForm[Field] | null;
};

export type ProfileDraft = {
  userId: string;
  /** The values the form was last filled with; what differs was edited. */
  filledWith: ProfileForm;
  form: ProfileForm;
};

export const EMPTY_FORM: ProfileForm = {
  display_name: "",
  usage_intent: "",
  usage_intent_note: "",
  language: "en",
  region: "",
  notifications_enabled: true,
  organization_name: "",
  industry: "",
  organization_size: "",
  compliance_requirements: [],
  data_residency: "",
  organization_notes: "",
};

function toForm(profile: SavedProfile): ProfileForm {
  const values = Object.keys(EMPTY_FORM).map(key => {
    const field = key as keyof ProfileForm;
    return [field, profile[field] ?? EMPTY_FORM[field]];
  });
  return Object.fromEntries(values) as ProfileForm;
}

function isSame(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every(item => b.includes(item));
}

function changedFields(
  form: ProfileForm,
  before: ProfileForm
): Partial<ProfileForm> {
  const changed = Object.entries(form).filter(
    ([field, value]) => !isSame(value, before[field as keyof ProfileForm])
  );
  return Object.fromEntries(changed);
}

/** The fields that differ from `before`. Null empties a saved text. */
export function fieldsToSave(
  form: ProfileForm,
  before: ProfileForm
): ProfileInput {
  const changed = Object.entries(changedFields(form, before));
  return Object.fromEntries(
    changed.map(([field, value]) => [field, value === "" ? null : value])
  );
}

/**
 * The form after the profile was loaded: edited fields stay as they are, all
 * others follow the saved profile. Null means the user has no profile yet.
 *
 * A form is first filled from fresh data only, because the cache may hold an
 * old profile. Another user's profile is never used.
 */
export function followProfile(
  draft: ProfileDraft | null,
  user: { id: string; name: string },
  profile: SavedProfile | null | undefined,
  isFresh: boolean
): ProfileDraft | null {
  if (profile === undefined) return draft;
  if (profile && profile.user_id !== user.id) return draft;

  const filledWith = profile
    ? toForm(profile)
    : { ...EMPTY_FORM, display_name: user.name };
  if (draft?.userId !== user.id) {
    return isFresh ? { userId: user.id, filledWith, form: filledWith } : draft;
  }
  const edits = changedFields(draft.form, draft.filledWith);
  return { ...draft, filledWith, form: { ...filledWith, ...edits } };
}
