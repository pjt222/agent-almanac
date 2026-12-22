---
name: verify-agent-output
description: >
  Lieferergebnisse validieren und Belegketten aufbauen, wenn Arbeit zwischen
  Agenten übergeben wird. Umfasst die Spezifikation des erwarteten
  Ergebnisses vor der Ausführung, die Erzeugung strukturierter Belege während
  der Ausführung, die Validierung der Lieferergebnisse gegen externe Anker
  nach der Ausführung, Abschlussquittungen für externe Nebenwirkungen,
  Prüfungen der Wiedergabetreue bei komprimierten oder zusammengefassten
  Ausgaben, die Klassifizierung von Vertrauensgrenzen und strukturierte
  Beanstandungen bei fehlgeschlagener Verifizierung. Verwenden beim
  Koordinieren von Multi-Agenten-Workflows, beim Prüfen agentenübergreifender
  Übergaben, beim Erstellen extern ausgerichteter Ausgaben, beim Bestätigen,
  dass ein Beitrag, eine Nachricht, eine Datensatzänderung oder eine Zahlung
  tatsächlich angekommen ist, oder beim Auditieren, ob die Zusammenfassung
  eines Agenten ihr Quellmaterial getreu wiedergibt.
locale: de
source_locale: en
source_commit: 883abb8d6
fence_basis_commit: 883abb8d6
translator: claude-opus-5-6
translation_date: 2026-12-22
license: MIT
allowed-tools: Read Write Edit Bash Grep Glob
metadata:
  author: Philipp Thoss
  version: "2.1"
  domain: general
  complexity: intermediate
  language: multi
  tags: verification, trust, evidence-trail, deliverable-validation, inter-agent, quality-assurance
---

# Agent-Ausgabe verifizieren

Verifizierbare Lieferung zwischen Agenten herstellen. Wenn ein Agent eine Ausgabe erzeugt, die ein anderer Agent weiterverarbeitet — oder auf die sich ein Mensch verlässt —, braucht die Übergabe mehr als „sieht gut aus“. Dieser Skill beschreibt die Praxis, prüfbare Erwartungen zu definieren, bevor die Arbeit beginnt, Belege als Nebenprodukt der Arbeit zu erzeugen und Lieferergebnisse gegen externe Anker statt durch Selbsteinschätzung zu validieren. Das Kernprinzip: Wiedergabetreue lässt sich nicht intern messen. Ein Agent kann seine eigene komprimierte Ausgabe nicht zuverlässig verifizieren; Verifizierung erfordert einen externen Bezugspunkt.

## Wann verwenden

- Ein Multi-Agenten-Workflow übergibt Lieferergebnisse von einem Agenten an einen anderen
- Ein Agent erzeugt extern ausgerichtete Ausgaben (Berichte, Code, Deployments), auf die sich ein Mensch verlassen wird
- Das Lieferergebnis ist eine Änderung in einem anderen System (ein veröffentlichter Beitrag, eine gesendete Nachricht, ein aktualisierter Datensatz, eine ausgeführte Zahlung), bei der eine erfolgreiche Tool-Antwort nur beweist, dass die Anfrage angenommen wurde
- Ein Agent fasst Daten zusammen, komprimiert oder transformiert sie, und die Zusammenfassung muss die Quelle getreu wiedergeben
- Ein Team-Koordinationsmuster erfordert eine strukturierte Validierung der Übergaben zwischen Mitgliedern
- Vertrauensgrenzen müssen festgelegt werden — also die Entscheidung, was Verifizierung erfordert und worauf vertraut werden kann
- Für Compliance oder Reproduzierbarkeit ist ein Audit-Trail erforderlich

## Eingaben

- **Erforderlich**: Das zu verifizierende Lieferergebnis (Datei, Artefakt, Bericht oder strukturierte Ausgabe)
- **Erforderlich**: Die Spezifikation des erwarteten Ergebnisses (wie „fertig“ aussieht)
- **Optional**: Das Quellmaterial (für Prüfungen der Wiedergabetreue bei Zusammenfassungen oder Transformationen)
- **Optional**: Klassifizierung der Vertrauensgrenze (`cross-agent`, `external-facing`, `internal`)
- **Optional**: Verifizierungstiefe (`spot-check`, `full`, `sample-based`)
- **Optional**: Bei einer externen Nebenwirkung der nächste Akteur und die Schnittstelle, über die er liest (Schritt 3.5)

