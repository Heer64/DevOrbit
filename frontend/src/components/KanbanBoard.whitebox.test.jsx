// [Testing · Sprint 2 · white box] Kanban board (US-24, US-27, US-28): the branches the black-box board tests
// cannot reach in jsdom. jsdom has no real pointer dragging, so @dnd-kit's hooks are replaced by controllable
// fakes and the DndContext callbacks (drag start / end / cancel) are called directly, exactly as dnd-kit calls
// them in a browser. Also: the 409 conflict without a server copy, errors without a message, the toast timer
// and Dismiss button, the "just dragged" click guard, Enter to open, and card display fallbacks.
import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const dnd = vi.hoisted(() => ({ context: null, overStatus: '', dragging: '', transform: null, listeners: undefined }));

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    DndContext: (props) => {
      dnd.context = props;
      return props.children;
    },
    useDroppable: ({ id }) => ({ setNodeRef: () => {}, isOver: dnd.overStatus === id }),
    useDraggable: ({ id }) => ({
      attributes: {},
      listeners: dnd.listeners,
      setNodeRef: () => {},
      transform: dnd.dragging === id ? dnd.transform : null,
      isDragging: dnd.dragging === id,
    }),
  };
});
vi.mock('./celebrate', () => ({ celebrateTask: vi.fn() }));

import KanbanBoard from './KanbanBoard';

const today = new Date();
const todayIso = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())).toISOString();
const tasks = () => [
  {
    _id: 't1',
    title: 'No priority',
    status: 'To do',
    version: 0,
    assignee: { _id: 'stranger', name: 'Ex Member' },
    label: 'docs',
    dueDate: 'not a date',
  },
  { _id: 't2', title: 'Due today', status: 'In progress', priority: 'High', version: 1, assignee: null, dueDate: todayIso },
  { _id: 't3', title: 'Late', status: 'Blocked', priority: 'Low', version: 2, assignee: null, dueDate: '2020-01-01' },
];

function Harness({ api, canMove = true, onOpenTask = vi.fn(), members = [] }) {
  const [list, setList] = useState(tasks);
  const update = useCallback((updater) => setList((old) => updater(old)), []);
  return (
    <KanbanBoard projectId="p1" tasks={list} api={api} canMove={canMove} onUpdateTasks={update} onOpenTask={onOpenTask} members={members} />
  );
}

const columnOf = (title) => screen.getByText(title).closest('section').getAttribute('aria-label');
const card = (title) => screen.getByText(title).closest('article');
const conflict = (data = {}) => Object.assign(new Error('Conflict'), { status: 409, response: { data } });

beforeEach(() => {
  Object.assign(dnd, { context: null, overStatus: '', dragging: '', transform: null, listeners: undefined });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('dragging (dnd-kit callbacks)', () => {
  it('dropping a card on another column moves it; dropping outside any column does nothing', async () => {
    const api = { updateStatus: vi.fn().mockResolvedValue({ task: { ...tasks()[0], status: 'Done', version: 1 } }) };
    render(<Harness api={api} />);
    act(() => dnd.context.onDragStart({ active: { id: 't1' } }));
    act(() => dnd.context.onDragEnd({ active: { id: 't1' }, over: null }));
    expect(api.updateStatus).not.toHaveBeenCalled();
    await act(async () => dnd.context.onDragEnd({ active: { id: 't1' }, over: { id: 'Done' } }));
    expect(api.updateStatus).toHaveBeenCalledWith('p1', 't1', { status: 'Done', version: 0 });
    expect(columnOf('No priority')).toBe('Done column');
  });

  it('a click right after a drag does not open the card; after the drag settles it does', async () => {
    vi.useFakeTimers();
    const onOpenTask = vi.fn();
    render(<Harness api={{}} onOpenTask={onOpenTask} />);
    act(() => dnd.context.onDragStart({ active: { id: 't2' } }));
    act(() => dnd.context.onDragCancel());
    fireEvent.click(card('Due today'));
    expect(onOpenTask).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(0));
    fireEvent.click(card('Due today'));
    expect(onOpenTask).toHaveBeenCalledTimes(1);
  });

  it('the dragged card follows the pointer and the column under it is highlighted', () => {
    dnd.dragging = 't2';
    dnd.transform = { x: 12, y: -4 };
    dnd.overStatus = 'Done';
    render(<Harness api={{}} />);
    expect(card('Due today').className).toContain('dragging');
    expect(card('Due today').style.transform).toBe('translate3d(12px, -4px, 0)');
    expect(screen.getByRole('region', { name: 'Done column' }).className).toContain('over');
  });
});

describe('keyboard', () => {
  it('Enter opens the card; other keys go to dnd-kit when it listens, and are ignored when it does not', () => {
    const onOpenTask = vi.fn();
    const onKeyDown = vi.fn();
    const { unmount } = render(<Harness api={{}} onOpenTask={onOpenTask} />);
    fireEvent.keyDown(card('Late'), { key: 'Enter' });
    expect(onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ _id: 't3' }));
    fireEvent.keyDown(card('Late'), { key: ' ' }); // no listeners at all: nothing happens
    unmount();
    dnd.listeners = {};
    const second = render(<Harness api={{}} />);
    fireEvent.keyDown(card('Late'), { key: ' ' }); // listeners without onKeyDown
    second.unmount();
    dnd.listeners = { onKeyDown };
    render(<Harness api={{}} />);
    fireEvent.keyDown(card('Late'), { key: ' ' });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });
});

