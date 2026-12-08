import { describe, expect, it } from "vitest";
import { memberRemovalError, roleChangeError } from "./permissions.js";

// The policy behind PATCH and DELETE /api/workspaces/:id/members/:memberId
describe("changing a member's role", () => {
  it.each([
    ["owner promotes a member to admin", "OWNER", "MEMBER", "ADMIN", 1, null],
    ["owner demotes a co-owner", "OWNER", "OWNER", "ADMIN", 2, null],
    ["owner changes a viewer to member", "OWNER", "VIEWER", "MEMBER", 1, null],
    ["admin changes a viewer to member", "ADMIN", "VIEWER", "MEMBER", 1, null],
    ["same role is always a no-op", "ADMIN", "ADMIN", "ADMIN", 1, null],
    ["the last owner cannot be demoted", "OWNER", "OWNER", "ADMIN", 1, "Cannot demote the last owner"],
    ["an admin cannot create admins", "ADMIN", "MEMBER", "ADMIN", 2, /only owners/i],
    ["an admin cannot create owners", "ADMIN", "MEMBER", "OWNER", 2, /only owners/i],
    ["an admin cannot demote a peer admin", "ADMIN", "ADMIN", "MEMBER", 1, /only owners/i],
    ["an admin cannot touch an owner", "ADMIN", "OWNER", "VIEWER", 3, /only owners/i]
  ])("%s", (_name, actor, from, to, owners, expected) => {
    const error = roleChangeError(actor, from, to, owners);
    if (expected) expect(error).toMatch(expected); else expect(error).toBeNull();
  });
});

describe("removing a member", () => {
  it.each([
    ["admin removes a member", "ADMIN", "MEMBER", 1, null],
    ["admin removes a viewer", "ADMIN", "VIEWER", 1, null],
    ["owner removes a co-owner", "OWNER", "OWNER", 2, null],
    ["the last owner cannot be removed", "OWNER", "OWNER", 1, "Cannot remove the last owner"],
    ["the last owner is protected from admins too", "ADMIN", "OWNER", 1, "Cannot remove the last owner"],
    ["an admin cannot remove a peer", "ADMIN", "ADMIN", 1, "Only owners can remove owners and admins"],
    ["an admin cannot remove an owner", "ADMIN", "OWNER", 2, "Only owners can remove owners and admins"]
  ])("%s", (_name, actor, target, owners, expected) => {
    const error = memberRemovalError(actor, target, owners);
    if (expected) expect(error).toContain(expected); else expect(error).toBeNull();
  });
});
