// DevOrbit Sprint 7 - supplementary end-to-end regression coverage.
// Runs against e2e/playwright.config.js: actual Express app + throw-away in-memory MongoDB.
// Browser journeys and API integration use the SAME isolated test environment.
// Does not cover live GitHub OAuth/webhooks (integration requires credentials).
import { test, expect, request as playwrightRequest } from '@playwright/test';
import { signUp, unique } from './helpers.js';

const apiBase = `http://localhost:${process.env.E2E_API_PORT || 5000}`;
let api;
let owner;
let member;
let visitor;
let stranger;
let project;
let privateProject;
let post;
let parentComment;
let childReply;
let query;

async function call(method, path, actor, data) {
  const params = {};
  if (actor) params.headers = { Authorization: `Bearer ${actor.token}` };
  if (data !== undefined) params.data = data;
  return api[method.toLowerCase()](`/api${path}`, params);
}
async function verify(method, path, actor, data, status) {
  const response = await call(method, path, actor, data);
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(status);
  return response.json();
}
async function createUser(label) {
  const name = unique(`Sprint7 ${label}`);
  const email = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.com`;
  const result = await verify('post', '/auth/signup', null,
    { name, email, password: 'correct horse battery' }, 201);
  return { name, email, token: result.accessToken, user: result.user };
}

test.describe('Sprint 7 extra API E2E - isolated database', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    api = await playwrightRequest.newContext({ baseURL: apiBase, timeout: 20_000 });
    owner = await createUser('Owner');
    member = await createUser('Member');
    visitor = await createUser('Visitor');
    stranger = await createUser('Stranger');
    project = (await verify('post', '/projects', owner,
      { name: unique('Sprint7 public'), visibility: 'Public', domain: 'Education' }, 201)).project;
    privateProject = (await verify('post', '/projects', owner,
      { name: unique('Sprint7 private'), visibility: 'Private', domain: 'Research' }, 201)).project;
    await verify('post', `/projects/${project._id}/members`, owner,
      { identifier: member.user.username, role: 'Viewer' }, 201);
    post = (await verify('post', '/posts', owner, { text: unique('Sprint7 discussion post') }, 201)).post;
  });
  test.afterAll(async () => { await api?.dispose(); });

  test('S7 M3: anonymous users cannot read post comments', async () => {
    await verify('get', `/posts/${post._id}/comments`, null, undefined, 401);
  });

  test('S7 M3: comment, one-level reply and nesting rejection', async () => {
    const url = `/posts/${post._id}/comments`;
    parentComment = (await verify('post', url, visitor, { text: 'Is the design ready?' }, 201)).comment;
    childReply = (await verify('post', url, owner,
      { text: 'Yes, starting Monday', parentId: parentComment._id }, 201)).comment;
    await verify('post', url, member, { text: 'Cannot nest', parentId: childReply._id }, 400);
    const result = await verify('get', url, member, undefined, 200);
    expect(result.comments.some(c => c._id === parentComment._id && c.replies?.some(r => r._id === childReply._id))).toBe(true);
  });

  test('S7 M3: only the author can edit; parent deletion preserves reply', async () => {
    const base = `/posts/${post._id}/comments`;
    await verify('patch', `${base}/${parentComment._id}`, member, { text: 'Unauthorized edit' }, 403);
    const edited = await verify('patch', `${base}/${parentComment._id}`, visitor,
      { text: 'Is the new design ready?' }, 200);
    expect(edited.comment.edited).toBe(true);
    await verify('delete', `${base}/${parentComment._id}`, visitor, undefined, 200);
    const listing = await verify('get', base, owner, undefined, 200);
    expect(listing.comments.some(c => c._id === parentComment._id && c.replies?.some(r => r._id === childReply._id))).toBe(true);
  });

  test('S7 M4: followers/following lists show a real follow and no email addresses', async () => {
    await verify('put', `/profile/users/${owner.user.username}/follow`, visitor, undefined, 200);
    const followers = await verify('get', `/profile/users/${owner.user.username}/followers`, member, undefined, 200);
    expect(followers.people.map(x => x.username)).toContain(visitor.user.username);
    expect(JSON.stringify(followers.people)).not.toContain(visitor.email);
    const following = await verify('get', `/profile/users/${visitor.user.username}/following`, member, undefined, 200);
    expect(following.people.map(x => x.username)).toContain(owner.user.username);
  });

  test('S7 M4: project visibility on profiles depends on viewer membership', async () => {
    const path = `/profile/users/${owner.user.username}/projects`;
    const outsider = await verify('get', path, visitor, undefined, 200);
    expect(outsider.projects.map(x => x.name)).toContain(project.name);
    expect(outsider.projects.map(x => x.name)).not.toContain(privateProject.name);
    const self = await verify('get', path, owner, undefined, 200);
    expect(self.projects.map(x => x.name)).toContain(privateProject.name);
  });

  test('S7 M4: owner contribution snapshot is accessible while signed in', async () => {
    const response = await verify('get', '/profile/me/snapshot', owner, undefined, 200);
    expect(response.snapshot).toBeTruthy();
    await verify('get', '/profile/me/snapshot', null, undefined, 401);
  });

  test('S7 public project feed: anonymous read; private 404; invalid cursor 400', async () => {
    const response = await verify('get', `/public/projects/${project._id}/feed`, null, undefined, 200);
    expect(Array.isArray(response.feed)).toBe(true);
    await verify('get', `/public/projects/${privateProject._id}/feed`, null, undefined, 404);
    await verify('get', `/public/projects/${project._id}/feed?before=bad-date`, null, undefined, 400);
  });

  test('S7 project queries: only non-members may ask a Public project', async () => {
    const path = `/projects/${project._id}/queries`;
    await verify('get', path, null, undefined, 401);
    await verify('post', path, owner, { body: 'Owner cannot ask a public query' }, 409);
    await verify('post', `/projects/${privateProject._id}/queries`, visitor,
      { body: 'Private project question' }, 403);
    query = (await verify('post', path, visitor,
      { body: 'Can I contribute to the frontend?' }, 201)).query;
    expect(query._id).toBeTruthy();
    const mine = await verify('get', path, visitor, undefined, 200);
    expect(mine.queries.some(x => x._id === query._id)).toBe(true);
    const someoneElses = await verify('get', path, stranger, undefined, 200);
    expect(someoneElses.queries.some(x => x._id === query._id)).toBe(false);
  });

  test('S7 project queries: team replies; asker follows up and reopens', async () => {
    const path = `/projects/${project._id}/queries/${query._id}`;
    await verify('post', `${path}/replies`, member, { body: 'Viewer cannot reply' }, 403);
    const answer = await verify('post', `${path}/replies`, owner,
      { body: 'Yes, please contribute!' }, 201);
    expect(answer.query.replies.some(x => x.body === 'Yes, please contribute!')).toBe(true);
    await verify('patch', path, owner, { status: 'answered' }, 200);
    const followup = await verify('post', `${path}/replies`, visitor,
      { body: 'I can start this weekend' }, 201);
    expect(followup.query.status).toBe('open');
  });

  test('S7 M8: GitHub code panel respects membership and disconnected state', async () => {
    const path = `/projects/${project._id}/github/code`;
    await verify('get', path, null, undefined, 401);
    await verify('get', path, visitor, undefined, 403);
    const data = await verify('get', path, member, undefined, 200);
    expect(data.state).toBe('not_connected');
    expect(data.files).toEqual([]);
  });

  test('S7 M8: missed GitHub events check enforces Owner/Admin rights', async () => {
    const path = `/projects/${project._id}/github/webhook/recheck`;
    await verify('post', path, null, {}, 401);
    await verify('post', path, member, {}, 403);
    await verify('post', path, visitor, {}, 403);
    const data = await verify('post', path, owner, {}, 409);
    expect(data.code).toBe('github_not_authorized');
  });
});

test('S7 browser: public project Feed and Queries tabs work without login', async ({ page, request }) => {
  // Create test data via the local test API. No real user accounts or production database used.
  const tag = unique('S7 public tabs');
  const email = `${tag.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.com`;
  const account = await request.post(`${apiBase}/api/auth/signup`, {
    data: { name: tag, email, password: 'correct horse battery' },
  });
  expect(account.status()).toBe(201);
  const token = (await account.json()).accessToken;
  const created = await request.post(`${apiBase}/api/projects`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: tag, visibility: 'Public', domain: 'Education' },
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).project._id;
  await page.goto(`/discover/${id}?tab=feed`);
  await expect(page.getByRole('heading', { level: 1, name: tag })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Project feed' })).toBeVisible();
  await page.getByRole('link', { name: 'Queries', exact: true }).click();
  await expect(page).toHaveURL(/tab=queries/);
  await expect(page.getByRole('region', { name: 'Project queries' })).toBeVisible();
});

test('S7 browser: Ctrl+K opens the command palette and Escape closes it', async ({ page }) => {
  await signUp(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Search commands' }).fill('Discover');
  await expect(palette.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
});

test('S7 browser: users can comment on their own new feed post', async ({ page }) => {
  await signUp(page);
  await page.goto('/feed');
  await page.getByRole('tab', { name: 'Latest' }).click();
  const text = unique('S7 comment journey');
  const composer = page.getByRole('form', { name: 'Create a post' });
  await composer.getByRole('textbox', { name: 'Post text' }).fill(text);
  await composer.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(composer.getByRole('status')).toContainText('Your post is published');
  const card = page.locator('article.post-card', { hasText: text });
  await card.getByRole('button', { name: 'Add a comment' }).click();
  const comments = card.getByRole('region', { name: 'Comments' });
  await comments.getByRole('textbox', { name: 'Write a comment' }).fill('I can review the mockups');
  await comments.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(comments.getByText('I can review the mockups')).toBeVisible();
  await expect(card.getByRole('button', { name: /1 comment/ })).toBeVisible();
});
