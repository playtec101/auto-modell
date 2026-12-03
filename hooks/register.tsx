import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Decision, Effort, Tier } from '../types'

// Grundregeln: das Modell aus dem Menü ist die Obergrenze, sicherheitsrelevante
// Eingaben werden nie heruntergestuft, ab KEEP Tokens bleibt der Cache warm.
const last = atom({ plugin: 'auto-modell', key: 'last' } as const, null)

// Grundlast einer Sitzung (Systemtext, Werkzeuge, Memory) liegt schon bei rund 75000.
// Darunter lohnt der Wechsel auf Sonnet noch, darüber bleibt das warme Modell mit weniger Effort.
const KEEP = 90000
const FAMILIES = ['haiku', 'sonnet', 'opus', 'fable']
// Alias statt Version: Claude Code löst ihn auf das jeweils aktuelle Sonnet auf.
const SONNET = 'sonnet'
export const BLOCKARBEIT = `# Arbeit in Blöcken
Wichtiger als das Modell ist eine sinnvolle Aufteilung. Für jede Änderung gilt:
- Nur den betroffenen Block lesen und ändern (gezielt suchen, Ausschnitt mit Zeilenangabe lesen), nie ganze Dashboards, Konfigurationen oder große Dateien laden.
- Gleiches nur einmal festlegen: wiederkehrende Teile als gemeinsame Vorlage oder Parameter an einer Stelle, Blöcke verweisen darauf.
- Große Arbeiten in eigenständige Blöcke zerlegen, die einzeln gebaut und geprüft werden.
- Was schon gelesen wurde, nicht erneut komplett holen.`
const EFFORT: Record<Tier, Effort> = { einfach: 'low', normal: 'medium', schwer: 'high', sicher: 'high' }

// Immer sicherheitsrelevant: Löschen und Entriegeln („gelöscht“ als Bericht nicht).
const IMMER = /entriegel|unlock|(?<!ge)l(ö|oe)sch|delete|entfern(e|en|t euch)?\b|authorized_keys|speicherpool/i
// Zugangsdaten und Freigaben zählen, sobald sie in einem Auftrag stehen, nicht in einer Frage.
const SENSIBEL =
  /passw|kennw|zugangsdaten|credential|secret|api.?key|\btokens?\b|schl(ü|ue)ssel(?!wort)|firewall|portfreigabe/i
// Sicherheitsgeräte und -dienste zählen nur, wenn etwas daran verändert werden soll.
const GERAET = /t(ü|ue)r(en?)?\b|schloss\b|schlösser|garagentor|gartentor|alarm|rauchmelder|heizung|thermostat|klima|\bssh\b|volume|backup/i
const AENDERN = new RegExp(
  [
    'schalt|(?<!ge)(ö|oe)ffne|schlie(ß|ss)|verriegel|sperr|\\b(um|ab)?stell|setz|dreh|änder|aender|aktivier|scharf|entschärf',
    'deinstall|quittier|stumm|bestätig|stopp|auslös|freig(e|a)b|anpass|einricht|erweiter',
    '(auf|zu|an|aus|ab)mach',
    // Kurzbefehle: „Tür auf“, „Heizung hoch“, „Heizung 22“, „auf 21“, „21 Grad“.
    '\\b(auf|zu|ab|an|aus|ein|hoch|runter|höher|niedriger|wärmer|kälter)[.!]?$',
    '\\b\\d{1,2}([.,]\\d)?[.!]?$|\\bauf\\s*\\d|\\d\\s*(°|grad)',
  ].join('|'),
  'i',
)
// Fragen und Prüfaufträge ändern nichts: „warum geht der Alarm nicht“, „Portfreigabe prüfen“.
const FRAGE_START = /^(warum|wieso|weshalb|woran|wo|wann|wer|ob|ist|sind|steht|stehen|läuft|laufen|geht|gehen|gibt|wie|wieviel|was|welche[rsmn]?|prüfe?|zeige?|check|schau)\b/i
const FRAGE_ENDE = /(\?|\b(prüfen|zeigen|anzeigen|checken|nachsehen)[.!]?)$/i
const isFrage = (clause: string): boolean => FRAGE_START.test(clause) || FRAGE_ENDE.test(clause)
// Jeder Teilsatz zählt einzeln: „prüf die Heizung und stell sie auf 21“ enthält einen Auftrag.
const TEILE = /(?<=[.!?;])\s+|,\s*|\s+(?:und|dann|danach|anschließend|außerdem)\s+/i
const isSicher = (full: string): boolean => {
  const text = content(full)
  if (IMMER.test(text)) return true
  const plain = inner(text).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  const auftraege = plain.split(TEILE).map(part => part.trim()).filter(part => part !== '' && !isFrage(part))
  if (auftraege.some(part => SENSIBEL.test(part))) return true
  return GERAET.test(plain) && auftraege.some(part => AENDERN.test(part))
}
const SCHWER = /architektur|refactor|konzept|vollcheck|prüfe? alles|ursache|fehleranalyse|migration|migrier|recherchier/i
const FOLGE = /^(ja|nein|ok|okay|genau|passt|fertig)([ ,.!]|$)/i
// „bitte“, „mach“ usw. nur als reine Folgeantwort: „mach das Licht an“ ist ein neuer Auftrag.
const FOLGE_GANZ = /^((bitte|mach|gut|los|weiter|das|es|so|danke|erledigt|setz|um)([ ,.!]+|$))+$/i

