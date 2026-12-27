import type { EngineInterface } from 'claude-code'

import type { Link } from '../types'

// 從對話紀錄裡抓「窗口看得到的」超連結：你打的訊息和 Claude 的回覆。工具輸出、系統提醒、子 Agent 的內容不算
const MAX_LINKS = 300

const FILTER =
  'select((.type=="user" or .type=="assistant") and (.isMeta|not) and (.isSidechain|not) and (.isCompactSummary|not))' +
  ' | .message.content | if type=="string" then . else (.[]? | select(.type=="text") | .text) end' +
  ' | select(test("https?://"; "i")) | @json'

const SCRIPT =
  'f=$(ls "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/"$1".jsonl 2>/dev/null | head -n 1); ' +
  '[ -n "$f" ] && jq -R -r "fromjson? | $2" "$f"'

const HIDDEN = /<(system-reminder|task-notification|local-command-stdout)\b[\s\S]*?<\/\1>/g
// [名稱](網址)，或直接貼的網址（遇到中文和全形標點就停）
const FOUND =
  /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()[\]"'`|*\\\u3000-\u9fff\uff00-\uffef]+)/gi

export function findLinks(texts: readonly string[]): Link[] {
  // 後面出現的排前面；同一個網址只留一筆，有名稱就保留名稱
  const found = new Map<string, string>()
  for (const text of texts) {
    for (const m of text.replace(HIDDEN, ' ').matchAll(FOUND)) {
      const url = (m[2] ?? m[3] ?? '').replace(/[.,;:!?]+$/, '')
      if (!/^https?:\/\/[^/]*[a-z0-9\]]/i.test(url)) continue
      const title = m[1]?.trim() || found.get(url) || ''
      found.delete(url)
      found.set(url, title)
    }
  }
  return [...found].reverse().slice(0, MAX_LINKS).map(([url, title]) => ({ url, title }))
}

export async function readLinks($: EngineInterface, id?: string) {
  const ran = await $.process.run(['/bin/sh', '-c', SCRIPT, 'sh', id ?? (await $.session.id()), FILTER])
  const texts: string[] = []
  for (const line of ran.stdout.split('\n')) {
    try {
      const text: unknown = JSON.parse(line)
      if (typeof text === 'string') texts.push(text)
    } catch {
      // 空行或被截斷的一行就跳過
    }
  }
  return findLinks(texts)
}
