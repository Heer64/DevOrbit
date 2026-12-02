// [Testing Â· Sprint 2 Â· white box] Chat tab (US-16 channels and messages, US-63 create channel), with the
// Sprint 3 thread link and Sprint 7 live edit hooks that live in the same component. Written from the
// coverage report: load errors and retry, "Show older messages", send / create failures, the scroll
// position logic, highlighted links, every guard on the three live events, read-only Viewers and thread links.
// ThreadPanel has its own tests, so here it is a stub that exposes its callbacks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const thread = vi.hoisted(() => ({ props: null }));
vi.mock('./ThreadPanel', async (importOriginal) => ({
  ...(await importOriginal()),
  default: (props) => {
    thread.props = props;
    return <aside aria-label="Thread">thread of {props.parent._id}</aside>;
  },
}));

import ChatPanel, { applyReplyCount } from './ChatPanel';

const general = { _id: 'c1', name: 'general', isDefault: true, description: 'Team-wide talk' };
const design = { _id: 'c2', name: 'design' };
const at = (minute) => new Date(Date.UTC(2026, 9, 20, 10, minute)).toISOString();
const msg = (id, body, minute, extra = {}) => ({
  _id: id,
  body,
  createdAt: at(minute),
  author: { _id: 'u1', name: 'Riya Kapoor' },
  channel: 'c1',
  ...extra,
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let live;
function makeApi(overrides = {}) {
  live = {};
  return {
    list: vi.fn().mockResolvedValue({ channels: [general, design] }),
    messages: vi.fn().mockResolvedValue({ messages: [msg('m1', 'Hello team', 1)], nextBefore: null }),
    send: vi.fn(),
    create: vi.fn(),
    replies: vi.fn(),
    onMessage: vi.fn((projectId, handler) => {
      live.message = handler;
      return () => {};
    }),
    onReply: vi.fn((projectId, handler) => {
      live.reply = handler;
      return () => {};
    }),
    onUpdated: vi.fn((projectId, handler) => {
      live.updated = handler;
      return () => {};
    }),
    ...overrides,
  };
}

const box = () => screen.getByLabelText('Message');
const typeAndSend = (text) => {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: 'Enter' });
};

