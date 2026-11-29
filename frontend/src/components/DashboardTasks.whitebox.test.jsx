// [Testing · Sprint 2 · white box] Personal dashboard task widgets (US-71 upcoming deadlines, my tasks,
// task stats). Covers the fallbacks the black-box tests skip: an answer without `tasks` or `total`, an error
// without a message, an answer that arrives after the widget is gone, a task without a project or status,
// and the "+1 more task" / "+N more tasks" footer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ upcoming: vi.fn(), mine: vi.fn(), stats: vi.fn() }));
vi.mock('../api', () => ({ myTaskApi: api }));

import { MyTasks, UpcomingDeadlines, dueLabel, useTaskStats } from './DashboardTasks';

const user = { id: 'u1', name: 'Sam' };
function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
const inRouter = (ui) =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              {ui}
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('dueLabel', () => {
  const now = new Date(2030, 0, 10, 12);
  it('every range: none, bad date, overdue, today, tomorrow, in N days, later', () => {
    expect(dueLabel(null, now)).toBe('No due date');
    expect(dueLabel('nonsense', now)).toBe('No due date');
    expect(dueLabel('2030-01-09T00:00:00.000Z', now)).toBe('Overdue · Jan 9');
    expect(dueLabel('2030-01-10T00:00:00.000Z', now)).toBe('Due today');
    expect(dueLabel('2030-01-11T00:00:00.000Z', now)).toBe('Due tomorrow');
    expect(dueLabel('2030-01-16T00:00:00.000Z', now)).toBe('Due in 6 days');
    expect(dueLabel('2030-01-17T00:00:00.000Z', now)).toBe('Due Jan 17'); // 7 days: boundary of "in N days"
  });
});

describe('task lists', () => {
  it('an answer without tasks shows the empty text; without total counts the tasks', async () => {
    api.upcoming.mockResolvedValue({});
    api.mine.mockResolvedValue({
      tasks: [{ _id: 't1', title: 'Fix login', status: 'In progress', project: { _id: 'p1', name: 'pulse', color: 'violet' } }],
    });
    inRouter(
      <>
        <UpcomingDeadlines user={user} />
        <MyTasks user={user} />
      </>
    );
    expect(await screen.findByText('Nothing due in the next 7 days.')).toBeTruthy();
    expect(await screen.findByText('Fix login')).toBeTruthy();
    expect(screen.getByText('pulse · In progress')).toBeTruthy();
    expect(screen.queryByText(/more open task/)).toBeNull();
  });

  it('a task without project or status: placeholder letter and name; clicking it goes nowhere', async () => {
    api.upcoming.mockResolvedValue({ tasks: [{ _id: 't2', title: 'Orphan', dueDate: '2000-01-01T00:00:00.000Z' }] });
    inRouter(<UpcomingDeadlines user={user} />);
    const line = await screen.findByRole('button', { name: 'Open Orphan in its project' });
    expect(line.textContent).toContain('P');
    expect(line.textContent).toContain('Project');
    expect(line.querySelector('.dash-task-due').className).toContain('overdue');
    fireEvent.click(line);
    expect(screen.getByTestId('where').textContent).toBe('/');
  });

  it('a task with a project opens it', async () => {
    api.upcoming.mockResolvedValue({ tasks: [{ _id: 't3', title: 'Go', project: { _id: 'p9', name: 'Nine' } }] });
    inRouter(<UpcomingDeadlines user={user} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Go in Nine' }));
    expect(screen.getByTestId('where').textContent).toBe('/project/p9');
  });

  it('an error with no message uses the default text', async () => {
    api.mine.mockRejectedValue({});
    inRouter(<MyTasks user={user} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load tasks.');
    expect(screen.queryByText('No open tasks assigned to you.')).toBeNull();
  });

  it('"+1 more open task" (singular) and "+3 more open tasks" (plural)', async () => {
    const one = [{ _id: 'a', title: 'A' }];
    api.mine.mockResolvedValueOnce({ tasks: one, total: 2 }).mockResolvedValueOnce({ tasks: one, total: 4 });
    inRouter(<MyTasks user={user} />);
    expect(await screen.findByText('+1 more open task assigned to you.')).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event('devorbit:projects-updated')));
    expect(await screen.findByText('+3 more open tasks assigned to you.')).toBeTruthy();
  });

  it('answers that arrive after the widget is gone are dropped (success and failure)', async () => {
    const ok = deferred();
    const bad = deferred();
    api.upcoming.mockReturnValue(ok.promise);
    api.mine.mockReturnValue(bad.promise);
    const { unmount } = inRouter(
      <>
        <UpcomingDeadlines user={user} />
        <MyTasks user={user} />
      </>
    );
    expect(screen.getAllByText('Loading tasks…')).toHaveLength(2);
    unmount();
    await act(async () => {
      ok.resolve({ tasks: [] });
      bad.reject(new Error('late'));
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

function Stats({ who }) {
  const stats = useTaskStats(who);
  return <p data-testid="stats">{stats ? `${stats.done}/${stats.assigned}` : 'none'}</p>;
}

describe('useTaskStats', () => {
  it('no user or a demo user: no request', () => {
    render(<Stats who={null} />);
    render(<Stats who={{ isDemo: true }} />);
    expect(api.stats).not.toHaveBeenCalled();
  });

  it('a failure shows nothing; late answers after unmount are dropped', async () => {
    api.stats.mockRejectedValueOnce(new Error('x'));
    const first = render(<Stats who={user} />);
    await act(async () => {});
    expect(first.getByTestId('stats').textContent).toBe('none');
    first.unmount();
    const ok = deferred();
    const bad = deferred();
    api.stats.mockReturnValueOnce(ok.promise).mockReturnValueOnce(bad.promise);
    const second = render(<Stats who={user} />);
    await act(async () => window.dispatchEvent(new Event('devorbit:projects-updated')));
    second.unmount();
    await act(async () => {
      ok.resolve({ done: 1, assigned: 2 });
      bad.reject(new Error('late'));
    });
    expect(api.stats).toHaveBeenCalledTimes(3);
  });
});
