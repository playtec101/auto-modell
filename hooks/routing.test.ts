import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const O = 'claude-opus-5-5'
const S = 'claude-sonnet-5-5'
const A = 'sonnet'
const H = 'claude-haiku-5-5'

function engine(on: Parameters<Parameters<typeof test>[1]>[1], tokens: () => number | undefined, roles: () => ('user' | 'assistant')[] = () => [], answers: (model: string) => string = model => model) {
  on('session.messages', () => ({ value: roles().map(role => ({ role, text: '', toolUses: [] })) }))
  const sent: string[] = []
  const asked: string[] = []
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'auto-modell' } }))
  on('ui.status', () => ({ value: undefined }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: tokens(), window: 200000 }, rateLimits: [] } }))
  on('model.complete', (_, e) => {
    asked.push(e.prompt)
    const text = /uhr/.test(e.prompt) ? 'light' : /unklar/.test(e.prompt) ? 'hmm' : 'standard'
    return { value: { isAnswered: true, text, usage: USAGE } }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    sent.push(`${e.model} ${e.effort}`)
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { ...USAGE, model: answers(e.model) } }
  })
  on('turn.complete', () => ({ text: '' }))
  return { sent, asked }
}

let n = 0
async function turn($: Engine, text: string, model = O, agentId?: string) {
  const turnId = `t${++n}`
  await $.turn.start({ turnId, text, agentId })
  const stream = $.turn.step({ turnId, index: 0, model, effort: model === H ? undefined : 'xhigh', messageCount: 1, agentId })
  for await (const _ of stream) {
    // leeren
  }
  await stream.result
  await $.turn.complete({ turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer', agentId })
}

test('Opus im Menü: Stufen und Folgeantwort', async ($, on) => {
  const { sent, asked } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es')
  await turn($, 'baue eine Kachel')
  await turn($, 'mach ein Konzept für die Küche im Erdgeschoss')
  await turn($, 'ja')
  expect(sent).toEqual([`sonnet low`, `sonnet medium`, `opus high`, `opus high`])
  expect(asked.length).toEqual(2)
})

test('Sonnet im Menü: nie Opus', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'erstelle ein Konzept', S)
  await turn($, 'wieviel uhr ist es', S)
  expect(sent).toEqual([`sonnet high`, `sonnet low`])
})

test('Sicherheit: gewähltes Modell, high, ohne Haiku-Aufruf', async ($, on) => {
  const { sent, asked } = engine(on, () => 120000)
  await turn($, 'Schalte das Türschloss um')
  await turn($, 'ja')
  await turn($, 'ja, lösch es')
  expect(sent).toEqual([`opus high`, `opus high`, `opus high`])
  expect(asked.length).toEqual(0)
})

test('Langer Verlauf: kein Wechsel nach unten', async ($, on) => {
  const { sent } = engine(on, () => 120000)
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`opus low`])
})

test('Menüwechsel gilt sofort, auch bei langem Verlauf', async ($, on) => {
  let tokens = 1000
  const { sent } = engine(on, () => tokens)
  await turn($, 'wieviel uhr ist es')
  tokens = 120000
  await turn($, 'wieviel uhr ist es')
  await turn($, 'wieviel uhr ist es', S)
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`sonnet low`, `sonnet low`, `sonnet low`, `opus low`])
})

test('Haiku ohne Effort, Helfer, Unklares, aus', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es', H)
  await turn($, 'wieviel uhr ist es', O, 'a1')
  await turn($, 'unklar')
  await $.command.run({ command: 'auto-modell', args: 'off' })
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`haiku undefined`, `${O} xhigh`, `${O} xhigh`, `${O} xhigh`])
})

test('Neue Sitzung: Größe unbekannt, aber noch keine Antwort', async ($, on) => {
  // Echte Werte: erst unbekannt, nach der ersten Antwort sofort rund 71000.
  let tokens: number | undefined
  const { sent } = engine(on, () => tokens, () => ['user'])
  await turn($, 'wieviel uhr ist es')
  tokens = 71000
  await turn($, 'wieviel uhr ist es')
  await turn($, 'Schalte den Alarm aus')
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`sonnet low`, `sonnet low`, `opus high`, `sonnet low`])
})

test('Fortgesetzte Sitzung: Größe unbekannt, Verlauf vorhanden', async ($, on) => {
  const { sent } = engine(on, () => undefined, () => ['user', 'assistant', 'user'])
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`opus low`])
})

