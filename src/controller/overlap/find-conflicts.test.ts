import { compareSessions, findConflicts, warningsFor, type ScheduleEntry } from './find-conflicts';

// Local time, so the tests do not depend on the time zone of the machine.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

function entry(
  sessionId: string,
  groupId: string,
  startsAt: Date,
  endsAt: Date,
  counts = true,
): ScheduleEntry {
  return { sessionId, groupId, groupName: `Gruppe ${groupId}`, startsAt, endsAt, counts };
}

describe('compareSessions (rules of E1)', () => {
  const a = entry('a', 'g1', at(20, 18), at(20, 22));

  it('warns about overlapping sessions of different groups', () => {
    expect(compareSessions(a, entry('b', 'g2', at(20, 21), at(20, 23)))).toBe('overlap');
  });

  it('treats a session inside another one as overlap', () => {
    expect(compareSessions(a, entry('b', 'g2', at(20, 19), at(20, 20)))).toBe('overlap');
  });

  it('reports same-day without overlap', () => {
    expect(compareSessions(a, entry('b', 'g2', at(20, 10), at(20, 12)))).toBe('same-day');
  });

  it('reports same-day if one session ends exactly when the other starts', () => {
    expect(compareSessions(a, entry('b', 'g2', at(20, 22), at(20, 23)))).toBe('same-day');
  });

  it('does not warn about different days', () => {
    expect(compareSessions(a, entry('b', 'g2', at(21, 18), at(21, 22)))).toBeNull();
  });

  it('does not warn about a session running past midnight and one the next morning', () => {
    const late = entry('a', 'g1', at(20, 22), at(21, 1));
    expect(compareSessions(late, entry('b', 'g2', at(21, 10), at(21, 12)))).toBeNull();
  });

  it('warns about a session running past midnight that overlaps the next day', () => {
    const late = entry('a', 'g1', at(20, 22), at(21, 2));
    expect(compareSessions(late, entry('b', 'g2', at(21, 1), at(21, 3)))).toBe('overlap');
  });

  it('never compares sessions of the same group', () => {
    expect(compareSessions(a, entry('b', 'g1', at(20, 19), at(20, 21)))).toBeNull();
  });

  it('ignores cancelled or personally cancelled sessions', () => {
    expect(compareSessions(a, entry('b', 'g2', at(20, 19), at(20, 21), false))).toBeNull();
    expect(
      compareSessions({ ...a, counts: false }, entry('b', 'g2', at(20, 19), at(20, 21))),
    ).toBeNull();
  });
});

describe('findConflicts', () => {
  it('reports a pair on both sessions', () => {
    const a = entry('a', 'g1', at(20, 18), at(20, 22));
    const b = entry('b', 'g2', at(20, 21), at(20, 23));

    const warnings = findConflicts([a, b]);

    expect(warnings.get('a')).toEqual([
      {
        kind: 'overlap',
        other: {
          sessionId: 'b',
          groupId: 'g2',
          groupName: 'Gruppe g2',
          startsAt: b.startsAt,
          endsAt: b.endsAt,
        },
      },
    ]);
    expect(warnings.get('b')?.map((w) => [w.kind, w.other.sessionId])).toEqual([['overlap', 'a']]);
  });

  it('reports every pair of many sessions at the same time, sorted by start', () => {
    const warnings = findConflicts([
      entry('c', 'g3', at(20, 19), at(20, 23)),
      entry('a', 'g1', at(20, 18), at(20, 22)),
      entry('b', 'g2', at(20, 10), at(20, 12)),
    ]);

    expect(warnings.get('a')?.map((w) => [w.kind, w.other.sessionId])).toEqual([
      ['same-day', 'b'],
      ['overlap', 'c'],
    ]);
    expect(warnings.get('b')?.map((w) => w.other.sessionId)).toEqual(['a', 'c']);
    expect(warnings.get('c')?.map((w) => w.other.sessionId)).toEqual(['b', 'a']);
  });

  it('leaves sessions without warnings out', () => {
    const warnings = findConflicts([
      entry('a', 'g1', at(20, 18), at(20, 22)),
      entry('b', 'g1', at(20, 19), at(20, 21)),
      entry('c', 'g2', at(22, 18), at(22, 22)),
    ]);

    expect(warnings.size).toBe(0);
  });
});

describe('warningsFor', () => {
  const existing = [
    entry('a', 'g1', at(20, 18), at(20, 22)),
    entry('b', 'g2', at(20, 10), at(20, 12), false),
    entry('c', 'g3', at(20, 8), at(20, 9)),
  ];

  it('checks a new session against the existing ones', () => {
    const draft = {
      sessionId: 'new',
      groupId: 'g2',
      groupName: 'Gruppe g2',
      startsAt: at(20, 20),
      endsAt: at(21, 0),
    };

    expect(warningsFor(draft, existing).map((w) => [w.kind, w.other.sessionId])).toEqual([
      ['same-day', 'c'],
      ['overlap', 'a'],
    ]);
  });

  it('ignores the old version of a changed session', () => {
    const changed = {
      sessionId: 'a',
      groupId: 'g4',
      groupName: 'Gruppe g4',
      startsAt: at(20, 19),
      endsAt: at(20, 21),
    };

    expect(warningsFor(changed, existing).map((w) => w.other.sessionId)).toEqual(['c']);
  });
});
