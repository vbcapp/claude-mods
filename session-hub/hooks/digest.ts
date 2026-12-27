// 請最便宜的模型（haiku）把一個窗口整理成「目標／需求清單／下一步」
// 只在它做完一輪、內容變了時整理一次，結果存在 $.store，所有窗口共用，不重複花錢
import type { EngineInterface } from 'claude-code'

import type { Detail, Digest, Win } from '../types'
import { saidList } from './details'

const MODEL = 'haiku'
// 兩個窗口同時想整理同一個時，晚到的等這麼久再說
const LOCK_MS = 3 * 60 * 1000
// 多久沒動的窗口不整理（省錢）
const ACTIVE_DAYS = 7

function cut(text: string, max: number) {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

function asDigest(value: unknown): Digest | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Partial<Digest>
  if (typeof v.key !== 'string' || typeof v.goal !== 'string' || !Array.isArray(v.items)) return null
  if (typeof v.next !== 'object' || v.next === null) return null
  return v as Digest
}

export async function readDigest($: EngineInterface, id: string) {
  return asDigest(await $.store.get(`digest:${id}`).catch(() => undefined))
}

function prompt(win: Win, detail: Detail, before: Digest | null) {
  const said = saidList(win.id)
  const lines = said.map((one, i) => {
    const who = one.from === null ? '使用者' : `從「${one.from}」窗口傳來`
    // 第一句通常是目標，留長一點
    return `${i + 1}. [${who}] ${cut(one.text, i === 0 ? 1200 : 400)}`
  })
  const state =
    detail.category === 'blocked'
      ? '停下來，在等使用者'
      : detail.category === 'review_ready'
        ? '做好了，等使用者驗收'
        : detail.category === 'completed'
          ? '這一輪做完了'
          : win.isRunning
            ? '還在工作'
            : '停下來了'
  return [
    `窗口名稱：${win.title}`,
    '',
    '【使用者在這個窗口說過的話（由舊到新）】',
    ...lines,
    '',
    '【AI 最後一則回報】',
    cut(detail.report, 1800) || '（沒有）',
    '',
    `【桌面版摘要】狀態：${state}；做好：${detail.done || '（沒有）'}；需要使用者：${detail.needs || '（沒有）'}`,
    '',
    before === null
      ? ''
      : `【上次整理的結果，沒變的部分請沿用原文】\n${JSON.stringify({ goal: before.goal, items: before.items, next: before.next })}`,
    '',
    '請整理成下面的 JSON，只輸出 JSON，不要其他文字：',
    '{"goal":"一句話，這個窗口最終要完成什麼（20 字內）",',
    ' "items":[{"text":"使用者要的一項需求（15 字內）","status":"done|doing|todo"}],',
    ' "next":{"who":"you|ai|none","text":"下一步（30 字內）"},',
    ' "kind":"video|code|deck|copy|people|event|research|other"}',
    '規則：',
    '- 一律繁體中文（台灣用語），白話，不要英文術語。',
    '- items 只列使用者提出的需求，最多 7 項，依提出順序；做完是 done，正在做或做到一半是 doing，還沒動是 todo。',
    '- next.who：需要使用者回覆、確認、驗收或親手操作是 you；AI 還會自己接著做是 ai；都沒有是 none。',
    '- kind：這個窗口主要在做哪一類事。video 影片剪輯配音；code 寫程式、網站、工具、部署；deck 簡報、提案；copy 文案、社群貼文；people 人脈、LINE 回覆、會前 DD；event 活動、議會、嘉賓、票務；research 研究、查資料、分析；都不像就 other。',
    '- 只根據上面的內容，不確定就寫保守一點，不要編造。',
  ].join('\n')
}

function parse(text: string, key: string, now: number): Digest | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as {
      goal?: unknown
      items?: unknown
      next?: { who?: unknown; text?: unknown }
      kind?: unknown
    }
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .map(one => one as { text?: unknown; status?: unknown })
      .filter(one => typeof one.text === 'string' && one.text !== '')
      .slice(0, 7)
      .map((one): Digest['items'][number] => ({
        text: String(one.text),
        status: one.status === 'done' ? 'done' : one.status === 'doing' ? 'doing' : 'todo',
      }))
    const who = raw.next?.who === 'you' || raw.next?.who === 'ai' ? raw.next.who : 'none'
    return {
      key,
      goal: typeof raw.goal === 'string' ? raw.goal : '',
      items,
      next: { who, text: typeof raw.next?.text === 'string' ? raw.next.text : '' },
      ...(typeof raw.kind === 'string' ? { kind: raw.kind } : {}),
      at: now,
    }
  } catch {
    return null
  }
}

// 需要的話整理一個窗口；回傳最新的整理結果（沒有就 null）
export async function ensureDigest($: EngineInterface, win: Win, now: number) {
  const detail = win.detail
  const saved = await readDigest($, win.id)
  if (detail === null || win.isRunning || detail.isStale) return saved
  if (saved !== null && saved.key === detail.turnKey) return saved
  if (now - win.lastActivityAt > ACTIVE_DAYS * 24 * 60 * 60 * 1000) return saved
  if (saidList(win.id).length === 0 && detail.report === '') return saved

  // 別的窗口正在整理同一個，就不重複花錢
  const lock = await $.store.get(`digest-lock:${win.id}`).catch(() => undefined)
  if (typeof lock === 'number' && now - lock < LOCK_MS) return saved
  await $.store.set(`digest-lock:${win.id}`, now)
  try {
    const reply = await $.model.complete({
      model: MODEL,
      system: '你是整理助手，把一段 AI 協作對話整理成給使用者一眼看懂的進度卡。只輸出 JSON。',
      prompt: prompt(win, detail, saved),
      maxTokens: 700,
    })
    if (!reply.isAnswered) return saved
    const digest = parse(reply.text, detail.turnKey, now)
    if (digest === null) return saved
    await $.store.set(`digest:${win.id}`, digest)
    return digest
  } finally {
    await $.store.delete(`digest-lock:${win.id}`).catch(() => undefined)
  }
}
