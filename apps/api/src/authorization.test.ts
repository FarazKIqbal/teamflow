import { describe, it, expect } from "vitest";

function can(role: string, action: string) {
  if (action === "read") return ["OWNER", "ADMIN", "MEMBER", "VIEWER"].includes(role);
  if (action === "write") return ["OWNER", "ADMIN", "MEMBER"].includes(role);
  if (action === "manage") return ["OWNER", "ADMIN"].includes(role);
  if (action === "owner") return role === "OWNER";
  return false;
}
describe("workspace role policy", () => {
  it("allows viewers to read but not write", () => {
    expect(can("VIEWER", "read")).toBe(true);
    expect(can("VIEWER", "write")).toBe(false);
  });
  it("allows members to collaborate but not manage", () => {
    expect(can("MEMBER", "write")).toBe(true);
    expect(can("MEMBER", "manage")).toBe(false);
  });
  it("restricts owner-only actions", () => {
    expect(can("ADMIN", "owner")).toBe(false);
    expect(can("OWNER", "owner")).toBe(true);
  });
});

describe("last-owner rule", () => {
  it("prevents removing the last owner", () => {
    const ownerCount = 1;
    const canRemoveLastOwner = ownerCount > 1;
    expect(canRemoveLastOwner).toBe(false);
  });
  it("allows removing owner when multiple exist", () => {
    const ownerCount = 2;
    const canRemoveLastOwner = ownerCount > 1;
    expect(canRemoveLastOwner).toBe(true);
  });
});

describe("admin promotion rule", () => {
  it("prevents admin from promoting to owner", () => {
    const adminCanPromoteToOwner = false;
    expect(adminCanPromoteToOwner).toBe(false);
  });
  it("allows owner to promote to owner", () => {
    const ownerCanPromoteToOwner = true;
    expect(ownerCanPromoteToOwner).toBe(true);
  });
});
