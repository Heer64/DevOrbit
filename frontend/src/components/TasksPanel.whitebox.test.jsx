// [Testing · Sprint 2 · white box] Tasks tab (US-21 create, US-22 assign, US-24 status, US-67 edit, US-27/28
// list / board switch with live updates). Written from the coverage report: the status cycle and delete
// buttons, every save path (create, edit, nothing changed, 409 conflict, server error), task links
// (?task=), live task:updated / task:deleted events, filters, read-only roles and saved-view storage.
// KanbanBoard and TaskComments have their own tests, so here they are stubs that expose their props.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const board = vi.hoisted(() => ({ props: null }));
vi.mock('./KanbanBoard', () => ({
  default: (props) => {
    board.props = props;
    return (
      <div data-testid="board">
        {props.tasks.map((task) => (
          <button key={task._id} type="button" onClick={() => props.onOpenTask(task)}>{`card ${task.title}`}</button>
        ))}
      </div>
    );
  },
}));
vi.mock('./TaskComments', () => ({ default: ({ taskId }) => <p>comments for {taskId}</p> }));

import TasksPanel from './TasksPanel';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
const iso = (offset) => new Date(todayUtc + offset * DAY).toISOString();

const sample = () => [
  {
    _id: 't1',
    title: 'Write docs',
    description: 'API reference',
    status: 'To do',
    priority: 'Low',
    label: 'Docs',
    assignee: { _id: 'u1', name: 'Riya Shah' },
    createdBy: 'me',
    dueDate: '2020-01-01T00:00:00.000Z',
    version: 0,
  },
  {
    _id: 't2',
    title: 'Build board',
    status: 'In progress',
    priority: 'High',
    assignee: { _id: 'me', name: 'Me Myself' },
    createdBy: 'me',
    dueDate: iso(0),
    milestone: 'm1',
    version: 2,
  },
  { _id: 't3', title: 'Wait for OAuth', status: 'Blocked', assignee: null, createdBy: 'u1', dueDate: iso(1), version: 1 },
  {
    _id: 't4',
    title: 'Set up repo',
    status: 'Done',
    priority: 'Medium',
    assignee: { _id: 'gone' },
    createdBy: 'u1',
    dueDate: '2020-01-01T00:00:00.000Z',
    milestone: 'm-old',
    version: 4,
  },
  { _id: 't5', title: 'Odd one', status: 'Archived', priority: 'Medium', version: 0 },
];
const members = [
  { userId: 'me', name: 'Me Myself' },
  { userId: 'u1', name: 'Riya Shah' },
];
const milestones = [{ _id: 'm1', title: 'Beta' }];

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const conflictWith = (task) => Object.assign(new Error('Conflict'), { status: 409, response: { data: { task } } });

let api;
let live;
function makeApi(overrides = {}) {
  live = {};
  return {
    list: vi.fn().mockResolvedValue({ tasks: sample() }),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn().mockResolvedValue({}),
    get: vi.fn(),
    comments: vi.fn(),
    subscribe: vi.fn((projectId, onUpdated, onDeleted) => {
      live.updated = onUpdated;
      live.deleted = onDeleted;
      return () => {};
    }),
    ...overrides,
  };
}

const props = (extra = {}) => ({ projectId: 'p1', myRole: 'Owner', currentUserId: 'me', members, milestones, api, ...extra });
const row = (title) => screen.getByText(title).closest('article');
const modalHeading = () => screen.queryByRole('heading', { level: 2 });
const titleInput = () => screen.getByPlaceholderText('What needs to get done?');

