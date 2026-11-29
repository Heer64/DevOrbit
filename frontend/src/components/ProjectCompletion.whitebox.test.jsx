// [Testing · Sprint 4 · white box] Complete / reopen a project (US-15, FR-21): the date helper with a bad date,
// Cancel (and Cancel while saving), reopening, and a failure without a message.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const api = vi.hoisted(() => ({ complete: vi.fn(), reopen: vi.fn() }));
vi.mock('../api', () => ({ projectCompletionApi: api }));

import ProjectCompletion, { formatCompletedOn } from './ProjectCompletion';

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  api.complete.mockReset();
  api.reopen.mockReset();
});

describe('ProjectCompletion white box', () => {
  it('formatCompletedOn: nothing and a date that is not a date both give ""', () => {
    expect(formatCompletedOn('')).toBe('');
    expect(formatCompletedOn('not a date')).toBe('');
  });

  it('Cancel closes the dialog; while saving it does not', async () => {
    const pending = deferred();
    api.complete.mockReturnValue(pending.promise);
    render(<ProjectCompletion projectId="p1" status="Planning" myRole="Owner" />);
    fireEvent.click(screen.getByText('Mark as completed'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByText('Mark as completed'));
    fireEvent.click(screen.getAllByText('Mark as completed')[1]);
    fireEvent.click(document.querySelector('.modal-back')); // backdrop: close() while busy is ignored
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await act(async () => pending.resolve({ project: { status: 'Completed' } }));
    expect(screen.queryByRole('alertdialog')).toBeNull(); // no onChanged / onNotice given: still fine
  });

  it('reopening a Completed project tells the page "Project reopened."', async () => {
    api.reopen.mockResolvedValue({ project: { status: 'In progress' } });
    const onNotice = vi.fn();
    const onChanged = vi.fn();
    render(<ProjectCompletion projectId="p1" status="Completed" myRole="Owner" onNotice={onNotice} onChanged={onChanged} />);
    fireEvent.click(screen.getByText('Reopen project'));
    await act(async () => fireEvent.click(screen.getAllByText('Reopen project')[1]));
    expect(onNotice).toHaveBeenCalledWith('Project reopened.');
    expect(onChanged).toHaveBeenCalledWith({ status: 'In progress' });
  });

  it('a failure without a message shows the default text', async () => {
    api.complete.mockRejectedValue({});
    render(<ProjectCompletion projectId="p1" status="In progress" myRole="Owner" />);
    fireEvent.click(screen.getByText('Mark as completed'));
    await act(async () => fireEvent.click(screen.getAllByText('Mark as completed')[1]));
    expect(screen.getByRole('alert').textContent).toBe('Could not update the project status.');
  });
});
