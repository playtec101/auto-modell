# auto-modell

Claude-Code-Plugin, das je Eingabe Modell und Effort wählt. Abgewandelt von [danniely/claude-auto-model](https://github.com/danniely/claude-auto-model) (MIT, Commit b4b2782); umgebaut mit Claude. In der Praxis noch wenig erprobt.

- Das im Menü gewählte Modell ist die Obergrenze.
- einfach: Sonnet, low. normal: Sonnet, medium. schwer: Menümodell, high.
- Eingaben mit Sicherheits-Stichwörtern (Türschloss, Alarm, Heizung, Löschen, Passwort usw.) behalten das Menümodell, Effort high.
- Ab 40.000 Tokens Verlauf kein Wechsel nach unten (Prompt-Cache).
- Was nicht per Stichwort, Kurzantwort oder Länge eingestuft wird, geht zur Einordnung an Haiku (eigenes Konto, zählt zum Verbrauch).
- Modellnamen und Stichwörter stehen in `hooks/register.tsx`, deutschsprachig.

Getestet mit Claude Code 2.1.331 (`claude plugin test`, simulierte Antworten). Die Schnittstelle ist Early Access.

## Installation

Im Terminal in einer Claude-Code-Sitzung:

```
/plugin install auto-modell --marketplace playtec101/auto-modell
```

Aus einer Shell:

```
claude plugin install auto-modell --marketplace playtec101/auto-modell
```

In der Desktop-App: + neben dem Eingabefeld, Plugins, Add marketplace mit `playtec101/auto-modell`, dann Add plugin.

## Bedienung

`/auto-modell on`, `off` oder `status`
