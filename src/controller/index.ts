// Controller: Anwendungslogik (Gastgeber-Rotation, Abstimmung, Bewertung,
// Verspätungsnachricht, Überschneidungsprüfung, Statistik). Owner: Maikel (@martianmaikel).
// Öffentliche API für die View. Darf @model nutzen, nie @view.
// Beschreibung der Schnittstelle: docs/controller-schnittstelle.md

export type {
  ActionResult,
  ControllerError,
  ControllerErrorCode,
  GroupRole,
  Loadable,
  LoadState,
  UserRef,
} from './core/types';

// Überschneidungen (E1)
export type { ScheduleWarning, WarningKind } from './overlap/find-conflicts';

// Termine (Anlegen und Absagen mit Rotation, Vertretung)
export { cancelSession, createSession, setSubstituteHost } from './sessions/actions';
export type { SavedSession, SessionDraft } from './sessions/actions';
export type { SessionStatus, SessionSummary } from './sessions/summary';

// Gastgeber-Rotation (Story 2)
export { reorderHosts, setHostingWillingness, useHostRotation } from './rotation/rotation';
export type { HostRotation } from './rotation/rotation';
export type { GroupMember } from './groups/members';

// Gruppen und Gruppenleitung
export { createGroup, leaveGroup, useGroup, useMyGroups } from './groups/groups';
export type { GroupDetails, GroupSummary, MembershipChange, RemovedUser } from './groups/groups';
