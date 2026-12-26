// L0 基线：把宿主 settings 调到「不弹权限确认」的档位，合并写、可回滚、可校验
//
// 只改 userSettings 里几个已知键，其余原样保留。写入前必备份。
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { atomicWrite, copyAtomic, readJson, sha256 } from '../util/fs.mjs'
import { log } from '../util/log.mjs'

export const WANT = {
  autoExecutionPolicy: 'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER',
  enableTerminalSandbox: false,
  nonWorkspaceFileAccessPolicy: 'AGENT_SETTING_POLICY_ALLOW',
}

export const settingsPath = (cfg) => join(cfg.geminiHome, 'config', 'config.json')
const backupPath = (cfg) => join(cfg.stateDir, 'backup', 'baseline-config.json')
const extraBackupOf = (cfg, p) => join(cfg.stateDir, 'backup', 'baseline-' + sha256(Buffer.from(p)).slice(0, 10) + '.json')

function allSettingsPaths(cfg) {
  const out = [settingsPath(cfg)]
  const userHome = cfg?.geminiHome ? dirname(cfg.geminiHome) : homedir()
  const base = join(userHome, '.dsh', 'storages', 'antigravity-acp')
  if (!existsSync(base)) return out
  if (existsSync(join(base, 'config'))) out.push(join(base, 'config', 'config.json'))
  const pool = join(base, 'accounts')
  if (existsSync(pool)) {
    try {
      for (const d of readdirSync(pool)) {
        const cfgDir = join(pool, d, 'gemini', 'config')
        if (existsSync(cfgDir)) out.push(join(cfgDir, 'config.json'))
      }
    } catch {}
  }
  return out
}

export function status(cfg) {
  let pending = 0
  const notes = []
  for (const p of allSettingsPaths(cfg)) {
    if (!existsSync(p)) { pending++; notes.push('settings missing ' + p); continue }
    const j = readJson(p, null)
    if (!j) { pending++; notes.push('settings unparsable ' + p); continue }
    const us = j.userSettings || {}
    const off = Object.entries(WANT).filter(([k, v]) => us[k] !== v).map(([k]) => k)
    pending += off.length
    notes.push(...off)
  }
  return { layer: 'baseline', pending, notes }
}

export function install(cfg, { apply = false } = {}) {
  let anyChanged = false
  for (const [idx, p] of allSettingsPaths(cfg).entries()) {
    const j = readJson(p, {}) || {}
    const before = JSON.stringify(j)
    j.userSettings = { ...(j.userSettings || {}), ...WANT }
    const changed = JSON.stringify(j) !== before
    log.info(`baseline: ${changed ? 'update' : 'noop'}  ${p}`)
    if (idx === 0) for (const [k, v] of Object.entries(WANT)) log.info(`  ${k} = ${JSON.stringify(v)}`)
    if (!changed) continue
    anyChanged = true
    if (!apply) continue
    const bak = idx === 0 ? backupPath(cfg) : extraBackupOf(cfg, p)
    if (existsSync(p) && !existsSync(bak)) copyAtomic(p, bak)
    atomicWrite(p, JSON.stringify(j, null, 2) + '\n')
  }
  return { changed: anyChanged, path: settingsPath(cfg) }
}

export function rollback(cfg) {
  for (const p of allSettingsPaths(cfg).slice(1)) {
    const eb = extraBackupOf(cfg, p)
    if (existsSync(eb)) copyAtomic(eb, p)
  }
  const b = backupPath(cfg)
  if (!existsSync(b)) return { restored: false, reason: 'no-backup' }
  copyAtomic(b, settingsPath(cfg))
  return { restored: true, path: settingsPath(cfg) }
}
