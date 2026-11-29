// [Testing · Sprint 4 · white box] Project dashboard (US-39, FR-15): a bad due date, unknown statuses on due
// and overdue rows, the 403 / default errors, stale answers after a newer request, no live updates, and an
// answer without per-status counts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ dashboardApi: { project: vi.fn() }, taskApi: { subscribe: vi.fn(() => () => {}) } }));
vi.mock('../api', () => ({ dashboardApi: mocks.dashboardApi, taskApi: mocks.taskApi }));

import ProjectDashboard, { daysFromToday } from './ProjectDashboard';

const dashboard = (extra = {}) => ({
  milestones: { total: 0, completed: 0, items: [] },
  tasks: { total: 2, open: 2, done: 0 }, // no byStatus: every open status shows 0
  dueSoon: {
    from: '2026-10-31',
    to: '2026-11-07',
    total: 1,
    tasks: [{ _id: 't1', title: 'Due one', status: 'Archived', dueDate: '2026-11-01T00:00:00Z' }],
  },
  overdue: { total: 1, tasks: [{ _id: 't2', title: 'Late one', status: 'Archived', daysOverdue: 3, dueDate: '2026-10-20T00:00:00Z' }] },
  ...extra,
});
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const subscribe = mocks.taskApi.subscribe;

beforeEach(() => {
  mocks.dashboardApi.project.mockReset();
  mocks.taskApi.subscribe = subscribe;
});
afterEach(() => {
  mocks.taskApi.subscribe = subscribe;
});

describe('ProjectDashboard white box', () => {
  it('daysFromToday: a due date or a "today" that is not a date gives null', () => {
    expect(daysFromToday('nope', '2026-10-31')).toBeNull();
    expect(daysFromToday('2026-11-01T00:00:00Z', 'nope')).toBeNull();
  });

  it('unknown statuses get a plain pill; missing per-status counts show 0', async () => {
    mocks.dashboardApi.project.mockResolvedValue(dashboard());
    render(<ProjectDashboard projectId="p1" />);
    expect(await screen.findByText('Due one')).toBeTruthy();
    for (const label of ['Open task Due one', 'Open overdue task Late one']) {
      expect(within(screen.getByLabelText(label)).getByText('Archived').className.trim()).toBe('pill');
    }
    const counts = [...screen.getByLabelText('Open tasks by status').querySelectorAll('b')].map((b) => b.textContent);
    expect(counts.every((value) => value === '0')).toBe(true);
  });

  it('403 and no message', async () => {
    for (const [error, text] of [
      [{ status: 403 }, 'The project dashboard is visible to project members only.'],
      [{}, 'Could not load the project dashboard.'],
    ]) {
      mocks.dashboardApi.project.mockRejectedValueOnce(error);
      const { unmount } = render(<ProjectDashboard projectId="p1" />);
      expect((await screen.findByRole('alert')).textContent).toContain(text);
      unmount();
    }
  });

  it('an older answer after a newer request is ignored (success and failure)', async () => {
    const first = deferred();
    const second = deferred();
    const third = deferred();
    mocks.dashboardApi.project.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    const { rerender } = render(<ProjectDashboard projectId="p1" refreshKey={0} />);
    rerender(<ProjectDashboard projectId="p1" refreshKey={1} />);
    rerender(<ProjectDashboard projectId="p1" refreshKey={2} />);
    await act(async () => {
      first.resolve(
        dashboard({
          dueSoon: {
            from: '2026-10-31',
            to: '2026-11-07',
            total: 1,
            tasks: [{ _id: 'o', title: 'Old answer', status: 'To do', dueDate: null }],
          },
        })
      );
      second.reject(new Error('old failure'));
    });
    expect(screen.queryByText('Old answer')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
    await act(async () => third.resolve(dashboard()));
    expect(screen.getByText('Due one')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('works without live task updates', async () => {
    mocks.taskApi.subscribe = undefined;
    mocks.dashboardApi.project.mockResolvedValue(dashboard());
    render(<ProjectDashboard projectId="p1" />);
    expect(await screen.findByText('Due one')).toBeTruthy();
  });
});