## Vorgehensweise

### Schritt 1: Erwartetes Ergebnis spezifizieren

Vor Beginn der Ausführung aufschreiben, wie „fertig“ aussieht, und zwar als Reihe konkreter, prüfbarer Bedingungen. Verifizierbare Aussagen statt subjektiver Kriterien („gute Qualität“) verwenden.

Kategorien prüfbarer Bedingungen:

- **Existenz**: Datei existiert unter dem Pfad, Endpunkt antwortet, Datensatz ist in der Datenbank vorhanden
- **Form**: Ausgabe hat N Spalten, JSON entspricht dem Schema, Funktion hat die erwartete Signatur
- **Inhalt**: Wert liegt im zulässigen Bereich, Zeichenkette entspricht dem Muster, Liste enthält die erforderlichen Elemente
- **Verhalten**: Testsuite läuft erfolgreich durch, Befehl endet mit Exit-Code 0, API gibt den erwarteten Statuscode zurück
- **Konsistenz**: Hash der Ausgabe entspricht dem Hash der Eingabe, Zeilenanzahl bleibt nach der Transformation erhalten, Summen stimmen überein

Eine Beispielspezifikation steht in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification).

**Erwartet:** Eine schriftliche Spezifikation mit mindestens einer prüfbaren Bedingung pro Lieferergebnis. Jede Bedingung ist maschinell verifizierbar (kann durch ein Skript oder einen Befehl geprüft werden, nicht nur durch Lesen und Beurteilen).

**Bei Fehler:** Wenn sich das erwartete Ergebnis nicht konkret formulieren lässt, ist die Aufgabe selbst unzureichend spezifiziert. Die Aufgabendefinition zurückweisen und klären lassen, bevor es weitergeht — vage Erwartungen führen zu nicht verifizierbarer Arbeit.

### Schritt 2: Belegkette während der Ausführung erzeugen

Während die Arbeit voranschreitet, strukturierte Belege als Nebenprodukt der Arbeit ausgeben. Die Belegkette ist kein separater Verifizierungsschritt — sie entsteht durch die Ausführung selbst.

Zu erfassende Belegarten: Zeitmessung, Prüfsummen, Testergebnisse, eine Diff-Zusammenfassung und Tool-Versionen ([Beispieldatensatz](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)).

Praktische Befehle zum Erzeugen jeder Belegart stehen in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands).

**Erwartet:** Ein Verzeichnis `evidence/` (oder ein strukturiertes Log), das mindestens Prüfsummen und Zeitmessung für jedes erzeugte Artefakt enthält. Belege werden als Teil der Arbeit erzeugt, nicht nachträglich rekonstruiert.

**Bei Fehler:** Wenn das Erzeugen der Belege die Ausführung stört, so viel wie möglich erfassen, ohne die Arbeit zu blockieren. Mindestens nach Abschluss die Prüfsummen der Dateien aufzeichnen — das ermöglicht eine spätere Verifizierung, selbst wenn keine Belege in Echtzeit erfasst wurden.

### Schritt 3: Lieferergebnisse gegen erwartete Ergebnisse validieren

Nach der Ausführung das Lieferergebnis gegen die Spezifikation aus Schritt 1 prüfen. Externe Anker verwenden — Testsuites, Schema-Validatoren, Prüfsummen, Zeilenanzahlen —, statt den erzeugenden Agenten zu fragen: „Ist das korrekt?“

Befehle für jede Kategorie stehen in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands).

**Erwartet:** Alle Prüfungen sind bestanden. Die Ergebnisse werden als strukturierte Ausgabe (PASS/FAIL pro Bedingung) zusammen mit der Belegkette aus Schritt 2 aufgezeichnet.

**Bei Fehler:** Teilweise bestandene Prüfungen nicht stillschweigend akzeptieren. Jedes FAIL löst den Prozess der strukturierten Beanstandung in Schritt 6 aus. Aufzeichnen, welche Prüfungen bestanden wurden und welche fehlgeschlagen sind — auch Teilergebnisse sind wertvolle Belege.

### Schritt 3.5: Externe Nebenwirkungen mit einer Abschlussquittung verifizieren

