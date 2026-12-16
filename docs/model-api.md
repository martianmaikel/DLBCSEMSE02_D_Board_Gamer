# Model-API – User Story 1 und 2 und gemeinsame Grundlagen

Stand: 08.11.2026. Das Model und die Datenbank für US2 sind lokal implementiert und geprüft.
Profile sind eine zusätzliche gemeinsame technische Grundlage, keine US2-Anforderung.

Der Controller importiert ausschließlich aus `@model`.
Die öffentliche Schnittstelle ist in [src/model/index.ts](../src/model/index.ts)
definiert; das [Datenmodell](datenmodell.md) beschreibt Felder und Beziehungen.

## Identität und Zugriff

Aufrufe verwenden die Sitzung des angemeldeten Nutzers.
Lesezugriffe unterliegen RLS; geschützte Schreiboperationen prüfen die
Berechtigung serverseitig. Direkte Tabellenänderungen aus der App sind gesperrt.

`userId` bezeichnet `auth.users.id`.
Host-, Administrator-, Positions- und Nachfolgerreferenzen verwenden dagegen
`memberships.id`.

Eine aktuelle Mitgliedschaft erfordert `is_active = true`.
Erhaltene Datensätze ehemaliger Mitglieder belegen keine aktuelle Mitgliedschaft.

## Registrierung, Anmeldung und Lesen

| Funktion                                       | Ergebnis und Bedeutung                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `signUp({ username, email, password })`        | `SignUpResult`; registriert einen Account und legt dessen Profil atomar an.                                |
| `signIn(email, password)`                      | `AuthUser`; meldet einen bestehenden Account an.                                                           |
| `getGroupsForUser(userId)`                     | `Group[]`; Gruppen über aktive Mitgliedschaften des angegebenen Nutzers, soweit für den Aufrufer sichtbar. |
| `getActiveMembersForGroup(groupId)`            | `Membership[]`; aktive Mitglieder, nach Position aufsteigend, `NULL` zuletzt, danach nach ID sortiert.     |
| `getMembersForGroupIncludingInactive(groupId)` | `Membership[]`; einschließlich ehemaliger Mitglieder, nach ID sortiert.                                    |
| `isActiveGroupMember(groupId, userId)`         | `boolean`; prüft eine aktive, für den Aufrufer sichtbare Mitgliedschaft.                                   |
| `getSessionsForGroup(groupId)`                 | `SessionWithLocation[]`; alle Status, mit `location`, nach `starts_at` aufsteigend.                        |

Listen liefern bei fehlenden sichtbaren Treffern `[]`.
Aktuelle Mitglieder dürfen sämtliche Mitgliedschaften ihrer Gruppe lesen,
einschließlich inaktiver historischer Datensätze.
Ausgetretene Mitglieder verlieren den Zugriff auf diese Gruppendaten.

### Registrierung

`SignUpInput` verlangt `username`, `email` und `password` als Strings.
`SignUpResult` enthält `user: AuthUser` mit `id` und `email` sowie
`requiresEmailConfirmation: boolean`. Zugangstokens werden nicht zurückgegeben.
Die Sitzung verwaltet der bestehende Supabase-Client.

```ts
import { signUp, type SignUpResult } from '@model';

const registration: SignUpResult = await signUp({
  username: 'Wuerfelmagier',
  email: 'spieler@example.com',
  password: enteredPassword,
});

if (registration.requiresEmailConfirmation) {
  // Ask the user to confirm their email before signing in.
}
```

Vor dem Auth-Aufruf prüft `signUp` den Benutzernamen mit der RPC
`is_username_available`. PostgreSQL entfernt äußeren Leerraum nach derselben
Regel wie der Profil-Trigger und vergleicht `lower(username)` wie der eindeutige
Index. Bei einem bereits belegten Namen wirft `signUp` den Code `username_taken`.
Leere Namen liefern `22023` mit dem Hint `username_empty`.

