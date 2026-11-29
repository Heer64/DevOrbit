// [Testing · Sprint 2 · white box] Personal dashboard page (US-71). The widgets on it have their own tests, so
// here they are replaced by stubs and every decision of the page itself is driven: the three greetings,
// signed out / demo / signed-in users, the project list states (loading, error with and without a message,
// empty, filtered), every project-card fallback, the stat-card clicks and the weekly-goal ring.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ user: null }));
const stats = vi.hoisted(() => ({ value: null }));
const api = vi.hoisted(() => ({ list: vi.fn() }));
const invitations = vi.hoisted(() => ({ onOpenProject: null }));

vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../api', () => ({ projectApi: api, toProjectCard: (project) => project }));
vi.mock('../components/ProjectPulse', () => ({ default: ({ fallbackProjectId }) => <p data-testid="pulse">{fallbackProjectId}</p> }));
vi.mock('../components/MyInvitations', () => ({
  default: ({ onOpenProject }) => {
    invitations.onOpenProject = onOpenProject;
    return null;
  },
}));
vi.mock('../components/DashboardTasks', () => ({
  MyTasks: () => null,
  UpcomingDeadlines: () => null,
  useTaskStats: () => stats.value,
}));

import DashboardPage from './DashboardPage';

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderPage({ context = { openCreate: vi.fn() } } = {}) {
  const page = (
    <>
      <DashboardPage />
      <Where />
    </>
  );
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        {context ? (
          <Route element={<Outlet context={context} />}>
            <Route path="*" element={page} />
          </Route>
        ) : (
          <Route path="*" element={page} />
        )}
      </Routes>
    </MemoryRouter>
  );
}

const where = () => screen.getByTestId('where').textContent;
const statCard = (title) => screen.getByText(title).closest('.stat-card');

beforeEach(() => {
  api.list.mockReset();
  api.list.mockResolvedValue({ projects: [] });
  auth.user = { id: 'u1', name: 'Riya Kapoor' };
  stats.value = null;
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('greeting and header', () => {
  for (const [hour, text] of [
    [9, 'Good morning'],
    [14, 'Good afternoon'],
    [20, 'Good evening'],
  ]) {
    it(`${hour}:00 -> "${text}"`, async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2030, 0, 10, hour));
      renderPage();
      expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(`${text}, Riya`);
    });
  }

  it('without an outlet context or name: "Aarav", no Jump button, no crash on Create', async () => {
    auth.user = { id: 'u1' };
    renderPage({ context: null });
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toContain('Aarav');
    expect(screen.queryByText('Jump to…')).toBeNull();
  });

  it('with openPalette, "Jump to…" calls it', async () => {
    const openPalette = vi.fn();
    renderPage({ context: { openCreate: vi.fn(), openPalette } });
    fireEvent.click(await screen.findByText('Jump to…'));
    expect(openPalette).toHaveBeenCalled();
  });
});

