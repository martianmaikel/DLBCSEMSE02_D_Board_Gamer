import { isSameLocalDay } from '../core/time';

export type WarningKind =
  | 'overlap' // time ranges overlap
  | 'same-day'; // same calendar day without overlap

export interface ScheduleWarning {
  kind: WarningKind;
  other: {
    sessionId: string;
    groupId: string;
    groupName: string;
    startsAt: Date;
    endsAt: Date;
  };
}

/** One session of the signed-in user, as far as E1 needs it. */
export interface ScheduleEntry {
  sessionId: string;
  groupId: string;
  groupName: string;
  startsAt: Date;
  endsAt: Date;
  /** false if the session is cancelled or the user opted out: such sessions never warn. */
  counts: boolean;
}

/** Warning kind between two sessions, null if there is nothing to warn about (E1 rules). */
export function compareSessions(a: ScheduleEntry, b: ScheduleEntry): WarningKind | null {
  if (!a.counts || !b.counts || a.groupId === b.groupId) {
    return null;
  }
  if (a.startsAt < b.endsAt && b.startsAt < a.endsAt) {
    return 'overlap';
  }
  return isSameLocalDay(a.startsAt, b.startsAt) ? 'same-day' : null;
}

function warningAbout(kind: WarningKind, other: ScheduleEntry): ScheduleWarning {
  return {
    kind,
    other: {
      sessionId: other.sessionId,
      groupId: other.groupId,
      groupName: other.groupName,
      startsAt: other.startsAt,
      endsAt: other.endsAt,
    },
  };
}

const byOtherStart = (a: ScheduleWarning, b: ScheduleWarning) =>
  a.other.startsAt.getTime() - b.other.startsAt.getTime();

/**
 * Warnings for every session that has at least one, keyed by session ID. Every pair is
 * reported on both sessions. Sessions without warnings are missing from the map.
 */
export function findConflicts(entries: readonly ScheduleEntry[]): Map<string, ScheduleWarning[]> {
  const warnings = new Map<string, ScheduleWarning[]>();
  const add = (sessionId: string, warning: ScheduleWarning) => {
    const list = warnings.get(sessionId);
    if (list) {
      list.push(warning);
    } else {
      warnings.set(sessionId, [warning]);
    }
  };

  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const kind = compareSessions(entries[i], entries[j]);
      if (kind !== null) {
        add(entries[i].sessionId, warningAbout(kind, entries[j]));
        add(entries[j].sessionId, warningAbout(kind, entries[i]));
      }
    }
  }

  warnings.forEach((list) => list.sort(byOtherStart));
  return warnings;
}

/** Warnings for a planned or changed session against the existing ones (previewSession). */
export function warningsFor(
  draft: Omit<ScheduleEntry, 'counts'>,
  existing: readonly ScheduleEntry[],
): ScheduleWarning[] {
  const candidate: ScheduleEntry = { ...draft, counts: true };
  return existing
    .filter((entry) => entry.sessionId !== draft.sessionId)
    .flatMap((entry) => {
      const kind = compareSessions(candidate, entry);
      return kind === null ? [] : [warningAbout(kind, entry)];
    })
    .sort(byOtherStart);
}
