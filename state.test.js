import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadSessions, saveSessions } from './lib/state.js'

test('保存并恢复会话顾问配置，且不保存敏感请求头', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'go-advisor-state-'))
  const file = path.join(dir, 'advisor-state.json')
  try {
    const sessions = new Map([['s1', {
      enabled: true,
      route: { provider: 'p', model: 'm' },
      headers: [['x-project', 'mobile']],
      count: 3,
      updatedAt: 1,
      listeners: new Set(),
    }]])
    saveSessions(file, sessions)
    const loaded = loadSessions(file)
    assert.equal(loaded.get('s1').enabled, true)
    assert.deepEqual(loaded.get('s1').route, { provider: 'p', model: 'm' })
    assert.deepEqual(loaded.get('s1').headers, [['x-project', 'mobile']])
    assert.equal(loaded.get('s1').count, 3)
    assert.equal(fs.statSync(file).mode & 0o077, 0)

    fs.writeFileSync(file, JSON.stringify({ sessions: { s1: {
      enabled: true,
      route: { provider: 'p', model: 'm' },
      headers: [['Authorization', 'secret']],
      count: 2,
    } } }))
    assert.deepEqual(loadSessions(file).get('s1').headers, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