const SYSTEM = `You route requests (mostly German) sent to an agent that looks after a smart home, a NAS and a laptop. Read the latest message and answer with exactly one word:
light - a quick question, translation, wording, formatting, looking up one value.
standard - normal changes with a known cause, building or editing an automation or dashboard.
deep - planning, a fault whose cause is unknown, large rebuilds, research, checking everything.
same - a short follow-up that only continues the previous task.
When unsure between two, choose the higher one.`
const WORDS: Record<string, Tier | 'same'> = { light: 'einfach', standard: 'normal', deep: 'schwer', same: 'same' }

// Die App stellt Hinweise in dieselbe Nachricht; eingestuft wird nur der eigene Text.
const own = (text: string): string => text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
// Nachrichten anderer Sitzungen stecken in einem Rahmen; eingestuft wird ihr Inhalt.
const PEER = /<cross-session-message[^>]*>([\s\S]*?)<\/cross-session-message>/g
const inner = (text: string): string => {
  const matches = [...text.matchAll(PEER)]
  if (matches.length === 0) return text
  const before = text.slice(0, matches[0].index).replace('Another Claude session sent a message:', '').trim()
  return [before, ...matches.map(match => match[1].trim())].filter(part => part !== '').join('\n')
}
// Eine Helfer-Rückmeldung ist kein Auftrag; eigener Text daneben schon.
const NOTE = /<task-notification>[\s\S]*?<\/task-notification>/g
const SYSTEM_TAG = /^<[a-z]+(-[a-z]+)+[\s>]/
// Verwaltungsangaben einer Helfer-Rückmeldung (z. B. „subagent_tokens“) sind kein Inhalt.
const ADMIN = /<(task-id|tool-use-id|output-file|note|usage)>[\s\S]*?<\/\1>/g
const content = (text: string): string => (text.startsWith('<task-notification>') ? text.replace(ADMIN, '') : text)
const family = (model: string): string | undefined => FAMILIES.find(name => model.includes(name))
// Eine unbekannte, also neue Reihe gilt als stärker als Sonnet; Modelle ohne Effort sind klein.
const isAboveSonnet = (model: string, hasEffort: boolean): boolean =>
  family(model) === undefined ? hasEffort : FAMILIES.indexOf(family(model)!) > FAMILIES.indexOf(SONNET)
// Version ohne Datumszusatz: claude-haiku-4-5-20251001 → 4, 5
const version = (model: string): number[] => (model.match(/[0-9]+/g) ?? []).map(Number).filter(part => part < 1000)
const isOlder = (a: string, b: string): boolean => {
  const [x, y] = [version(a), version(b)]
  return x.length > 0 && y.length > 0 && ((x[0] - y[0]) || ((x[1] ?? 0) - (y[1] ?? 0))) < 0
}
const short = (model: string): string => model.replace(/^claude-/, '')
const label = (d: Decision): string => `auto · ${d.tier} → ${short(d.model)} · ${d.effort}${d.note ? ` (${d.note})` : ''}`

async function classify($: EngineInterface, full: string, previous: Tier | undefined): Promise<Tier | undefined> {
  if (isSicher(full)) return 'sicher'
  const text = inner(full).replace(NOTE, '').trim()
  // Leere Eingaben, Systemmeldungen und kurze Folgeantworten behalten die Stufe.
  if (text === '' || SYSTEM_TAG.test(text)) return previous
  if (text.length > 1500 || SCHWER.test(text)) return 'schwer'
  if (text.length <= 30 && (FOLGE.test(text) || FOLGE_GANZ.test(text))) return previous
  const reply = await $.model.complete({
    model: 'haiku',
    system: SYSTEM,
    prompt: `Previous: ${previous ?? 'none'}\n\n<message>\n${text}\n</message>`,
    maxTokens: 16,
    timeoutMs: 4000,
  })
  if (!reply.isAnswered) return undefined
  const word = WORDS[reply.text.trim().toLowerCase().match(/^[a-z]+/)?.[0] ?? '']
  return word === 'same' ? previous : word
}

async function isOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get('isOn')) !== false
}

async function isFresh($: EngineInterface): Promise<boolean> {
  const rows = await $.session.messages().catch(() => undefined)
  return Array.isArray(rows) && !rows.some(row => row.role === 'assistant')
}