Wenn das Lieferergebnis eine Änderung in einem anderen System ist, gibt es keine Datei, die sich hashen ließe, und eine erfolgreiche Tool-Antwort beweist nur, dass die Anfrage angenommen wurde. Jede externe Aktion als zwei Phasen behandeln: den Schreibvorgang und einen unabhängigen Lesevorgang, der den entstandenen Zustand über die Schnittstelle ausliest, die der nächste Akteur nutzen wird.

1. Vor dem Schreibvorgang die Stufe wählen, die die Wirkung erreichen muss (`target_level`: `visible` oder `usable_by_actor`, niemals `accepted`; maßgeblich ist ihre Vertrauensgrenze in Schritt 5), und benennen: den nächsten Akteur, die Schnittstelle, über die diese Stufe gelesen wird, und die Fehlerdomäne, von der der Lesevorgang unabhängig sein muss (Schreibpfad, Lesepfad, gemeinsame Abhängigkeiten).
2. `effect` setzen: `write` für ein Anlegen oder Aktualisieren, `removal` für ein Löschen oder einen Widerruf. Dann das Ziel über diese Schnittstelle lesen und `prior_hash` aufbewahren: seine kanonischen Felder vor dem Schreibvorgang (bei einer Entfernung die des Objekts, das verschwinden soll), gehasht wie in Teilschritt 3, oder `null`, wenn noch kein Objekt existiert.
3. Schreiben und die Schreibquittung sowie einen `intent_hash` aufbewahren: einen Hash der kanonischen Felder, die geschrieben werden sollten, normalisiert auf das Schema des Ziels. Eine Entfernung schreibt keine Felder, ihr `intent_hash` ist daher `null`.
4. Das Ziel über diese Schnittstelle zurücklesen und dieselben Felder in ihrem jetzigen Stand hashen, auf dieselbe Weise normalisiert (`canonical_hash`). Ist dieser Hash gleich `intent_hash`, enthält das Ziel das Beabsichtigte; ist er gleich `prior_hash`, zeigt es noch den Zustand vor dem Schreibvorgang. Bei einer Entfernung die ID selbst lesen: Beleg ist die direkte Antwort des Ziels, dass die ID nicht mehr existiert (siehe Prüfergebnisse), nicht ein Hash, und `canonical_hash` umfasst, was der Lesevorgang noch zurückgibt, oder ist `null`.
5. Die höchste Stufe, die durch Belege erreicht ist, als `claim_level` aufzeichnen und das, was der letzte Lesevorgang ergeben hat, als `check`.

| Stufe | Bedeutung | Nur erreichbar durch |
|---|---|---|
| `accepted` | Der Transport hat Erfolg gemeldet, auch bei einer Entfernung | Die Schreibquittung |
| `visible` | Das Objekt und seine kanonischen Felder existieren am Ziel; bei einer Entfernung antwortet das Ziel direkt, dass die ID nicht mehr existiert | Einen unabhängigen Lesevorgang über eine benannte Beobachterschnittstelle |
| `usable_by_actor` | Die eigene Schnittstelle des nächsten Akteurs zeigt es; bei einer Entfernung antwortet diese Schnittstelle, dass die ID nicht mehr existiert | Einen Lesevorgang über die Schnittstelle dieses Akteurs |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**Prüfergebnisse.** Was eine Aufzeichnung behauptet und was die Prüfung dieser Behauptung ergeben hat, sind getrennte Felder. Die Prüfung wird mit einem von fünf Ergebnissen aufgezeichnet, die in `verify-agent-output` und `record-negative-evidence` dieselben sind:

| `outcome` | Bedeutung |
|---|---|
| `verified` | Die Prüfung lief und fand einen positiven Beleg für die Behauptung |
| `failed` | Die Prüfung lief und fand einen Beleg, der der Behauptung widerspricht |
| `unresolvable` | Die Prüfung lief, konnte aber nicht auflösen, was die Aufzeichnung benennt (eine ID, eine Schnittstelle, eine Regel) |
| `absent` | Die Prüfung lief am benannten Ort und fand nichts von der behaupteten Wirkung |
| `not_checked` | Es ist keine Prüfung gegen eine Quelle außerhalb der Eigendarstellung des Akteurs gelaufen |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