beforeEach(() => {
  localStorage.clear();
  api = makeApi();
  board.props = null;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => vi.restoreAllMocks());

async function renderLoaded(extra) {
  const view = render(<TasksPanel {...props(extra)} />);
  await screen.findByText('Write docs');
  return view;
}

describe('loading', () => {
  it('an answer without tasks shows the empty state, with the add button for writers', async () => {
    api.list.mockResolvedValue({});
    const onTasksChange = vi.fn();
    render(<TasksPanel {...props({ onTasksChange })} />);
    expect(await screen.findByText('Break the work into small, clear steps.')).toBeTruthy();
    // The list is drawn before React runs the effect that reports it, so wait for the call (no race).
    await waitFor(() => expect(onTasksChange).toHaveBeenCalledWith([]));
    fireEvent.click(screen.getByText('Add the first task'));
    expect(modalHeading().textContent).toBe('Add a task');
  });

  it('a read-only empty state for non-members', async () => {
    api.list.mockResolvedValue({ tasks: [] });
    render(<TasksPanel {...props({ myRole: null })} />);
    expect(await screen.findByText('Tasks will show up here once the team adds them.')).toBeTruthy();
    expect(screen.getByText('Join this project to add or change tasks.')).toBeTruthy();
    expect(screen.queryByText('Add the first task')).toBeNull();
  });

  it('an error without a message uses the default text; Try again reloads', async () => {
    api.list.mockRejectedValueOnce({});
    render(<TasksPanel {...props()} />);
    expect(await screen.findByText('Could not load tasks.')).toBeTruthy();
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('Write docs')).toBeTruthy();
  });

  it('answers for a project that is no longer shown are dropped (success and failure)', async () => {
    const first = deferred();
    const second = deferred();
    api.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValueOnce({ tasks: [] });
    const { rerender } = render(<TasksPanel {...props()} />);
    rerender(<TasksPanel {...props({ projectId: 'p2' })} />);
    rerender(<TasksPanel {...props({ projectId: 'p3' })} />);
    await act(async () => {
      first.resolve({ tasks: sample() });
      second.reject(new Error('late'));
    });
    expect(screen.queryByText('Write docs')).toBeNull();
    expect(screen.queryByText('late')).toBeNull();
    expect(await screen.findByText('No tasks yet.')).toBeTruthy();
  });
});

describe('list rows', () => {
  it('shows each status, priority fallback, label, overdue, due soon, and assignee avatars', async () => {
    await renderLoaded();
    expect(row('Write docs').querySelector('.task-dot').className).not.toMatch(/done|working|blocked/);
    expect(row('Build board').querySelector('.task-dot').className).toContain('working');
    expect(row('Wait for OAuth').querySelector('.task-dot').className).toContain('blocked');
    expect(row('Set up repo').querySelector('.task-dot').className).toContain('done');
    expect(row('Set up repo').querySelector('b').className).toBe('crossed');
    expect(row('Wait for OAuth').querySelector('.task-label').className).toContain('priority-medium');
    expect(within(row('Write docs')).getByTitle('Label').textContent).toBe('Docs');
    expect(row('Write docs').textContent).toContain('overdue');
    expect(row('Set up repo').textContent).not.toContain('overdue');
    expect(row('Build board').querySelector('.task-due').className).toContain('due-soon');
    expect(row('Wait for OAuth').textContent).toContain('due tomorrow');
    expect(row('Odd one').querySelector('.pill').className.trim()).toBe('pill');
    expect(row('Odd one').textContent).toContain('No due date');
    expect(within(row('Wait for OAuth')).getByTitle('Unassigned')).toBeTruthy();
    expect(within(row('Write docs')).getByTitle('Assigned to Riya Shah')).toBeTruthy();
  });

  it('filters by status, by me, by unassigned, by a member, and by text in title or description', async () => {
    await renderLoaded();
    const status = screen.getByLabelText('Filter by status');
    const assignee = screen.getByLabelText('Filter by assignee');
    fireEvent.change(status, { target: { value: 'Blocked' } });
    expect(screen.queryByText('Write docs')).toBeNull();
    expect(screen.getByText('Wait for OAuth')).toBeTruthy();
    fireEvent.change(status, { target: { value: 'All' } });
    fireEvent.change(assignee, { target: { value: 'me' } });
    expect(screen.getByText('Build board')).toBeTruthy();
    expect(screen.queryByText('Write docs')).toBeNull();
    fireEvent.change(assignee, { target: { value: 'none' } });
    expect(screen.getByText('Wait for OAuth')).toBeTruthy();
    expect(screen.getByText('Odd one')).toBeTruthy();
    expect(screen.queryByText('Build board')).toBeNull();
    fireEvent.change(assignee, { target: { value: 'u1' } });
    expect(screen.getByText('Write docs')).toBeTruthy();
    expect(screen.queryByText('Wait for OAuth')).toBeNull();
    fireEvent.change(assignee, { target: { value: 'All' } });
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'reference' } });
    expect(screen.getByText('Write docs')).toBeTruthy();
    expect(screen.queryByText('Odd one')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'nothing like this' } });
    expect(screen.getByText('No tasks match your filters.')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear filters'));
    expect(screen.getByText('Odd one')).toBeTruthy();
  });
});

