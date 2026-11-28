// [Sprint 7 · Auth: Queries] Project Queries: asking from the public page, answering in the workspace.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import QueriesPanel, { QUERY_MAX_LENGTH, statusLabel, upsertQuery } from './QueriesPanel';

const query = (extra = {}) => ({
  _id: 'q1',
  body: 'Are you still looking for a designer?',
  status: 'open',
  author: { _id: 'u-asker', name: 'Asha Asker', username: 'asha', avatarUrl: '' },
  mine: false,
  createdAt: '2026-11-20T09:00:00.000Z',
  lastActivityAt: '2026-11-20T09:00:00.000Z',
  answeredAt: null,
  answeredBy: null,
  replyCount: 0,
  replies: [],
  canReply: true,
  canChangeStatus: true,
  ...extra,
});

function fakeApi({ list = { queries: [query()], role: 'Owner', canAsk: false, canAnswer: true }, ...extra } = {}) {
  return {
    list: vi.fn(() => Promise.resolve(list)),
    ask: vi.fn((_id, body) => Promise.resolve({ query: query({ _id: 'q9', body, mine: true, author: { name: 'Asha Asker' } }) })),
    reply: vi.fn((_id, queryId, body) =>
      Promise.resolve({
        query: query({
          _id: queryId,
          replyCount: 1,
          replies: [
            { _id: 'r1', body, fromTeam: true, mine: true, author: { name: 'Olivia Owner' }, createdAt: '2026-11-20T10:00:00.000Z' },
          ],
        }),
      })
    ),
    setStatus: vi.fn((_id, queryId, status) => Promise.resolve({ query: query({ _id: queryId, status }) })),
    ...extra,
  };
}

const renderPanel = (props) =>
  render(
    <MemoryRouter>
      <QueriesPanel projectId="p1" {...props} />
    </MemoryRouter>
  );

describe('QueriesPanel · team (workspace Queries tab)', () => {
  it('lists every query with the asker linked to their profile', async () => {
    const api = fakeApi();
    renderPanel({ mode: 'team', api });
    expect(await screen.findByText('Are you still looking for a designer?')).toBeTruthy();
    expect(api.list).toHaveBeenCalledWith('p1', 'all');
    expect(screen.getByRole('link', { name: 'Asha Asker' }).getAttribute('href')).toBe('/people/asha');
    expect(screen.getByText('Open')).toBeTruthy();
  });

  it('a member answers a query', async () => {
    const api = fakeApi();
    renderPanel({ mode: 'team', api });
    const box = await screen.findByPlaceholderText('Answer this query…');
    fireEvent.change(box, { target: { value: '  Yes, we are!  ' } });
    fireEvent.click(screen.getByRole('button', { name: /^Reply$/ }));
    expect(await screen.findByText('Yes, we are!')).toBeTruthy();
    expect(api.reply).toHaveBeenCalledWith('p1', 'q1', 'Yes, we are!');
    expect(screen.getByText('Team')).toBeTruthy();
  });

  it('marks a query answered and can reopen it', async () => {
    const api = fakeApi();
    renderPanel({ mode: 'team', api });
    fireEvent.click(await screen.findByRole('button', { name: /Mark answered/ }));
    expect(await screen.findByText('Answered')).toBeTruthy();
    expect(api.setStatus).toHaveBeenCalledWith('p1', 'q1', 'answered');
    fireEvent.click(screen.getByRole('button', { name: /Reopen/ }));
    await waitFor(() => expect(api.setStatus).toHaveBeenLastCalledWith('p1', 'q1', 'open'));
  });

  it('the status filter reloads with ?status=', async () => {
    const api = fakeApi();
    renderPanel({ mode: 'team', api });
    await screen.findByText('Are you still looking for a designer?');
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'answered' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith('p1', 'answered'));
  });

  it('Viewers read but get no reply box or status button', async () => {
    const api = fakeApi({
      list: { queries: [query({ canReply: false, canChangeStatus: false })], role: 'Viewer', canAsk: false, canAnswer: false },
    });
    renderPanel({ mode: 'team', api });
    await screen.findByText('Are you still looking for a designer?');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Mark answered/ })).toBeNull();
    expect(screen.getByText(/Viewers can read queries but not answer them/)).toBeTruthy();
  });

  it('an empty list says where queries come from', async () => {
    renderPanel({ mode: 'team', api: fakeApi({ list: { queries: [], role: 'Owner', canAsk: false, canAnswer: true } }) });
    expect(await screen.findByText(/No queries yet/)).toBeTruthy();
  });
});