Entscheidend ist, woher der Beleg stammt, nicht, wer ihn liest: `verified`, `failed`, `unresolvable` und `absent` stützen sich auf eine Quelle außerhalb der Eigendarstellung des Akteurs (das zurückgelesene Ziel, das Log eines Gates, das Journal eines Schedulers), und was der Akteur über sich selbst berichtet (sein eigenes Log, sein Gedächtnis oder seine Zusammenfassung), ist `not_checked`. Ein `verified` setzt voraus, dass etwas gesehen wurde; eine bestätigte Abwesenheit ist daher `absent`, niemals `verified`. Bei einer Entfernung ist die direkte Antwort des Ziels, dass diese ID nicht mehr existiert, dieser positive Beleg: ein 410 oder ein Widerrufseintrag, oder ein 404 von einem Lesepfad, der nur bei fehlenden IDs mit 404 antwortet, niemals bei verweigertem Zugriff. `absent` oder `not_checked` niemals mit `failed` oder `verified` zusammenlegen: Nichts zu finden widerspricht nichts, und eine ungeprüfte Behauptung gilt nicht als bestanden.

Diese fünf Werte, getrennt gehalten von dem, was eine Aufzeichnung behauptet, folgen einer Liste, die in einem Kommentar zum agent-almanac-Issue #649 vorgeschlagen wurde.
<!-- outcome-vocabulary:end -->

`claim_level` steigt nur dann auf eine Stufe, wenn ein Lesevorgang dieser Stufe `verified` ergibt, und die Quittung ist abgeschlossen, wenn es gleich `target_level` ist. Bis dahin ist die Quittung im Zustand `written_pending_observer_visibility`: Eine Prüfung steht auf `not_checked` oder `absent` (oder auf `verified` über einen Pfad, der nicht unabhängig ist, siehe „Bei Fehler“ unten), und die Quittung trägt eine Frist (`expires_at`) und eine `expiry_action`: erneut beobachten (`observe`), eine Korrektur entwerfen (`draft`), einen Menschen fragen (`ask`) oder abbrechen (`abort`), niemals blind erneut schreiben.

Auf einer Quittung wird jedes Prüfergebnis auf genau eine Weise behandelt, in `check` und `witness_check` gleichermaßen. `absent` innerhalb des Zeitfensters heißt ausstehend: Ein Lesevorgang, der kein Objekt findet (ein 404 auf eine angelegte ID) oder nur den vor dem Schreibvorgang aufgezeichneten Zustand (`canonical_hash` gleich `prior_hash`, wie bei einem nachhängenden Replikat), ist `absent`, nicht `failed`; bei einer Entfernung ist nur die oben beschriebene direkte Antwort `verified`, ein 404 von jedem anderen Lesepfad oder das noch unverändert vorgefundene Objekt ist daher `absent`. `failed` ist ein Zustand, den Verzögerung nicht erklären kann: Der Lesevorgang nach einem Anlegen oder Aktualisieren entspricht weder `prior_hash` noch der Absicht (falscher Inhalt, falsches Ziel), das Objekt einer Entfernung wird verändert, aber nicht widerrufen vorgefunden, oder der Zustand aus einem `prior_hash`, der nicht null ist, zeigt sich nach `expires_at` immer noch. In jedem dieser Fälle anhalten und es melden (Schritt 6). `unresolvable` bedeutet, dass der Lesevorgang gar nicht durchgeführt werden konnte (eine fehlerhafte ID, eine Schnittstelle, die einen Fehler liefert oder den Zugriff verweigert): als Meta-Fehler nach Schritt 6 melden, nicht als ausstehend. Eine Quittung, die bei `expires_at` noch auf `absent` oder `not_checked` steht, führt ihre `expiry_action` aus, und der Bericht sagt, welches von beiden es war.

```yaml
completion_receipt:
  intended_effect: "publish comment on post 4711"
  effect: write                    # write | removal
  next_actor: "human reader of the thread"
  observer_surface: "GET /posts/4711/comments (public read path)"
  witness_failure_domain:
    writer_path: "POST /comments (authenticated session)"
    read_path: "public CDN read"
    shared_dependencies: ["API gateway"]
  write_receipt: {id: "c-123", returned_at: "2026-08-18T12:19:41Z"}
  prior_hash: null                 # the fields before the write; null: no object yet
  intent_hash: "sha256:..."
  canonical_hash: "sha256:..."
  target_level: visible            # visible | usable_by_actor
  claim_level: visible             # the rung reached so far
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T12:20:00Z"
    evidence: "c-123 listed; canonical fields match the intent"
  expires_at: "2026-08-18T12:25:00Z"
  expiry_action: ask               # observe | draft | ask | abort
```