test('Nachrichten anderer Sitzungen: mit und ohne Vorspann', async ($, on) => {
  const { sent, asked } = engine(on, () => 1000)
  const peer = (text: string) => `<cross-session-message from="local_1" from-name="Test">\n${text}\n</cross-session-message>`
  await turn($, 'wieviel uhr ist es')
  await turn($, peer('Entwirf ein Konzept für die Lichter'))
  await turn($, `Another Claude session sent a message:\n${peer('wieviel uhr ist es')}\n\nThis came from another Claude session`)
  await turn($, peer('Schalte den Alarm aus'))
  await turn($, peer('ja'))
  await turn($, '<task-notification>fertig</task-notification>')
  expect(sent).toEqual([`sonnet low`, `opus high`, `sonnet low`, `opus high`, `opus high`, `opus high`])
  expect(asked.length).toEqual(2)
  expect(asked[1].includes('Another')).toEqual(false)
})

test('Rückmeldung eines Helfers: Verwaltungsangaben zählen nicht, das Ergebnis schon', async ($, on) => {
  // Form einer echten Rückmeldung; „subagent_tokens“ galt als Sicherheitswort.
  const { sent, asked } = engine(on, () => 1000)
  const note = (result: string) =>
    `<task-notification>\n<task-id>a1</task-id>\n<output-file>C:\\ssh\\a1.output</output-file>\n<status>completed</status>\n<summary>Agent "Test" finished</summary>\n<note>A task-notification</note>\n<result>${result}</result>\n<usage><subagent_tokens>9901</subagent_tokens><tool_uses>0</tool_uses></usage>\n</task-notification>`
  await turn($, 'wieviel uhr ist es')
  await turn($, note('ok'))
  await turn($, note('Der Alarm ist aus'))
  expect(sent).toEqual([`sonnet low`, `sonnet low`, `opus high`])
  expect(asked.length).toEqual(1)
})

test('Kurze Aufträge sind keine Folgeantwort', async ($, on) => {
  const { sent, asked } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es')
  await turn($, 'bitte prüfe alles')
  await turn($, 'mach das Licht an')
  await turn($, 'ok mach das')
  await turn($, 'mach weiter')
  expect(sent).toEqual([`sonnet low`, `opus high`, `sonnet medium`, `sonnet medium`, `sonnet medium`])
  expect(asked.length).toEqual(2)
})

test('Weitere Sicherheitswörter, aber nicht „natürlich“', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'öffne das Garagentor')
  await turn($, 'Tür entriegeln')
  await turn($, 'schreib die Zugangsdaten auf')
  await turn($, 'natürlich, wieviel uhr ist es')
  // Bloßes Erwähnen ist keine Sicherheitsaufgabe, Ändern schon.
  await turn($, 'prüf die Heizungsautomation')
  await turn($, 'warum geht der Alarm nicht')
  await turn($, 'stell die Heizung auf 21')
  await turn($, 'wieviel Tokens hat das gekostet')
  expect(sent).toEqual([`opus high`, `opus high`, `opus high`, `sonnet low`, `sonnet medium`, `sonnet medium`, `opus high`, `sonnet medium`])
})

test('Kurzbefehle sind sicher, Fragen und Fremdwörter nicht', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  const sicher = ['Tür auf', 'Garagentor zu', 'Heizung hoch', 'Heizung 22', 'Alarm ausmachen', 'prüf Heizung und stell auf 21']
  const normal = ['ob die Heizung an ist', '3 Dateien gelöscht', 'Dashboard auf 3 Spalten', 'Schlüsselwort für die Suche', 'Ist die Firewall an?', 'Portfreigabe prüfen', 'Zugangsdaten prüfen']
  for (const t of [...sicher, ...normal]) await turn($, t)
  expect(sent.slice(0, sicher.length).every(s => s === 'opus high')).toEqual(true)
  expect(sent.slice(sicher.length).map(s => s === 'opus high')).toEqual(normal.map(() => false))
})

test('Gemischte Nachrichten: der eigene Text zählt', async ($, on) => {
  const { sent, asked } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es')
  await turn($, '<task-notification>\n<result>ok</result>\n</task-notification>\nerstelle ein Konzept')
  await turn($, '<div>wieviel uhr ist es</div>')
  await turn($, 'erstelle ein Konzept\n<cross-session-message from="a">\nja\n</cross-session-message>')
  expect(sent).toEqual([`sonnet low`, `opus high`, `sonnet low`, `opus high`])
  expect(asked.length).toEqual(2)
})

test('Aus und wieder an: alte Stufe ist vergessen', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'Schalte den Alarm aus')
  await $.command.run({ command: 'auto-modell', args: 'OFF' })
  await $.command.run({ command: 'auto-modell', args: 'On' })
  await turn($, 'ja')
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`opus high`, `${O} xhigh`, `sonnet low`])
})