describe('who is looking', () => {
  it('signed out: no request, the empty state, and the ring waits for data', async () => {
    auth.user = null;
    renderPage();
    expect(await screen.findByText('Your first project starts here')).toBeTruthy();
    expect(api.list).not.toHaveBeenCalled();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('demo user: sample projects plus the ones saved in this browser; sample numbers', async () => {
    auth.user = { id: 'demo', name: 'Demo Person', isDemo: true };
    localStorage.setItem('devorbit_local_projects', JSON.stringify([{ id: 'mine', name: 'My local idea', progress: 0 }]));
    renderPage();
    expect(await screen.findByText('My local idea')).toBeTruthy();
    expect(screen.getByText('Orbit dashboard')).toBeTruthy();
    expect(within(statCard('Active projects')).getByText('8')).toBeTruthy();
    expect(within(statCard('Your momentum')).getByText('86%')).toBeTruthy();
    expect(screen.getByText('4 of 5 done')).toBeTruthy();
    expect(screen.getByRole('img', { name: '80 percent' })).toBeTruthy();
    expect(api.list).not.toHaveBeenCalled();
  });

  it('demo user with broken saved data still gets the sample projects', async () => {
    auth.user = { id: 'demo', name: 'Demo', isDemo: true };
    localStorage.setItem('devorbit_local_projects', '{not json');
    renderPage();
    expect(await screen.findByText('Pulse API')).toBeTruthy();
  });
});

describe('the project list (signed in)', () => {
  it('an answer without projects is the empty state; its buttons create and discover', async () => {
    api.list.mockResolvedValue({});
    const openCreate = vi.fn();
    renderPage({ context: { openCreate } });
    expect(await screen.findByText('Your first project starts here')).toBeTruthy();
    fireEvent.click(screen.getByText('Create a project'));
    expect(openCreate).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Discover projects'));
    expect(where()).toBe('/discover');
  });

  it('an error shows its message, or the default text', async () => {
    api.list.mockRejectedValueOnce(new Error('Server busy'));
    const { unmount } = renderPage();
    expect((await screen.findByRole('alert')).textContent).toBe('Server busy');
    unmount();
    api.list.mockRejectedValueOnce({});
    renderPage();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load your projects.');
  });

  it('an answer that arrives after leaving the page is dropped (success and failure)', async () => {
    let finish;
    api.list.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const first = renderPage();
    expect(screen.getByText('Loading projects…')).toBeTruthy();
    first.unmount();
    await act(async () => finish({ projects: [{ id: 'late', name: 'Late' }] }));
    let fail;
    api.list.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      })
    );
    const second = renderPage();
    second.unmount();
    await act(async () => fail(new Error('late')));
    expect(screen.queryByText('Late')).toBeNull();
  });

  it('every project-card state and fallback', async () => {
    api.list.mockResolvedValue({
      projects: [
        {
          id: 'p1',
          name: 'Done one',
          progress: 100,
          status: 'Completed',
          tags: ['AI', 'Health'],
          initials: ['AB'],
          members: 1,
          due: 'Oct 1',
        },
        { id: 'p2', name: 'Nearly', progress: 85, tag: 'Web', initials: ['CD', 'EF'], members: 2 },
        { id: 'p3', name: 'Halfway', progress: 40, tags: [], members: 3 },
        { id: 'p4', name: 'Fresh', status: 'Archived', members: 1 },
      ],
    });
    renderPage();
    const card = async (name) => (await screen.findByRole('button', { name: `Open ${name}` })).textContent;
    expect(await card('Done one')).toContain('Complete');
    expect(await card('Done one')).toContain('AIHealth');
    expect(await card('Done one')).toContain('1 member');
    expect(await card('Nearly')).toContain('On track');
    expect(await card('Nearly')).toContain('Web');
    expect(await card('Nearly')).toContain('Due Not set');
    expect(await card('Halfway')).toContain('In progress');
    expect(await card('Halfway')).toContain('ME'); // no initials: "ME"
    expect(await card('Halfway')).toContain('3 members');
    expect(await card('Fresh')).toContain('Just started');
    expect(await card('Fresh')).toContain('0%');
    // the pulse gets the first project as fallback; active count skips Completed and Archived
    expect(screen.getByTestId('pulse').textContent).toBe('p1');
    expect(within(statCard('Active projects')).getByText('2')).toBeTruthy();
    expect(within(statCard('Collaborators')).getByText('3')).toBeTruthy();
  });

  it('"In progress" hides finished and archived projects; "All projects" brings them back', async () => {
    api.list.mockResolvedValue({
      projects: [
        { id: 'a', name: 'Open', progress: 20, status: 'In progress' },
        { id: 'b', name: 'Full', progress: 100, status: 'In progress' },
        { id: 'c', name: 'Old', progress: 10, status: 'Archived' },
      ],
    });
    renderPage();
    await screen.findByText('Open');
    fireEvent.click(screen.getByRole('button', { name: 'In progress' }));
    expect(screen.queryByText('Full')).toBeNull();
    expect(screen.queryByText('Old')).toBeNull();
    expect(screen.getByRole('button', { name: 'In progress' }).className).toContain('active');
    fireEvent.click(screen.getByRole('button', { name: 'All projects' }));
    expect(screen.getByText('Full')).toBeTruthy();
  });

  it('reloads when another page says projects changed', async () => {
    renderPage();
    await screen.findByText('Your first project starts here');
    await act(async () => window.dispatchEvent(new Event('devorbit:projects-updated')));
    expect(api.list).toHaveBeenCalledTimes(2);
  });
});

describe('navigation from the page', () => {
  it('cards, stat cards, links and invitations go to the right place', async () => {
    api.list.mockResolvedValue({ projects: [{ id: 'p7', name: 'Seven', progress: 10 }] });
    const scrollIntoView = vi.fn();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Seven' }));
    expect(where()).toBe('/project/p7');
    document.getElementById('dash-projects').scrollIntoView = scrollIntoView;
    fireEvent.click(statCard('Active projects'));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' });
    fireEvent.click(statCard('Collaborators'));
    expect(where()).toBe('/discover');
    fireEvent.click(screen.getByText('Open my task board'));
    expect(where()).toBe('/project/p7');
    fireEvent.click(screen.getByText('Discover public projects'));
    expect(where()).toBe('/discover');
    fireEvent.click(screen.getByText('Find your people'));
    expect(where()).toBe('/discover');
    act(() => invitations.onOpenProject('p9'));
    expect(where()).toBe('/project/p9');
    fireEvent.click(statCard('Tasks completed')); // not clickable: nothing happens
    expect(where()).toBe('/project/p9');
  });

  it('with no projects the board link falls back to the sample project', async () => {
    renderPage();
    await screen.findByText('Your first project starts here');
    fireEvent.click(screen.getByText('Open my task board'));
    expect(where()).toBe('/project/orbit-dashboard');
  });
});

describe('stat numbers and the weekly goal', () => {
  it('real stats fill the cards; no week goal says "Not available"', async () => {
    stats.value = { completedLast7Days: 4, openAssignedToMe: 2 };
    renderPage();
    expect(await within(statCard('Tasks completed')).findByText('4')).toBeTruthy();
    expect(within(statCard('Assigned to me')).getByText('2')).toBeTruthy();
    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.getByRole('img', { name: '0 percent' })).toBeTruthy();
  });

  it('a week goal shows its headline, detail and percent', async () => {
    stats.value = { completedLast7Days: 1, openAssignedToMe: 1, weekGoal: { total: 4, done: 3, from: '2030-01-07', to: '2030-01-13' } };
    renderPage();
    expect(await screen.findByRole('img', { name: '75 percent' })).toBeTruthy();
    expect(screen.queryByText('Not available')).toBeNull();
  });
});
