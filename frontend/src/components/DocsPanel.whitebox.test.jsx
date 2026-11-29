// [Testing · Sprint 4 · white box] Docs tab (US-38, FR-14b). Written from the coverage report: bylines for
// edited / created / former-member pages, every "open page" failure, the list error and retry, the editor's
// Write / Preview tabs with nothing to preview, Cancel while saving, a save without an error message, and
// a page that answers after the reader moved on.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DocsPanel from './DocsPanel';

const page = (extra = {}) => ({
  _id: 'd1',
  title: 'Setup',
  content: '# Setup',
  preview: 'Setup',
  createdAt: '2026-10-01T00:00:00Z',
  createdBy: { name: 'Riya' },
  ...extra,
});

function makeApi(overrides = {}) {
  return {
    list: vi.fn().mockResolvedValue({ docs: [page()] }),
    get: vi.fn().mockResolvedValue({ doc: page() }),
    create: vi.fn(),
    update: vi.fn(),
    ...overrides,
  };
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the page list', () => {
  it('an answer without docs: managers get a hint, Viewers a short note', async () => {
    const api = makeApi({ list: vi.fn().mockResolvedValue({}) });
    const { unmount } = render(<DocsPanel projectId="p1" myRole="Contributor" api={api} />);
    expect(await screen.findByText(/No documentation yet\. Create a page/)).toBeTruthy();
    unmount();
    render(<DocsPanel projectId="p1" myRole="Viewer" api={api} />);
    expect(await screen.findByText('No documentation pages yet.')).toBeTruthy();
    expect(screen.queryByText('New page')).toBeNull();
  });

  it('a list error (default text) with Try again', async () => {
    const api = makeApi({
      list: vi
        .fn()
        .mockRejectedValueOnce({})
        .mockResolvedValue({ docs: [page()] }),
    });
    render(<DocsPanel projectId="p1" myRole="Viewer" api={api} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load the documentation.');
    expect(screen.queryByText('No documentation pages yet.')).toBeNull();
    fireEvent.click(screen.getByText('Try again'));
    expect((await screen.findByTestId('doc-row')).textContent).toContain('Setup');
  });

  it('bylines: edited by someone, edited by a former member, created by a former member, no date', async () => {
    const docs = [
      page({ _id: 'a', title: 'Edited', updatedBy: { name: 'Sam' }, updatedAt: '2026-10-05T00:00:00Z' }),
      page({ _id: 'b', title: 'Edited gone', updatedBy: {}, updatedAt: '2026-10-06T00:00:00Z', preview: '' }),
      page({ _id: 'c', title: 'Created gone', createdBy: null, createdAt: null }),
      page({ _id: 'd', title: 'Same time', updatedBy: { name: 'Sam' }, updatedAt: '2026-10-01T00:00:00Z' }),
    ];
    render(<DocsPanel projectId="p1" myRole="Viewer" api={makeApi({ list: vi.fn().mockResolvedValue({ docs }) })} />);
    await screen.findByText('Edited');
    const bylines = [...document.querySelectorAll('[data-testid="doc-row"] small')].map((node) => node.textContent);
    expect(bylines[0]).toMatch(/^Edited by Sam · Oct \d+, 2026$/);
    expect(bylines[1]).toMatch(/^Edited by a former member/);
    expect(bylines[2]).toBe('Created by a former member · ');
    expect(bylines[3]).toMatch(/^Created by Riya/);
  });
});