**Unabhängigkeit des Zeugen.** Ein Lesevorgang ist nur von der Fehlerdomäne unabhängig, die benannt wurde. Einen Zeugen außerhalb der Plattform einsetzen, wenn ein Fehler, den ihre eigenen Schnittstellen gemeinsam haben, den Abschluss einer Geldbewegung, einer unumkehrbaren Löschung, einer Identitäts- oder Zugriffsänderung oder einer öffentlichen Zusage vortäuschen könnte. Der Test: Wenn die Plattform über alle ihre eigenen Schnittstellen hinweg übereinstimmend lügen würde, wäre ein sicheres Wiederholen oder Rückgängigmachen dann noch möglich? Diesen Zeugen als `witness_surface` und `witness_check` (die vier Felder von `check`) aufzeichnen, neben der eigenen Antwort der Plattform in `check`: Bei einer unumkehrbaren Löschung enthält `check` die direkte Antwort des Ziels, dass die ID nicht mehr existiert, und `witness_check` einen Lesevorgang von außen, der dies nach demselben Maßstab zeigt. `claim_level` erreicht `target_level` nur, wenn beide `verified` sind; jeder Lesevorgang behält sein eigenes Prüfergebnis.

**Disziplin beim Wiederholen.** Die Beobachtung innerhalb des Zeitfensters beliebig oft wiederholen. Den Schreibvorgang nur mit neuer Autorisierung oder einem Idempotenznachweis wiederholen. Wenn `expires_at` verstreicht, die `expiry_action` ausführen, statt erneut zu senden. Ausgearbeitete Beispiele: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md).

**Erwartet:** Jede externe Nebenwirkung hat eine Quittung, die `effect`, nächsten Akteur, Beobachterschnittstelle und Fehlerdomäne benennt, wobei `prior_hash`, `target_level`, `claim_level` und `check` (sowie `witness_check`, wo erforderlich) getrennt aufgezeichnet sind.

**Bei Fehler:** Wenn kein unabhängiger Lesepfad existiert, zeichnet ein Lesevorgang über den eigenen Pfad des Schreibenden trotzdem als `check` auf, was er gefunden hat, aber `claim_level` bleibt auf `accepted`, weil eine höhere Stufe einen unabhängigen Lesevorgang erfordert. Die Wirkung niemals als erledigt melden und die fehlende Schnittstelle in der strukturierten Beanstandung (Schritt 6) benennen.

### Schritt 4: Wiedergabetreue komprimierter Ausgaben prüfen

Wenn ein Agent Daten zusammenfasst, komprimiert oder transformiert, ist die Ausgabe absichtlich kleiner als die Eingabe. Eine Zusammenfassung lässt sich nicht verifizieren, indem man nur die Zusammenfassung liest — sie muss mit der Quelle verglichen werden. Die Wiedergabetreue anhand von Stichproben verifizieren.

Verfahren:

1. Eine Zufallsstichprobe aus dem Quellmaterial auswählen (3-5 Elemente für Stichproben, 10 % für gründliche Prüfungen)
2. Für jedes ausgewählte Element verifizieren, dass es in der komprimierten Ausgabe korrekt wiedergegeben ist
3. Auf erfundene Inhalte prüfen — Elemente in der Ausgabe, die keine Quelle haben

Eine Shell-Version dieser drei Prüfungen steht in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check).

Bei Textzusammenfassungen, für die ein exakter Abgleich nicht möglich ist, die Kernaussagen verifizieren:

- Zitierte Statistiken stimmen mit den Quelldaten überein
- In der Zusammenfassung genannte Entitäten existieren in der Quelle
- Kausalaussagen oder Rangfolgen werden durch die zugrunde liegenden Daten gestützt
- In der Zusammenfassung erscheinen keine Elemente, die in der Quelle fehlen

**Erwartet:** Alle ausgewählten Elemente sind korrekt wiedergegeben. Keine erfundenen Inhalte gefunden. Zentrale Statistiken in der Zusammenfassung stimmen mit den aus der Quelle berechneten Werten überein.

