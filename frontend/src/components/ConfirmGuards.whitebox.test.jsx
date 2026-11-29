// [Testing · Sprints 1 and 4 · white box] The "not while saving" guards and the fallback answers of the two
// panels that confirm with ConfirmDialog: TeamPanel (US-09, with the Sprint 3 remove / leave and Sprint 7
// transfer dialogs in the same component) and ProjectCompletion (US-15).
//
// The real ConfirmDialog already disables Cancel, the close button, Escape and the backdrop while busy, so
// through it the components' own `if (!busy)` guard can never be reached. Here ConfirmDialog is a stub whose
// Cancel button always calls onCancel, which isolates the component and drives that guard directly
// (ConfirmDialog has its own tests). Written from the run-5 coverage report.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  projectApi: { members: vi.fn(), removeMember: vi.fn(), setMemberRole: vi.fn(), transferOwnership: vi.fn() },
  projectCompletionApi: { complete: vi.fn(), reopen: vi.fn() },
}));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), ...mocks }));
vi.mock('./ConfirmDialog', () => ({
  default: ({ open, title, confirmLabel = 'OK', busy, error, onConfirm, onCancel }) =>
    open ? (
      <div role="alertdialog" aria-label={title}>
        {error && <p role="alert">{error}</p>}
        <button type="button" onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" onClick={onCancel}>
          {busy ? 'Cancel (busy)' : 'Cancel'}
        </button>
      </div>
    ) : null,
}));

import TeamPanel from './TeamPanel';
import ProjectCompletion from './ProjectCompletion';

const team = [
  { userId: 'o1', name: 'Nia Owner', username: 'nia', role: 'Owner', avatarUrl: '' },
  { userId: 'a1', name: 'Ari Admin', username: 'ari', role: 'Admin', avatarUrl: '' },
  { userId: 'c1', name: 'Leo Contributor', username: 'leo', role: 'Contributor', avatarUrl: '' },
];

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const dialog = () => screen.getByRole('alertdialog');

beforeEach(() => {
  for (const group of Object.values(mocks)) for (const fn of Object.values(group)) fn.mockReset();
  mocks.projectApi.members.mockResolvedValue({ members: team });
});

describe('TeamPanel: guards and answers without a members list', () => {
  it('Cancel while a removal is saving is ignored; an answer without members empties the list', async () => {
    const pending = deferred();
    mocks.projectApi.removeMember.mockReturnValue(pending.promise);
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    fireEvent.click(await screen.findByLabelText('Remove Leo Contributor'));
    fireEvent.click(within(dialog()).getByText('Remove member'));
    fireEvent.click(within(dialog()).getByText('Cancel (busy)')); // closeConfirm() while busy
    expect(dialog().getAttribute('aria-label')).toBe('Remove Leo Contributor?');
    await act(async () => pending.resolve({}));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Leo Contributor was removed from the project.');
    expect(screen.queryByText('Ari Admin')).toBeNull(); // result.members missing -> []
  });

  it('a removal that fails without a message shows the default text inside the dialog', async () => {
    mocks.projectApi.removeMember.mockRejectedValue({});
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    fireEvent.click(await screen.findByLabelText('Remove Leo Contributor'));
    await act(async () => fireEvent.click(within(dialog()).getByText('Remove member')));
    expect(within(dialog()).getByRole('alert').textContent).toBe('Could not remove this member.');
  });

  it('a transfer answered without members or a role: empty list and the caller becomes "Admin"', async () => {
    mocks.projectApi.transferOwnership.mockResolvedValue({});
    const onRoleChange = vi.fn();
    const onMembers = vi.fn();
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" onRoleChange={onRoleChange} onMembers={onMembers} />);
    fireEvent.click(await screen.findByLabelText('Make Leo Contributor the Owner'));
    await act(async () => fireEvent.click(within(dialog()).getByText('Transfer ownership')));
    expect(mocks.projectApi.transferOwnership).toHaveBeenCalledWith('p1', 'c1');
    expect(onRoleChange).toHaveBeenCalledWith('Admin');
    expect(onMembers).toHaveBeenLastCalledWith([]);
    expect(screen.getByRole('status').textContent).toBe('Leo Contributor is now the Owner. You are now an Admin.');
  });

  it('a transfer that fails without a message shows the default text', async () => {
    mocks.projectApi.transferOwnership.mockRejectedValue({});
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    fireEvent.click(await screen.findByLabelText('Make Leo Contributor the Owner'));
    await act(async () => fireEvent.click(within(dialog()).getByText('Transfer ownership')));
    expect(within(dialog()).getByRole('alert').textContent).toBe('Could not transfer ownership.');
  });

  it('leaving fails without a message: the default text, and the member stays', async () => {
    mocks.projectApi.removeMember.mockRejectedValue({});
    const onLeft = vi.fn();
    render(<TeamPanel projectId="p1" myRole="Admin" currentUserId="a1" onLeft={onLeft} />);
    fireEvent.click(await screen.findByLabelText('Leave project'));
    await act(async () => fireEvent.click(within(dialog()).getByText('Leave project')));
    expect(mocks.projectApi.removeMember).toHaveBeenCalledWith('p1', 'a1');
    expect(within(dialog()).getByRole('alert').textContent).toBe('Could not leave the project.');
    expect(onLeft).not.toHaveBeenCalled();
  });

  it('a role change answered without members empties the list but still confirms', async () => {
    mocks.projectApi.setMemberRole.mockResolvedValue({});
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    const menu = await screen.findByRole('combobox', { name: 'Role for Leo Contributor' });
    await act(async () => fireEvent.change(menu, { target: { value: 'Viewer' } }));
    expect(screen.getByRole('status').textContent).toBe('Leo Contributor is now Viewer.');
    expect(screen.queryByText('Ari Admin')).toBeNull();
  });
});

describe('ProjectCompletion: Cancel while saving', () => {
  it('is ignored until the answer arrives; then the dialog closes', async () => {
    const pending = deferred();
    mocks.projectCompletionApi.complete.mockReturnValue(pending.promise);
    const onChanged = vi.fn();
    render(<ProjectCompletion projectId="p1" status="Active" myRole="Owner" onChanged={onChanged} />);
    fireEvent.click(screen.getByText('Mark as completed'));
    fireEvent.click(within(dialog()).getByText('Mark as completed'));
    fireEvent.click(within(dialog()).getByText('Cancel (busy)')); // close() while busy
    expect(dialog()).toBeTruthy();
    await act(async () => pending.resolve({ project: { _id: 'p1', status: 'Completed' } }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onChanged).toHaveBeenCalledWith({ _id: 'p1', status: 'Completed' });
  });
});