describe('opening a page', () => {
  it('a missing page (404 / 400) reads "could not be found"; other errors show their text or the default', async () => {
    const errors = [{ status: 404 }, { status: 400 }, new Error('Server busy'), {}];
    const expected = ['This page could not be found.', 'This page could not be found.', 'Server busy', 'Could not open the page.'];
    for (let i = 0; i < errors.length; i += 1) {
      const api = makeApi({ get: vi.fn().mockRejectedValue(errors[i]) });
      const { unmount } = render(<DocsPanel projectId="p1" myRole="Viewer" docId="d1" api={api} />);
      expect((await screen.findByRole('alert')).textContent).toBe(expected[i]);
      unmount();
    }
  });

  it('an answer for a page the reader already left is dropped (success and failure)', async () => {
    const first = deferred();
    const second = deferred();
    const api = makeApi({ get: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise) });
    const onOpenDoc = vi.fn();
    const { rerender } = render(<DocsPanel projectId="p1" myRole="Viewer" docId="d1" api={api} onOpenDoc={onOpenDoc} />);
    rerender(<DocsPanel projectId="p1" myRole="Viewer" docId="d2" api={api} onOpenDoc={onOpenDoc} />);
    fireEvent.click(screen.getByText('All pages'));
    expect(onOpenDoc).toHaveBeenCalledWith('');
    await act(async () => {
      first.resolve({ doc: page({ title: 'Late one' }) });
      second.reject(new Error('late'));
    });
    expect(screen.queryByText('Late one')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"All pages" works without onOpenDoc', async () => {
    render(<DocsPanel projectId="p1" myRole="Viewer" docId="d1" api={makeApi()} />);
    await screen.findByRole('article', { name: 'Setup' });
    fireEvent.click(screen.getByText('All pages'));
    expect(await screen.findByTestId('doc-row')).toBeTruthy();
  });
});

describe('the editor', () => {
  it('Write / Preview tabs, an empty preview, and the save button while saving', async () => {
    const pending = deferred();
    const api = makeApi({ update: vi.fn(() => pending.promise) });
    render(<DocsPanel projectId="p1" myRole="Owner" docId="d1" api={api} />);
    fireEvent.click(await screen.findByText('Edit'));
    fireEvent.change(screen.getByRole('textbox', { name: /Content/ }), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('tab', { name: /Preview/ }));
    expect(screen.getByText('Nothing to preview yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Write/ }));
    fireEvent.change(screen.getByRole('textbox', { name: /Content/ }), { target: { value: '# New text' } });
    fireEvent.click(screen.getByText('Save page'));
    expect(screen.getByText('Saving…')).toBeTruthy();
    fireEvent.click(screen.getByText('Cancel')); // ignored while saving
    expect(screen.getByRole('form', { name: 'Edit page' })).toBeTruthy();
    await act(async () => pending.resolve({ doc: page({ content: '# New text' }) }));
    expect(screen.getByRole('status').textContent).toBe('Page saved.');
  });

  it('a failed save without a message uses the default text', async () => {
    const api = makeApi({ create: vi.fn().mockRejectedValue({}) });
    render(<DocsPanel projectId="p1" myRole="Admin" api={api} />);
    fireEvent.click(await screen.findByText('New page'));
    fireEvent.change(screen.getByPlaceholderText('e.g. Local setup'), { target: { value: 'Rules' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Content/ }), { target: { value: 'Be kind.' } });
    await act(async () => fireEvent.click(screen.getByText('Create page')));
    expect(screen.getByRole('alert').textContent).toBe('Could not save the page.');
  });

  it('a created page opens, and its notice disappears after 3 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = makeApi({
      create: vi.fn().mockResolvedValue({ doc: page({ _id: 'd9', title: 'Rules' }) }),
      get: vi.fn().mockResolvedValue({ doc: page({ _id: 'd9', title: 'Rules' }) }),
    });
    render(<DocsPanel projectId="p1" myRole="Owner" api={api} />);
    fireEvent.click(await screen.findByText('New page'));
    fireEvent.change(screen.getByPlaceholderText('e.g. Local setup'), { target: { value: 'Rules' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Content/ }), { target: { value: 'Be kind.' } });
    await act(async () => fireEvent.click(screen.getByText('Create page')));
    expect(await screen.findByRole('article', { name: 'Rules' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Page created.');
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});

// ================================================================ final coverage pass (run 5 -> 100 %)

describe('the editor Cancel button', () => {
  it('when nothing is saving, Cancel leaves the editor and clears its error', async () => {
    const api = makeApi();
    render(<DocsPanel projectId="p1" myRole="Owner" api={api} />);
    fireEvent.click(await screen.findByText('New page'));
    fireEvent.click(screen.getByText('Create page')); // empty title: a form error
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByRole('form', { name: 'New page' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
    expect(await screen.findByText('New page')).toBeTruthy();
  });
});
