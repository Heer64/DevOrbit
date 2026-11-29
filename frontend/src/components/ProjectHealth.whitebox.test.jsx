// [Testing · Sprint 4 · white box] Project health (US-40, FR-22): helper edges, the 403 / message / default
// errors, an error shown over older numbers, a stale answer arriving after a newer request, an API without
// live updates, an unknown status and activity level.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ healthApi: { project: vi.fn() }, taskApi: { subscribe: vi.fn(() => () => {}) } }));
vi.mock('../api', () => ({ healthApi: mocks.healthApi, taskApi: mocks.taskApi }));

import ProjectHealth, { formatDay, levelHint } from './ProjectHealth';

const health = (extra = {}) => ({
  overdue: {
    total: 1,
    tasks: [{ _id: 't1', title: 'Late', status: 'Archived', daysOverdue: 1, dueDate: '2026-10-01T00:00:00Z', assignee: null }],
  },
  blocked: { total: 0, tasks: [] },
  activity: { level: 'Unknown', count: 1, days: 7 },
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
  mocks.healthApi.project.mockReset();
  mocks.taskApi.subscribe = subscribe;
});
afterEach(() => {
  mocks.taskApi.subscribe = subscribe;
});

describe('helpers', () => {
  it('formatDay with a bad date; levelHint without activity, thresholds or days', () => {
    expect(formatDay('nope')).toBe('');
    expect(levelHint(null)).toBe('');
    expect(levelHint({})).toBe('Low < 5 · Medium 5–20 · High > 20 events in 7 days');
  });
});

describe('ProjectHealth white box', () => {
  it('an unknown status gets a plain pill and an unknown level the blue tone', async () => {
    mocks.healthApi.project.mockResolvedValue(health());
    render(<ProjectHealth projectId="p1" />);
    expect(await screen.findByText('Late')).toBeTruthy();
    expect(screen.getByText('Archived').className.trim()).toBe('pill');
    expect(document.querySelector('.event-icon.blue')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Open task Late')); // no onOpenTask: nothing breaks
  });

  it('403, a message and no message', async () => {
    const cases = [
      [{ status: 403 }, 'Project health is visible to the project Owner and Admins only.'],
      [new Error('Busy'), 'Busy'],
      [{}, 'Could not load project health.'],
    ];
    for (const [error, text] of cases) {
      mocks.healthApi.project.mockRejectedValueOnce(error);
      const { unmount } = render(<ProjectHealth projectId="p1" />);
      expect((await screen.findByRole('alert')).textContent).toContain(text);
      unmount();
    }
  });

  it('a failed refresh keeps the last numbers and says so', async () => {
    mocks.healthApi.project.mockResolvedValueOnce(health()).mockRejectedValueOnce(new Error('Offline'));
    render(<ProjectHealth projectId="p1" />);
    await screen.findByText('Late');
    await act(async () => fireEvent.click(screen.getByLabelText('Refresh project health')));
    expect(screen.getByRole('alert').textContent).toContain('Showing the last loaded numbers. Offline');
    expect(screen.getByText('Late')).toBeTruthy();
  });

  it('an older answer that arrives after a newer request is ignored (success and failure)', async () => {
    const first = deferred();
    const second = deferred();
    const third = deferred();
    mocks.healthApi.project.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    const { rerender } = render(<ProjectHealth projectId="p1" refreshKey={0} />);
    rerender(<ProjectHealth projectId="p1" refreshKey={1} />);
    rerender(<ProjectHealth projectId="p1" refreshKey={2} />);
    await act(async () => {
      first.resolve(
        health({ overdue: { total: 1, tasks: [{ _id: 'old', title: 'Old answer', status: 'To do', daysOverdue: 2, dueDate: null }] } })
      );
      second.reject(new Error('old failure'));
    });
    expect(screen.queryByText('Old answer')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy(); // still loading the newest one
    await act(async () => third.resolve(health()));
    expect(screen.getByText('Late')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('works without live task updates', async () => {
    mocks.taskApi.subscribe = undefined;
    mocks.healthApi.project.mockResolvedValue(health());
    render(<ProjectHealth projectId="p1" />);
    expect(await screen.findByText('Late')).toBeTruthy();
  });
});
