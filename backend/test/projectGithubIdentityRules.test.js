// [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link: pure rules (lib/projectGithubIdentity.js). No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  githubProfileUrl,
  isGithubLogin,
  loginFromGithubUrl,
  projectGithubIdentity,
  safeRepositoryUrl,
} from '../src/lib/projectGithubIdentity.js';

const repo = (extra = {}) => ({
  githubId: 42,
  name: 'devorbit',
  fullName: 'heer64/devorbit',
  owner: 'heer64',
  private: false,
  htmlUrl: 'https://github.com/heer64/devorbit',
  githubUserId: 7,
  ...extra,
});
const connection = (extra = {}) => ({ githubLogin: 'heer64', githubUserId: 7, status: 'connected', repository: repo(), ...extra });

test('isGithubLogin accepts real GitHub usernames only', () => {
  for (const ok of ['heer64', 'Heer64', 'a', 'sahil-abbas', 'x'.repeat(39)]) assert.equal(isGithubLogin(ok), true, ok);
  for (const bad of ['', '-heer', 'heer-', 'he--er', 'x'.repeat(40), 'heer 64', 'heer/64', 'heer.64', null, 42]) {
    assert.equal(isGithubLogin(bad), false, String(bad));
  }
});

test('githubProfileUrl builds https://github.com/<login>, or null for an invalid login', () => {
  assert.equal(githubProfileUrl('heer64'), 'https://github.com/heer64');
  assert.equal(githubProfileUrl('javascript:alert(1)'), null);
});

test('loginFromGithubUrl reads only a plain GitHub profile link', () => {
  assert.equal(loginFromGithubUrl('https://github.com/heer64'), 'heer64');
  assert.equal(loginFromGithubUrl('https://github.com/heer64/'), 'heer64');
  assert.equal(loginFromGithubUrl('https://www.github.com/Heer64'), 'Heer64');
  for (const bad of [
    'http://github.com/heer64',
    'https://github.com/heer64/devorbit',
    'https://gitlab.com/heer64',
    'https://github.com.evil.example/heer64',
    'https://user:pass@github.com/heer64',
    'javascript:alert(1)',
    'github.com/heer64',
    '',
    null,
  ]) {
    assert.equal(loginFromGithubUrl(bad), '', String(bad));
  }
});

test('safeRepositoryUrl keeps only https://github.com/<owner>/<repo> that matches the full name', () => {
  assert.equal(safeRepositoryUrl('https://github.com/heer64/devorbit', 'heer64/devorbit'), 'https://github.com/heer64/devorbit');
  assert.equal(safeRepositoryUrl('https://github.com/Heer64/DevOrbit', 'heer64/devorbit'), 'https://github.com/Heer64/DevOrbit');
  assert.equal(safeRepositoryUrl('https://github.com/heer64/other', 'heer64/devorbit'), null);
  assert.equal(safeRepositoryUrl('https://evil.example/heer64/devorbit', 'heer64/devorbit'), null);
  assert.equal(safeRepositoryUrl('https://github.com/heer64/devorbit?x=1'), null);
  assert.equal(safeRepositoryUrl('https://github.com/heer64'), null);
  assert.equal(safeRepositoryUrl(undefined), null);
});

test('a connected project shows its GitHub ID and repository link', () => {
  assert.deepEqual(projectGithubIdentity({ connection: connection() }), {
    login: 'heer64',
    profileUrl: 'https://github.com/heer64',
    source: 'connection',
    repository: { name: 'devorbit', fullName: 'heer64/devorbit', private: false, url: 'https://github.com/heer64/devorbit' },
  });
});

test('a repository that is private on GitHub is named but not linked for visitors; members get the link', () => {
  const conn = connection({ repository: repo({ private: true }) });
  assert.deepEqual(projectGithubIdentity({ connection: conn }).repository, {
    name: 'devorbit',
    fullName: 'heer64/devorbit',
    private: true,
    url: null,
  });
  assert.equal(projectGithubIdentity({ connection: conn, forMember: true }).repository.url, 'https://github.com/heer64/devorbit');
});

test('connected but no repository chosen yet: GitHub ID only', () => {
  const identity = projectGithubIdentity({ connection: connection({ repository: null }) });
  assert.equal(identity.login, 'heer64');
  assert.equal(identity.repository, null);
});

test('a repository chosen under another GitHub account (after re-authorizing) is not shown', () => {
  const identity = projectGithubIdentity({ connection: connection({ githubUserId: 99 }) });
  assert.equal(identity.repository, null);
});

test('a disconnected connection counts as no connection', () => {
  assert.equal(projectGithubIdentity({ connection: connection({ status: 'disconnected' }) }), null);
});

test('records from before US-33 (no status) count as connected', () => {
  const conn = connection();
  delete conn.status;
  assert.equal(projectGithubIdentity({ connection: conn }).login, 'heer64');
});

test("no connection: the Owner's GitHub profile link gives the GitHub ID, unless the Owner hid their profile", () => {
  const ownerProfile = { githubUrl: 'https://github.com/sahil-abbas', profileDiscoverable: true };
  assert.deepEqual(projectGithubIdentity({ ownerProfile }), {
    login: 'sahil-abbas',
    profileUrl: 'https://github.com/sahil-abbas',
    source: 'owner_profile',
    repository: null,
  });
  assert.equal(projectGithubIdentity({ ownerProfile: { ...ownerProfile, profileDiscoverable: false } }), null);
  assert.equal(projectGithubIdentity({ ownerProfile: { githubUrl: 'https://example.com/me' } }), null);
});

test('the connected account wins over the Owner profile link', () => {
  const identity = projectGithubIdentity({ connection: connection(), ownerProfile: { githubUrl: 'https://github.com/someone-else' } });
  assert.equal(identity.login, 'heer64');
});

test('nothing to show -> null (no broken link)', () => {
  assert.equal(projectGithubIdentity({}), null);
  assert.equal(projectGithubIdentity(), null);
  assert.equal(projectGithubIdentity({ connection: { githubLogin: '--bad--', status: 'connected', repository: null } }), null);
});

test('an unsafe stored repository URL is shown by name without a link', () => {
  const conn = connection({ repository: repo({ htmlUrl: 'javascript:alert(1)' }) });
  assert.equal(projectGithubIdentity({ connection: conn }).repository.url, null);
  assert.equal(projectGithubIdentity({ connection: conn }).repository.fullName, 'heer64/devorbit');
});
