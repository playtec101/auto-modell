# auto-modell

Claude-Code-Plugin, das bei jeder Eingabe selbst Modell und Effort wählt: einfache Aufgaben laufen auf dem günstigen Modell, schwere und heikle auf dem, das im Menü eingestellt ist.

## Was es macht

| Aufgabe | Modell | Effort |
| --- | --- | --- |
| einfach (kurze Frage, Übersetzung, ein Wert) | Sonnet | low |
| normal (Änderung mit bekannter Ursache) | Sonnet | medium |
| schwer (Konzept, Fehlersuche, Recherche, großer Umbau) | Menümodell | high |
| sicherheitsrelevant (Türschloss, Alarm, Heizung, Löschen, Passwort …) | Menümodell | high |

- Das Modell im Menü ist die **Obergrenze**. Steht dort Haiku oder Sonnet, wird nie hochgestuft.
- Unklares bleibt unverändert: Das Plugin rät nicht.
- Helfer (Subagenten) behalten ihr eigenes Modell.

## Wie es arbeitet

1. **Einstufen** (`turn.start`): zuerst Sicherheit (Löschen, Entriegeln immer; Geräte wie Tür, Alarm, Heizung nur bei einem Auftrag zum Ändern, nicht bei Fragen), dann Stichwörter und Länge, dann kurze Folgeantworten („ok“, „mach weiter“) – sie behalten die Stufe davor. Alles andere ordnet Haiku mit einem Wort ein. Eingefügte Systemhinweise, Helfer-Rückmeldungen und der Rahmen von Nachrichten anderer Sitzungen zählen nicht als Auftrag.
2. **Entscheiden** (`turn.step`): Stufe und Menümodell ergeben Modell und Effort; die Entscheidung gilt für die ganze Eingabe. Modelle ohne Effort bekommen keinen.
3. **Cache schonen**: Ab 90.000 Tokens Verlauf wird nicht mehr nach unten gewechselt, weil ein Wechsel den Prompt-Cache neu füllen müsste. In langen Sitzungen bleibt es deshalb beim stärkeren Modell, nur der Effort sinkt.
4. **Anzeigen**: Die letzte Entscheidung steht über der Eingabezeile.
5. **Blockarbeit** (`prompt.compose`): Solange die Modellwahl an ist, hängt das Plugin einen festen Abschnitt an die Systemanweisung: nur den betroffenen Block lesen und ändern, Gemeinsames an einer Stelle festlegen, große Arbeiten in Blöcke zerlegen, nichts doppelt laden. Der Text ist fest, damit der Prompt-Cache stabil bleibt.

### Neue Modelle

- **Neue Version einer bekannten Reihe** (Haiku, Sonnet, Opus, Fable): Das Plugin sendet den Kurznamen (`opus`, `sonnet` …); Claude Code löst ihn auf die jeweils aktuelle Version auf. Antwortet darunter eine ältere Version als die im Menü, gilt wieder genau die aus dem Menü.
- **Ganz neue Reihe**: Wird sie im Menü gewählt und hat sie Effort, gilt sie als stärker als Sonnet: schwere Aufgaben nutzen sie, einfache Sonnet. Ohne Effort gilt sie als klein und wird nicht ersetzt.
- **Ausweichmodell**: Wechselt Claude Code mitten in einer Antwort das Modell, wird das nicht rückgängig gemacht.
- Sonderfassungen wie `[1m]` bleiben wörtlich, wie sie im Menü stehen, auch bei einfachen Aufgaben; nur der Effort sinkt.

## Warum

- Ein starkes Modell für jede Kleinigkeit verbraucht unnötig Kontingent, ein kleines für alles macht bei schweren Aufgaben Fehler. Von Hand umschalten vergisst man.
- Bei Haustür, Alarm, Heizung oder Löschen ist Sparen falsch, deshalb schlägt ein solcher Auftrag jede andere Regel. Fragen dazu („läuft die Heizung?“) brauchen kein Opus.
- Feste Versionsnummern veralten, deshalb Kurznamen.

## Grenzen

- Die Schnittstelle (Function Hooks) ist Early Access und kann sich ändern.
- Wer im Menü bewusst eine ältere Version wählt, bekommt die aktuelle derselben Reihe. `/auto-modell off` verhindert das.
- Eine ganz neue Reihe muss im Menü gewählt werden; von selbst nimmt das Plugin sie nicht.
- Die Einordnung durch Haiku zählt zum Verbrauch und kann falsch liegen.
- Stichwörter und Erkennung sind deutsch; sie stehen in `hooks/register.tsx`.

Getestet mit Claude Code 2.1.331: `claude plugin test` und echte Sitzungen der Desktop-App. Nicht echt getestet: Fable, `[1m]`, Antworten aus einer anderen Reihe, wiederaufgenommene Sitzungen und Modelle, die es noch nicht gibt.

## Installation

Im Terminal in einer Claude-Code-Sitzung:

```
/plugin install auto-modell --marketplace playtec101/auto-modell
```

Aus einer Shell:

```
claude plugin install auto-modell --marketplace playtec101/auto-modell
```

In der Desktop-App: + neben dem Eingabefeld, Plugins, Add marketplace mit `playtec101/auto-modell`, dann Add plugin. Danach eine neue Sitzung starten.

## Bedienung

`/auto-modell on`, `/auto-modell off` oder `/auto-modell status`

## Herkunft

Abgewandelt von [danniely/claude-auto-model](https://github.com/danniely/claude-auto-model) (MIT, Commit b4b2782); umgebaut mit Claude. Lizenz: MIT.