Die RPC ist für `anon` und `authenticated` ausführbar. Sie gibt für einen
gültigen Namen nur `true` oder `false` zurück. Die Belegung eines geratenen
Namens ist damit öffentlich prüfbar. Die RPC gibt keine Profilzeilen,
Nutzer-IDs oder E-Mail-Adressen zurück. Die Tabellenrechte und RLS-Regeln
bleiben bestehen.

Anschließend übergibt `signUp` den Namen unverändert als `options.data.username`
an Supabase Auth. Der Trigger auf `auth.users` normalisiert den Namen erneut
und legt das Profil in derselben Transaktion an. Der eindeutige Index schützt
auch direkte Auth-Aufrufe und gleichzeitige Registrierungen. Scheitert die
Profilanlage, wird auch die Kontoanlage zurückgerollt.

Die Verfügbarkeitsprüfung reserviert den Namen nicht. Wird er zwischen Prüfung
und Profilanlage belegt, kann Supabase Auth einen allgemeinen Fehler liefern.
Lokal ist das ein `AuthRetryableFetchError` mit HTTP-Status `500` ohne eigenen
Code. `signUp` meldet dann `auth_error`. Es ordnet nur ein ausdrückliches
`false` aus der Vorabprüfung als `username_taken` ein. Auch aus einem späteren
Verfügbarkeitsergebnis ließe sich die Ursache eines Auth- oder Netzwerkfehlers
nicht sicher ableiten.

Die bestehenden Auth-Einstellungen entscheiden über die E-Mail-Bestätigung.
Bei erforderlicher Bestätigung ist eine erfolgreiche Registrierung mit
`requiresEmailConfirmation: true` noch keine Anmeldung; Supabase liefert keine
Sitzung. Ohne Bestätigungspflicht liefert Supabase eine Sitzung und der Wert ist
`false`. Lokal ist `auth.email.enable_confirmations = false`; die Konfiguration
wird durch `signUp` nicht geändert. Die Registrierungsmaske und ihre Anbindung
bleiben Aufgabe von Controller und View.

