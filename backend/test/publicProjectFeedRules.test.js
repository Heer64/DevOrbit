// [Sprint 7 · Auth: Public feed] Public project feed: pure rules (lib/publicProjectFeed.js). No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLIC_FEED_GITHUB_TYPES,
  PUBLIC_FEED_MAX_PAGE_SIZE,
  PUBLIC_FEED_PAGE_SIZE,
  PUBLIC_FEED_STORED_TYPES,
  publicFeedFilter,
  readFeedBefore,
  readFeedLimit,
  safeGithubLink,
  toPublicFeed,
  toPublicFeedEntry,
} from '../src/lib/publicProjectFeed.js';
import { ACTIVITY_TYPES } from '../src/models/Activity.js';

const at = new Date('2026-11-20T10:00:00Z');
const event = (type, extra = {}) => ({
  _id: `id-${type}`,
  type,
  actor: { name: 'Olivia Owner' },
  summary: `did ${type}`,
  meta: {},
  createdAt: at,
  ...extra,
});

test('every type the feed knows is a real activity type', () => {
  for (const type of [...PUBLIC_FEED_STORED_TYPES, ...PUBLIC_FEED_GITHUB_TYPES, 'task.created', 'task.status_changed']) {
    assert.ok(ACTIVITY_TYPES.includes(type), type);
  }
});

test('safe project, team and milestone events keep their stored sentence', () => {
  for (const type of [
    'project.created',
    'project.completed',
    'project.reopened',
    'member.added',
    'join_request.approved',
    'milestone.created',
    'milestone.updated',
    'member.ownership_transferred',
  ]) {
    assert.deepEqual(toPublicFeedEntry(event(type)), {
      _id: `id-${type}`,
      type,
      category: toPublicFeedEntry(event(type)).category,
      actor: 'Olivia Owner',
      summary: `did ${type}`,
      url: null,
      createdAt: at,
    });
  }
  assert.equal(toPublicFeedEntry(event('member.added')).category, 'team');
  assert.equal(toPublicFeedEntry(event('milestone.created')).category, 'milestone');
});

test('task events never show the task title', () => {
  const created = toPublicFeedEntry(event('task.created', { summary: 'created task "Secret login fix"', targetLabel: 'Secret login fix' }));
  assert.equal(created.summary, 'added a task');
  const done = toPublicFeedEntry(
    event('task.status_changed', { summary: 'moved "Secret" from To do to Done', meta: { from: 'To do', to: 'Done' } })
  );
  assert.equal(done.summary, 'completed a task');
  assert.ok(!JSON.stringify([created, done]).includes('Secret'));
});

test('task moves that are not to Done are not shown', () => {
  assert.equal(toPublicFeedEntry(event('task.status_changed', { meta: { from: 'To do', to: 'In progress' } })), null);
});

test('messages, comments, decisions, files, removals and settings changes are never shown', () => {
  const hidden = ACTIVITY_TYPES.filter(
    (type) => ![...PUBLIC_FEED_STORED_TYPES, ...PUBLIC_FEED_GITHUB_TYPES, 'task.created', 'task.status_changed'].includes(type)
  );
  for (const type of [
    'message.posted',
    'comment.created',
    'decision.created',
    'file.uploaded',
    'member.removed',
    'member.left',
    'project.updated',
    'task.updated',
    'task.deleted',
    'task.assigned',
    'invite.sent',
    'join_request.created',
    'join_request.rejected',
  ]) {
    assert.ok(hidden.includes(type), type);
  }
  for (const type of hidden) assert.equal(toPublicFeedEntry(event(type)), null, type);
});

test('an accepted invitation is shown only when the person actually joined', () => {
  assert.equal(
    toPublicFeedEntry(event('invite.accepted', { summary: 'accepted the invitation and joined as Contributor' })).summary,
    'accepted the invitation and joined as Contributor'
  );
  assert.equal(toPublicFeedEntry(event('invite.accepted', { summary: 'accepted the invitation' })), null);
});

