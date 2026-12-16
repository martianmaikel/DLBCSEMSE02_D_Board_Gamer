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