describe('status cycle (US-24) and delete', () => {
  it('moves to the next status and tells the page', async () => {
    api.update.mockResolvedValue({ task: { ...sample()[0], status: 'In progress', version: 1 } });
    const onChanged = vi.fn();
    const onNotice = vi.fn();
    await renderLoaded({ onChanged, onNotice });
    await act(async () => fireEvent.click(screen.getByLabelText('Status To do. Move to In progress')));
    expect(api.update).toHaveBeenCalledWith('p1', 't1', { status: 'In progress', version: 0 });
    expect(onChanged).toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith('Task moved to In progress.');
  });

  it('an unknown status cycles to To do; without onChanged / onNotice nothing breaks', async () => {
    api.update.mockResolvedValue({ task: { ...sample()[4], status: 'To do' } });
    await renderLoaded();
    await act(async () => fireEvent.click(screen.getByLabelText('Status Archived. Move to To do')));
    expect(row('Odd one').querySelector('.pill').textContent).toBe('To do');
  });

  it('409: the newer server copy is shown with the conflict message, which can be dismissed', async () => {
    api.update.mockRejectedValue(conflictWith({ ...sample()[0], status: 'Done', version: 7 }));
    await renderLoaded();
    await act(async () => fireEvent.click(screen.getByLabelText('Status To do. Move to In progress')));
    expect(row('Write docs').querySelector('.pill').textContent).toBe('Done');
    expect(screen.getByRole('alert').textContent).toContain('This task was changed by someone else.');
    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a 409 without a copy, or any other error, undoes the move (message or default text)', async () => {
    api.update.mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409 })).mockRejectedValueOnce({});
    await renderLoaded();
    await act(async () => fireEvent.click(screen.getByLabelText('Status To do. Move to In progress')));
    expect(row('Write docs').querySelector('.pill').textContent).toBe('To do');
    expect(screen.getByRole('alert').textContent).toContain('Conflict');
    await act(async () => fireEvent.click(screen.getByLabelText('Status To do. Move to In progress')));
    expect(screen.getByRole('alert').textContent).toContain('Could not update the task status.');
  });

  it('while one task is busy, every status button is disabled', async () => {
    const pending = deferred();
    api.update.mockReturnValue(pending.promise);
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Status To do. Move to In progress'));
    expect(screen.getByLabelText('Status Blocked. Move to Done').disabled).toBe(true);
    expect(row('Write docs').className).toContain('busy');
    await act(async () => pending.resolve({ task: { ...sample()[0], status: 'In progress', version: 1 } }));
    expect(screen.getByLabelText('Status Blocked. Move to Done').disabled).toBe(false);
  });

  it('delete: cancelled, done (notice + onChanged), and failed (message or default)', async () => {
    const onChanged = vi.fn();
    const onNotice = vi.fn();
    api.remove.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Not allowed')).mockRejectedValueOnce({});
    await renderLoaded({ onChanged, onNotice });
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByLabelText('Delete Write docs'));
    expect(api.remove).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByLabelText('Delete Write docs')));
    expect(screen.queryByText('Write docs')).toBeNull();
    expect(onNotice).toHaveBeenCalledWith('Task deleted.');
    expect(onChanged).toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByLabelText('Delete Build board')));
    expect(screen.getByRole('alert').textContent).toContain('Not allowed');
    await act(async () => fireEvent.click(screen.getByLabelText('Delete Build board')));
    expect(screen.getByRole('alert').textContent).toContain('Could not delete the task.');
  });

  it('a Contributor can delete only the tasks they created', async () => {
    await renderLoaded({ myRole: 'Contributor' });
    expect(screen.getByLabelText('Delete Write docs')).toBeTruthy();
    expect(screen.queryByLabelText('Delete Wait for OAuth')).toBeNull();
  });
});

