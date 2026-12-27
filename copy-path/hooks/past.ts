import type { EngineInterface } from 'claude-code'

// 對話壓縮（compact）後再倒回或分支，會開一個只從摘要開始的新對話，第一則訊息變成摘要。
// 摘要裡寫著原對話的紀錄檔位置，順著它一路找回最早的對話。
const SCRIPT =
  'f=$(ls "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/"$1".jsonl 2>/dev/null | head -n 1); ' +
  '[ -n "$f" ] && grep -m 5 \'"type":"user"\' "$f"'
const FROM = /read the full transcript at: \/[^\n]*\/([0-9a-z-]+)\.jsonl/i
const MAX_STEPS = 20

type First = { key: string; from: string | null }
export type Past = { id: string; key: string }

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(one => (typeof one?.text === 'string' ? one.text : '')).join('\n')
}

// 一個對話的第一則使用者訊息：編號，以及它是不是從別的對話接過來的
export async function readFirst($: EngineInterface, id: string): Promise<First | null> {
  const ran = await $.process.run(['/bin/sh', '-c', SCRIPT, 'sh', id])
  for (const line of ran.stdout.split('\n')) {
    try {
      const row = JSON.parse(line) as { type?: unknown; uuid?: unknown; isCompactSummary?: unknown; message?: { content?: unknown } }
      if (row.type !== 'user' || typeof row.uuid !== 'string') continue
      const from = row.isCompactSummary === true ? FROM.exec(textOf(row.message?.content))?.[1] : undefined
      return { key: row.uuid, from: from ?? null }
    } catch {
      // 不是完整的一行就跳過
    }
  }
  return null
}

// 由近到遠列出之前的對話
export async function findPast($: EngineInterface): Promise<Past[]> {
  const id = await $.session.id()
  const seen = new Set([id])
  const past: Past[] = []
  let from = (await readFirst($, id))?.from ?? null
  while (from !== null && !seen.has(from) && past.length < MAX_STEPS) {
    seen.add(from)
    const first = await readFirst($, from)
    if (first === null) break
    past.push({ id: from, key: first.key })
    from = first.from
  }
  return past
}
