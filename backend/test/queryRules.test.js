// [Sprint 7 · Auth: Queries] Project Queries: pure rules (lib/queryRules.js). No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QUERY_BODY_MAX,
  QUERY_HOURLY_LIMIT,
  QUERY_MAX_REPLIES,
  QUERY_MESSAGES,
  QUERY_OPEN_LIMIT,
  canAnswerQuery,
  canChangeQueryStatus,
  canReplyToQuery,
  canSeeQuery,
  checkAskLimits,
  checkCanAsk,
  queryLink,
  readQueryListFilter,
  readQueryStatus,
  readQueryText,
  shortText,
  statusAfterReply,
  toQueryView,
} from '../src/lib/queryRules.js';

test('only a non-member of a Public project can ask', () => {
  assert.deepEqual(checkCanAsk({ role: null, visibility: 'Public' }), { ok: true });
  for (const role of ['Owner', 'Admin', 'Contributor', 'Viewer']) {
    const result = checkCanAsk({ role, visibility: 'Public' });
    assert.deepEqual([result.ok, result.status, result.code], [false, 409, 'already_member'], role);
  }
  const priv = checkCanAsk({ role: null, visibility: 'Private' });
  assert.deepEqual([priv.ok, priv.status, priv.code], [false, 403, 'not_public']);
});

test('Owner, Admin and Contributor answer; Viewers read only', () => {
  assert.deepEqual(['Owner', 'Admin', 'Contributor', 'Viewer', null].map(canAnswerQuery), [true, true, true, false, false]);
});

test('who may see a query: every member, and the asker while the project is Public', () => {
  for (const role of ['Owner', 'Admin', 'Contributor', 'Viewer']) {
    assert.equal(canSeeQuery({ role, isAuthor: false, visibility: 'Private' }), true, role);
  }
  assert.equal(canSeeQuery({ role: null, isAuthor: true, visibility: 'Public' }), true);
  assert.equal(canSeeQuery({ role: null, isAuthor: true, visibility: 'Private' }), false);
  assert.equal(canSeeQuery({ role: null, isAuthor: false, visibility: 'Public' }), false);
});

test('who may reply and change the status', () => {
  const cases = [
    [{ role: 'Owner', isAuthor: false, visibility: 'Public' }, true],
    [{ role: 'Contributor', isAuthor: false, visibility: 'Private' }, true],
    [{ role: 'Viewer', isAuthor: false, visibility: 'Public' }, false],
    [{ role: null, isAuthor: true, visibility: 'Public' }, true],
    [{ role: null, isAuthor: true, visibility: 'Private' }, false],
    [{ role: null, isAuthor: false, visibility: 'Public' }, false],
    [{ role: 'Viewer', isAuthor: true, visibility: 'Public' }, true], // the asker who later joined as a Viewer
  ];
  for (const [input, expected] of cases) {
    assert.equal(canReplyToQuery(input), expected, JSON.stringify(input));
    assert.equal(canChangeQueryStatus(input), expected, JSON.stringify(input));
  }
});

test('text is required, trimmed and at most 1000 characters', () => {
  assert.deepEqual(readQueryText('  Is this still active?  '), { ok: true, value: 'Is this still active?' });
  assert.deepEqual(readQueryText('   '), { ok: false, message: QUERY_MESSAGES.bodyRequired });
  assert.deepEqual(readQueryText(undefined, { reply: true }), { ok: false, message: QUERY_MESSAGES.replyRequired });
  assert.deepEqual(readQueryText({ body: 'x' }), { ok: false, message: QUERY_MESSAGES.bodyRequired });
  assert.equal(readQueryText('x'.repeat(QUERY_BODY_MAX)).ok, true);
  assert.deepEqual(readQueryText('x'.repeat(QUERY_BODY_MAX + 1)), { ok: false, message: QUERY_MESSAGES.bodyTooLong });
});

test('spam limits: queries per hour, then open queries per project', () => {
  assert.deepEqual(checkAskLimits({ recentCount: QUERY_HOURLY_LIMIT - 1, openCount: QUERY_OPEN_LIMIT - 1 }), { ok: true });
  assert.equal(checkAskLimits({ recentCount: QUERY_HOURLY_LIMIT, openCount: 0 }).code, 'rate_limited');
  assert.equal(checkAskLimits({ recentCount: 0, openCount: QUERY_OPEN_LIMIT }).code, 'too_many_open');
  assert.equal(checkAskLimits({ recentCount: 0, openCount: QUERY_OPEN_LIMIT }).status, 429);
  assert.deepEqual(checkAskLimits(), { ok: true });
});

