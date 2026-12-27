// 讀桌面版替每個窗口寫的摘要，以及你最後對它說的話（只讀本機檔案，不花 token）
import type { EngineInterface } from 'claude-code'

import type { Detail } from '../types'

let home: string | null = null
// 窗口編號 → 桌面版的窗口紀錄檔
const fileOf = new Map<string, string>()
// 窗口編號 → 上次讀到的內容（最後動作時間沒變就不重讀）
const cache = new Map<string, { at: number; detail: Detail }>()

async function homeDir($: EngineInterface) {
  if (home !== null) return home
  const ran = await $.process.run(['/bin/sh', '-c', 'printf %s "$HOME"'])
  home = ran.stdout.trim()
  return home
}

async function listNames($: EngineInterface, dir: string, kind: 'file' | 'dir') {
  try {
    return (await $.fs.list(dir)).filter(one => one.kind === kind).map(one => one.name)
  } catch {
    return []
  }
}

// 桌面版把窗口紀錄放在 claude-code-sessions/<帳號>/<組織>/local_xxx.json
async function findFile($: EngineInterface, id: string) {
  const known = fileOf.get(id)
  if (known !== undefined) return known
  const base = `${await homeDir($)}/Library/Application Support/Claude/claude-code-sessions`
  for (const a of await listNames($, base, 'dir')) {
    for (const b of await listNames($, `${base}/${a}`, 'dir')) {
      for (const name of await listNames($, `${base}/${a}/${b}`, 'file')) {
        if (name.startsWith('local_') && name.endsWith('.json')) {
          fileOf.set(name.slice(0, -'.json'.length), `${base}/${a}/${b}/${name}`)
        }
      }
    }
  }
  return fileOf.get(id) ?? null
}

function str(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function textOfContent(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(block => {
      const one = block as { type?: unknown; text?: unknown }
      return one.type === 'text' && typeof one.text === 'string' ? one.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

function clean(text: string) {
  return text.replace(/<system-reminder>[\s\S]*/g, '').trim()
}

export type Said = { text: string; from: string | null }

// 每個窗口你說過的話（給 AI 整理目標與需求用）：窗口編號 → 話
const saidOf = new Map<string, Said[]>()

export function saidList(id: string) {
  return saidOf.get(id) ?? []
}

// 從對話紀錄找你說過的話：最早 3 句（通常是目標）＋最近 25 句
// 你親手打的，或從別的窗口傳來的都算
async function userMessages($: EngineInterface, cliId: string) {
  const script =
    'f=$(ls "$HOME"/.claude/projects/*/"$1".jsonl 2>/dev/null | head -n 1); ' +
    '[ -n "$f" ] || exit 0; ' +
    'pick() { grep \'"type":"user"\' "$f" | grep -E \'"kind":"(human|peer)"\'; }; ' +
    'pick | head -n 3; echo "@@CUT@@"; pick | tail -n 25'
  const ran = await $.process.run(['/bin/sh', '-c', script, 'sh', cliId])
  const [head = '', tail = ''] = ran.stdout.split('@@CUT@@')
  const seen = new Set<string>()
  const out: Said[] = []
  for (const line of [...head.split('\n'), ...tail.split('\n')]) {
    if (line.trim() === '') continue
    try {
      const row = JSON.parse(line) as {
        uuid?: unknown
        origin?: { kind?: unknown; body?: unknown; name?: unknown }
        message?: { content?: unknown }
      }
      const key = str(row.uuid) || line.slice(0, 200)
      if (seen.has(key)) continue
      seen.add(key)
      if (row.origin?.kind === 'peer') {
        const body = clean(str(row.origin.body))
        if (body !== '') out.push({ text: body, from: str(row.origin.name) || '另一個窗口' })
      } else if (row.origin?.kind === 'human') {
        const text = clean(textOfContent(row.message?.content))
        if (text !== '' && !text.startsWith('<command-name>') && !text.startsWith('<local-command')) {
          out.push({ text, from: null })
        }
      }
    } catch {
      // 不是完整的一行就跳過
    }
  }
  return out
}

export async function readDetail($: EngineInterface, id: string, lastActivityAt: number) {
  const hit = cache.get(id)
  if (hit !== undefined && hit.at === lastActivityAt && !hit.detail.isStale) return hit.detail
  const path = await findFile($, id)
  if (path === null) return null
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(await $.fs.read(path)) as Record<string, unknown>
  } catch {
    fileOf.delete(id)
    return null
  }
  const summary = (raw.postTurnSummary ?? {}) as Record<string, unknown>
  const cliId = str(raw.cliSessionId)
  const said = cliId === '' ? [] : await userMessages($, cliId)
  saidOf.set(id, said)
  const last = said[said.length - 1] ?? { text: '', from: null }
  const detail: Detail = {
    category: typeof summary.status_category === 'string' ? summary.status_category : null,
    done: str(summary.status_detail),
    needs: str(summary.needs_action),
    report: str(raw.lastTurnReport),
    isStale:
      typeof raw.lastAssistantUuid === 'string' && raw.postTurnSummaryFor !== raw.lastAssistantUuid,
    lastSaid: last.text,
    lastSaidFrom: last.from,
    turnKey: str(raw.lastAssistantUuid) || String(lastActivityAt),
  }
  cache.set(id, { at: lastActivityAt, detail })
  return detail
}