beforeEach(() => {
  thread.props = null;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

describe('applyReplyCount', () => {
  it('no list; missing counts count as 0; a lower count never wins; a missing time keeps the old one', () => {
    expect(applyReplyCount(null, { _id: 'a', replyCount: 1 })).toBeNull();
    const list = [
      { _id: 'a', lastReplyAt: 'old' },
      { _id: 'b', replyCount: 5 },
    ];
    expect(applyReplyCount(list, { _id: 'a', replyCount: undefined })[0]).toEqual({ _id: 'a', replyCount: undefined, lastReplyAt: 'old' });
    expect(applyReplyCount(list, { _id: 'b', replyCount: 4 })[1]).toBe(list[1]);
    expect(applyReplyCount(list, { _id: 'b', replyCount: 6, lastReplyAt: 'new' })[1]).toEqual({
      _id: 'b',
      replyCount: 6,
      lastReplyAt: 'new',
    });
  });
});

describe('loading channels and messages', () => {
  it('a channel load error shows the message (or default) and Try again reloads', async () => {
    const api = makeApi();
    api.list.mockRejectedValueOnce(new Error('Server down')).mockRejectedValueOnce({});
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Server down');
    fireEvent.click(screen.getByText('Try again'));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load channels.');
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('Hello team')).toBeTruthy();
  });

  it('an answer without channels: no channel is opened, the composer still has a placeholder', async () => {
    const api = makeApi({ list: vi.fn().mockResolvedValue({}) });
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    expect(await screen.findByRole('region', { name: 'Channel' })).toBeTruthy();
    expect(box().getAttribute('placeholder')).toBe('Message #general');
    expect(api.messages).not.toHaveBeenCalled();
  });

  it('without a default channel the first one opens; a channel from the URL wins and can change', async () => {
    const api = makeApi({ list: vi.fn().mockResolvedValue({ channels: [design, { _id: 'c3', name: 'random' }] }) });
    const { rerender } = render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    expect((await screen.findByRole('button', { name: 'design' })).getAttribute('aria-current')).toBe('true');
    rerender(<ChatPanel projectId="p1" myRole="Contributor" api={api} channelId="c3" />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'random' }).getAttribute('aria-current')).toBe('true');
      expect(api.messages).toHaveBeenLastCalledWith('p1', 'c3');
    });
  });

  it('an answer without messages is the empty channel; a message load error shows its text or the default', async () => {
    const api = makeApi();
    api.messages.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('No access')).mockRejectedValueOnce({});
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    expect(await screen.findByText('No messages in #general yet. Say hello to your team.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'design' }));
    expect((await screen.findByRole('alert')).textContent).toBe('No access');
    fireEvent.click(screen.getByRole('button', { name: 'general' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load messages.');
  });

  it('answers that arrive after the chat is gone are dropped', async () => {
    const channels = deferred();
    const first = render(<ChatPanel projectId="p1" myRole="Contributor" api={makeApi({ list: vi.fn(() => channels.promise) })} />);
    first.unmount();
    await act(async () => channels.reject(new Error('late')));
    const messages = deferred();
    const failing = deferred();
    const api = makeApi();
    api.messages.mockReturnValueOnce(messages.promise).mockReturnValueOnce(failing.promise);
    const second = render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    await screen.findByText('Loading messages…');
    fireEvent.click(screen.getByRole('button', { name: 'design' }));
    await waitFor(() => expect(api.messages).toHaveBeenCalledWith('p1', 'c2'));
    second.unmount();
    await act(async () => {
      messages.resolve({ messages: [] });
      failing.reject(new Error('late'));
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('older messages and scrolling', () => {
  it('"Show older messages" loads the page before; then the link goes away', async () => {
    const api = makeApi();
    api.messages
      .mockResolvedValueOnce({ messages: [msg('m5', 'Newest', 5)], nextBefore: 'cursor-1' })
      .mockReturnValueOnce(Promise.resolve({}));
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    fireEvent.click(await screen.findByText('Show older messages'));
    expect(api.messages).toHaveBeenLastCalledWith('p1', 'c1', { before: 'cursor-1' });
    await act(async () => {});
    expect(screen.queryByText('Show older messages')).toBeNull();
    expect(screen.getByText('Newest')).toBeTruthy();
  });

  it('older messages are merged in order; while loading the button says so', async () => {
    const older = deferred();
    const api = makeApi();
    api.messages.mockResolvedValueOnce({ messages: [msg('m5', 'Newest', 5)], nextBefore: 'c' }).mockReturnValueOnce(older.promise);
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    fireEvent.click(await screen.findByText('Show older messages'));
    expect(screen.getByText('Loading…').disabled).toBe(true);
    await act(async () => older.resolve({ messages: [msg('m0', 'Oldest', 0)], nextBefore: 'd' }));
    const bodies = [...document.querySelectorAll('.chat-message')].map((node) => node.dataset.messageId);
    expect(bodies).toEqual(['m0', 'm5']);
    expect(screen.getByText('Show older messages')).toBeTruthy();
  });

  it('a failed older page shows its message or the default', async () => {
    const api = makeApi();
    api.messages
      .mockResolvedValueOnce({ messages: [msg('m5', 'Newest', 5)], nextBefore: 'c' })
      .mockRejectedValueOnce(new Error('Timeout'))
      .mockRejectedValueOnce({});
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    const older = await screen.findByText('Show older messages');
    await act(async () => fireEvent.click(older));
    expect(screen.getByRole('alert').textContent).toBe('Timeout');
    await act(async () => fireEvent.click(screen.getByText('Show older messages')));
    expect(screen.getByRole('alert').textContent).toBe('Could not load older messages.');
  });

  it('a reader who scrolled up is not pulled down by a new message; one near the bottom is', async () => {
    render(<ChatPanel projectId="p1" myRole="Contributor" api={makeApi()} />);
    await screen.findByText('Hello team');
    const list = document.querySelector('.chat-messages');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(list, 'scrollTop', { configurable: true, writable: true, value: 100 });
    fireEvent.scroll(list);
    act(() => live.message({ channelId: 'c1', message: msg('m2', 'While reading', 2) }));
    expect(list.scrollTop).toBe(100);
    list.scrollTop = 790;
    fireEvent.scroll(list);
    act(() => live.message({ channelId: 'c1', message: msg('m3', 'Near bottom', 3) }));
    expect(list.scrollTop).toBe(1000);
  });

  it('a linked message is highlighted and scrolled into view; an unknown link falls back to the bottom', async () => {
    const api = makeApi();
    const { rerender } = render(<ChatPanel projectId="p1" myRole="Contributor" api={api} highlightMessageId="m1" />);
    await screen.findByText('Hello team');
    expect(document.querySelector('[data-message-id="m1"]').className).toContain('highlight');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    rerender(<ChatPanel projectId="p1" myRole="Contributor" api={api} highlightMessageId="nope" />);
    expect(await screen.findByText('Hello team')).toBeTruthy();
  });
});

describe('sending and creating channels', () => {
  it('an empty draft is not sent; a failed send shows its message or the default', async () => {
    const api = makeApi();
    api.send.mockRejectedValueOnce(new Error('Message must be 4,000 characters or fewer.')).mockRejectedValueOnce({});
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    await screen.findByText('Hello team');
    fireEvent.submit(box().closest('form'));
    expect(api.send).not.toHaveBeenCalled();
    await act(async () => typeAndSend('too long'));
    expect(screen.getByRole('alert').textContent).toContain('4,000 characters');
    await act(async () => typeAndSend('again'));
    expect(screen.getByRole('alert').textContent).toBe('Could not send the message.');
  });

  it('a second Enter while sending is ignored; the sent message is added once', async () => {
    const pending = deferred();
    const api = makeApi({ send: vi.fn(() => pending.promise) });
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    await screen.findByText('Hello team');
    typeAndSend('Standup?');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Send message').disabled).toBe(true);
    await act(async () => pending.resolve({ message: msg('m9', 'Standup?', 9) }));
    expect(screen.getByText('Standup?')).toBeTruthy();
    expect(box().value).toBe('');
  });

  it('create channel: blank is not sent, cancel closes, a failure shows the message or default, success opens it', async () => {
    const api = makeApi();
    api.create
      .mockRejectedValueOnce(new Error('#design already exists in this project.'))
      .mockRejectedValueOnce({})
      .mockResolvedValueOnce({ channel: { _id: 'c4', name: 'qa' } });
    api.messages.mockResolvedValue({ messages: [] });
    const onChannelChange = vi.fn();
    render(<ChatPanel projectId="p1" myRole="Admin" api={api} onChannelChange={onChannelChange} />);
    fireEvent.click(await screen.findByText('New channel'));
    fireEvent.submit(screen.getByLabelText('New channel name').closest('form'));
    expect(api.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Cancel'));
    expect(screen.queryByLabelText('New channel name')).toBeNull();
    fireEvent.click(screen.getByText('New channel'));
    const input = screen.getByLabelText('New channel name');
    fireEvent.change(input, { target: { value: ' design ' } });
    await act(async () => fireEvent.click(screen.getByLabelText('Create channel')));
    expect(api.create).toHaveBeenCalledWith('p1', { name: 'design' });
    expect(screen.getByRole('alert').textContent).toContain('already exists');
    await act(async () => fireEvent.click(screen.getByLabelText('Create channel')));
    expect(screen.getByRole('alert').textContent).toBe('Could not create the channel.');
    fireEvent.click(screen.getByLabelText('Cancel'));
    fireEvent.click(screen.getByText('New channel'));
    fireEvent.change(screen.getByLabelText('New channel name'), { target: { value: 'qa' } });
    await act(async () => fireEvent.click(screen.getByLabelText('Create channel')));
    expect(screen.getByRole('button', { name: 'qa' }).getAttribute('aria-current')).toBe('true');
    expect(onChannelChange).toHaveBeenCalledWith('c4');
    expect(screen.getByRole('region', { name: '#qa' })).toBeTruthy();
  });
});

describe('live events', () => {
  it('message events: other channel, no message, or not loaded yet are ignored', async () => {
    const api = makeApi();
    const pending = deferred();
    api.messages.mockResolvedValueOnce({ messages: [msg('m1', 'Hello team', 1)] }).mockReturnValueOnce(pending.promise);
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    await screen.findByText('Hello team');
    act(() => live.message({ channelId: 'c2', message: msg('x', 'Elsewhere', 2) }));
    act(() => live.message({ channelId: 'c1' }));
    expect(screen.queryByText('Elsewhere')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'design' }));
    act(() => live.message({ channelId: 'c2', message: msg('y', 'Too early', 3) }));
    await act(async () => pending.resolve({ messages: [] }));
    expect(screen.queryByText('Too early')).toBeNull();
  });

  it('reply-count events: other channel or no parent are ignored; a real one updates the label', async () => {
    render(<ChatPanel projectId="p1" myRole="Contributor" api={makeApi()} />);
    await screen.findByText('Hello team');
    act(() => live.reply({ channelId: 'c2', parentId: 'm1', replyCount: 9 }));
    act(() => live.reply({ channelId: 'c1', replyCount: 9 }));
    expect(screen.queryByText('9 replies')).toBeNull();
    act(() => live.reply({ channelId: 'c1', parentId: 'm1', replyCount: 2, lastReplyAt: at(3) }));
    expect(screen.getByText('2 replies')).toBeTruthy();
    expect(screen.getByText(/Last reply/)).toBeTruthy();
  });

  it('edit events: nothing, other channel, no message and thread replies leave the list; a channel edit shows', async () => {
    render(<ChatPanel projectId="p1" myRole="Contributor" api={makeApi()} />);
    await screen.findByText('Hello team');
    act(() => live.updated(null));
    act(() => live.updated({ channelId: 'c2', message: { ...msg('m1', 'Wrong room', 1), edited: true } }));
    act(() => live.updated({ channelId: 'c1' }));
    act(() => live.updated({ channelId: 'c1', parentId: 'm1', message: { ...msg('r1', 'A reply', 2), parentMessage: 'm1' } }));
    expect(screen.getByText('Hello team')).toBeTruthy();
    act(() => live.updated({ channelId: 'c1', message: { ...msg('m1', '', 1), deleted: true } }));
    expect(document.querySelector('[data-message-id="m1"]').className).toContain('deleted');
    expect(screen.getByText('Message deleted')).toBeTruthy();
  });

  it('an api without live events still works', async () => {
    render(
      <ChatPanel projectId="p1" myRole="Contributor" api={makeApi({ onMessage: undefined, onReply: undefined, onUpdated: undefined })} />
    );
    expect(await screen.findByText('Hello team')).toBeTruthy();
  });
});

describe('roles, authors and threads', () => {
  it('a Viewer reads only: no composer, no "Reply" on unanswered messages, but threads with replies open', async () => {
    const api = makeApi();
    api.messages.mockResolvedValue({ messages: [msg('m1', 'Asked', 1), msg('m2', 'Answered', 2, { replyCount: 1 })] });
    render(<ChatPanel projectId="p1" myRole="Viewer" api={api} />);
    await screen.findByText('Asked');
    expect(screen.getByText(/so you can read channels but not send messages/)).toBeTruthy();
    expect(screen.queryByLabelText('Reply in thread')).toBeNull();
    fireEvent.click(screen.getByLabelText('1 reply, open thread'));
    expect(screen.getByLabelText('Thread').textContent).toBe('thread of m2');
    expect(thread.props.canPost).toBe(false);
  });

  it('a Viewer sees the empty channel without "Say hello"', async () => {
    const api = makeApi();
    api.messages.mockResolvedValue({ messages: [] });
    render(<ChatPanel projectId="p1" myRole="Viewer" api={api} />);
    expect(await screen.findByText('No messages in #general yet.')).toBeTruthy();
  });

  it('a message whose author left shows "Former member"; the channel description is shown', async () => {
    const api = makeApi();
    api.messages.mockResolvedValue({ messages: [{ _id: 'm7', body: 'Old note', createdAt: at(7) }] });
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    expect(await screen.findByText('Former member')).toBeTruthy();
    expect(screen.getByText('Team-wide talk')).toBeTruthy();
  });

  it('threads open and close; the thread panel callbacks update counts, edits and close it', async () => {
    render(<ChatPanel projectId="p1" myRole="Contributor" api={makeApi()} />);
    await screen.findByText('Hello team');
    const reply = screen.getByLabelText('Reply in thread');
    fireEvent.click(reply);
    expect(reply.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.chat').className).toContain('with-thread');
    act(() => thread.props.onReplied({ _id: 'm1', replyCount: 3, lastReplyAt: at(4) }));
    expect(screen.getByText('3 replies')).toBeTruthy();
    act(() => thread.props.onMessageChanged(null));
    act(() => thread.props.onMessageChanged({ ...msg('m1', 'Hello team (fixed)', 1), edited: true, editedAt: at(5) }));
    expect(screen.getByText('Hello team (fixed)')).toBeTruthy();
    act(() => thread.props.onClose());
    expect(screen.queryByLabelText('Thread')).toBeNull();
    fireEvent.click(screen.getByLabelText('3 replies, open thread'));
    fireEvent.click(screen.getByLabelText('3 replies, open thread'));
    expect(screen.queryByLabelText('Thread')).toBeNull();
  });

  it('a thread link opens the thread once messages load, even for a parent on an older page', async () => {
    const api = makeApi();
    const { rerender } = render(<ChatPanel projectId="p1" myRole="Contributor" api={api} threadId="m1" />);
    expect(await screen.findByLabelText('Thread')).toBeTruthy();
    expect(thread.props.parent._id).toBe('m1');
    rerender(<ChatPanel projectId="p1" myRole="Contributor" api={api} threadId="" />);
    rerender(<ChatPanel projectId="p1" myRole="Contributor" api={api} threadId="far-away" />);
    expect((await screen.findByLabelText('Thread')).textContent).toBe('thread of far-away');
  });

  it('a thread link is ignored by an api without threads', async () => {
    render(<ChatPanel projectId="p1" myRole="Contributor" api={makeApi({ replies: undefined })} threadId="m1" />);
    await screen.findByText('Hello team');
    expect(screen.queryByLabelText('Thread')).toBeNull();
    expect(screen.queryByLabelText('Reply in thread')).toBeNull();
    expect(within(document.querySelector('.chat-messages')).getByText('Riya Kapoor')).toBeTruthy();
  });
});

// ================================================================ final coverage pass (run 5 -> 100 %)

describe('answers that arrive at an awkward moment', () => {
  it('a channel list that arrives after the chat is gone is dropped (success)', async () => {
    const channels = deferred();
    const api = makeApi({ list: vi.fn(() => channels.promise) });
    const view = render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    view.unmount();
    await act(async () => channels.resolve({ channels: [general] }));
    expect(api.messages).not.toHaveBeenCalled();
  });

  it('a message sent while the channel is still loading is shown at once', async () => {
    const loading = deferred();
    const api = makeApi();
    api.messages.mockReturnValueOnce(loading.promise);
    api.send.mockResolvedValue({ message: msg('m9', 'Sent early', 9) });
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    await screen.findByText('Loading messages…');
    await act(async () => typeAndSend('Sent early'));
    expect(api.send).toHaveBeenCalledWith('p1', 'c1', 'Sent early');
    expect(screen.getByText('Sent early')).toBeTruthy();
    await act(async () => loading.resolve({ messages: [msg('m1', 'Hello team', 1)] }));
    expect(screen.getByText('Hello team')).toBeTruthy();
  });

  it('a channel created while the project switches is still added and opened', async () => {
    const created = deferred();
    const nextList = deferred();
    const api = makeApi({ create: vi.fn(() => created.promise) });
    api.list.mockResolvedValueOnce({ channels: [general, design] }).mockReturnValueOnce(nextList.promise);
    const { rerender } = render(<ChatPanel projectId="p1" myRole="Owner" api={api} />);
    await screen.findByText('Hello team');
    fireEvent.click(screen.getByText('New channel'));
    const name = screen.getByLabelText('New channel name');
    fireEvent.change(name, { target: { value: 'ops' } });
    fireEvent.submit(name.closest('form'));
    rerender(<ChatPanel projectId="p2" myRole="Owner" api={api} />);
    expect(screen.getByText('Loading channels…')).toBeTruthy();
    await act(async () => created.resolve({ channel: { _id: 'c9', name: 'ops' } }));
    expect(screen.getByRole('button', { name: 'ops' }).getAttribute('aria-current')).toBe('true');
  });

  it('an older page that arrives while the next channel is still loading is replaced by that channel', async () => {
    const older = deferred();
    const designLoad = deferred();
    const api = makeApi();
    api.messages
      .mockResolvedValueOnce({ messages: [msg('m5', 'Newest', 5)], nextBefore: 'cursor-1' })
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(designLoad.promise);
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    fireEvent.click(await screen.findByText('Show older messages'));
    fireEvent.click(screen.getByRole('button', { name: 'design' }));
    await act(async () => older.resolve({ messages: [msg('m0', 'Oldest', 0)], nextBefore: null }));
    await act(async () => designLoad.resolve({ messages: [msg('d1', 'Design note', 2, { channel: 'c2' })] }));
    expect(screen.getByText('Design note')).toBeTruthy();
    expect(screen.queryByText('Oldest')).toBeNull();
  });

  it('[DEFECT D-S2-1] an older page of #general that arrives after #design loaded is shown inside #design', async () => {
    // loadOlder() has no "still the same channel?" check (the message loader has one: `active`).
    // This test records the current, wrong behaviour so the fix can be seen: after the fix the last two
    // expectations should be inverted.
    const older = deferred();
    const api = makeApi();
    api.messages
      .mockResolvedValueOnce({ messages: [msg('m5', 'Newest', 5)], nextBefore: 'cursor-1' })
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ messages: [msg('d1', 'Design note', 2, { channel: 'c2' })], nextBefore: null });
    render(<ChatPanel projectId="p1" myRole="Contributor" api={api} />);
    fireEvent.click(await screen.findByText('Show older messages'));
    fireEvent.click(screen.getByRole('button', { name: 'design' }));
    expect(await screen.findByText('Design note')).toBeTruthy();
    await act(async () => older.resolve({ messages: [msg('m0', 'Oldest general message', 0)], nextBefore: 'cursor-2' }));
    const room = screen.getByRole('region', { name: '#design' });
    expect(within(room).getByText('Oldest general message')).toBeTruthy(); // wrong channel
    expect(within(room).getByText('Show older messages')).toBeTruthy(); // with #general's cursor
  });

  it('a thread link that is cleared while its parent is not in the list closes the thread', async () => {
    const api = makeApi();
    const { rerender } = render(<ChatPanel projectId="p1" myRole="Contributor" api={api} threadId="far-away" />);
    expect((await screen.findByLabelText('Thread')).textContent).toBe('thread of far-away');
    rerender(<ChatPanel projectId="p1" myRole="Contributor" api={api} threadId="" />);
    expect(screen.queryByLabelText('Thread')).toBeNull();
  });
});