describe('the task form', () => {
  it('a blank title is refused', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Add task'));
    fireEvent.change(titleInput(), { target: { value: '   ' } });
    fireEvent.submit(titleInput().closest('form'));
    expect(screen.getByRole('alert').textContent).toBe('Task title is required.');
  });

  it('create: sends every field (empty ones as null), cannot close while saving, then adds the task', async () => {
    const pending = deferred();
    api.create.mockReturnValue(pending.promise);
    const onCloseTask = vi.fn();
    const onNotice = vi.fn();
    await renderLoaded({ onCloseTask, onNotice });
    fireEvent.click(screen.getByText('Add another task'));
    expect(screen.queryByLabelText('Clear due date')).toBeNull();
    expect(screen.getByText('No due date set.')).toBeTruthy();
    fireEvent.change(titleInput(), { target: { value: '  New task  ' } });
    expect(screen.getByText('12/200')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('e.g. Frontend, Bug, Docs'), { target: { value: ' UI ' } });
    fireEvent.change(screen.getByPlaceholderText('Any detail that helps whoever picks this up'), { target: { value: ' Why ' } });
    fireEvent.click(screen.getByText('Create task'));
    expect(screen.getByText('Saving…')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(modalHeading().textContent).toBe('Add a task');
    await act(async () => pending.resolve({ task: { _id: 't9', title: 'New task', status: 'To do', priority: 'Medium', version: 0 } }));
    expect(api.create).toHaveBeenCalledWith('p1', {
      title: 'New task',
      description: 'Why',
      label: 'UI',
      priority: 'Medium',
      status: 'To do',
      assignee: null,
      dueDate: null,
      milestone: null,
    });
    expect(screen.getByText('New task')).toBeTruthy();
    expect(onNotice).toHaveBeenCalledWith('Task created.');
    expect(onCloseTask).toHaveBeenCalled();
    expect(modalHeading()).toBeNull();
  });

  it('edit with nothing changed just closes; with a change sends only that field and the version', async () => {
    api.update.mockResolvedValue({ task: { ...sample()[0], title: 'Write better docs', version: 1 } });
    const onNotice = vi.fn();
    await renderLoaded({ onNotice });
    fireEvent.click(screen.getByLabelText('Edit Write docs'));
    expect(modalHeading().textContent).toBe('Edit task');
    expect(screen.getByLabelText('Status')).toBeTruthy();
    fireEvent.click(screen.getByText('Save changes'));
    expect(api.update).not.toHaveBeenCalled();
    expect(modalHeading()).toBeNull();
    fireEvent.click(screen.getByLabelText('Edit Write docs'));
    fireEvent.change(titleInput(), { target: { value: 'Write better docs' } });
    await act(async () => fireEvent.click(screen.getByText('Save changes')));
    expect(api.update).toHaveBeenCalledWith('p1', 't1', { title: 'Write better docs', version: 0 });
    expect(screen.getByText('Write better docs')).toBeTruthy();
    expect(onNotice).toHaveBeenCalledWith('Task updated.');
  });

  it('edit 409: the latest version is loaded into the form with an explanation', async () => {
    api.update.mockRejectedValue(conflictWith({ ...sample()[2], title: 'Wait for OAuth (renamed)', version: 9 }));
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Edit Wait for OAuth'));
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'High' } });
    await act(async () => fireEvent.click(screen.getByText('Save changes')));
    expect(screen.getByRole('alert').textContent).toContain('The latest version has been loaded');
    expect(screen.getByText('Wait for OAuth (renamed)')).toBeTruthy();
    expect(modalHeading().textContent).toBe('Edit task');
  });

  it('edit errors: the message, or the default text', async () => {
    api.update.mockRejectedValueOnce(new Error('Task title must be 200 characters or fewer.')).mockRejectedValueOnce({});
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Edit Odd one'));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Done' } });
    await act(async () => fireEvent.click(screen.getByText('Save changes')));
    expect(screen.getByRole('alert').textContent).toContain('200 characters');
    await act(async () => fireEvent.click(screen.getByText('Save changes')));
    expect(screen.getByRole('alert').textContent).toBe('Could not save the task.');
  });

  it('a departed assignee and an old milestone stay visible; (you) marks the current user', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Edit Set up repo'));
    const assignee = screen.getByLabelText('Assignee');
    expect(within(assignee).getByText('Former member (no longer in project)')).toBeTruthy();
    expect(within(assignee).getByText('Me Myself (you)')).toBeTruthy();
    expect(within(screen.getByLabelText(/Milestone/)).getByText('Current milestone')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByLabelText('Edit Build board'));
    expect(within(screen.getByLabelText(/Milestone/)).queryByText('Current milestone')).toBeNull();
    fireEvent.change(screen.getByLabelText(/Milestone/), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Assignee'), { target: { value: 'u1' } });
  });

  it('a departed assignee whose name is known keeps that name', async () => {
    api.list.mockResolvedValue({ tasks: [{ _id: 'x', title: 'Old', status: 'To do', assignee: { _id: 'left', name: 'Lee' } }] });
    render(<TasksPanel {...props({ milestones: [] })} />);
    fireEvent.click(await screen.findByLabelText('Edit Old'));
    expect(screen.getByText('Lee (no longer in project)')).toBeTruthy();
    expect(screen.queryByLabelText(/Milestone/)).toBeNull();
  });

  it('the due-date hint for passed, today, tomorrow and later dates, and Clear', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Edit Write docs'));
    expect(screen.getByText(/has already passed\./)).toBeTruthy();
    const due = screen.getByLabelText(/Due date/, { selector: 'input' });
    fireEvent.change(due, { target: { value: iso(0).slice(0, 10) } });
    expect(screen.getByText(/^Due today \(/)).toBeTruthy();
    fireEvent.change(due, { target: { value: iso(1).slice(0, 10) } });
    expect(screen.getByText(/^Due tomorrow \(/)).toBeTruthy();
    fireEvent.change(due, { target: { value: iso(20).slice(0, 10) } });
    expect(screen.getByText(/, end of day\.$/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Clear due date'));
    expect(screen.getByText('No due date set.')).toBeTruthy();
  });

  it('the modal closes from the backdrop, not from a click inside; onCloseTask is optional', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Add task'));
    fireEvent.click(modalHeading());
    expect(modalHeading()).toBeTruthy();
    fireEvent.click(document.querySelector('.modal-back'));
    expect(modalHeading()).toBeNull();
  });

  it('the page header button (addSignal) opens the form for writers only', async () => {
    const { rerender } = await renderLoaded();
    rerender(<TasksPanel {...props({ addSignal: 1 })} />);
    expect(modalHeading().textContent).toBe('Add a task');
    rerender(<TasksPanel {...props({ addSignal: 1, myRole: 'Viewer' })} />);
    fireEvent.click(screen.getByLabelText('Close'));
    rerender(<TasksPanel {...props({ addSignal: 2, myRole: 'Viewer' })} />);
    expect(modalHeading()).toBeNull();
  });
});

