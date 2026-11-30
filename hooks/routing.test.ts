import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const O = 'claude-opus-5-5'
const S = 'claude-sonnet-5-5'
const H = 'claude-haiku-5-5'

function engine(on: Parameters<Parameters<typeof test>[1]>[1], tokens: () => number) {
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
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { ...USAGE, model: e.model } }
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
  expect(sent).toEqual([`${S} low`, `${S} medium`, `${O} high`, `${O} high`])
  expect(asked.length).toEqual(2)
})

test('Sonnet im Menü: nie Opus', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'erstelle ein Konzept', S)
  await turn($, 'wieviel uhr ist es', S)
  expect(sent).toEqual([`${S} high`, `${S} low`])
})

test('Sicherheit: gewähltes Modell, high, ohne Haiku-Aufruf', async ($, on) => {
  const { sent, asked } = engine(on, () => 120000)
  await turn($, 'Schalte das Türschloss um')
  await turn($, 'ja')
  await turn($, 'ja, lösch es')
  expect(sent).toEqual([`${O} high`, `${O} high`, `${O} high`])
  expect(asked.length).toEqual(0)
})

test('Langer Verlauf: kein Wechsel nach unten', async ($, on) => {
  const { sent } = engine(on, () => 120000)
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`${O} low`])
})

test('Menüwechsel gilt sofort, auch bei langem Verlauf', async ($, on) => {
  let tokens = 1000
  const { sent } = engine(on, () => tokens)
  await turn($, 'wieviel uhr ist es')
  tokens = 120000
  await turn($, 'wieviel uhr ist es')
  await turn($, 'wieviel uhr ist es', S)
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`${S} low`, `${S} low`, `${S} low`, `${O} low`])
})

test('Haiku ohne Effort, Helfer, Unklares, aus', async ($, on) => {
  const { sent } = engine(on, () => 1000)
  await turn($, 'wieviel uhr ist es', H)
  await turn($, 'wieviel uhr ist es', O, 'a1')
  await turn($, 'unklar')
  await $.command.run({ command: 'auto-modell', args: 'off' })
  await turn($, 'wieviel uhr ist es')
  expect(sent).toEqual([`${H} undefined`, `${O} xhigh`, `${O} xhigh`, `${O} xhigh`])
})
