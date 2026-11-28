// [Sprint 7 · Auth: Public feed] The public project feed on the public page.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PublicProjectFeed, { feedLook, feedSentence } from './PublicProjectFeed';

const entry = (extra = {}) => ({
  _id: 'a1',
  type: 'project.created',
  category: 'project',
  actor: 'Olivia Owner',
  summary: 'created the project "Open Garden"',
  url: null,
  createdAt: '2026-11-20T09:00:00.000Z',
  ...extra,
});

const fakeApi = (pages) => {
  let call = 0;
  return { feed: vi.fn(() => Promise.resolve(pages[Math.min(call++, pages.length - 1)])) };
};

describe('PublicProjectFeed', () => {
  it('lists the feed newest first as "<actor> <summary>"', async () => {
    const api = fakeApi([
      {
        feed: [entry({ _id: 'a2', type: 'task.status_changed', category: 'task', summary: 'completed a task' }), entry()],
        nextBefore: null,
      },
    ]);
    render(<PublicProjectFeed projectId="p1" api={api} />);
    expect(await screen.findByText('Olivia Owner completed a task')).toBeTruthy();
    expect(screen.getByText('Olivia Owner created the project "Open Garden"')).toBeTruthy();
    expect(screen.getByText('Task completed')).toBeTruthy();
    expect(api.feed).toHaveBeenCalledWith('p1');
    expect(screen.queryByRole('button', { name: /Load older/ })).toBeNull();
  });

  it('GitHub entries link to GitHub only for https://github.com links', async () => {
    const api = fakeApi([
      {
        feed: [
          entry({
            _id: 'g1',
            type: 'github.commit',
            category: 'github',
            actor: 'heer64',
            summary: 'pushed commit "Fix" to main',
            url: 'https://github.com/heer64/devorbit/commit/abc',
          }),
          entry({
            _id: 'g2',
            type: 'github.issue',
            category: 'github',
            actor: 'heer64',
            summary: 'updated an issue',
            url: 'javascript:alert(1)',
          }),
        ],
        nextBefore: null,
      },
    ]);
    render(<PublicProjectFeed projectId="p1" api={api} />);
    await screen.findByText('heer64 pushed commit "Fix" to main');
    const links = screen.getAllByRole('link', { name: /Open on GitHub/ });
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://github.com/heer64/devorbit/commit/abc');
  });

  it('"Load older" fetches the next page with nextBefore', async () => {
    const api = fakeApi([
      { feed: [entry({ _id: 'a2' })], nextBefore: '2026-11-19T00:00:00.000Z' },
      { feed: [entry({ _id: 'a1', summary: 'added a task', type: 'task.created', category: 'task' })], nextBefore: null },
    ]);
    render(<PublicProjectFeed projectId="p1" api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: /Load older/ }));
    expect(await screen.findByText('Olivia Owner added a task')).toBeTruthy();
    expect(api.feed).toHaveBeenLastCalledWith('p1', { before: '2026-11-19T00:00:00.000Z' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Load older/ })).toBeNull());
  });

  it('an empty feed says so; errors can be retried', async () => {
    const api = { feed: vi.fn().mockRejectedValueOnce(new Error('Network down')).mockResolvedValue({ feed: [], nextBefore: null }) };
    render(<PublicProjectFeed projectId="p1" api={api} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Network down');
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText(/Nothing in the feed yet/)).toBeTruthy();
  });

  it('helpers: sentence and look', () => {
    expect(feedSentence({ actor: 'A', summary: 'joined' })).toBe('A joined');
    expect(feedSentence({})).toBe('Someone');
    expect(feedLook({ type: 'task.status_changed' }).title).toBe('Task completed');
  });
});