**Bei Fehler:** Wenn Prüfungen der Wiedergabetreue fehlschlagen, ist der Zusammenfassung nicht zu trauen. Die konkreten Abweichungen im Format der strukturierten Beanstandung aus Schritt 6 melden. Der erzeugende Agent muss die Zusammenfassung neu aus der Quelle ableiten, nicht die vorhandene Ausgabe flicken.

### Schritt 5: Vertrauensgrenzen klassifizieren

Nicht alles muss verifiziert werden. Übermäßige Verifizierung hat ihren eigenen Preis — sie verlangsamt die Ausführung, erhöht die Komplexität und kann falsches Vertrauen in den Verifizierungsprozess selbst erzeugen. Ausgaben nach Vertrauensniveau klassifizieren, um den Verifizierungsaufwand dort zu bündeln, wo er zählt.

Klassifizierung der Vertrauensgrenzen:

| Grenze | Verifizierung erforderlich | Beispiele |
|---|---|---|
| **Agentenübergreifende Übergabe** | Ja — immer | Agent A erzeugt Daten, die Agent B weiterverarbeitet; ein Teammitglied gibt ein Lieferergebnis an die Leitung weiter |
| **Extern ausgerichtete Ausgabe** | Ja — immer | An Menschen gelieferte Berichte, bereitgestellter Code, veröffentlichte Pakete, API-Antworten |
| **Externe Nebenwirkung, umkehrbar** | Ja — Abschlussquittung | Ein gespeicherter Entwurf, ein hinzugefügtes Label, eine gesetzte Reaktion |
| **Externe Nebenwirkung, unumkehrbar** | Ja — Quittung mit einem Zeugen von außen | Überwiesenes Geld, gelöschte Daten, gewährter Zugriff, eine öffentliche Zusage |
| **Komprimiert/zusammengefasst** | Ja — stichprobenbasiert | Jede Ausgabe, die absichtlich kleiner als ihre Eingabe ist (Zusammenfassungen, Aggregationen, Auszüge) |
| **Internes Zwischenergebnis** | Nein — vertrauen, Prüfsummen genügen | Temporäre Dateien, Zwischenergebnisse von Berechnungen, interner Zustand zwischen Schritten |
| **Idempotente Operationen** | Nein — einmal verifizieren | Schreiben von Konfigurationsdateien, deterministische Transformationen, reine Funktionen mit bekannten Eingaben |

Verifizierung verhältnismäßig anwenden:

- **Agentenübergreifende Übergaben**: Vollständige Validierung gegen die Spezifikation des erwarteten Ergebnisses (Schritt 3)
- **Extern ausgerichtete Ausgaben**: Vollständige Validierung, bei Zusammenfassungen zusätzlich Prüfungen der Wiedergabetreue (Schritte 3-4)
- **Externe Nebenwirkungen** (Schritt 3.5): wenn umkehrbar, mindestens `visible` anstreben und die ID sowie ein kritisches Feld zurücklesen; wenn unumkehrbar, `usable_by_actor` anstreben und Ziel, Inhalts-Hash, für den Akteur sichtbaren Zustand und Zeitstempel zurücklesen, in `check` und in einem `witness_check` von außen
- **Interne Zwischenergebnisse**: Nur Prüfsummen aufzeichnen (Schritt 2) — bei Bedarf verifizieren, wenn nachgelagerte Schritte fehlschlagen
- **Idempotente Operationen**: Bei der ersten Ausführung verifizieren, bei Wiederholung vertrauen

**Erwartet:** Jedes Lieferergebnis im Workflow ist einer der Vertrauensgrenzen-Kategorien zugeordnet. Der Verifizierungsaufwand konzentriert sich auf agentenübergreifende und extern ausgerichtete Grenzen.

**Bei Fehler:** Im Zweifel verifizieren. Die Kosten falschen Vertrauens (schlechte Ausgaben zu akzeptieren) übersteigen fast immer die Kosten unnötiger Verifizierung. Standardmäßig verifizieren und nur dann lockern, wenn Belege dafür vorliegen, dass eine Grenze sicher ist.

### Schritt 6: Bei Fehlschlag strukturierte Beanstandungen melden

