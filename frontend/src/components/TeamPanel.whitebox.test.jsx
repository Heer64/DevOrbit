// [Testing · Sprint 1 · white box] Team & roles (US-09): changing a role from the role menu, and the error
// paths of loading and saving, written from the coverage report.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  projectApi: { members: vi.fn(), removeMember: vi.fn(), setMemberRole: vi.fn(), addMember: vi.fn() },
}));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), ...mocks }));

import TeamPanel from './TeamPanel';

const team = [
  { userId: 'o1', name: 'Nia Owner', username: 'nia', role: 'Owner', avatarUrl: '' },
  { userId: 'a1', name: 'Ari Admin', username: 'ari', role: 'Admin', avatarUrl: '' },
  { userId: 'c1', name: 'Leo Contributor', username: '', role: 'Contributor', avatarUrl: '' },
];

beforeEach(() => {
  mocks.projectApi.members.mockReset().mockResolvedValue({ members: team });
  mocks.projectApi.setMemberRole.mockReset();
});

describe('US-09 change a role from the role menu', () => {
  it('the Owner picks a new role; it is saved and confirmed, and the page is told about the new list', async () => {
    const onMembers = vi.fn();
    const updated = team.map((m) => (m.userId === 'c1' ? { ...m, role: 'Viewer' } : m));
    mocks.projectApi.setMemberRole.mockResolvedValue({ members: updated });
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" onMembers={onMembers} />);

    const menu = await screen.findByRole('combobox', { name: 'Role for Leo Contributor' });
    expect([...menu.options].map((o) => o.value)).toEqual(['Admin', 'Contributor', 'Viewer']); // never "Owner"
    fireEvent.change(menu, { target: { value: 'Viewer' } });

    expect(mocks.projectApi.setMemberRole).toHaveBeenCalledWith('p1', 'c1', 'Viewer');
    expect((await screen.findByRole('status')).textContent).toBe('Leo Contributor is now Viewer.');
    expect(onMembers).toHaveBeenLastCalledWith(updated);
  });

  it('a refused change shows the server message; a failure without a message shows a fallback', async () => {
    const error = new Error('Admins can only manage Contributors and Viewers.');
    mocks.projectApi.setMemberRole.mockRejectedValueOnce(error).mockRejectedValueOnce({});
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    const menu = await screen.findByRole('combobox', { name: 'Role for Leo Contributor' });

    fireEvent.change(menu, { target: { value: 'Admin' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Admins can only manage Contributors and Viewers.');
    fireEvent.change(menu, { target: { value: 'Viewer' } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('That did not work.'));
  });

  it('an Admin gets menus only for Contributors and Viewers, with only those two roles', async () => {
    render(<TeamPanel projectId="p1" myRole="Admin" currentUserId="a1" />);
    const menu = await screen.findByRole('combobox', { name: 'Role for Leo Contributor' });
    expect([...menu.options].map((o) => o.value)).toEqual(['Contributor', 'Viewer']);
    expect(screen.queryByRole('combobox', { name: 'Role for Nia Owner' })).toBeNull();
  });

  it('a Contributor sees no role menus and is told only Owners and Admins can change roles', async () => {
    render(<TeamPanel projectId="p1" myRole="Contributor" currentUserId="c1" />);
    await screen.findByText('Leo Contributor (you)');
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByText(/Only Owners and Admins can change roles\./)).toBeTruthy();
  });

  it('a member without a username is shown as a DevOrbit member', async () => {
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    expect(await screen.findByText('DevOrbit member')).toBeTruthy();
    expect(screen.getByText('@ari')).toBeTruthy();
  });
});

describe('loading the team', () => {
  it('shows "Loading team…" first, then the members', async () => {
    let finish;
    mocks.projectApi.members.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    expect(screen.getByText('Loading team…')).toBeTruthy();
    await act(async () => finish({ members: team }));
    expect(screen.getByText('Ari Admin')).toBeTruthy();
  });

  it('an answer without a members list is an empty team', async () => {
    mocks.projectApi.members.mockResolvedValue({});
    render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    await waitFor(() => expect(screen.queryByText('Loading team…')).toBeNull());
    expect(screen.queryByText('Ari Admin')).toBeNull();
  });

  it('a load error shows the server message, or a fallback when there is none', async () => {
    mocks.projectApi.members.mockRejectedValueOnce(new Error('You do not have access to this project.'));
    const { unmount } = render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" />);
    expect((await screen.findByRole('alert')).textContent).toBe('You do not have access to this project.');
    unmount();

    mocks.projectApi.members.mockRejectedValueOnce({});
    render(<TeamPanel projectId="p2" myRole="Owner" currentUserId="o1" />);
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load the team.');
  });

  it('an answer that arrives after the panel closed is ignored', async () => {
    let finish;
    let fail;
    mocks.projectApi.members
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      )
      .mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject;
        })
      );
    const onMembers = vi.fn();
    const first = render(<TeamPanel projectId="p1" myRole="Owner" currentUserId="o1" onMembers={onMembers} />);
    first.unmount();
    await act(async () => finish({ members: team }));
    const second = render(<TeamPanel projectId="p2" myRole="Owner" currentUserId="o1" onMembers={onMembers} />);
    second.unmount();
    await act(async () => fail(new Error('late')));
    expect(onMembers).not.toHaveBeenCalled();
  });
});