async function decide($: EngineInterface, tier: Tier, model: string, current: string, hasEffort: boolean): Promise<Decision> {
  const isCheap = tier === 'einfach' || tier === 'normal'
  // Eine Sonderfassung wie [1m] wurde wegen ihres großen Fensters gewählt: nicht herunterstufen.
  const target = isCheap && !model.includes('[') && isAboveSonnet(model, hasEffort) ? SONNET : model
  const effort = EFFORT[tier]
  if (isCheap && target !== current) {
    const tokens = (await $.session.usage().catch(() => undefined))?.context.tokens
    // Vor der ersten Antwort gibt es keinen Verlauf, dessen Cache verloren ginge.
    // Sonst zählt eine unbekannte Größe als groß.
    const isLarge = tokens === undefined || tokens === null ? !(await isFresh($)) : tokens > KEEP
    if (isLarge) {
      return { tier, model: current, effort, note: 'Cache behalten' }
    }
  }
  return { tier, model: target, effort }
}

export const register: Register = on => {
  let previous: Tier | undefined
  let warm: string | undefined
  let chosen: string | undefined
  const tiers = new Map<string, Tier>()
  const decisions = new Map<string, Decision>()
  // Modelle, die genau so benutzt werden, wie sie im Menü stehen.
  const exact = new Set<string>()
  // Sonst gilt die aktuelle Version der Reihe. Sonderfassungen wie „[1m]“ bleiben.
  const newest = (model: string): string => (exact.has(model) || model.includes('[') ? model : family(model) ?? model)

  // Blockarbeit: kleine Ausschnitte statt ganzer Dateien.
  // Fester Text, damit der Prompt-Cache stabil bleibt; gilt nur, wenn die Modellwahl an ist.
  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    if (!(await isOn($))) return result
    return { sections: [...result.sections, { id: 'auto-modell:blockarbeit', text: BLOCKARBEIT, scope: 'session' as const }] }
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'auto-modell', description: 'Automatische Modellwahl: on | off | status' })
    return next(e)
  })

  on('command.run', { command: 'auto-modell' }, async ($, e) => {
    const verb = e.args.trim().toLowerCase()
    if (verb === 'on' || verb === 'off') {
      await $.store.set('isOn', verb === 'on')
      if (verb === 'off') {
        previous = undefined
        tiers.clear()
        decisions.clear()
        await update($, last, () => null)
        $.ui.status(undefined)
      }
    }
    const shown = await read($, last)
    return { text: `Automatische Modellwahl: ${(await isOn($)) ? 'an' : 'aus'}${shown ? `\nZuletzt: ${label(shown)}` : ''}` }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && (await isOn($))) {
      // Unklar eingestuft: unverändert durchlassen, nie raten.
      const tier = await classify($, own(e.text), previous).catch(() => undefined)
      if (tier !== undefined) {
        tiers.set(e.turnId, tier)
        previous = tier
      }
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const tier = e.agentId === undefined ? tiers.get(e.turnId) : undefined
    if (tier === undefined) {
      if (e.agentId === undefined) {
        chosen = e.model
        warm = newest(e.model)
        // Dieser Zug läuft unverändert: die Anzeige des vorigen gilt nicht mehr.
        if ((await read($, last)) !== null) {
          await update($, last, () => null)
          $.ui.status(undefined)
        }
      }
      return yield* next(e)
    }
    // Nach einem Modellwechsel (Menü oder Ausweichmodell) wird neu entschieden.
    let decision = decisions.get(e.turnId)
    if (decision === undefined || chosen !== e.model) {
      // Wechsel mitten im Zug ist ein Ausweichmodell: nicht wieder auf die neueste Version heben.
      if (decision !== undefined) exact.add(e.model)
      // Neue Sitzung oder Wechsel im Menü: ab hier gilt das gewählte Modell.
      if (chosen !== e.model) {
        chosen = e.model
        warm = newest(e.model)
      }
      decision = await decide($, tier, newest(e.model), warm ?? newest(e.model), e.effort !== undefined)
      decisions.set(e.turnId, decision)
      const shown = decision
      await update($, last, () => shown)
      $.ui.status(label(shown))
    }
    // Modelle ohne Effort (z. B. Haiku) bekommen auch keinen.
    // Vor dem Aufruf merken: auch ein abgebrochener Zug hat den Cache schon gefüllt.
    warm = decision.model
    const result = yield* next({ ...e, model: decision.model, ...(e.effort === undefined ? {} : { effort: decision.effort }) })
    // Kennt Claude Code unter dem Kurznamen nur eine ältere Version, gilt wieder die aus dem Menü.
    const used = result.usage?.model
    if (used !== undefined && decision.model === family(e.model) && family(used) === family(e.model) && isOlder(used, e.model)) {
      exact.add(e.model)
      warm = undefined
      decisions.delete(e.turnId)
    }
    return result
  })

  on('turn.complete', ($, e, next) => {
    tiers.delete(e.turnId)
    decisions.delete(e.turnId)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const shown = await read($, last)
    if (shown === null || e.props.hasSurvey) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>{label(shown)}</Text>
  })
}