Grundlagen: Supabase-Dokumentation zur [Profilanlage](https://supabase.com/docs/guides/auth/managing-user-data)
und [E-Mail-Bestätigung](https://supabase.com/docs/guides/auth/general-configuration).

## Profile

`Profile` enthält `id: string` (die Auth-Nutzer-ID) und `username: string`.

| Funktion                                   | Ergebnis und Bedeutung                                                                                           |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `getOwnProfile()`                          | `Profile \| null`; liest das eigene Profil. `null` bedeutet angemeldet, aber noch kein Profil angelegt.          |
| `saveOwnProfile(username)`                 | `Profile`; legt ausschließlich das eigene Profil an oder ändert dessen Benutzernamen.                            |
| `getActiveMemberProfilesForGroup(groupId)` | `Profile[]`; vorhandene Profile aktiver Mitglieder einer eigenen aktiven Gruppe, nach `id` aufsteigend sortiert. |

Alle drei Aufrufe benötigen eine Anmeldung. `getOwnProfile` prüft den Nutzer
über Supabase Auth. Die beiden anderen Funktionen verwenden die RPCs
`save_own_profile` und `get_active_member_profiles`.

`saveOwnProfile` entfernt äußeren Leerraum. Leere und reine Leerraum-Namen
werden mit `22023` abgelehnt. Bereits belegte Namen liefern `23505`, auch bei
anderer Groß-/Kleinschreibung. Eine reine Änderung der Schreibweise des eigenen
Namens ist erlaubt. Neue Registrierungen erhalten ihr Profil automatisch.
Bestehende Konten ohne Profil können es weiterhin über `saveOwnProfile` anlegen.
Es gibt weder automatische Nachbefüllung noch E-Mail-basierte Ersatznamen.

RLS erlaubt das eigene Profil sowie Profile von Personen mit mindestens einer
gemeinsamen Gruppe, in der beide aktiv sind. Die Gruppenabfrage ist zusätzlich
auf aktive Mitglieder der angefragten eigenen Gruppe beschränkt. Ohne sichtbare
Treffer oder eigene aktive Mitgliedschaft liefert sie `[]`. Mitglieder ohne
Profil fehlen in dieser Liste; ihre Mitgliedschaften bleiben über die bisherigen
Mitgliedschaftsfunktionen abrufbar. Der Controller muss fehlende Namen behandeln.

Direktes Schreiben und Löschen von Profilen bleibt gesperrt, auch für das eigene
Profil und für Gruppenadministratoren. Einladungen und UI sind nicht Teil
dieser Schnittstellenergänzung.

## Geschützte Schreiboperationen

| Funktion                                                       | Berechtigung und Ergebnis                                                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createGroup(name)`                                            | Angemeldeter Nutzer; erstellt Gruppe, eigene aktive Mitgliedschaft und Administration gemeinsam. Liefert `Group`.                                                                    |
| `setHostingWillingness(input)`                                 | Aktuelles Mitglied für die eigene Mitgliedschaft. Liefert `Membership`.                                                                                                              |
| `saveHostPositions(groupId, changes)`                          | Gruppenadministrator; speichert vorgegebene Positionen gemeinsam. Liefert die geänderten `Membership[]`.                                                                             |
| `admitGroupMember(input)`                                      | Gruppenadministrator; nimmt einen bestehenden Auth-Nutzer auf oder reaktiviert dessen Mitgliedschaft. Liefert `Membership`.                                                          |
| `leaveGroup(input)`                                            | Aktuelles Mitglied für den eigenen Austritt; speichert gegebenenfalls die Administrationsnachfolge oder löscht die Gruppe beim letzten aktiven Austritt. Liefert `LeaveGroupResult`. |
| `createSession(input)`                                         | Gruppenadministrator; erstellt eine geplante Session. Liefert `Session`.                                                                                                             |
| `updateSession(input)`                                         | Gruppenadministrator; bearbeitet eine geplante Session. Liefert `Session`.                                                                                                           |
| `cancelSession(expectedSession, positionChanges?)`             | Gruppenadministrator; storniert eine geplante Session. Liefert `Session`.                                                                                                            |
| `designateActualHost(expectedSession, actualHostMembershipId)` | Gruppenadministrator; benennt den tatsächlichen Host einer geplanten Session, ohne sie abzuschließen. Liefert `Session`.                                                             |
| `confirmSession(expectedSession)`                              | Aktuelles Mitglied, das als tatsächlicher Host benannt ist; ohne Benennung der geplante Host. Liefert die abgeschlossene `Session`.                                                  |

Bearbeiten, Stornieren, Benennen und Bestätigen erfordern `status = scheduled`.
Eine Bestätigung ist ab `starts_at` möglich. Maßgeblich ist die aktuelle
Datenbankzeit, nachdem die Datenbank die erforderlichen Sperren erworben hat.
Ein neuer oder neu zugewiesener geplanter Host muss aktiv und hostingbereit sein.
Ein benannter tatsächlicher Host muss aktiv sein; Hosting-Bereitschaft ist dafür
nicht erforderlich.

## Eingaben und erwarteter Zustand

Die exportierten Eingabetypen stehen in
[memberships.ts](../src/model/memberships.ts) und
[sessions.ts](../src/model/sessions.ts).

### Hosting-Bereitschaft und Positionen

`HostingWillingnessInput` enthält `groupId`, `newWillingness` und
`expectedWillingness`. Nur das Mitglied selbst kann seine Hosting-Bereitschaft
ändern. Das Abschalten leert die eigene Position. Das Einschalten hängt das
Mitglied an die Rotation an, falls es noch keine Position hat. Eine bereits
zugewiesene Position bleibt erhalten.

Ein `HostPositionChange` enthält:

- `membershipId`
- `expectedPosition`: bisherige Position oder `null`
- `newPosition`: neue Position als positive Ganzzahl

`saveHostPositions` benötigt eine nicht leere Änderungsliste mit eindeutigen
Mitgliedschafts-IDs. Alle Zielmitglieder müssen aktiv, hostingbereit und
Mitglieder derselben Gruppe sein. Nicht aufgeführte Positionen bleiben erhalten.
Administratoren können Mitglieder umsortieren. `null` ist als neue Position
unzulässig, auch bei Positionsänderungen zusammen mit einer Session-Operation.

### Aufnahme und Wiedereintritt

`AdmitGroupMemberInput` enthält `groupId`, `userId` und `expectedMembership`.

- `null` erwartet, dass noch keine Mitgliedschaft existiert.
- Neue Mitglieder sind zunächst nicht hostingbereit und haben keine Position.
- Bei vorhandener Mitgliedschaft werden `id`, `is_active` und `joined_at`
  des zuletzt gelesenen Zustands übergeben.
- Eine passende aktive Mitgliedschaft wird unverändert zurückgegeben.
- Eine inaktive Mitgliedschaft wird mit derselben ID reaktiviert.
  `joined_at` beginnt neu und die bisherige Hosting-Bereitschaft bleibt erhalten.
  Hostingbereite Mitglieder kommen ans Ende der Rotation. Andere bleiben ohne Position.
- Eine frühere Administratorrolle wird nicht wiederhergestellt.

Für `admitGroupMember` muss der Aufrufer die `userId` eines bestehenden Auth-Kontos kennen.
Öffentliche Gruppensuche, Selbstbeitritt und Beitrittsanfragen sind in dieser
Schnittstelle nicht implementiert.

### Austritt und Administrationsnachfolge

`LeaveGroupInput` enthält:

- `groupId`
- `expectedJoinedAt`: Beginn der aktuellen Mitgliedschaftsperiode
- `expectedAdminMembershipId`: zuletzt gelesene Administratorreferenz
- `successorMembershipId`: ausgewählte Nachfolgermitgliedschaft oder `null`

Bei `null` in einem der beiden Erwartungswerte bricht die Model-Funktion ab.
Legacy-Daten benötigen daher eine geklärte Datenbasis.

Nur der austretende Administrator darf einen Nachfolger übergeben.
Solange andere aktive Mitglieder bleiben, muss dieser eine andere aktive
Mitgliedschaft derselben Gruppe sein. Bleiben aktive Mitglieder, wird die eigene
Mitgliedschaft deaktiviert, ihre Hosting-Position geleert und ihre Historie erhalten.

Im selben Vorgang löscht die Datenbank persönliche Absagen der austretenden
Mitgliedschaft für Sessions dieser Gruppe mit Status `scheduled`, deren Startzeit
nach dem Austrittszeitpunkt liegt. Maßgeblich ist die Datenbankserverzeit nach
Erwerb der Gruppen- und Mitgliedschaftssperre. Persönliche Absagen für bereits
begonnene, abgeschlossene oder stornierte Sessions bleiben erhalten.
Ein Wiedereintritt stellt keine gelöschten Absagen wieder her und löscht keine
erhaltenen Absagen.

Beim Austritt des letzten aktiven Mitglieds löscht `leave_group` die Gruppe.
Fremdschlüsselkaskaden löschen in derselben Transaktion ihre Sessions, Orte,
aktiven und inaktiven Mitgliedschaften sowie die persönlichen Absagen zu
ihren Sessions. Auth-Accounts, Profile und Daten anderer Gruppen bleiben
erhalten. Auch Gruppenadministratoren dürfen Gruppen nicht direkt löschen.
Unter der Gruppensperre prüft die Operation Beitrittszeit und Administratorreferenz
und meldet bei veralteten Erwartungswerten `PT409`.

`leaveGroup` liefert den exportierten Typ `LeaveGroupResult`:

```typescript
type LeaveGroupResult =
  | { groupDeleted: false; membership: Membership; affectedSessionIds: string[] }
  | { groupDeleted: true; membership: null; affectedSessionIds: string[] };
```

Der Controller unterscheidet beide Fälle über `groupDeleted`. Nur beim gewöhnlichen
Austritt enthält `membership` den deaktivierten Datensatz, etwa als Snapshot für
einen späteren Wiedereintritt. Nach Gruppenlöschung existiert kein solcher Datensatz.

`affectedSessionIds` enthält die IDs der Sessions derselben Gruppe mit Status
`scheduled`, bei denen die austretende Mitgliedschaft als geplanter oder
tatsächlicher Host eingetragen ist. Vergangene Termine zählen, solange ihr
Status `scheduled` ist. Jede ID erscheint höchstens einmal. Ohne Treffer und
bei Gruppenlöschung ist das Array leer. Hostreferenzen und Session-Status
bleiben bei einem Austritt ohne Gruppenlöschung erhalten.

Die RPC `leave_group` ermittelt die IDs unter derselben Gruppensperre wie den
Austritt. Sie liefert genau eine Zeile mit `group_deleted`, `membership` und
`affected_session_ids` (`uuid[]`); das Model bildet diese auf `LeaveGroupResult` ab.

Der Controller wählt den vereinbarten Nachfolger aus.
Der optionale freiwillige Transfer per Anfrage und Annahme ist zurückgestellt.

### Session-Eingaben

`CreateSessionInput` enthält `groupId`, `plannedHostMembershipId`, `startsAt`,
`durationMinutes`, `location` und optional `positionChanges`.

`UpdateSessionInput` enthält `expectedSession`, `plannedHostMembershipId`,
`startsAt`, `durationMinutes`, `location` und optional `positionChanges`.

`durationMinutes` ist bei beiden Aufrufen erforderlich: eine ganze Zahl von
30 bis 1440 Minuten einschließlich der Grenzen. Das Model übergibt sie als
`session_duration_minutes` an die jeweilige RPC. Es gibt keinen Standardwert.
`Session` und `SessionWithLocation` enthalten `duration_minutes: number | null`.
`getSessionsForGroup` liest diesen Wert mit; alte Sessions ohne bekannte Dauer
bleiben lesbar. Beim Bearbeiten ist auch für sie ein gültiger Wert erforderlich.

Zeitwerte werden als ISO-8601-Zeichenketten mit Zeitzone übergeben.
`SessionLocationInput` wählt genau eine Variante:

- `{ kind: 'existing', locationId }`
- `{ kind: 'new', address }`

`expectedSession` ist der zuletzt gelesene Session-Datensatz.
Die Speicheroperation vergleicht dessen `starts_at`, `duration_minutes`, `location_id`,
`planned_host_membership_id`, `actual_host_membership_id` und `status`
mit dem aktuellen Datenbankzustand.
Dieser gemeinsame Snapshot gilt für Bearbeiten, Absagen, Benennen des tatsächlichen
Hosts und Bestätigen. Der Schlüssel `duration_minutes` muss enthalten sein; `null`
ist für alte Sessions zulässig. Eine zwischenzeitliche Änderung nur der Dauer
führt ebenfalls zu `PT409`. Danach neu laden, statt mit dem alten Snapshot
fortzufahren.

`designateActualHost` kann den tatsächlichen Host mehrfach wechseln. Der
geplante Host bleibt dabei gespeichert. `updateSession` und `designateActualHost`
weisen einer Session kein Mitglied neu als geplanten bzw. tatsächlichen Host
zu, wenn es diese Session persönlich abgesagt hat. Die Prüfung gilt für
das Ändern der geplanten Hostreferenz. Startzeit, Dauer und Ort lassen sich
auch dann bearbeiten, wenn der ersetzte geplante Host abgesagt hat, ausgetreten
ist oder seine Hosting-Bereitschaft deaktiviert hat. Dazu muss ein anderes
Mitglied als tatsächlicher Host eingetragen sein und die geplante Hostreferenz
unverändert bleiben. Neue geplante Hosts müssen weiterhin zur Gruppe gehören,
aktiv und hostingbereit sein.

### Persönliche Session-Absage

`optOutOfSession(sessionId)` speichert die eigene Absage zu einer geplanten
Session (`scheduled`) und liefert `Promise<void>`. Wiederholte Aufrufe
erzeugen keinen weiteren Datensatz. Session-Status, Hostzuordnung und
Hosting-Reihenfolge bleiben erhalten.

Nur der aktuell verantwortliche Host darf nicht persönlich absagen. Das ist
der tatsächliche Host, falls benannt, sonst der geplante Host. Nach einer
Neubenennung darf der bisher verantwortliche Host absagen. Weder eine Hostzuweisung
noch eine Terminverschiebung löscht bestehende persönliche Absagen. Das gilt auch,
wenn eine beim Austritt bereits begonnene Session während der Abwesenheit auf einen
zukünftigen Termin verschoben wird. Die Datenbank prüft Absage und Hostzuweisung
unter derselben Gruppensperre.

`getSessionParticipants(sessionId)` liefert `Membership[]` mit den aktuell
aktiven Mitgliedern der Session-Gruppe ohne persönliche Absage. Beide
Aufrufe erfordern eine aktive Mitgliedschaft in dieser Gruppe. Die
Teilnehmerliste ist eine Planungssicht und wird unabhängig vom Session-Status
aus den aktuellen Mitgliedschaften ermittelt.

Der Controller kann diese Liste als Grundlage für Hostkandidaten verwenden,
um Mitglieder mit persönlicher Absage auszuschließen. Weitere Kriterien wie
die Hosting-Bereitschaft für geplante Hosts sind separat zu prüfen.

## Atomare Speicherung und Controller-Verantwortung

Gruppenerstellung, Positionsänderungen und Session-Bestätigung werden jeweils
als zusammengehörige Speicheroperation ausgeführt.

Erstellen, Bearbeiten und Stornieren einer Session können optionale
`positionChanges` mitspeichern. Schlägt ein Teil fehl, werden auch Session-,
Positions- und gegebenenfalls neue Ortsdaten zurückgerollt.

`confirmSession` speichert tatsächlichen Host und `completed` gemeinsam.
Der geplante Host bleibt erhalten. Die Operation verändert keine Positionen.

Der Controller berechnet Hostauswahl, Rotationsfortschritt, Reservierungen,
Stornierungsfolgen, Tausch und Nachfolgeauswahl anhand der vorhandenen Daten.
Ein vergangener Termin allein bestätigt keine Durchführung.
Mehrere zukünftige Sessions sind zulässig; Positionsänderungen weisen deren
gebuchte Hosts nicht automatisch neu zu.

## Fehlerbehandlung

Alle öffentlichen Model-Funktionen melden Fehler als `ModelError`, eine
Unterklasse von `Error`. Der Controller importiert sie aus `@model` und
entscheidet anhand von `code` und gegebenenfalls `hint`.

| Feld      | Vertrag                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------- |
| `code`    | String. Nichtleere PostgreSQL-, PostgREST- und Supabase-Auth-Codes werden unverändert übernommen. |
| `message` | Diagnose für Menschen. Eine vorhandene Originalmeldung bleibt erhalten.                           |
| `hint`    | Original-Hint oder `null`. Eigene Hints sind in dieser API dokumentiert.                          |
| `details` | Originaldetails, falls vorhanden, sonst `null`.                                                   |
| `status`  | Numerischer Status aus dem Fehler oder der SDK-Antwort, falls vorhanden, sonst `undefined`.       |
| `cause`   | Das ursprüngliche Fehlerobjekt oder der ursprüngliche Fehlerwert, sonst `undefined`.              |

`message`, `details`, `status` und `cause` dienen der Diagnose.
`details` und `cause` können interne Informationen enthalten.

| Eigener Code          | Bedeutung                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `username_taken`      | Die Vorabprüfung bei `signUp` meldet einen belegten Namen.                                                                                   |
| `auth_error`          | Supabase Auth meldet oder wirft einen Fehler ohne eigenen Code.                                                                              |
| `request_failed`      | Eine sonstige SDK-Anfrage meldet oder wirft einen Fehler ohne eigenen Code.                                                                  |
| `unexpected_response` | Die Antwort fehlt oder enthält kein erwartetes Ergebnis. Reguläres `null`, `false` und `[]` bleiben gültig, wenn die Operation sie vorsieht. |
| `invalid_model_input` | `leaveGroup` wurde ohne bekannten Beitrittszeitpunkt oder Administrator aufgerufen (`leave_group_snapshot_required`).                        |

Häufige PostgreSQL-Codes:

| Code    | Bedeutung                                                        |
| ------- | ---------------------------------------------------------------- |
| `42501` | Anmeldung oder Berechtigung fehlt.                               |
| `22023` | Ungültige Eingabe oder für diese Operation unzulässiger Zustand. |
| `22P02` | Wert kann nicht in den erwarteten SQL-Typ umgewandelt werden.    |
| `PT409` | Konflikt mit dem aktuellen Datenbankzustand.                     |
| `23503` | Fremdschlüssel verletzt.                                         |
| `23505` | Eindeutigkeit verletzt.                                          |
| `23514` | CHECK-Bedingung verletzt.                                        |

### Stabile Hints für `22023`

Explizit ausgelöste `22023`-Fehler enthalten einen stabilen PostgreSQL-Hint.
PostgREST liefert ihn im Feld `hint`. Zur Zuordnung `code` und `hint` verwenden;
`message` ist für Menschen bestimmt.

| Code    | Hint                              | Ursache und betroffene Operationen                                                                                                 |
| ------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `22023` | `group_name_empty`                | `createGroup`: Gruppenname fehlt oder ist nach Normalisierung leer.                                                                |
| `22023` | `hosting_willingness_required`    | `setHostingWillingness`: Neuer oder erwarteter Wert ist `NULL`.                                                                    |
| `22023` | `position_changes_not_array`      | `saveHostPositions`, `createSession`, `updateSession`, `cancelSession`: Positionsänderungen sind kein JSON-Array.                  |
| `22023` | `position_changes_empty`          | `saveHostPositions`: Die Änderungsliste ist leer.                                                                                  |
| `22023` | `position_change_invalid`         | Positionsspeicherung: Ein Eintrag ist kein JSON-Objekt, enthält nicht alle Pflichtfelder oder hat einen unzulässigen JSON-Feldtyp. |
| `22023` | `position_membership_ids_invalid` | Positionsspeicherung: Eingelesene Mitgliedschafts-IDs sind nicht eindeutig oder `NULL`.                                            |
| `22023` | `host_position_invalid`           | Positionsspeicherung: Eine Position ist kleiner als 1 oder die neue Position ist `NULL`.                                           |
| `22023` | `membership_foreign`              | Positionsspeicherung oder geplanter Host bei `createSession`/`updateSession`: Mitgliedschaft unbekannt oder aus anderer Gruppe.    |
| `22023` | `target_user_required`            | `admitGroupMember`: Die Nutzer-ID ist `NULL`.                                                                                      |
| `22023` | `expected_membership_not_object`  | `admitGroupMember`: Erwarteter Mitgliedschaftszustand ist weder ein JSON-Objekt noch `null`.                                       |
| `22023` | `expected_membership_incomplete`  | `admitGroupMember`: Im erwarteten Mitgliedschaftszustand fehlen Pflichtfelder.                                                     |
| `22023` | `expected_joined_at_required`     | `leave_group` (RPC): Erwarteter Beitrittszeitpunkt ist `NULL`.                                                                     |
| `22023` | `successor_required`              | `leaveGroup`: Der austretende Administrator hat keinen Nachfolger angegeben, obwohl aktive Mitglieder bleiben.                     |
| `22023` | `successor_invalid`               | `leaveGroup`: Der angegebene Nachfolger ist keine andere aktive Mitgliedschaft derselben Gruppe.                                   |
| `22023` | `session_start_required`          | `createSession`, `updateSession`: Startzeitpunkt ist `NULL`.                                                                       |
| `22023` | `session_duration_invalid`        | `createSession`, `updateSession`: Dauer ist `NULL` oder liegt außerhalb von 30 bis 1440 Minuten.                                   |
| `22023` | `location_selection_invalid`      | `createSession`, `updateSession`: Orts-ID und neue Adresse wurden beide oder gar nicht angegeben.                                  |
| `22023` | `location_foreign`                | `createSession`, `updateSession`: Orts-ID unbekannt oder der Ort gehört zu einer anderen Gruppe.                                   |
| `22023` | `location_address_empty`          | `createSession`, `updateSession`: Die neue Adresse ist nach Normalisierung leer.                                                   |
| `22023` | `expected_session_not_object`     | `updateSession`, `cancelSession`, `designateActualHost`, `confirmSession`: Erwarteter Session-Zustand ist kein JSON-Objekt.        |
| `22023` | `expected_session_incomplete`     | Dieselben vier Session-Operationen: Im erwarteten Zustand fehlen Pflichtfelder.                                                    |
| `22023` | `session_not_scheduled`           | `updateSession`, `cancelSession`, `designateActualHost`, `confirmSession`, `optOutOfSession`: Status ist nicht `scheduled`.        |
| `22023` | `session_not_started`             | `confirmSession`: Der geplante Startzeitpunkt liegt noch in der Zukunft.                                                           |
| `22023` | `actual_host_invalid`             | `designateActualHost`: Der angegebene tatsächliche Host ist keine aktive Mitgliedschaft derselben Gruppe.                          |
| `22023` | `responsible_host_cannot_opt_out`  | `optOutOfSession`: Die eigene Mitgliedschaft ist der aktuell verantwortliche Host.                                                 |
| `22023` | `host_has_opted_out`               | `updateSession`, `designateActualHost`: Das neu als Host ausgewählte Mitglied hat diese Session persönlich abgesagt.               |
| `22023` | `username_empty`                  | `saveOwnProfile` und Profil-Trigger bei der Registrierung: Benutzername fehlt oder ist nach Normalisierung leer.                   |

Die Positionsspeicherung gilt auch für mitgespeicherte `positionChanges` bei
Session-Erstellung, -Bearbeitung und -Stornierung. Die Berechtigung wird geprüft,
bevor Mitgliedschaften für Positionsänderungen und geplante Hosts geprüft werden.
Inaktive oder nicht hostingbereite Mitgliedschaften derselben Gruppe liefern bei
diesen Prüfungen weiterhin `PT409`. Veraltete erwartete Positionen oder
Session-Daten liefern ebenfalls `PT409`. Nach `PT409` aktuelle Daten neu laden
und die beabsichtigte Änderung im Controller erneut prüfen oder berechnen.

Ein Fehler verwirft alle Änderungen des Aufrufs an Positionen, Session und Ort.

Der Profil-Trigger verwendet ebenfalls `username_empty`. Bei direkten
Auth-Aufrufen kann Supabase diesen Datenbank-Hint durch einen allgemeinen
Auth-Fehler ersetzen. `signUp` erhält den Hint bei der Vorabprüfung über PostgREST.

### SQL-Typfehler

Eine syntaktisch ungültige UUID oder ein nicht ganzzahliger Positionswert im
JSON für `saveHostPositions` liefert `22P02`. Dasselbe gilt für solche
`positionChanges` bei Session-Operationen und für nicht ganzzahlige
Session-Dauern. Auch syntaktisch ungültige UUIDs in RPC-Argumenten oder
JSON-Snapshots liefern diesen Code. PostgreSQL erzeugt diese Fehler bei der
Typumwandlung; PostgREST liefert in diesen Fällen `hint: null`.

Fehlt das Pflichtargument für die Dauer, findet PostgREST keine passende
RPC-Signatur (`PGRST202`).

Zusätzlich können Authentifizierungs-, Transport- und gewöhnliche
Model-Fehler auftreten. Die Tabelle ist keine abschließende Fehlerliste.
