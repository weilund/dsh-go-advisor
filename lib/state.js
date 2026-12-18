import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { parseHeaders } from './routes.js'

export function stateFile() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'dsh-go', 'advisor-state.json')
}

function cleanHeaders(value) {
  if (!Array.isArray(value)) return []
  try {
    const lines = value.map((pair) => {
      if (!Array.isArray(pair) || pair.length !== 2) throw Error('bad')
      return `${String(pair[0])}: ${String(pair[1])}`
    })
    return lines.length ? parseHeaders(lines.join('\n')) : []
  } catch {
    return []
  }
}

export function loadSessions(file, logger) {
  const sessions = new Map()
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error?.code !== 'ENOENT') logger?.warn?.('go-advisor: 无法读取本机状态，将从空状态开始')
    return sessions
  }
  for (const [id, value] of Object.entries(raw?.sessions ?? {})) {
    if (typeof id !== 'string' || !id) continue
    const route = value?.route &&
      typeof value.route.provider === 'string' && value.route.provider &&
      typeof value.route.model === 'string' && value.route.model
      ? { provider: value.route.provider, model: value.route.model }
      : null
    const count = Number.isInteger(value?.count) && value.count >= 0 ? Math.min(value.count, 1_000_000) : 0
    sessions.set(id, {
      enabled: value?.enabled === true,
      route,
      headers: cleanHeaders(value?.headers),
      count,
      updatedAt: Number(value?.updatedAt) || 0,
      page: 0,
      rev: 0,
      listeners: new Set(),
    })
  }
  return sessions
}

export function saveSessions(file, sessions, logger) {
  const entries = [...sessions]
    .filter(([, s]) => s.route || s.enabled || s.headers.length || s.count)
    .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
    .slice(0, 100)
  const payload = {
    version: 1,
    sessions: Object.fromEntries(entries.map(([id, s]) => [id, {
      route: s.route,
      headers: s.headers,
      enabled: s.enabled,
      count: s.count,
      updatedAt: s.updatedAt || 0,
    }])),
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.tmp-${process.pid}`
    fs.writeFileSync(temp, JSON.stringify(payload), { mode: 0o600 })
    fs.renameSync(temp, file)
  } catch {
    logger?.warn?.('go-advisor: 无法保存本机状态，重启后可能需要重新选择')
  }
}
