// [Testing · Sprint 2 · white box] Pure helpers behind the Kanban board (US-24, US-27/28) and @mentions (US-18).
// Each test names the decision it covers, so the coverage report can be read against this file.
import { describe, expect, it } from 'vitest';
import { groupByStatus, idOf, mergeTask, moveLocally, rollback, versionOf } from './kanbanLogic';
import { activeMention, insertMention, splitMentions, suggestMembers } from './mentions';

describe('kanbanLogic', () => {
  it('idOf: { _id }, { id }, a plain string, and nothing', () => {
    expect(idOf({ _id: 'a' })).toBe('a');
    expect(idOf({ id: 'b' })).toBe('b');
    expect(idOf('c')).toBe('c');
    expect(idOf(null)).toBe('');
    expect(idOf(undefined)).toBe('');
  });

  it('versionOf: integers kept, anything else counts as 0', () => {
    expect(versionOf({ version: 4 })).toBe(4);
    expect(versionOf({ version: '4' })).toBe(0);
    expect(versionOf(null)).toBe(0);
  });

  it('groupByStatus: no argument gives four empty columns; unknown status goes to To do', () => {
    expect(groupByStatus()).toEqual({ 'To do': [], 'In progress': [], Blocked: [], Done: [] });
    const columns = groupByStatus([{ _id: 1, status: 'Archived' }, null, { _id: 2, status: 'Blocked' }]);
    expect(columns['To do']).toEqual([{ _id: 1, status: 'Archived' }, null]);
    expect(columns.Blocked).toHaveLength(1);
  });

  it('mergeTask: nothing incoming keeps the list; no list starts one; boundary server >= and remote >', () => {
    const list = [{ _id: 't', version: 2, title: 'old' }];
    expect(mergeTask(list, null)).toBe(list);
    expect(mergeTask(undefined, { _id: 'n' })).toEqual([{ _id: 'n' }]);
    // equal version: the server answer wins, a remote event does not (mutation-sensitive boundary)
    expect(mergeTask(list, { _id: 't', version: 2, title: 'server' })[0].title).toBe('server');
    expect(mergeTask(list, { _id: 't', version: 2, title: 'remote' }, 'remote')).toBe(list);
    expect(mergeTask(list, { _id: 't', version: 3, title: 'remote' }, 'remote')[0].title).toBe('remote');
    expect(mergeTask(list, { _id: 't', version: 1, title: 'stale' })).toBe(list);
  });

  it('moveLocally and rollback work without a list, and rollback keeps a newer live version', () => {
    expect(moveLocally(undefined, 't', 'Done')).toEqual([]);
    expect(rollback(undefined, { _id: 't' })).toEqual([]);
    const original = { _id: 't', version: 1, status: 'To do' };
    const moved = moveLocally([original, { _id: 'u', version: 0 }], 't', 'Done');
    expect(moved[0].status).toBe('Done');
    expect(rollback(moved, original)[0]).toBe(original);
    const newer = [{ _id: 't', version: 2, status: 'Blocked' }];
    expect(rollback(newer, original)[0].status).toBe('Blocked');
  });
});

describe('mentions: activeMention', () => {
  it('uses the end of the text when no caret is given', () => {
    expect(activeMention('Hi @Ri')).toEqual({ start: 3, query: 'ri' });
    expect(activeMention(null)).toBeNull();
  });
  it('"@" at the very start, after a space, after a letter, and no "@" at all', () => {
    expect(activeMention('@sam', 4)).toEqual({ start: 0, query: 'sam' });
    expect(activeMention('mail a@b', 8)).toBeNull();
    expect(activeMention('hello', 5)).toBeNull();
  });
  it('a query of 30 characters is allowed, 31 is not (boundary values)', () => {
    expect(activeMention(`@${'a'.repeat(30)}`)).not.toBeNull();
    expect(activeMention(`@${'a'.repeat(31)}`)).toBeNull();
  });
});

describe('mentions: suggestMembers', () => {
  const members = [
    { userId: '1', name: 'Riya Shah', username: 'riya' },
    { userId: '2', name: 'Arjun Riyal', username: 'arjun' },
    { userId: '3', name: 'Dev Patel', username: 'devp' },
    { userId: '4', name: 'Kai', username: 'mariyam' },
    { userId: '5', name: 'No Handle' },
    { userId: '6', username: 'nameless' },
  ];
  it('no members and no query', () => {
    expect(suggestMembers(null, 'x')).toEqual([]);
    expect(suggestMembers(members, undefined).map((m) => m.userId)).toEqual(['2', '3', '4', '1', '6']);
  });
  it('ranks username prefix, then name-part prefix, then "contains"; drops yourself and no-username members', () => {
    expect(suggestMembers(members, 'riy').map((m) => m.userId)).toEqual(['1', '2', '4']);
    expect(suggestMembers(members, 'riy', { excludeId: '1' }).map((m) => m.userId)).toEqual(['2', '4']);
    expect(suggestMembers(members, 'tel').map((m) => m.userId)).toEqual(['3']); // name contains only
    expect(suggestMembers(members, 'zzz')).toEqual([]);
    expect(suggestMembers(members, '', { limit: 2 })).toHaveLength(2);
  });
});

describe('mentions: insertMention', () => {
  it('adds a space after the handle unless one follows already; works on empty text', () => {
    expect(insertMention('Hi @ri', { start: 3 }, 6, 'riya')).toEqual({ text: 'Hi @riya ', caret: 9 });
    expect(insertMention('Hi @ri there', { start: 3 }, 6, 'riya')).toEqual({ text: 'Hi @riya there', caret: 8 });
    expect(insertMention(null, { start: 0 }, 0, 'sam').text).toBe('@sam ');
  });
});

describe('mentions: splitMentions', () => {
  const riya = { username: 'Riya', name: 'Riya' };
  it('no known mentions leaves the text as one part', () => {
    expect(splitMentions('hi @riya', [])).toEqual([{ text: 'hi @riya' }]);
    expect(splitMentions('hi', null)).toEqual([{ text: 'hi' }]);
    expect(splitMentions('hi', [{ name: 'no username' }, null])).toEqual([{ text: 'hi' }]);
    expect(splitMentions(undefined, [riya])).toEqual([{ text: '' }]);
  });
  it('a mention at the start, one with trailing punctuation, an unknown one, and text after', () => {
    expect(splitMentions('@riya. and @nobody!', [riya])).toEqual([{ text: '@riya', user: riya }, { text: '. and @nobody!' }]);
    expect(splitMentions('thanks @riya', [riya])).toEqual([{ text: 'thanks ' }, { text: '@riya', user: riya }]);
  });
});