describe('read-only roles and the board view', () => {
  it('a Viewer opens a card as "Task details" with comments, and cannot save', async () => {
    await renderLoaded({ myRole: 'Viewer' });
    expect(screen.getByText('You are a Viewer on this project, so tasks are read-only.')).toBeTruthy();
    expect(screen.getByLabelText('Status To do')).toBeTruthy();
    fireEvent.click(screen.getByText('Board'));
    expect(localStorage.getItem('devorbit_task_view')).toBe('board');
    expect(screen.queryByLabelText('Filter by status')).toBeNull();
    fireEvent.click(screen.getByText('card Write docs'));
    expect(modalHeading().textContent).toBe('Task details');
    expect(screen.getByText('comments for t1')).toBeTruthy();
    expect(screen.queryByText('Save changes')).toBeNull();
    expect(screen.queryByLabelText('Clear due date')).toBeNull();
    fireEvent.submit(titleInput().closest('form'));
    expect(api.update).not.toHaveBeenCalled();
  });

  it('a non-member sees no comments in the task window', async () => {
    await renderLoaded({ myRole: null });
    fireEvent.click(screen.getByText('Board'));
    fireEvent.click(screen.getByText('card Build board'));
    expect(screen.queryByText(/comments for/)).toBeNull();
    fireEvent.click(screen.getByText('List'));
    expect(screen.getByLabelText('Filter by status')).toBeTruthy();
  });

  it('a saved "board" choice is used; the board updates the shared list (even before it loads)', async () => {
    localStorage.setItem('devorbit_task_view', 'board');
    const pending = deferred();
    api.list.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<TasksPanel {...props()} />);
    await act(async () => pending.resolve({ tasks: sample() }));
    expect(screen.getByTestId('board')).toBeTruthy();
    const { onUpdateTasks } = board.props;
    act(() => onUpdateTasks((list) => list.filter((task) => task._id !== 't1')));
    expect(screen.queryByText('card Write docs')).toBeNull();
    // another project is loading (the list is null): the board's updater still gets an empty array
    let seen;
    api.list.mockReturnValueOnce(new Promise(() => {}));
    rerender(<TasksPanel {...props({ projectId: 'p2' })} />);
    act(() =>
      onUpdateTasks((list) => {
        seen = list;
        return list;
      })
    );
    expect(seen).toEqual([]);
  });

  it('when storage is blocked the view still switches (list by default)', async () => {
    vi.spyOn(Object.getPrototypeOf(window.localStorage), 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Object.getPrototypeOf(window.localStorage), 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await renderLoaded();
    expect(screen.getByLabelText('Filter by status')).toBeTruthy();
    fireEvent.click(screen.getByText('Board'));
    expect(screen.getByTestId('board')).toBeTruthy();
  });
});