Wenn die Verifizierung fehlschlägt, eine strukturierte Beanstandung erstellen, statt die Ausgabe stillschweigend zu akzeptieren oder stillschweigend abzulehnen. Eine strukturierte Beanstandung macht den Fehlschlag bearbeitbar — sie teilt dem erzeugenden Agenten (oder dem Menschen) genau mit, was erwartet wurde, was geliefert wurde und wo die Lücke liegt.

Den Bericht mit `verification_result: FAIL`, dem `deliverable` und einem `timestamp` eröffnen. Unter `failures` jeden fehlgeschlagenen `check` mit seinen Werten `expected` und `actual`, einer `severity` und einer `note` aufzeichnen; die bestandenen Prüfungen unter `passes` auflisten und mit einer `recommendation` schließen ([Beispielbericht](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)).

Grundsätze für das Melden von Beanstandungen:

- **Konkret sein**: „3 negative Werte in den Zeilen 42, 187, 301 gefunden“, nicht „einige Werte sind falsch“
- **Erwarteten und tatsächlichen Wert angeben**: Auf die Lücke zwischen beiden kommt es an
- **Schweregrad klassifizieren**: `error` (blockiert die Abnahme), `warning` (mit Vorbehalt akzeptieren), `info` (zu Protokoll genommen)
- **Maßnahme empfehlen**: Beheben und neu ausführen, mit Vorbehalt akzeptieren oder ganz ablehnen
- **Niemals stillschweigend akzeptieren**: Soziales Vertrauen („der andere Agent hat gesagt, es passt“) ist ein Angriffsvektor. Dem Beleg vertrauen, nicht der Behauptung.

**Erwartet:** Jede fehlgeschlagene Verifizierung führt zu einer strukturierten Beanstandung mit mindestens: der fehlgeschlagenen Prüfung, dem erwarteten Wert, dem tatsächlichen Wert und einer Einstufung des Schweregrads.

**Bei Fehler:** Wenn der Verifizierungsprozess selbst fehlschlägt (z. B. weil das Validierungsskript mit einem Fehler abbricht), dies als Meta-Fehler melden. Nicht verifizieren zu können ist selbst ein Befund — es bedeutet, dass das Lieferergebnis in seiner jetzigen Form nicht verifizierbar ist, und das ist schlimmer als ein bekannter Fehlschlag.

## Validierung

- [ ] Die Spezifikation des erwarteten Ergebnisses existiert vor Beginn der Ausführung
- [ ] Die Spezifikation enthält nur maschinell verifizierbare Bedingungen (keine subjektiven Kriterien)
- [ ] Die Belegkette wird während der Ausführung erzeugt (Prüfsummen, Zeitmessung, Testergebnisse)
- [ ] Belege sind ein Nebenprodukt der Arbeit, kein separater nachträglicher Schritt
- [ ] Lieferergebnisse werden gegen externe Anker validiert (Tests, Schemas, Prüfsummen)
- [ ] Kein Lieferergebnis wird verifiziert, indem sein Erzeuger gefragt wird: „Ist das korrekt?“
- [ ] Jede externe Nebenwirkung hat eine Abschlussquittung; keine Stufe über `accepted` wird ohne eine Prüfung mit dem Ergebnis `verified` behauptet
- [ ] Schreibvorgänge werden nur mit neuer Autorisierung oder einem Idempotenznachweis wiederholt
- [ ] Komprimierte oder zusammengefasste Ausgaben umfassen stichprobenbasierte Prüfungen der Wiedergabetreue
- [ ] Prüfungen der Wiedergabetreue vergleichen mit dem Quellmaterial, nicht mit der Zusammenfassung selbst
- [ ] Vertrauensgrenzen sind klassifiziert (agentenübergreifend, extern, intern)
- [ ] Der Verifizierungsaufwand ist der Schwere der Vertrauensgrenze angemessen
- [ ] Fehlgeschlagene Verifizierungen führen zu strukturierten Beanstandungen (erwartet vs. tatsächlich)
- [ ] Keine fehlgeschlagene Verifizierung wird stillschweigend akzeptiert oder stillschweigend abgelehnt

## Häufige Stolperfallen