test('status and list filter values', () => {
  assert.deepEqual(readQueryStatus('answered'), { ok: true, value: 'answered' });
  assert.equal(readQueryStatus('closed').ok, false);
  assert.deepEqual(readQueryListFilter(undefined), { ok: true, value: 'all' });
  assert.deepEqual(readQueryListFilter('open'), { ok: true, value: 'open' });
  assert.equal(readQueryListFilter('deleted').ok, false);
});

test('a follow-up from the asker reopens an answered query; a team reply keeps the status', () => {
  assert.equal(statusAfterReply({ status: 'answered', fromTeam: false }), 'open');
  assert.equal(statusAfterReply({ status: 'answered', fromTeam: true }), 'answered');
  assert.equal(statusAfterReply({ status: 'open', fromTeam: true }), 'open');
});

test('notification links: the workspace tab for members, the public page for the asker', () => {
  const p = 'a'.repeat(24);
  const q = 'b'.repeat(24);
  assert.equal(queryLink(p, q, { forMember: true }), `/project/${p}?tab=queries&query=${q}`);
  assert.equal(queryLink(p, q, { forMember: false }), `/discover/${p}?tab=queries&query=${q}`);
});

test('shortText shortens long text with an ellipsis', () => {
  assert.equal(shortText('a  b\n c'), 'a b c');
  assert.equal(shortText('x'.repeat(100), 10), `${'x'.repeat(9)}…`);
});

// ------------------------------------------------------------------ toQueryView

const asker = { _id: 'u-asker', name: 'Asha Asker', username: 'asha', avatarUrl: '/a.png' };
const owner = { _id: 'u-owner', name: 'Olivia Owner', username: 'olivia', avatarUrl: '' };
const stored = (extra = {}) => ({
  _id: 'q1',
  project: 'p1',
  author: asker,
  body: 'Is this still active?',
  status: 'open',
  replies: [{ _id: 'r1', author: owner, body: 'Yes!', fromTeam: true, createdAt: new Date('2026-11-21') }],
  createdAt: new Date('2026-11-20'),
  lastActivityAt: new Date('2026-11-21'),
  answeredBy: null,
  answeredAt: null,
  ...extra,
});

test('members see the asker in full (to open their profile) and can answer', () => {
  const view = toQueryView(stored(), { viewerId: 'u-owner', role: 'Owner', visibility: 'Public' });
  assert.deepEqual(view.author, { _id: 'u-asker', name: 'Asha Asker', username: 'asha', avatarUrl: '/a.png' });
  assert.equal(view.mine, false);
  assert.equal(view.replies[0].mine, true);
  assert.equal(view.replyCount, 1);
  assert.equal(view.canReply, true);
  assert.equal(view.canChangeStatus, true);
});

test('the asker sees team members by name only (no usernames)', () => {
  const view = toQueryView(stored(), { viewerId: 'u-asker', role: null, visibility: 'Public' });
  assert.equal(view.mine, true);
  assert.deepEqual(view.replies[0].author, { name: 'Olivia Owner' });
  assert.equal(view.replies[0].fromTeam, true);
  assert.ok(!JSON.stringify(view).includes('olivia"'));
  assert.equal(view.canReply, true);
});

test('Viewers read but cannot answer; a full query cannot be replied to', () => {
  const viewer = toQueryView(stored(), { viewerId: 'u-v', role: 'Viewer', visibility: 'Public' });
  assert.deepEqual([viewer.canReply, viewer.canChangeStatus], [false, false]);
  const replies = Array.from({ length: QUERY_MAX_REPLIES }, (_, i) => ({ _id: `r${i}`, author: owner, body: 'x', fromTeam: true }));
  assert.equal(toQueryView(stored({ replies }), { viewerId: 'u-owner', role: 'Owner', visibility: 'Public' }).canReply, false);
});

test('deleted accounts read as "Deleted user"', () => {
  const view = toQueryView(stored({ author: null, replies: [{ _id: 'r', author: null, body: 'x', fromTeam: true }] }), {
    viewerId: 'u-owner',
    role: 'Owner',
    visibility: 'Public',
  });
  assert.equal(view.author.name, 'Deleted user');
  assert.equal(view.replies[0].author.name, 'Deleted user');
});