describe('failed moves', () => {
  it('409 without the server copy and no get(): the card goes back and the conflict is shown', async () => {
    const api = { updateStatus: vi.fn().mockRejectedValue(conflict()) };
    render(<Harness api={api} />);
    await act(async () => fireEvent.change(screen.getByLabelText('Move Late to'), { target: { value: 'Done' } }));
    expect(columnOf('Late')).toBe('Blocked column');
    expect(screen.getByRole('alert').textContent).toContain('This task was changed by someone else.');
  });

  it('409 where get() also fails: the card goes back', async () => {
    const api = { updateStatus: vi.fn().mockRejectedValue(conflict()), get: vi.fn().mockRejectedValue(new Error('offline')) };
    render(<Harness api={api} />);
    await act(async () => fireEvent.change(screen.getByLabelText('Move Late to'), { target: { value: 'To do' } }));
    expect(api.get).toHaveBeenCalledWith('p1', 't3');
    expect(columnOf('Late')).toBe('Blocked column');
  });

  it('an error without a message: default text; the toast clears itself after 6 s, or on Dismiss', async () => {
    vi.useFakeTimers();
    const api = { updateStatus: vi.fn().mockRejectedValue({}) };
    render(<Harness api={api} />);
    await act(async () => fireEvent.change(screen.getByLabelText('Move Late to'), { target: { value: 'Done' } }));
    expect(screen.getByRole('alert').textContent).toContain('Could not move the task. It was moved back.');
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.change(screen.getByLabelText('Move Late to'), { target: { value: 'Done' } }));
    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a move to an unknown status, or to the same status, is not sent', async () => {
    const api = { updateStatus: vi.fn() };
    render(<Harness api={api} />);
    act(() => dnd.context.onDragEnd({ active: { id: 't3' }, over: { id: 'Archived' } }));
    act(() => dnd.context.onDragEnd({ active: { id: 't3' }, over: { id: 'Blocked' } }));
    act(() => dnd.context.onDragEnd({ active: { id: 'gone' }, over: { id: 'Done' } }));
    expect(api.updateStatus).not.toHaveBeenCalled();
  });
});

describe('card display fallbacks', () => {
  it('no priority shows Medium; a custom label; a bad date shows "No due date"; due today and overdue', () => {
    render(<Harness api={{}} />);
    const first = within(card('No priority'));
    expect(first.getByText('Medium')).toBeTruthy();
    expect(first.getByTitle('Label').textContent).toBe('docs');
    expect(card('No priority').textContent).toContain('No due date');
    expect(card('Due today').querySelector('.task-due').className).toContain('due-soon');
    expect(card('Due today').textContent).toContain('due today');
    expect(card('Late').textContent).toContain('overdue');
  });

  it('an assignee who is no longer a member still gets an avatar (first colour)', () => {
    render(<Harness api={{}} members={[{ userId: 'someone', name: 'Someone' }]} />);
    expect(within(card('No priority')).getByText('EM')).toBeTruthy();
  });
});
