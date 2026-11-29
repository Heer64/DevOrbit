// [Testing · Sprint 1 · white box] The role rules the screens use (US-09) must match the server
// (backend/src/lib/permissions.js). Every rule is checked for every role, so each branch runs both ways
// (decision table: 4 roles x each rule).
import { describe, expect, it } from 'vitest';
import * as roles from './roles';
import { MAX_STARTING_MEMBERS, PROJECT_DOMAINS, STARTING_MEMBER_ROLES, startingMembersPayload } from './domains';

const ALL = ['Owner', 'Admin', 'Contributor', 'Viewer', undefined];
const table = (rule) => ALL.map((role) => rule(role));

describe('role decision table', () => {
  it('who may hand out which role', () => {
    expect(table(roles.assignableRoles)).toEqual([['Admin', 'Contributor', 'Viewer'], ['Contributor', 'Viewer'], [], [], []]);
  });

  it('who may act on whom (the Owner is never a target)', () => {
    const grid = ALL.map((actor) => ['Owner', 'Admin', 'Contributor', 'Viewer'].map((target) => roles.canActOnMember(actor, target)));
    expect(grid).toEqual([
      [false, true, true, true], // Owner
      [false, false, true, true], // Admin
      [false, false, false, false], // Contributor
      [false, false, false, false], // Viewer
      [false, false, false, false], // not a member
    ]);
  });

  it('single-role rules', () => {
    expect(table(roles.canManageMembers)).toEqual([true, true, false, false, false]);
    expect(table(roles.canTransferOwnership)).toEqual([true, false, false, false, false]);
    expect(table(roles.canWriteTasks)).toEqual([true, true, true, false, false]);
    expect(table(roles.canManageMilestones)).toEqual([true, true, false, false, false]);
    expect(table(roles.canPostMessages)).toEqual([true, true, true, false, false]);
    expect(table(roles.canManageChannels)).toEqual([true, true, false, false, false]);
    expect(table(roles.canWriteDecisions)).toEqual([true, true, true, false, false]);
    expect(table(roles.canViewProjectHealth)).toEqual([true, true, false, false, false]);
    expect(table(roles.canChangeCompletion)).toEqual([true, false, false, false, false]);
    expect(table(roles.canUploadFiles)).toEqual([true, true, true, false, false]);
    expect(table(roles.canWriteDocs)).toEqual([true, true, true, false, false]);
  });

  it('deleting a task: Owner and Admin always, a Contributor only their own, others never', () => {
    expect(ALL.map((role) => roles.canDeleteTask(role, true))).toEqual([true, true, true, false, false]);
    expect(ALL.map((role) => roles.canDeleteTask(role, false))).toEqual([true, true, false, false, false]);
    expect(roles.canDeleteTask('Contributor', 'yes')).toBe(false); // only the boolean true counts
  });

  it('every role has a help text, in the agreed order', () => {
    expect(roles.ROLE_ORDER).toEqual(['Owner', 'Admin', 'Contributor', 'Viewer']);
    for (const role of roles.ROLE_ORDER) expect(roles.ROLE_HELP[role]).toBeTruthy();
  });
});

describe('create-project form helpers (US-08)', () => {
  it('the agreed lists', () => {
    expect(PROJECT_DOMAINS).toHaveLength(8);
    expect(STARTING_MEMBER_ROLES).toEqual(['Admin', 'Contributor', 'Viewer']);
    expect(MAX_STARTING_MEMBERS).toBe(20);
  });

  it('starting members: no rows, blank rows, "@name", missing role', () => {
    expect(startingMembersPayload(undefined)).toEqual([]);
    expect(startingMembersPayload(null)).toEqual([]);
    expect(
      startingMembersPayload([
        { identifier: '  @mira  ', role: 'Admin' },
        { identifier: 'leo@example.com' },
        { identifier: '   ', role: 'Viewer' },
        { role: 'Viewer' },
      ])
    ).toEqual([
      { identifier: 'mira', role: 'Admin' },
      { identifier: 'leo@example.com', role: 'Contributor' },
    ]);
  });
});