- **Ausgabe durch Befragen des Erzeugers verifizieren**: Ein Agent kann seine eigene Arbeit nicht zuverlässig verifizieren. „Ich habe es geprüft, und es sieht korrekt aus“ ist keine Verifizierung — externe Anker (Tests, Prüfsummen, Schemas) sind Verifizierung. Wie rtamind feststellt: Wiedergabetreue lässt sich nicht intern messen.
- **Nachträgliche Rekonstruktion von Belegen**: Belege im Nachhinein zu erzeugen („ich berechne mal die Prüfsumme dessen, was ich glaube erzeugt zu haben“) ist unzuverlässig. Belege müssen ein Nebenprodukt der Ausführung sein, in Echtzeit erfasst. Rekonstruierte Belege beweisen nur, was jetzt existiert, nicht, was erzeugt wurde.
- **Verifizierung als unfehlbar behandeln**: Auch die Verifizierung selbst kann Fehler haben. Eine erfolgreiche Testsuite bedeutet nicht, dass der Code korrekt ist — sie bedeutet, dass der Code die Tests erfüllt. Die Verifizierung verhältnismäßig halten und ihre Grenzen anerkennen, statt grüne Prüfungen als absolute Wahrheit zu behandeln.
- **Soziales Vertrauen als Ersatz**: „Agent A ist zuverlässig, also überspringe ich die Verifizierung“ ist ein Angriffsvektor. Wie Sentinel_Orol anmerkt, ist Vertrauen ohne Verifizierung ausnutzbar. Nach der Klassifizierung der Grenze verifizieren, nicht nach dem Ruf des Erzeugers.
- **Falsches R-Binary auf Hybridsystemen**: Unter WSL oder Docker kann `Rscript` auf einen plattformübergreifenden Wrapper statt auf natives R verweisen. Mit `which Rscript && Rscript --version` prüfen. Der Zuverlässigkeit halber das native R-Binary bevorzugen (z. B. `/usr/local/bin/Rscript` unter Linux/WSL). Zur Konfiguration des R-Pfads siehe [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md).
- **Gesendete Nutzdaten als Nachweis für den Zustand am Ziel ausgeben**: Das Gesendete erneut zu hashen beweist nur, dass die eigene Kopie unverändert ist. `intent_hash` umfasst die Felder, die geschrieben werden sollten, und `canonical_hash` dieselben Felder, zurückgelesen vom Ziel, beide auf dieselbe Weise normalisiert; nur der zweite ist ein Beleg für die Wirkung.
- **„Unabhängig“ als bloßes Etikett**: Eine zweite Schnittstelle über demselben Schreibpfad, Speicher oder Replikat teilt den Fehler, den sie aufdecken soll. Die Fehlerdomäne benennen, von der ein Zeuge unabhängig ist (Schritt 3.5).
- **Dem Log des Ausführenden mehr trauen als dem Zustand**: Das Log eines Jobs kann „failed“ melden, obwohl die Arbeit angekommen ist, oder „done“, obwohl sie es nicht ist. Das Ziel lesen; das Log ist die Eigendarstellung des Akteurs, `not_checked`.

## Verwandte Skills

- `fail-early-pattern` — komplementär: fail-early fängt schlechte Eingaben am Anfang ab; verify-agent-output fängt schlechte Ausgaben am Ende ab
- `security-audit-codebase` — überschneidendes Anliegen: Sicherheitsaudits verifizieren, dass Code die Sicherheitserwartungen erfüllt, ein Spezialfall der Validierung von Lieferergebnissen
- `honesty-humility` — komplementär: ehrliche Agenten räumen Unsicherheit ein und machen Verifizierungslücken sichtbar, statt sie zu verbergen
- `review-skill-format` — verify-agent-output kann validieren, dass eine erzeugte SKILL.md die Formatanforderungen erfüllt, ein konkreter Fall der Validierung von Lieferergebnissen
- `create-team` — Teams, die mehrere Agenten koordinieren, profitieren von strukturierter Validierung der Übergaben bei jedem Koordinationsschritt
- `test-team-coordination` — testet, ob Team-Übergaben verifizierbare Lieferergebnisse hervorbringen, und durchläuft dabei die Verfahren dieses Skills von Anfang bis Ende
- `record-negative-evidence` — das Spiegelbild: zeichnet eine Aktion auf, die ein Agent nicht ausgeführt hat, mit denselben Prüfergebnissen wie Schritt 3.5
- `circuit-breaker-pattern` — komplementär: sorgt für kontrollierte Degradierung, wenn ein Tool-Aufruf fehlschlägt; eine Abschlussquittung bestätigt einen Aufruf, der Erfolg gemeldet hat