describe('QueriesPanel · asker (public project page)', () => {
  const askerList = (queries = []) => ({ list: { queries, role: null, canAsk: true, canAnswer: false } });

  it('a non-member asks the team a question', async () => {
    const api = fakeApi(askerList());
    renderPanel({ mode: 'asker', api });
    expect(await screen.findByText(/You have not asked this team anything yet/)).toBeTruthy();
    const send = screen.getByRole('button', { name: /Send query/ });
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Ask the team a question'), { target: { value: 'Which stack do you use?' } });
    fireEvent.click(send);
    expect(await screen.findByText('Which stack do you use?')).toBeTruthy();
    expect(api.ask).toHaveBeenCalledWith('p1', 'Which stack do you use?');
    expect(screen.getByRole('status').textContent).toMatch(/Query sent/);
    // The asker sees themselves as "You" and the team's replies by name.
    expect(screen.getByText('You')).toBeTruthy();
  });

  it('questions over 1000 characters cannot be sent', async () => {
    renderPanel({ mode: 'asker', api: fakeApi(askerList()) });
    const box = await screen.findByLabelText('Ask the team a question');
    fireEvent.change(box, { target: { value: 'x'.repeat(QUERY_MAX_LENGTH + 1) } });
    expect(screen.getByRole('button', { name: /Send query/ }).disabled).toBe(true);
    expect(screen.getByText(`${QUERY_MAX_LENGTH + 1}/${QUERY_MAX_LENGTH}`)).toBeTruthy();
  });

  it('shows the server message when a limit is reached', async () => {
    const api = fakeApi({
      ...askerList(),
      ask: vi.fn(() => Promise.reject(new Error('You can send at most 5 queries per hour. Please try again later.'))),
    });
    renderPanel({ mode: 'asker', api });
    fireEvent.change(await screen.findByLabelText('Ask the team a question'), { target: { value: 'Hello?' } });
    fireEvent.click(screen.getByRole('button', { name: /Send query/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/at most 5 queries per hour/);
  });

  it('the asker sees team answers and can follow up', async () => {
    const mine = query({
      mine: true,
      author: { name: 'Asha Asker' },
      replyCount: 1,
      replies: [
        { _id: 'r1', body: 'Yes!', fromTeam: true, mine: false, author: { name: 'Olivia Owner' }, createdAt: '2026-11-20T10:00:00.000Z' },
      ],
    });
    const api = fakeApi(askerList([mine]));
    renderPanel({ mode: 'asker', api });
    const card = await screen.findByRole('article', { name: 'Query from You' });
    expect(within(card).getByText('Olivia Owner')).toBeTruthy();
    expect(within(card).getByText('Team')).toBeTruthy();
    expect(within(card).queryByRole('link')).toBeNull(); // no profile links for the asker
    expect(within(card).getByPlaceholderText('Add a follow-up…')).toBeTruthy();
  });

  it('a member who opens the public page is sent to the workspace Queries tab', async () => {
    renderPanel({ mode: 'asker', api: fakeApi({ list: { queries: [query()], role: 'Contributor', canAsk: false, canAnswer: true } }) });
    const link = await screen.findByRole('link', { name: /open the Queries tab/ });
    expect(link.getAttribute('href')).toBe('/project/p1?tab=queries');
    expect(screen.queryByText('Are you still looking for a designer?')).toBeNull();
  });
});

describe('helpers', () => {
  it('statusLabel and upsertQuery', () => {
    expect(statusLabel('answered')).toBe('Answered');
    expect(statusLabel('open')).toBe('Open');
    expect(upsertQuery([{ _id: 'a' }, { _id: 'b' }], { _id: 'b', x: 1 })).toEqual([{ _id: 'b', x: 1 }, { _id: 'a' }]);
    expect(upsertQuery([{ _id: 'a' }], null)).toEqual([{ _id: 'a' }]);
  });
});
