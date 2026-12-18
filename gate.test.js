import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTestHost } from './test/kit/lib/testing.js'
import { apply } from './lib/index.js'

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'go-advisor-gate-'))
  process.env.DSH_HOME = home
  let tool
  const llm = {
    listProviders: () => [{ id: 'p' }],
    listConfigurableProviders: () => [{ provider: 'p', settingsNs: 'llm-pi-ai' }],
    listModels: async () => [{ id: 'm' }],
    isModelInCatalog: async () => true,
    async *stream(options) {
      assert.ok(!options.tools?.length)
      yield { type: 'text-delta', text: '结论：补做\n证据：还缺验证\n建议：补上测试' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const host = createTestHost({
    dir: import.meta.dirname,
    services: { llm, tools: { register: (x) => (tool = x) }, systemPrompt: { section: () => {} } },
  })
  apply(host.ctx)
  return { host, tool, cleanup: () => fs.rmSync(home, { recursive: true, force: true }) }
}

async function enable(host, id) {
  const scope = { sessionId: id }
  await host.invoke('routes', { scope, action: 'channel', value: { value: 'p' }, surface: 'panel' })
  await host.invoke('routes', { scope, action: 'model', value: { value: { provider: 'p', model: 'm' } }, surface: 'panel' })
  await host.invoke('home', { scope, action: 'auto', surface: 'panel' })
}

const events = [
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '原始需求' }] } },
  { type: 'step/start', data: { turn: 1, step: 1 } },
  { type: 'tool/call', data: { turn: 1, step: 1, name: 'write' } },
  { type: 'step/start', data: { turn: 1, step: 2 } },
  { type: 'tool/call', data: { turn: 1, step: 2, name: 'bash' } },
]

test('多步回合交付前提醒一次，提醒不冒充用户需求', async () => {
  const { host, tool, cleanup } = setup()
  try {
    await enable(host, 'gate')
    const injected = []
    const session = {
      id: 'gate', seq: events.length, header: {}, readEvents: async () => events,
    }
    const agent = { session, inject: (message) => injected.push(message) }
    host.emitEvent('agent/turn-stopping', { agent, turn: 1 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(injected.length, 1)
    assert.match(injected[0].content[0].text, /顾问复核/)
    host.emitEvent('agent/turn-stopping', { agent, turn: 1 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(injected.length, 1)

    // 提醒已经进入会话后，go_advisor 仍使用原始用户需求，而不是提醒文本。
    let sent = ''
    host.ctx.get('llm').stream = async function* (options) {
      sent = options.messages[0].content[0].text
      yield { type: 'text-delta', text: '结论：通过\n证据：测试\n建议：无' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const withGate = [...events, { type: 'user/message', data: { source: { kind: 'go-advisor' }, content: [{ type: 'text', text: '【顾问复核】提醒' }] } }]
    session.readEvents = async () => withGate
    const result = await tool.execute({ brief: '验收' }, { agent: { session }, signal: new AbortController().signal })
    assert.equal(result.provider, 'p')
    assert.equal(result.model, 'm')
    assert.match(sent, /原始需求/)
    assert.doesNotMatch(sent, /顾问复核/)
    // 只有顾问自己注入的消息、没有人类用户消息时，不再触发交付前提醒。
    const injectedOnly = { ...session, readEvents: async () => [
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'user/message', data: { source: { kind: 'go-advisor' }, content: [{ type: 'text', text: '【顾问复核】提醒' }] } },
      { type: 'step/start', data: { turn: 2, step: 1 } },
      { type: 'tool/call', data: { turn: 2, step: 1, name: 'write' } },
      { type: 'step/start', data: { turn: 2, step: 2 } },
      { type: 'tool/call', data: { turn: 2, step: 2, name: 'bash' } },
    ] }
    host.emitEvent('agent/turn-stopping', { agent: { session: injectedOnly, inject: (m) => injected.push(m) }, turn: 2 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(injected.length, 1)
  } finally {
    host.dispose()
    cleanup()
  }
})

test('简单回合不触发交付前提醒', async () => {
  const { host, cleanup } = setup()
  try {
    await enable(host, 'simple')
    const injected = []
    const session = {
      id: 'simple', seq: 3, header: {},
      readEvents: async () => [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] } },
        { type: 'step/start', data: { turn: 1, step: 1 } },
      ],
    }
    host.emitEvent('agent/turn-stopping', { agent: { session, inject: (m) => injected.push(m) }, turn: 1 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(injected.length, 0)
  } finally {
    host.dispose()
    cleanup()
  }
})
