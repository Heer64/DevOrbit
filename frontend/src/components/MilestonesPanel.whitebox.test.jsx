// [Testing · Sprint 2 · white box] Milestones tab (US-25 create/edit/delete, US-26 progress per milestone).
// Before this file the panel had no unit test at all (0 % in the coverage report): it was only reached by
// the Playwright E2E run, which Vitest does not count. Every decision is driven here: the three colour
// tones, role-based controls, the form (new / edit / validation / server error), delete (confirm / cancel /
// error) and the task list under each milestone (open / close / empty / failed).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), tasks: vi.fn() }));
vi.mock('../api', () => ({ milestoneApi: api }));

import MilestonesPanel from './MilestonesPanel';

const DAY = 24 * 60 * 60 * 1000;
const past = new Date(Date.now() - 10 * DAY).toISOString();
const future = new Date(Date.now() + 30 * DAY).toISOString();

const done = {
  _id: 'm1',
  title: 'Alpha',
  description: 'First cut',
  dueDate: past,
  completed: true,
  progress: 100,
  doneCount: 1,
  taskCount: 1,
};
const late = { _id: 'm2', title: 'Beta', description: '', dueDate: past, completed: false, progress: 50, doneCount: 1, taskCount: 2 };
const ahead = { _id: 'm3', title: 'Launch', dueDate: future, completed: false, progress: 0, doneCount: 0, taskCount: 0 };
const undated = { _id: 'm4', title: 'Someday', dueDate: null, completed: false, progress: 0, doneCount: 0, taskCount: 3 };

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.list.mockResolvedValue({ milestones: [done, late, ahead, undated] });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const rowOf = (title) => screen.getByText(title).closest('.milestone');

describe('reading milestones', () => {
  it('shows a loading state, then every milestone with its tone, date and task count', async () => {
    render(<MilestonesPanel projectId="p1" myRole="Viewer" />);
    expect(screen.getByText('Loading milestones…')).toBeTruthy();
    await screen.findByText('Alpha');
    expect(rowOf('Alpha').querySelector('.milestone-status').className).toContain('green');
    expect(rowOf('Beta').querySelector('.milestone-status').className).toContain('orange');
    expect(rowOf('Beta').textContent).toContain('overdue');
    expect(rowOf('Launch').querySelector('.milestone-status').className).toContain('violet');
    expect(rowOf('Someday').textContent).toContain('No due date');
    expect(rowOf('Alpha').textContent).toContain('First cut · ');
    expect(rowOf('Alpha').textContent).toContain('1 of 1 task done');
    expect(rowOf('Beta').textContent).toContain('1 of 2 tasks done');
    expect(screen.queryByText('New milestone')).toBeNull();
    expect(screen.queryByLabelText('Edit Alpha')).toBeNull();
  });

  it('an empty list says so, with a hint for managers only', async () => {
    api.list.mockResolvedValue({});
    const { unmount } = render(<MilestonesPanel projectId="p1" myRole="Contributor" />);
    expect(await screen.findByText('No milestones yet.')).toBeTruthy();
    unmount();
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    expect(await screen.findByText(/Create one, then attach tasks/)).toBeTruthy();
  });

  it('a failed load shows the error and "Try again" reloads', async () => {
    api.list.mockRejectedValueOnce(new Error('Server is down'));
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Server is down');
    expect(screen.queryByText(/No milestones yet/)).toBeNull();
    fireEvent.click(screen.getByText('Try again'));
    await screen.findByText('Alpha');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a failed load without a message uses the default text', async () => {
    api.list.mockRejectedValueOnce({});
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load milestones.');
  });

  it('switching project shows loading again; a new refreshKey reloads', async () => {
    const { rerender } = render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    await screen.findByText('Alpha');
    rerender(<MilestonesPanel projectId="p1" myRole="Owner" refreshKey={1} />);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    rerender(<MilestonesPanel projectId="p2" myRole="Owner" refreshKey={1} />);
    expect(screen.getByText('Loading milestones…')).toBeTruthy();
    await screen.findByText('Alpha');
    expect(api.list).toHaveBeenLastCalledWith('p2');
  });
});

describe('tasks under a milestone', () => {
  it('opens (loading, then the tasks, Done ones crossed out) and closes again', async () => {
    let resolve;
    api.tasks.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    render(<MilestonesPanel projectId="p1" myRole="Viewer" />);
    await screen.findByText('Beta');
    const toggle = within(rowOf('Beta')).getByRole('button', { expanded: false });
    fireEvent.click(toggle);
    expect(screen.getByText('Loading tasks…')).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await act(async () =>
      resolve({
        tasks: [
          { _id: 't1', title: 'Write docs', status: 'Done' },
          { _id: 't2', title: 'Ship', status: 'To do' },
        ],
      })
    );
    expect(screen.getByText('Write docs').className).toBe('crossed');
    expect(screen.getByText('Ship').className).toBe('');
    fireEvent.click(toggle);
    expect(screen.queryByText('Write docs')).toBeNull();
  });

  it('no tasks, or a failed request, both show "No tasks attached yet."', async () => {
    api.tasks.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('x'));
    render(<MilestonesPanel projectId="p1" myRole="Viewer" />);
    await screen.findByText('Alpha');
    fireEvent.click(within(rowOf('Launch')).getByText(/0 of 0 tasks done/));
    expect(await screen.findByText('No tasks attached yet.')).toBeTruthy();
    fireEvent.click(within(rowOf('Someday')).getByText(/0 of 3 tasks done/));
    expect(await screen.findByText('No tasks attached yet.')).toBeTruthy();
    expect(api.tasks).toHaveBeenLastCalledWith('p1', 'm4');
  });
});