describe('task links (?task=)', () => {
  it('opens a task in the list; a link cleared then set again opens it again', async () => {
    const { rerender } = await renderLoaded({ openTaskId: 't2' });
    expect(modalHeading().textContent).toBe('Edit task');
    expect(titleInput().value).toBe('Build board');
    fireEvent.click(screen.getByLabelText('Close'));
    rerender(<TasksPanel {...props({ openTaskId: '' })} />);
    rerender(<TasksPanel {...props({ openTaskId: 't2' })} />);
    expect(titleInput().value).toBe('Build board');
  });

  it('a task not in the list is fetched; an answer without a task opens nothing', async () => {
    api.get.mockResolvedValueOnce({ task: { _id: 'far', title: 'Far away', status: 'To do' } }).mockResolvedValueOnce({});
    const { rerender } = await renderLoaded({ openTaskId: 'far' });
    expect(await screen.findByDisplayValue('Far away')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close'));
    rerender(<TasksPanel {...props({ openTaskId: 'empty' })} />);
    await act(async () => {});
    expect(modalHeading()).toBeNull();
  });

  it('a failed fetch, or an api without get(), shows a dismissable error', async () => {
    api.get.mockRejectedValue(new Error('403'));
    const first = await renderLoaded({ openTaskId: 'secret' });
    expect((await screen.findByRole('alert')).textContent).toContain('That task no longer exists or you cannot open it.');
    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(screen.queryByRole('alert')).toBeNull();
    first.unmount();
    api = makeApi({ get: undefined });
    await renderLoaded({ openTaskId: 'gone' });
    expect((await screen.findByRole('alert')).textContent).toContain('That task no longer exists.');
  });
});

describe('live updates (task:updated / task:deleted)', () => {
  it('events before the list loads are ignored; afterwards they update and remove tasks', async () => {
    const pending = deferred();
    api.list.mockReturnValueOnce(pending.promise);
    render(<TasksPanel {...props()} />);
    act(() => live.updated({ _id: 'early', title: 'Early', version: 1 }));
    act(() => live.deleted('t1'));
    await act(async () => pending.resolve({ tasks: sample() }));
    expect(screen.queryByText('Early')).toBeNull();
    act(() => live.updated({ ...sample()[0], title: 'Docs v2', version: 1 }));
    expect(screen.getByText('Docs v2')).toBeTruthy();
    act(() => live.deleted('t3'));
    expect(screen.queryByText('Wait for OAuth')).toBeNull();
  });

  it('the open task deleted by someone else closes with a notice; other open windows stay', async () => {
    const onCloseTask = vi.fn();
    const onNotice = vi.fn();
    await renderLoaded({ onCloseTask, onNotice });
    fireEvent.click(screen.getByLabelText('Add task'));
    act(() => live.deleted('t1'));
    expect(modalHeading().textContent).toBe('Add a task');
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByLabelText('Edit Build board'));
    act(() => live.deleted('t4'));
    expect(modalHeading().textContent).toBe('Edit task');
    act(() => live.deleted('t2'));
    expect(modalHeading()).toBeNull();
    expect(onCloseTask).toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith('That task was deleted by another member.');
  });

  it('the open task deleted elsewhere also closes without onCloseTask / onNotice', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByLabelText('Edit Build board'));
    act(() => live.deleted('t2'));
    expect(modalHeading()).toBeNull();
  });

  it('an api without subscribe() (the demo api) works without live updates', async () => {
    api = makeApi({ subscribe: undefined });
    await renderLoaded();
    expect(screen.getByText('Write docs')).toBeTruthy();
  });
});

