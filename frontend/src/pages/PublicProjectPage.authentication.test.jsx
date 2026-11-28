// [Sprint 7 · Auth] Public project page: GitHub ID + repository link, Feed tab, Queries tab.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const auth = vi.hoisted(() => ({ user: null }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));

import PublicProjectPage, { PUBLIC_PROJECT_TABS, publicTabFromParam, tabSearch } from './PublicProjectPage';

const ID = '0123456789abcdef01234567';
const project = (extra = {}) => ({
  _id: ID,
  name: 'Open Garden',
  description: 'Community gardening app',
  domain: 'Community',
  status: 'In progress',
  memberNames: ['Olivia Owner'],
  ...extra,
});
const github = {
  login: 'heer64',
  profileUrl: 'https://github.com/heer64',
  source: 'connection',
  repository: { name: 'devorbit', fullName: 'heer64/devorbit', private: false, url: 'https://github.com/heer64/devorbit' },
};

const publicApi = (p = project()) => ({ project: vi.fn(() => Promise.resolve({ project: p })) });
const feedApi = () => ({
  feed: vi.fn(() =>
    Promise.resolve({
      feed: [
        {
          _id: 'a1',
          type: 'project.created',
          category: 'project',
          actor: 'Olivia Owner',
          summary: 'created the project "Open Garden"',
          url: null,
          createdAt: '2026-11-20T09:00:00.000Z',
        },
      ],
      nextBefore: null,
    })
  ),
});
const queryApi = () => ({
  list: vi.fn(() => Promise.resolve({ queries: [], role: null, canAsk: true, canAnswer: false })),
  ask: vi.fn(),
  reply: vi.fn(),
  setStatus: vi.fn(),
});
const notMember = () => ({
  mine: vi.fn(() => Promise.resolve({ joinRequest: null, canRequestAgainAt: null, isMember: false })),
  create: vi.fn(),
});

function renderPage({ path = `/discover/${ID}`, api = publicApi(), feed = feedApi(), queries = queryApi(), joinApi = notMember() } = {}) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/discover/:projectId" element={<PublicProjectPage api={api} joinApi={joinApi} feedApi={feed} queryApi={queries} />} />
        <Route path="/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>
  );
  return { api, feed, queries };
}

beforeEach(() => {
  auth.user = null;
});

describe('[Sprint 7 · Auth: GitHub ID] GitHub ID + repository link', () => {
  it('shows the GitHub ID and repository next to the project name', async () => {
    renderPage({ api: publicApi(project({ github })) });
    await screen.findByRole('heading', { level: 1, name: 'Open Garden' });
    expect(screen.getByRole('link', { name: /@heer64/ }).getAttribute('href')).toBe('https://github.com/heer64');
    expect(screen.getByRole('link', { name: /heer64\/devorbit/ }).getAttribute('href')).toBe('https://github.com/heer64/devorbit');
  });

  it('shows nothing GitHub-related when the project has no github data', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Open Garden' });
    expect(screen.queryByText('GitHub ID')).toBeNull();
    expect(screen.queryByText('Repository')).toBeNull();
  });
});

describe('[Sprint 7 · Auth] tabs', () => {
  it('Overview, Feed and Queries are links (the page stays read-only); Overview is the default', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Open Garden' });
    const nav = within(screen.getByRole('navigation', { name: 'Public project sections' }));
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(PUBLIC_PROJECT_TABS);
    expect(nav.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('region', { name: 'Members' })).toBeTruthy();
    expect(publicTabFromParam('FEED')).toBe('Feed');
    expect(publicTabFromParam('tasks')).toBe('Overview');
    expect(tabSearch('Overview')).toBe('');
    expect(tabSearch('Queries')).toBe('?tab=queries');
  });

  it('[Feed] the Feed tab shows the public feed, without logging in', async () => {
    const { feed } = renderPage({ path: `/discover/${ID}?tab=feed` });
    expect(await screen.findByText('Olivia Owner created the project "Open Garden"')).toBeTruthy();
    expect(feed.feed).toHaveBeenCalledWith(ID);
    expect(screen.queryByRole('region', { name: 'Members' })).toBeNull();
  });

  it('[Feed] clicking Feed opens it', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Open Garden' });
    fireEvent.click(screen.getByRole('link', { name: 'Feed' }));
    expect(await screen.findByRole('region', { name: 'Project feed' })).toBeTruthy();
  });

  it('[Queries] a visitor on the Queries tab is asked to log in first', async () => {
    const { queries } = renderPage({ path: `/discover/${ID}?tab=queries` });
    const login = await screen.findByRole('link', { name: /Log in to ask/ });
    expect(login.getAttribute('href')).toBe('/login');
    expect(queries.list).not.toHaveBeenCalled();
  });

  it('[Queries] a logged-in non-member gets the question form', async () => {
    auth.user = { id: 'u1', name: 'Asha Asker', isDemo: false };
    const { queries } = renderPage({ path: `/discover/${ID}?tab=queries` });
    expect(await screen.findByLabelText('Ask the team a question')).toBeTruthy();
    expect(queries.list).toHaveBeenCalledWith(ID, 'all');
  });

  it('[Queries] demo users are told queries need a real account', async () => {
    auth.user = { id: 'demo', name: 'Demo', isDemo: true };
    renderPage({ path: `/discover/${ID}?tab=queries` });
    expect(await screen.findByText(/Queries need a real account/)).toBeTruthy();
  });
});
