# Entscheidungslog

Kurzes Protokoll aller Projektentscheidungen, Grundlage für die Kapitel "Vorgehen" und "Reflexion"
im Bericht. Neue Einträge unten anhängen.

Format: Datum, Entscheidung, Begründung, Alternativen, Status, wer.

Regel (Vorschlag von Mohammad im Review von PR #4): Technische Entscheidungen innerhalb der
eigenen Schicht ohne Auswirkung auf andere Schichten werden direkt eingetragen.
Schichtübergreifende oder fachliche Entscheidungen bespricht das Team zuerst, bis dahin stehen
sie mit **Status: Vorschlag** hier. Bei "Wer" wird zwischen Vorschlag, wesentlichen Ergänzungen
und Zustimmung unterschieden.

Nummern E-009 bis E-015 vergibt PR #7 (Model), die Einträge aus PR #4 folgen ab E-016.

---

### E-001 · 2026-10-26 · React Native mit Expo (SDK 58, TypeScript)

- **Begründung:** Eine Codebasis für Android und iOS. Expo Go erlaubt Tests auf dem eigenen Handy
  ohne Mac oder Android Studio. TypeScript macht die Schnittstellen zwischen den drei Schichten
  explizit.
- **Alternativen:** React Native CLI (mehr native Einrichtung), Flutter, nativ Swift/Kotlin.
- **Wer:** Team

### E-002 · 2026-10-26 · MVC-Ordnerstruktur mit erzwungenen Schichtgrenzen

- **Begründung:** Aufteilung View/Controller/Model entspricht der Teamaufteilung und der
  individuellen Benotung. ESLint (`no-restricted-imports`) verhindert Zugriffe gegen die Richtung
  view -> controller -> model, die öffentliche API jeder Schicht ist ihre `index.ts`.
- **Alternativen:** Feature-Ordner (fachlich geschnitten), MVVM.
- **Wer:** Team

### E-003 · 2026-10-26 · GitHub Flow mit Squash-Merge

- **Begründung:** Einfach für drei Personen, `main` bleibt lauffähig, Reviews verteilen Wissen über
  die Schichten. Squash hält die Historie lesbar. Details in `CONTRIBUTING.md`.
- **Alternativen:** Git Flow (zu schwer für die Teamgröße), Trunk-based ohne Reviews.
- **Wer:** Maikel

### E-004 · 2026-10-26 · Kursunterlagen und Berichtsentwürfe nicht im Repo

- **Begründung:** Die IU untersagt die Veröffentlichung der Aufgabenstellung, ausgearbeitete
  Lösungen sollen wegen Plagiatsprüfung nicht geteilt werden. Das Repo ist öffentlich, damit der
  Tutor Einblick in den Code hat.
- **Wer:** Maikel

### E-005 · 2026-10-27 · Supabase als Backend-as-a-Service

- **Begründung**: PostgreSQL passt zu den Beziehungen zwischen Accounts, Gruppen, Terminen,
  Abstimmungen und Bewertungen. Integrierte Authentifizierung und automatisch bereitgestellte
  APIs reduzieren den Backend-Aufwand. Das Team nutzt Supabase Cloud ohne lokale
  Backend-Einrichtung; Mohammad plant zusätzlich eine separate lokale Supabase-Umgebung
  über Docker für Entwicklung und Tests.
- **Alternativen:** Firebase, eigener REST-Server mit Express und Prisma.

- **Wer:** Mohammad nach Abstimmung mit dem Team

### E-006 · 2026-10-30 · Manuelles Deployment der Datenbankmigrationen

- **Entscheidung:** Mohammad übernimmt das Deployment auf Supabase Cloud.
  Übertragen werden lokal getestete Migrationen aus `main`, nachdem der zugehörige Pull Request geprüft, freigegeben und gemergt wurde.
- **Begründung:** Die Zuständigkeit entspricht der Model-Verantwortung.
  Der Ablauf hält Review und Deployment nachvollziehbar und benötigt in der aktuellen Projektphase keine zusätzliche GitHub-Integration.
- **Alternativen:** Automatisches Deployment aus `main` über die Supabase-GitHub-Integration oder GitHub Actions. Bei wachsendem Bedarf erneut bewerten.
- **Wer:** Mohammad.

### E-007 · 2026-11-02 · Begrenzter Schemaumfang für User Story 1

- **Entscheidung:** Zunächst werden nur Gruppen, Mitgliedschaften, Orte und Sessions mit den für User Story 1 benötigten Feldern umgesetzt.
  Für die Benutzeridentität genügt vorerst `auth.users`.
- **Begründung:** Ein kleiner Umsetzungsschritt erleichtert Entwicklung und Review.
  `profiles` und weitere Attribute des Gesamtentwurfs bleiben zurückgestellt und werden bei fachlichem Bedarf durch spätere Migrationen ergänzt.
- **Wer:** Mohammad.

### E-008 · 2026-11-03 · Geschützte Lesezugriffe für User Story 1

- **Entscheidung:** RLS wird vor der Cloud-Freigabe umgesetzt. Angemeldete
  Mitglieder lesen ihre eigenen Mitgliedschaften sowie die zugehörigen Gruppen,
  Sessions und Orte. Schreibzugriffe aus der App bleiben gesperrt.
  Der Model stellt eine einfache Anmeldung für bestehende Accounts bereit.
- **Begründung:** Die Lesezugriffe benötigen eine verifizierte Benutzeridentität.
  Abfragefilter allein ersetzen keine Berechtigungsprüfung.
- **Alternative:** RLS bis nach weiteren User Stories verschieben.
- **Wer:** Mohammad.

### E-009 · 2026-11-04 · Hosting-Reihenfolge und historische Mitgliedschaften

- **Entscheidung:** Die Reihenfolge liegt in `memberships.host_position`.
  Positionen sind positiv und pro Gruppe eindeutig; `NULL` und Lücken sind erlaubt.
  Beim Wiedereintritt bleibt dieselbe Mitgliedschaft erhalten, mit neuer
  Beitrittszeit und ohne frühere Position.
- **Begründung:** Eine gemeinsame Datenbasis erhält historische Hostreferenzen.
- **Alternative:** Zusätzliche Reihenfolge als Array oder JSON.
- **Wer:** Mohammad.

### E-010 · 2026-11-04 · Administration und Berechtigungen

- **Entscheidung:** Der Gruppenersteller wird Administrator und verwaltet
  Reihenfolge und Sessions. Aktuelle Mitglieder lesen die Gruppendaten und
  ändern ihre eigene Hosting-Bereitschaft. Der administrativ benannte
  tatsächliche Host bestätigt die Session, sonst der geplante Host.
- **Nachfolge:** Ältestes verbleibendes Mitglied nach aktueller Mitgliedschaftsperiode;
  Auswahl im Controller. Freiwilliger Transfer bleibt zurückgestellt.
- **Wer:** Mohammad, mit Zustimmung des Teams.

### E-011 · 2026-11-04 · Geschützte Speicherung und Zustandskonflikte

- **Entscheidung:** Änderungen erfolgen über berechtigungsgeprüfte RPCs.
  Zusammengehörige Änderungen werden atomar gespeichert.
  Veraltete Erwartungswerte liefern `PT409`.
- **Begründung:** Sichere Speicherung und erkennbare Konflikte;
  Rotations- und Auswahlverfahren bleiben im Controller.
- **Wer:** Mohammad.

### E-012 · 2026-11-04 · Aufnahme ohne zusätzlichen Beitrittsworkflow

- **Entscheidung:** Der Administrator nimmt Nutzer auf und reaktiviert
  Mitgliedschaften. Ein zusätzlicher Beitrittsworkflow gehört nicht zum
  ursprünglich festgelegten Story-Umfang.
- **Alternative:** Beitrittsanfragen mit Freigabe als eigene User Story.
- **Wer:** Team bei der ursprünglichen Festlegung der User Stories.

### E-013 · 2026-11-08 · Registrierung und Profile als gemeinsame Grundlage

- **Entscheidung:** `profiles` ergänzt Auth-Accounts um einen bewusst gewählten,
  nicht leeren Benutzernamen, eindeutig ohne Groß-/Kleinschreibung. Neue
  Registrierungen verlangen Benutzername, E-Mail und Passwort; das Profil wird
  automatisch und atomar mit dem Konto angelegt. Bestehende Accounts bleiben
  ohne Profil nutzbar; keine Ableitung aus E-Mail-Adressen.
  Schreiben ist auf das eigene Profil beschränkt. Lesen ist für das eigene
  Profil und aktive Mitglieder gemeinsamer aktiver Gruppen erlaubt.
- **Einordnung:** Gemeinsame technische Grundlage, keine Anforderung aus US2.
  Einladungen und Eingabemaske bleiben außerhalb dieses Schritts.
  Die bisherigen Teamentscheidungen und das Austrittsverhalten bleiben erhalten.
- **Alternative:** Separate Profilanlage nach der Registrierung; wegen möglicher
  Konten ohne Profil bei einem Fehler verworfen.
- **Wer:** Mohammad.

### E-014 · 2026-11-08 · Gruppenlöschung beim letzten aktiven Austritt

- **Entscheidung:** Beim Austritt des letzten aktiven Mitglieds werden die Gruppe,
  ihre Sessions, Orte und alle Mitgliedschaften einschließlich inaktiver
  Mitgliedschaften in einer Transaktion gelöscht. Auth-Accounts, Profile und
  andere Gruppen bleiben erhalten.
- **Alternative:** Leere Gruppe mit historischen Daten erhalten.
- **Wer:** Team.

Details: [Datenmodell](datenmodell.md) und [Model-API](model-api.md).

### E-015 · 2026-11-08 · Standardteilnahme und persönliche Absage

- **Entscheidung:** Aktive Gruppenmitglieder gelten bei geplanten Sessions standardmäßig als Teilnehmende. Jedes Mitglied kann die eigene Teilnahme an einer einzelnen Session absagen.
- **Wer:** Team.

### E-016 · 2026-11-05 · Überschneidungen warnen statt verbieten (E1)

- **Entscheidung:** Eine Person darf beliebig viele Termine in beliebig vielen Gruppen haben,
  auch am selben Tag oder zur selben Zeit. Der Controller meldet Überschneidungen nur als Warnung:
  `overlap` bei zeitlicher Überlappung von Terminen verschiedener Gruppen, `same-day` bei gleichem
  Kalendertag ohne Überlappung. Termine derselben Gruppe und persönlich abgesagte Termine werden
  nicht verglichen. Ein Termin hat eine Pflicht-Dauer statt einer optionalen Endzeit.
- **Begründung:** Spieler:innen entscheiden selbst, welchen Termin sie wahrnehmen. Ein Verbot
  würde legitime Fälle blockieren, z. B. eine kurze Session vor einer zweiten am Abend.
  Die reine Zeitüberlappung ist eindeutig und gut testbar.
- **Alternativen:** Überschneidungen verbieten; zusätzlich Mindestabstand inkl. Anfahrt prüfen
  (offener Punkt im Konzept, verworfen, weil Anfahrtszeiten unbekannt sind).
- **Status:** abgestimmt (Zustimmung Mohammad und Karin im Review von PR #4).
- **Wer:** Vorschlag Maikel (Controller).

### E-017 · 2026-11-05 · Beitritt per Einladungscode

- **Entscheidung:** Beitritt per Einladungscode, den Mitglieder teilen (z. B. per WhatsApp):
  ein Code je Gruppe, gültig 7 Tage, beliebig viele Beitritte. Entfernte Personen können erst
  nach Freigabe durch die Leitung wieder beitreten. Der Code wird zunächst von Hand eingegeben,
  ein direkter Link in die App folgt eventuell später.
- **Begründung:** Ein Code lässt sich ohne eigene Freundesliste oder Suche über vorhandene
  Messenger teilen. `admitGroupMember` allein braucht die `userId` der Person, die die Leitung
  nicht kennt.
- **Alternativen:** Aufnahme nur durch die Leitung (E-012); Einladung per E-Mail; Einmal-Codes.
- **Status:** Vorschlag. Rechte der Gruppenleitung sind in E-010 geregelt, die Umsetzung im Model
  hat Mohammad als Ergänzung zu US 2 angekündigt.
- **Wer:** Vorschlag Maikel (Controller), Verzicht auf den direkten Link Karin (View).

### E-018 · 2026-11-05 · Push-Benachrichtigungen oder Stories 7 bis 9

- **Vorschlag:** Erinnerungen (Abstimmung, Essenswahl, Bestellung, Bewertung, Bestätigung)
  erscheinen als Hinweise auf der Startseite, Verspätungen am Termin. Lieferdienste und Menüs
  sind feste Beispieldaten ohne echte Bestellung oder Bezahlung.
- **Einwand (Mohammad):** Gerade bei Verspätungen (Story 6) muss man ohne Push die App offen
  halten. Push könnte mehr Nutzen bringen als die optionalen Essens-Stories.
- **Grober Aufwandsvergleich:**
  - Push mit `expo-notifications`: Remote-Push läuft auf Android nicht in Expo Go, nötig ist ein
    Development Build (EAS). Dazu Push-Token je Gerät speichern, Versand serverseitig auslösen
    (z. B. Supabase Edge Function oder Datenbank-Trigger), Tests auf echten Geräten. Berührt
    alle drei Schichten.
  - Stories 7 bis 9: reine Controller-Logik (Mehrheit, Stub-Daten, Zeitfenster) plus drei
    Tabellen im Model und drei Screens. Gut mit Unit-Tests prüfbar, keine neue Infrastruktur.
  - Mittelweg: lokale Erinnerungen (`expo-notifications` ohne Server) für Stories 7 und 5.
    Hilft bei Verspätungen anderer aber nicht.
- **Status:** offen, Entscheidung im nächsten Teamtreffen.
- **Wer:** Vorschlag Maikel (Controller), Einwand Mohammad (Model).

### E-019 · 2026-12-02 · Gastgeber-Rotation als Warteschlange, kein Tausch

- **Vorschlag:** Die Reihenfolge aus `host_position` ist eine Warteschlange der hostingbereiten
  Mitglieder. Beim Anlegen eines Termins rückt die geplante Gastgeber:in ans Ende, bei einer
  Absage wieder ganz nach vorn. Eine Vertretung (tatsächlicher Host) ändert die Reihenfolge
  nicht. Einen eigenen Tausch zweier Termine gibt es nicht, er wird als zwei Vertretungen
  abgebildet. Wer die Bereitschaft einschaltet, kommt ans Ende.
- **Begründung:** Passt direkt zur Model-API aus PR #7 (`positionChanges` werden atomar mit dem
  Termin gespeichert). Mehrere kommende Termine bekommen automatisch verschiedene Personen.
  Ohne Tausch braucht es keine Zustimmungsanfragen und keine weitere Model-Funktion.
- **Alternativen:** Feste Reihenfolge, nächste Person aus dem letzten nicht abgesagten Termin
  abgeleitet (Entwurf vom 05.11.); Tausch mit oder ohne Zustimmung beider Gastgeber:innen.
- **Status:** Vorschlag, beantwortet Mohammads Fragen zur Rotation im Review von PR #4.
- **Wer:** Vorschlag Maikel (Controller), Datenbasis Mohammad (Model).

### E-020 · 2026-12-02 · Abschluss eines Termins durch die Gastgeber:in

- **Vorschlag:** Ein Termin gilt erst als stattgefunden, wenn die tatsächliche Gastgeber:in
  (sonst die geplante) ihn bestätigt (`completed`). Dabei hält sie fest, wer anwesend war. Nur
  bestätigte Termine zählen in der Statistik (E2), bewerten (Story 5) dürfen nur bestätigte
  Anwesende.
- **Begründung:** Im Treffen am 31.10. besprochen, im Model mit `confirmSession` schon angelegt.
  Abgesagte oder ausgefallene Termine verfälschen so weder Statistik noch Bewertungen.
- **Alternative:** Termin gilt mit Ablauf der Zeit als stattgefunden, alle Mitglieder ohne
  Absage dürfen bewerten.
- **Status:** Vorschlag.
- **Wer:** Idee aus dem Teamtreffen, Model-Entwurf Mohammad, Controller-Regeln Maikel.
