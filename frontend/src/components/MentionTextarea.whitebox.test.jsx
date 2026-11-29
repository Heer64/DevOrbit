// [Testing · Sprint 2 · white box] The @mention text box used by chat (US-18) and task comments.
// Covers the keyboard branches the older tests skipped: ArrowUp wrap-around, Tab to pick, Escape on an open
// list and on the "nobody matches" note, the mouse hover highlight, a missing member list and a browser
// that reports no caret position.
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MentionTextarea from './MentionTextarea';

const team = [
  { userId: 'u1', name: 'Riya Shah', username: 'riya' },
  { userId: 'u2', name: 'Rohan Das', username: 'rohan' },
  { userId: 'me', name: 'Me Myself', username: 'meself' },
];

function Box({ initial = '', members = team, onSubmit = vi.fn() }) {
  const [value, setValue] = useState(initial);
  return <MentionTextarea value={value} onChange={setValue} onSubmit={onSubmit} members={members} currentUserId="me" />;
}

const box = () => screen.getByRole('combobox');
const type = (text) => fireEvent.change(box(), { target: { value: text, selectionStart: text.length } });
const options = () => screen.queryAllByRole('option');
const activeName = () => screen.getByRole('option', { selected: true }).textContent;

describe('MentionTextarea keyboard and mouse', () => {
  it('ArrowUp from the first suggestion wraps to the last; ArrowDown wraps back', () => {
    render(<Box />);
    type('hi @r');
    expect(options()).toHaveLength(2);
    expect(activeName()).toContain('Riya');
    fireEvent.keyDown(box(), { key: 'ArrowUp' });
    expect(activeName()).toContain('Rohan');
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(activeName()).toContain('Riya');
  });

  it('Tab picks the highlighted member; hovering changes the highlight first', () => {
    render(<Box />);
    type('hi @r');
    fireEvent.mouseEnter(options()[1]);
    expect(activeName()).toContain('Rohan');
    fireEvent.keyDown(box(), { key: 'Tab' });
    expect(box().value).toBe('hi @rohan ');
    expect(options()).toHaveLength(0);
  });

  it('Escape closes an open list without sending, and it stays closed for that "@"', () => {
    const onSubmit = vi.fn();
    render(<Box onSubmit={onSubmit} />);
    type('hi @r');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(options()).toHaveLength(0);
    expect(screen.queryByRole('status')).toBeNull();
    expect(box().getAttribute('aria-expanded')).toBe('false');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('"nobody matches" is explained, and Escape hides that note too', () => {
    render(<Box />);
    type('hi @zz');
    expect(screen.getByRole('status').textContent).toBe('No project member matches "@zz".');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('without a member list, typing "@" says there is nobody to mention', () => {
    render(<Box members={null} />);
    type('@a');
    expect(screen.getByRole('status').textContent).toContain('No teammates to mention yet.');
  });

  it('Escape with no "@" being typed is an ordinary key; Shift+Enter does not send', () => {
    const onSubmit = vi.fn();
    render(<Box onSubmit={onSubmit} />);
    type('plain');
    fireEvent.keyDown(box(), { key: 'Escape' });
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('a browser that gives no caret position: the end of the text is used', () => {
    render(<Box initial="hey @ri" />);
    Object.defineProperty(box(), 'selectionStart', { configurable: true, get: () => null });
    fireEvent.keyUp(box());
    expect(options()).toHaveLength(1);
    expect(activeName()).toContain('Riya');
  });
});

// ================================================================ final coverage pass (run 5 -> 100 %)

describe('MentionTextarea other keys', () => {
  it('a key the list does not use (ArrowLeft, a letter) leaves the list open and sends nothing', () => {
    const onSubmit = vi.fn();
    render(<Box onSubmit={onSubmit} />);
    type('hi @r');
    fireEvent.keyDown(box(), { key: 'ArrowLeft' });
    fireEvent.keyDown(box(), { key: 'o' });
    expect(options()).toHaveLength(2);
    expect(activeName()).toContain('Riya');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