describe('managing milestones (Owner and Admin)', () => {
  it('a blank title is refused without calling the server', async () => {
    render(<MilestonesPanel projectId="p1" myRole="Admin" />);
    fireEvent.click(await screen.findByText('New milestone'));
    expect(screen.getByRole('heading', { name: 'New milestone' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } });
    fireEvent.submit(screen.getByLabelText('Title').closest('form'));
    expect(screen.getByRole('alert').textContent).toBe('Give the milestone a title.');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('creates a milestone (trimmed, empty date sent as null), shows the notice, reloads and calls onChange', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finish;
    api.create.mockReturnValue(
      new Promise((r) => {
        finish = r;
      })
    );
    const onChange = vi.fn();
    render(<MilestonesPanel projectId="p1" myRole="Owner" onChange={onChange} />);
    fireEvent.click(await screen.findByText('New milestone'));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '  MVP  ' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: ' Demo day ' } });
    fireEvent.click(screen.getByText('Create milestone'));
    expect(screen.getByText('Saving…').disabled).toBe(true);
    await act(async () => finish({}));
    expect(api.create).toHaveBeenCalledWith('p1', { title: 'MVP', description: 'Demo day', dueDate: null });
    expect((await screen.findByRole('status')).textContent).toBe('Milestone created.');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: 'New milestone' })).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('edits a milestone: the form is pre-filled (date as YYYY-MM-DD) and the update is sent', async () => {
    api.update.mockResolvedValue({});
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    fireEvent.click(await screen.findByLabelText('Edit Launch'));
    expect(screen.getByRole('heading', { name: 'Edit milestone' })).toBeTruthy();
    expect(screen.getByLabelText('Title').value).toBe('Launch');
    expect(screen.getByLabelText('Description').value).toBe('');
    expect(screen.getByLabelText('Due date').value).toBe(future.slice(0, 10));
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2031-01-15' } });
    fireEvent.click(screen.getByText('Save changes'));
    await screen.findByText('Milestone saved.');
    expect(api.update).toHaveBeenCalledWith('p1', 'm3', { title: 'Launch', description: '', dueDate: '2031-01-15' });
  });

  it('editing an undated milestone with a description pre-fills an empty date', async () => {
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    fireEvent.click(await screen.findByLabelText('Edit Alpha'));
    expect(screen.getByLabelText('Description').value).toBe('First cut');
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByLabelText('Edit Someday'));
    expect(screen.getByLabelText('Due date').value).toBe('');
  });

  it('a server error keeps the form open with its message, or the default text', async () => {
    api.update.mockRejectedValueOnce(new Error('Milestone title must be 120 characters or fewer.')).mockRejectedValueOnce({});
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    fireEvent.click(await screen.findByLabelText('Edit Beta'));
    fireEvent.click(screen.getByText('Save changes'));
    expect((await screen.findByRole('alert')).textContent).toContain('120 characters');
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save the milestone.'));
    expect(screen.getByText('Save changes').disabled).toBe(false);
  });

  it('the modal closes from the backdrop and the X, but not from a click inside the form', async () => {
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    fireEvent.click(await screen.findByText('New milestone'));
    fireEvent.click(screen.getByRole('heading', { name: 'New milestone' }));
    expect(screen.getByRole('heading', { name: 'New milestone' })).toBeTruthy();
    fireEvent.click(document.querySelector('.modal-back'));
    expect(screen.queryByRole('heading', { name: 'New milestone' })).toBeNull();
    fireEvent.click(screen.getByText('New milestone'));
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByRole('heading', { name: 'New milestone' })).toBeNull();
  });

  it('delete: cancelled confirm does nothing; confirmed delete of the open milestone closes its task list', async () => {
    api.tasks.mockResolvedValue({ tasks: [] });
    api.remove.mockResolvedValue({});
    const onChange = vi.fn();
    render(<MilestonesPanel projectId="p1" myRole="Owner" onChange={onChange} />);
    await screen.findByText('Beta');
    fireEvent.click(within(rowOf('Beta')).getByText(/tasks done/));
    await screen.findByText('No tasks attached yet.');
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByLabelText('Delete Beta'));
    expect(api.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Delete Beta'));
    expect(await screen.findByText('Milestone deleted.')).toBeTruthy();
    expect(api.remove).toHaveBeenCalledWith('p1', 'm2');
    expect(screen.queryByText('No tasks attached yet.')).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });

  it('delete of a closed milestone without onChange; a failed delete shows the message or the default', async () => {
    api.remove
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('Only project Owners and Admins can manage milestones.'))
      .mockRejectedValueOnce({});
    render(<MilestonesPanel projectId="p1" myRole="Owner" />);
    fireEvent.click(await screen.findByLabelText('Delete Alpha'));
    await screen.findByText('Milestone deleted.');
    fireEvent.click(screen.getByLabelText('Delete Launch'));
    expect((await screen.findByRole('alert')).textContent).toContain('Only project Owners');
    fireEvent.click(screen.getByText('Try again'));
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByLabelText('Delete Launch'));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not delete the milestone.');
  });
});
