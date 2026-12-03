// [Final fixes] Project settings dialog: edit the project (Owner/Admin) and delete it (Owner, name typed to confirm).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  projectApi: { get: vi.fn(), update: vi.fn(), remove: vi.fn() },
}));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), ...mocks }));

import ProjectSettingsDialog, { parseTags, validateSettings } from './ProjectSettingsDialog';

const stored = {
  _id: 'p1',
  name: 'Orbit',
  description: 'Team space',
  domain: 'Education',
  visibility: 'Private',
  tags: ['react', 'node'],
};

function setup(props = {}) {
  const handlers = { onClose: vi.fn(), onSaved: vi.fn(), onDeleted: vi.fn() };
  render(<ProjectSettingsDialog open projectId="p1" myRole="Owner" {...handlers} {...props} />);
  return handlers;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  for (const fn of Object.values(mocks.projectApi)) fn.mockReset();
  mocks.projectApi.get.mockResolvedValue({ project: stored });
});

describe('pure helpers', () => {
  it('parseTags trims, drops blanks and repeats (any case)', () => {
    expect(parseTags(' react, node.js , ,React,')).toEqual(['react', 'node.js']);
    expect(parseTags('')).toEqual([]);
    expect(parseTags(undefined)).toEqual([]);
  });

  it('validateSettings mirrors the API limits', () => {
    expect(validateSettings({ name: 'Ok', description: '', tags: [] })).toBe('');
    expect(validateSettings({ name: '   ', description: '', tags: [] })).toBe('Project name is required.');
    expect(validateSettings({ name: undefined, description: undefined, tags: [] })).toBe('Project name is required.');
    expect(validateSettings({ name: 'x'.repeat(81), description: '', tags: [] })).toMatch(/80 characters/);
    expect(validateSettings({ name: 'Ok', description: 'x'.repeat(2001), tags: [] })).toMatch(/2,000/);
    expect(validateSettings({ name: 'Ok', description: '', tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).toMatch(/at most 20/);
    expect(validateSettings({ name: 'Ok', description: '', tags: ['x'.repeat(41)] })).toMatch(/40 characters/);
  });
});

describe('ProjectSettingsDialog', () => {
  it('renders nothing when closed', () => {
    render(<ProjectSettingsDialog open={false} projectId="p1" myRole="Owner" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.projectApi.get).not.toHaveBeenCalled();
  });

  it('loads the stored values into the form', async () => {
    setup();
    expect(screen.getByRole('status').textContent).toMatch(/Loading/);
    expect(await screen.findByDisplayValue('Orbit')).toBeTruthy();
    expect(screen.getByDisplayValue('Team space')).toBeTruthy();
    expect(screen.getByDisplayValue('react, node')).toBeTruthy();
    expect(screen.getByRole('combobox').value).toBe('Education');
    expect(screen.getByRole('radio', { name: /Private/ }).checked).toBe(true);
    expect(mocks.projectApi.get).toHaveBeenCalledWith('p1');
  });

  it('fills defaults for a project with missing fields, and keeps an old domain selectable', async () => {
    mocks.projectApi.get.mockResolvedValue({ _id: 'p1', domain: 'Fintech', visibility: 'Public' });
    setup();
    await screen.findByRole('radio', { name: /Public/ });
    expect(screen.getByRole('radio', { name: /Public/ }).checked).toBe(true);
    expect(screen.getByRole('combobox').value).toBe('Fintech');
    expect(screen.getByRole('option', { name: 'Fintech' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Education' })).toBeTruthy();
  });

  it('uses "Other" when the project has no domain', async () => {
    mocks.projectApi.get.mockResolvedValue({ project: { ...stored, domain: '', tags: undefined } });
    setup();
    await screen.findByDisplayValue('Orbit');
    expect(screen.getByRole('combobox').value).toBe('Other');
  });

  it('shows a load error', async () => {
    mocks.projectApi.get.mockRejectedValue(new Error('Project not found.'));
    setup();
    expect((await screen.findByRole('alert')).textContent).toBe('Project not found.');
    expect(screen.queryByText('Save changes')).toBeNull();
  });

  it('shows a default load error without a message', async () => {
    mocks.projectApi.get.mockRejectedValue(new Error(''));
    setup();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load the project settings.');
  });

  it('ignores a late answer after it was closed', async () => {
    const pending = deferred();
    mocks.projectApi.get.mockReturnValue(pending.promise);
    const { rerender } = render(<ProjectSettingsDialog open projectId="p1" myRole="Owner" />);
    rerender(<ProjectSettingsDialog open={false} projectId="p1" myRole="Owner" />);
    pending.resolve({ project: stored });
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ignores a late failure after it was closed', async () => {
    const pending = deferred();
    mocks.projectApi.get.mockReturnValue(pending.promise);
    const { rerender } = render(<ProjectSettingsDialog open projectId="p1" myRole="Owner" />);
    rerender(<ProjectSettingsDialog open={false} projectId="p1" myRole="Owner" />);
    pending.reject(new Error('late'));
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('saves the edited values and tells the app', async () => {
    const saved = { ...stored, name: 'Orbit 2' };
    mocks.projectApi.update.mockResolvedValue({ project: saved });
    const listener = vi.fn();
    window.addEventListener('devorbit:projects-updated', listener);
    const { onSaved } = setup();
    fireEvent.change(await screen.findByDisplayValue('Orbit'), { target: { value: '  Orbit 2 ' } });
    fireEvent.change(screen.getByDisplayValue('Team space'), { target: { value: 'New text' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Research' } });
    fireEvent.click(screen.getByRole('radio', { name: /Public/ }));
    fireEvent.change(screen.getByDisplayValue('react, node'), { target: { value: 'react, ai, React' } });
    expect(screen.getByText('8/2000')).toBeTruthy();
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(mocks.projectApi.update).toHaveBeenCalledWith('p1', {
      name: 'Orbit 2', description: 'New text', domain: 'Research', visibility: 'Public', tags: ['react', 'ai'],
    });
    expect(listener).toHaveBeenCalled();
    window.removeEventListener('devorbit:projects-updated', listener);
  });

  it('can switch visibility back to Private', async () => {
    mocks.projectApi.get.mockResolvedValue({ project: { ...stored, visibility: 'Public' } });
    mocks.projectApi.update.mockResolvedValue({ project: stored });
    setup();
    fireEvent.click(await screen.findByRole('radio', { name: /Private/ }));
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(mocks.projectApi.update).toHaveBeenCalled());
    expect(mocks.projectApi.update.mock.calls[0][1].visibility).toBe('Private');
  });

  it('checks the form before sending', async () => {
    setup();
    fireEvent.change(await screen.findByDisplayValue('react, node'), { target: { value: 'x'.repeat(41) } });
    fireEvent.click(screen.getByText('Save changes'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/40 characters/);
    expect(mocks.projectApi.update).not.toHaveBeenCalled();
  });

  it('shows the server error when saving fails (with and without a message)', async () => {
    mocks.projectApi.update.mockRejectedValueOnce(new Error('Only project Owners and Admins can edit project details.'));
    mocks.projectApi.update.mockRejectedValueOnce(new Error(''));
    const { onSaved } = setup();
    await screen.findByDisplayValue('Orbit');
    fireEvent.click(screen.getByText('Save changes'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Owners and Admins/);
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save the project settings.'));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows "Saving…" and blocks closing while saving', async () => {
    const pending = deferred();
    mocks.projectApi.update.mockReturnValue(pending.promise);
    const { onClose, onSaved } = setup();
    await screen.findByDisplayValue('Orbit');
    fireEvent.click(screen.getByText('Save changes'));
    expect(screen.getByText('Saving…')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(document.querySelector('.modal-back'));
    expect(onClose).not.toHaveBeenCalled();
    pending.resolve({ project: stored });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('closes with Escape, the backdrop, the X and Cancel', async () => {
    const { onClose } = setup();
    await screen.findByDisplayValue('Orbit');
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(document.querySelector('.modal-back'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(4);
    // A click inside the dialog does not close it.
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it('Admins edit but do not see the Danger zone', async () => {
    setup({ myRole: 'Admin' });
    await screen.findByDisplayValue('Orbit');
    expect(screen.queryByText('Danger zone')).toBeNull();
    expect(screen.queryByText(/Delete project/)).toBeNull();
  });

  it('the Owner deletes after typing the project name', async () => {
    mocks.projectApi.remove.mockResolvedValue({ deleted: true });
    const { onDeleted } = setup();
    await screen.findByDisplayValue('Orbit');
    fireEvent.click(screen.getByRole('button', { name: /Delete project/ }));
    const deleteButton = screen.getByRole('button', { name: 'Delete forever' });
    expect(deleteButton.disabled).toBe(true);
    const confirm = screen.getByLabelText('Type the project name to confirm');
    fireEvent.change(confirm, { target: { value: 'orbit' } });
    expect(deleteButton.disabled).toBe(true);
    fireEvent.change(confirm, { target: { value: ' Orbit ' } });
    expect(deleteButton.disabled).toBe(false);
    fireEvent.click(deleteButton);
    expect(screen.getByText('Deleting…')).toBeTruthy();
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(mocks.projectApi.remove).toHaveBeenCalledWith('p1', 'Orbit');
  });

  it('"Keep project" cancels the delete and clears what was typed', async () => {
    setup();
    await screen.findByDisplayValue('Orbit');
    fireEvent.click(screen.getByRole('button', { name: /Delete project/ }));
    fireEvent.change(screen.getByLabelText('Type the project name to confirm'), { target: { value: 'Orbit' } });
    fireEvent.click(screen.getByText('Keep project'));
    expect(screen.queryByLabelText('Type the project name to confirm')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Delete project/ }));
    expect(screen.getByLabelText('Type the project name to confirm').value).toBe('');
  });

  it('shows the delete error (with and without a message) and allows another try', async () => {
    mocks.projectApi.remove.mockRejectedValueOnce(new Error('Only the project Owner can delete the project.'));
    mocks.projectApi.remove.mockRejectedValueOnce(new Error(''));
    const { onDeleted } = setup();
    await screen.findByDisplayValue('Orbit');
    fireEvent.click(screen.getByRole('button', { name: /Delete project/ }));
    fireEvent.change(screen.getByLabelText('Type the project name to confirm'), { target: { value: 'Orbit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Only the project Owner/);
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not delete the project.'));
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('cannot confirm a project without a name', async () => {
    mocks.projectApi.get.mockResolvedValue({ project: { ...stored, name: '' } });
    setup();
    await screen.findByText('Danger zone');
    fireEvent.click(screen.getByRole('button', { name: /Delete project/ }));
    expect(screen.getByRole('button', { name: 'Delete forever' }).disabled).toBe(true);
  });
});