// ================================================================ final coverage pass (run 5 -> 100 %)

describe('odd task records and answers after a project switch', () => {
  it('a due date that is not a date reads "No due date"', async () => {
    api.list.mockResolvedValue({ tasks: [{ _id: 't7', title: 'Bad date', status: 'To do', dueDate: 'not-a-date', version: 0 }] });
    render(<TasksPanel {...props()} />);
    const line = (await screen.findByText('Bad date')).closest('article');
    expect(line.querySelector('.task-due').textContent).toBe('No due date');
    expect(line.querySelector('.task-due').className).not.toContain('overdue');
  });

  it('editing a stored task without a title or status starts from "" and "To do"', async () => {
    api.list.mockResolvedValue({ tasks: [{ _id: 't8', priority: 'Low', version: 0 }] });
    render(<TasksPanel {...props()} />);
    fireEvent.click(await screen.findByLabelText('Edit undefined'));
    expect(modalHeading().textContent).toBe('Edit task');
    expect(titleInput().value).toBe('');
    expect(screen.getByLabelText('Status').value).toBe('To do');
  });

  it('a status change answered after switching project does not bring the old task back', async () => {
    const pending = deferred();
    const nextList = deferred();
    api.update.mockReturnValue(pending.promise);
    api.list.mockResolvedValueOnce({ tasks: sample() }).mockReturnValueOnce(nextList.promise);
    const { rerender } = await renderLoaded();
    fireEvent.click(screen.getByLabelText('Status To do. Move to In progress'));
    rerender(<TasksPanel {...props({ projectId: 'p2' })} />);
    await act(async () => pending.resolve({ task: { ...sample()[0], status: 'In progress', version: 1 } }));
    expect(screen.queryByText('Write docs')).toBeNull(); // (old || []).map(...) on the empty list
    await act(async () => nextList.resolve({ tasks: [] }));
    expect(screen.getByText('No tasks yet.')).toBeTruthy();
  });

  it('a delete answered after switching project leaves the new (still loading) list alone', async () => {
    const pending = deferred();
    const nextList = deferred();
    api.remove.mockReturnValue(pending.promise);
    api.list.mockResolvedValueOnce({ tasks: sample() }).mockReturnValueOnce(nextList.promise);
    const { rerender } = await renderLoaded();
    fireEvent.click(screen.getByLabelText('Delete Write docs'));
    rerender(<TasksPanel {...props({ projectId: 'p2' })} />);
    await act(async () => pending.resolve({}));
    await act(async () => nextList.resolve({ tasks: [{ _id: 'n1', title: 'Other project task', status: 'To do', version: 0 }] }));
    expect(screen.getByText('Other project task')).toBeTruthy();
    expect(screen.queryByText('Write docs')).toBeNull();
  });

  it('a task created just before switching project is added to the empty list, then replaced by the new list', async () => {
    const pending = deferred();
    const nextList = deferred();
    api.create.mockReturnValue(pending.promise);
    api.list.mockResolvedValueOnce({ tasks: sample() }).mockReturnValueOnce(nextList.promise);
    const { rerender } = await renderLoaded();
    fireEvent.click(screen.getByText('Add another task'));
    fireEvent.change(titleInput(), { target: { value: 'Made in p1' } });
    fireEvent.click(screen.getByText('Create task'));
    rerender(<TasksPanel {...props({ projectId: 'p2' })} />);
    await act(async () => pending.resolve({ task: { _id: 't9', title: 'Made in p1', status: 'To do', version: 0 } }));
    await act(async () => nextList.resolve({ tasks: [] }));
    expect(screen.queryByText('Made in p1')).toBeNull();
    expect(screen.getByText('No tasks yet.')).toBeTruthy();
  });
});
