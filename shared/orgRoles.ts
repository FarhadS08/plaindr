export type OrgRole = "owner" | "admin" | "member";

/** Admins manage ordinary members. Only an owner changes or removes an admin. */
export function canManageMember(own: OrgRole, target: OrgRole): boolean {
  return own === "owner" || (own === "admin" && target === "member");
}