test('Unklares löscht die alte Anzeige', async ($, on) => {
  engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es')
  const before = await $.command.run({ command: 'auto-modell', args: 'status' })
  await turn($, 'unklar')
  const after = await $.command.run({ command: 'auto-modell', args: 'status' })
  expect((before.text ?? '').includes('Zuletzt')).toEqual(true)
  expect((after.text ?? '').includes('Zuletzt')).toEqual(false)
})

test('Größe nicht abrufbar: Zug läuft trotzdem', async ($, on) => {
  const { sent } = engine(on, () => {
    throw new Error('kaputt')
  }, () => ['assistant'])
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`opus low`])
})

test('Hinweise der App zählen nicht als Eingabe', async ($, on) => {
  const { sent, asked } = engine(on, () => 1000)
  const hint = `<system-reminder>\ndelete ${'x'.repeat(4000)}\n</system-reminder>\n\n`
  await turn($, `${hint}wieviel uhr ist es`)
  await turn($, `${hint}Schalte den Alarm aus`)
  await turn($, `ja\n${hint}`)
  expect(sent).toEqual([`sonnet low`, `opus high`, `opus high`])
  expect(asked.length).toEqual(1)
  expect(asked[0].includes('delete')).toEqual(false)
})

test('Neue Versionen und neue Reihen', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es', 'claude-opus-9')
  await turn($, 'erstelle ein Konzept', 'claude-opus-9')
  await turn($, 'wieviel uhr ist es', 'claude-neu-1')
  await turn($, 'Schalte den Alarm aus', 'claude-neu-1')
  await turn($, 'erstelle ein Konzept', `${O}[1m]`)
  expect(sent).toEqual(['sonnet low', 'opus high', 'sonnet low', 'claude-neu-1 high', `${O}[1m] high`])
})

test('Neue kleine Reihe ohne Effort bleibt', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  const turnId = 'klein'
  await $.turn.start({ turnId, text: 'wieviel uhr ist es' })
  const stream = $.turn.step({ turnId, index: 0, model: 'claude-mini-1', messageCount: 1 })
  for await (const _ of stream) {
    // leeren
  }
  await stream.result
  expect(sent).toEqual(['claude-mini-1 undefined'])
})

test('Kurzname führt zu älterer Version: wieder die aus dem Menü', async ($, on) => {
  const { sent } = engine(on, () => 1000, () => [], model => (model === 'opus' ? O : model))
  await turn($, 'erstelle ein Konzept', 'claude-opus-6')
  await turn($, 'erstelle ein Konzept', 'claude-opus-6')
  expect(sent).toEqual(['opus high', 'claude-opus-6 high'])
})

test('Gleiche oder neuere Version: Kurzname bleibt', async ($, on) => {
  const { sent } = engine(on, () => 1000, () => [], model => (model === 'opus' ? 'claude-opus-5-5-20261101' : model))
  await turn($, 'erstelle ein Konzept')
  await turn($, 'erstelle ein Konzept', 'claude-opus-4-8')
  expect(sent).toEqual(['opus high', 'opus high'])
})

test('Ausweichmodell mitten im Zug wird nicht wieder angehoben', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  const turnId = 'ausweich'
  await $.turn.start({ turnId, text: 'erstelle ein Konzept' })
  for (const [index, model] of [O, 'claude-opus-4-8'].entries()) {
    const stream = $.turn.step({ turnId, index, model, effort: 'xhigh', messageCount: 1 })
    for await (const _ of stream) {
      // leeren
    }
    await stream.result
  }
  await $.turn.complete({ turnId, answer: '', durationMs: 1, isAborted: false, reason: 'answer' })
  await turn($, 'erstelle ein Konzept', 'claude-opus-4-8')
  expect(sent).toEqual(['opus high', 'claude-opus-4-8 high', 'claude-opus-4-8 high'])
})

test('Antwort aus anderer Reihe zählt nicht als älter', async ($, on) => {
  const { sent } = engine(on, () => 1000, () => [], model => (model === 'opus' ? 'claude-sonnet-4-5' : model))
  await turn($, 'erstelle ein Konzept')
  await turn($, 'erstelle ein Konzept')
  expect(sent).toEqual(['opus high', 'opus high'])
})

test('Sonderfassung [1m] bleibt auch bei einfachen Aufgaben', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es', `${O}[1m]`)
  expect(sent).toEqual([`${O}[1m] low`])
})

test('Blockarbeit steht in der Systemanweisung, nur wenn an', async ($, on) => {
  engine(on, () => 1000)
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'x', scope: 'shared' as const }] }))
  const ids = async () => (await $.prompt.compose({ model: O, promptModel: O, surfaces: [], tools: [], outputStyle: null, traits: [] })).sections.map(s => s.id)
  expect(await ids()).toEqual(['intro', 'auto-modell:blockarbeit'])
  await $.command.run({ command: 'auto-modell', args: 'off' })
  expect(await ids()).toEqual(['intro'])
})