test('GitHub events of a public repository keep the sentence and a GitHub link, with the GitHub author', () => {
  const entry = toPublicFeedEntry(
    event('github.commit', {
      actor: null,
      summary: 'pushed commit "Fix login" to main',
      meta: { author: 'heer64', url: 'https://github.com/heer64/devorbit/commit/abc1234' },
    })
  );
  assert.equal(entry.actor, 'heer64');
  assert.equal(entry.summary, 'pushed commit "Fix login" to main');
  assert.equal(entry.url, 'https://github.com/heer64/devorbit/commit/abc1234');
  assert.equal(entry.category, 'github');
});

test('GitHub events of a private repository show no title and no link', () => {
  const options = { repositoryPrivate: true };
  const commit = toPublicFeedEntry(
    event('github.commit', {
      actor: null,
      summary: 'pushed commit "Secret" to main',
      meta: { author: 'heer64', url: 'https://github.com/x/y/commit/1' },
    }),
    options
  );
  assert.deepEqual([commit.summary, commit.url], ['pushed a commit', null]);
  assert.equal(toPublicFeedEntry(event('github.pull_request'), options).summary, 'updated a pull request');
  assert.equal(toPublicFeedEntry(event('github.issue'), options).summary, 'updated an issue');
});

test('a GitHub link that is not https://github.com is dropped', () => {
  assert.equal(safeGithubLink('https://github.com/a/b/pull/1'), 'https://github.com/a/b/pull/1');
  for (const bad of ['javascript:alert(1)', 'http://github.com/a', 'https://evil.example/a', 'https://u:p@github.com/a', null]) {
    assert.equal(safeGithubLink(bad), null, String(bad));
  }
  const entry = toPublicFeedEntry(event('github.issue', { meta: { url: 'https://evil.example/x' } }));
  assert.equal(entry.url, null);
});

test('only the actor name is sent: no username, email or ID', () => {
  const entry = toPublicFeedEntry(
    event('member.added', { actor: { _id: 'u1', name: 'Olivia Owner', username: 'olivia', email: 'o@example.com' } })
  );
  assert.equal(entry.actor, 'Olivia Owner');
  const text = JSON.stringify(entry);
  for (const hidden of ['olivia"', 'o@example.com', '"u1"']) assert.ok(!text.includes(hidden), hidden);
  assert.equal(toPublicFeedEntry(event('member.added', { actor: null })).actor, 'A member');
});

test('toPublicFeed drops hidden events and keeps the order', () => {
  const feed = toPublicFeed([event('project.created'), event('message.posted'), event('task.created')]);
  assert.deepEqual(
    feed.map((entry) => entry.type),
    ['project.created', 'task.created']
  );
  assert.deepEqual(toPublicFeed(null), []);
});

test('the database filter reads only allowed types, and task moves only to Done', () => {
  const filter = publicFeedFilter('p1');
  assert.equal(filter.project, 'p1');
  assert.ok(!filter.$or[0].type.$in.includes('message.posted'));
  assert.ok(!filter.$or[0].type.$in.includes('task.status_changed'));
  assert.deepEqual(filter.$or[1], { type: 'task.status_changed', 'meta.to': 'Done' });
  assert.equal(filter.createdAt, undefined);
  assert.deepEqual(publicFeedFilter('p1', at).createdAt, { $lt: at });
});

test('limit and before are read safely', () => {
  assert.equal(readFeedLimit(undefined), PUBLIC_FEED_PAGE_SIZE);
  assert.equal(readFeedLimit('5'), 5);
  assert.equal(readFeedLimit('0'), PUBLIC_FEED_PAGE_SIZE);
  assert.equal(readFeedLimit('999'), PUBLIC_FEED_MAX_PAGE_SIZE);
  assert.deepEqual(readFeedBefore(undefined), { ok: true, value: null });
  assert.equal(readFeedBefore('2026-11-20T10:00:00Z').value.getTime(), at.getTime());
  assert.equal(readFeedBefore('not-a-date').ok, false);
});
