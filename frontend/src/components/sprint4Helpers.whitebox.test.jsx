// [Testing · Sprint 4 · white box] Pure helpers: the Activity feed wording / GitHub links / relative times
// (US-29, US-34) and the safe Markdown renderer used by Docs (US-38). Each case names the branch it drives.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { activityGithubLink, activityLook, activitySentence, timeAgo } from './activityDisplay';
import Markdown, { renderBlocks, renderInline, safeHref } from './markdown';

const html = (nodes) => render(<div>{nodes}</div>).container.firstChild.innerHTML;

describe('activityDisplay', () => {
  it('activityLook: no event or an unknown type is a generic "Update"', () => {
    expect(activityLook(null).title).toBe('Update');
    expect(activityLook({ type: 'mystery.type' }).title).toBe('Update');
    expect(activityLook({ type: 'github.issue', meta: { action: 'toString' } }).title).not.toBe(undefined); // inherited names are not actions
  });

  it('activitySentence: the user, the GitHub author, or "Someone"; a missing summary', () => {
    expect(activitySentence({ actor: { name: 'Riya' }, summary: 'did x' })).toBe('Riya did x');
    expect(activitySentence({ meta: { author: 'octo' }, summary: 'pushed' })).toBe('octo pushed');
    expect(activitySentence({})).toBe('Someone');
    expect(activitySentence(null)).toBe('Someone');
  });

  it('activityGithubLink: not a GitHub event, no type, a URL that is not text, an unsafe URL', () => {
    expect(activityGithubLink({ type: 'task.created', meta: { url: 'https://github.com/a/b' } })).toBe('');
    expect(activityGithubLink(null)).toBe('');
    expect(activityGithubLink({ type: 'github.commit', meta: { url: 42 } })).toBe('');
    expect(activityGithubLink({ type: 'github.commit', meta: { url: 'javascript:alert(1)' } })).toBe('');
    expect(activityGithubLink({ type: 'github.commit', meta: { url: ' https://github.com/a/b/commit/1 ' } })).toBe(
      'https://github.com/a/b/commit/1'
    );
  });

  it('timeAgo: bad date, just now, minutes, 1 hour, hours, yesterday, days ago, a date', () => {
    const now = Date.UTC(2026, 10, 20, 12);
    const ago = (ms) => timeAgo(new Date(now - ms).toISOString(), now);
    expect(timeAgo('nope', now)).toBe('');
    expect(ago(10_000)).toBe('just now');
    expect(ago(5 * 60_000)).toBe('5 min ago');
    expect(ago(60 * 60_000)).toBe('1 hour ago');
    expect(ago(3 * 3_600_000)).toBe('3 hours ago');
    expect(ago(24 * 3_600_000)).toBe('Yesterday');
    expect(ago(3 * 86_400_000)).toBe('3 days ago');
    expect(ago(30 * 86_400_000)).toMatch(/^Oct \d+$/);
    expect(timeAgo(new Date(now + 60_000).toISOString(), now)).toBe('just now'); // a time in the future
  });
});

describe('markdown', () => {
  it('safeHref: nothing, spaces inside, relative paths and unsafe protocols are not linked', () => {
    expect(safeHref(undefined)).toBeNull();
    expect(safeHref('https://a b')).toBeNull();
    expect(safeHref('/relative')).toBeNull();
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('mailto:team@example.com')).toBe('mailto:team@example.com');
  });

  it('renderInline: nesting deeper than 6 is shown as plain text', () => {
    expect(renderInline('**deep**', 'k', 7)).toEqual(['**deep**']);
  });

  it('renderInline: a lone or empty backtick, a link without ")" and italics that never close stay as text', () => {
    expect(html(renderInline('a ` b'))).toBe('a ` b');
    expect(html(renderInline('``x'))).toBe('``x');
    expect(html(renderInline('[a](https://x.com'))).toBe('[a](https://x.com');
    expect(html(renderInline('*a **b'))).toBe('*a **b');
    expect(html(renderInline('*a *b'))).toBe('*a *b');
  });

  it('renderBlocks: no text gives no blocks', () => {
    expect(renderBlocks(undefined)).toEqual([]);
  });

  it('lists: a continuation line joins the item above; a heading ends the list', () => {
    const { container } = render(<Markdown text={'- first\n  still first\n# Title\n1. one\n- not numbered'} />);
    const lists = container.querySelectorAll('ul, ol');
    expect(lists[0].querySelectorAll('li')).toHaveLength(1);
    expect(lists[0].textContent).toBe('firststill first');
    expect(container.querySelector('h3').textContent).toBe('Title');
    expect(container.querySelector('ol').querySelectorAll('li')).toHaveLength(1);
    expect(lists[2].tagName).toBe('UL');
  });
});
