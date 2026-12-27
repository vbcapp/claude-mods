import { OFFICE_THEMES } from './themes'
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Digest, Win } from '../types'
import { renderOffice, type OfficeDrawing } from './office-image'
import { readDetail } from './details'
import { ensureDigest, readDigest } from './digest'
import { avatarSvg, guessKind, isKind, KINDS, lookOf, officeSvg, POSE_INFO, type Pose, type SceneChar } from './office'

const PANE = 'session-hub'
const PANE_TITLE = '多窗口總控面板'
// 桌面版自己提供的「窗口管理」工具
const SERVER = 'ccd_session_mgmt'
const MAX_WINS = 20
// 每 10 秒向桌面版問一次各窗口狀態（只讀本機，不花 token；本人 12/13 指定 10 秒）
const POLL_MS = 10_000
// 「剛停下」標記留多久
const FRESH_MS = 60 * 60 * 1000

const wins = atom({ plugin: 'session-hub', key: 'wins' } as const, [], { shape: 'wins-2' })
const loadedAt = atom({ plugin: 'session-hub', key: 'loadedAt' } as const, 0)
const error = atom({ plugin: 'session-hub', key: 'error' } as const, null)
const justStopped = atom({ plugin: 'session-hub', key: 'justStopped' } as const, {})
const drafts = atom({ plugin: 'session-hub', key: 'drafts' } as const, {})
const notes = atom({ plugin: 'session-hub', key: 'notes' } as const, {})
const expanded = atom({ plugin: 'session-hub', key: 'expanded' } as const, {})
const hidden = atom({ plugin: 'session-hub', key: 'hidden' } as const, {})
const isHiddenOpen = atom({ plugin: 'session-hub', key: 'isHiddenOpen' } as const, false)

const themeMenuOpen = atom({ plugin: 'session-hub', key: 'themeMenuOpen' } as const, false)
const officeTheme = atom({ plugin: 'session-hub', key: 'officeTheme' } as const, 'nordic')
const officePage = atom({ plugin: 'session-hub', key: 'officePage' } as const, 0)
const digests = atom({ plugin: 'session-hub', key: 'digests' } as const, {}, { shape: 'digests-1' })
const digesting = atom({ plugin: 'session-hub', key: 'digesting' } as const, {})
// 同一個窗口裡一次只跑一輪整理
let isDigestRunning = false

// 先把已整理好的結果讀出來，再一個一個補整理（背景進行，不卡面板）
async function digestAll($: EngineInterface, list: Win[], marks: Record<string, number>) {
  const found: Record<string, Digest> = {}
  for (const win of list) {
    const saved = await readDigest($, win.id)
    if (saved !== null) found[win.id] = saved
  }
  await update($, digests, all => (JSON.stringify(all) === JSON.stringify(found) ? all : found))
  if (isDigestRunning) return
  isDigestRunning = true
  try {
    const now = await $.clock.now()
    for (const win of list) {
      if (isHiddenNow(win, marks) || win.isRunning) continue
      if (found[win.id]?.key === win.detail?.turnKey) continue
      await update($, digesting, all => ({ ...all, [win.id]: true }))
      try {
        const digest = await ensureDigest($, win, now).catch(() => null)
        if (digest !== null) await update($, digests, all => ({ ...all, [win.id]: digest }))
      } finally {
        await update($, digesting, all => {
          const { [win.id]: _done, ...rest } = all
          return rest
        })
      }
    }
  } finally {
    isDigestRunning = false
  }
}
// 收起之後，它又有新動作（例如有人叫它做事）超過這麼久，就自動放回來
const WAKE_MS = 60_000

// 收起清單存在 $.store，所有窗口的面板看到同一份
async function loadHidden($: EngineInterface) {
  const saved = await $.store.get('hidden').catch(() => undefined)
  const marks: Record<string, number> = {}
  if (typeof saved === 'object' && saved !== null) {
    for (const [id, at] of Object.entries(saved as Record<string, unknown>)) {
      if (typeof at === 'number') marks[id] = at
    }
  }
  await update($, hidden, () => marks)
  return marks
}

async function setHidden($: EngineInterface, id: string, isHidden: boolean) {
  const marks = { ...(await loadHidden($)) }
  if (isHidden) marks[id] = await $.clock.now()
  else delete marks[id]
  await $.store.set('hidden', marks)
  await update($, hidden, () => marks)
  if (isHidden) await forget($, id)
}

// 收起後又開始工作或有新動作，就不算收起
function isHiddenNow(win: Win, marks: Record<string, number>) {
  const at = marks[win.id]
  return at !== undefined && !win.isRunning && win.lastActivityAt <= at + WAKE_MS
}

function textOf(result: { content: ReadonlyArray<unknown> }) {
  return result.content
    .map(block => {
      const one = block as { type?: unknown; text?: unknown }
      return one.type === 'text' && typeof one.text === 'string' ? one.text : ''
    })
    .join('\n')
    .trim()
}

function asWin(row: unknown): Win | undefined {
  if (typeof row !== 'object' || row === null) return undefined
  const r = row as Record<string, unknown>
  if (typeof r.sessionId !== 'string' || r.isArchived === true) return undefined
  const cwd = typeof r.cwd === 'string' ? r.cwd : ''
  const group = r.group as { name?: unknown } | null | undefined
  return {
    id: r.sessionId,
    title: typeof r.title === 'string' && r.title !== '' ? r.title : '（沒有標題）',
    folder: cwd.split('/').filter(Boolean).pop() ?? '',
    isRunning: r.isRunning === true,
    lastActivityAt: typeof r.lastActivityAt === 'string' ? Date.parse(r.lastActivityAt) || 0 : 0,
    link: typeof r.link === 'string' ? r.link : null,
    group: group && typeof group.name === 'string' ? group.name : null,
    detail: null,
  }
}

// 多久沒動算「趴著睡」
const SLEEP_MS = 24 * 60 * 60 * 1000

// 像素小人的狀態，跟卡片標籤、標題人數同一套：在忙→打字；等你回覆／待驗收（桌面版判定）→舉牌；剛停下→剛做完；超過一天沒動→睡覺；其他→去休息
function poseOf(win: Win, sum: Digest | undefined, now: number, isFresh: boolean): Pose {
  if (win.isRunning) return 'work'
  const category = win.detail?.category
  if (category === 'blocked') return 'wait'
  if (category === 'review_ready') return 'review'
  if (now - win.lastActivityAt > SLEEP_MS) return 'sleep'
  if (isFresh) return 'fresh'
  return 'rest'
}

function kindOf(win: Win, sum: Digest | undefined) {
  return isKind(sum?.kind) ? sum.kind : guessKind(`${win.title} ${win.folder}`)
}

// 名牌上的短時間：剛剛／3分／2時／5天
function shortAgo(at: number, now: number) {
  if (at === 0) return ''
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return '剛剛'
  if (min < 60) return `${min}分`
  const hours = Math.floor(min / 60)
  return hours < 24 ? `${hours}時` : `${Math.floor(hours / 24)}天`
}

function sceneChar(win: Win, sum: Digest | undefined, now: number, isFresh: boolean): SceneChar {
  const pose = poseOf(win, sum, now, isFresh)
  const done = sum?.items.filter(one => one.status === 'done').length ?? 0
  const total = sum?.items.length ?? 0
  // 頭上的短句：等你／待驗收時說下一步要你做什麼
  const say =
    pose === 'wait' || pose === 'review'
      ? sum !== undefined && sum.next.who === 'you' && sum.next.text !== ''
        ? sum.next.text
        : (win.detail?.needs ?? '')
      : ''
  const lines = [`${win.title}（${POSE_INFO[pose].label}・${ago(win.lastActivityAt, now)}）`]
  if (win.folder !== '') lines.push(`📁 ${win.folder}${win.group !== null ? `・🗂️ ${win.group}` : ''}`)
  if (sum !== undefined && sum.goal !== '') lines.push(`🎯 ${sum.goal}`)
  if (total > 0) lines.push(`📋 ${done}/${total} 項完成`)
  if (sum !== undefined && sum.next.who !== 'none' && sum.next.text !== '') {
    lines.push(`${sum.next.who === 'you' ? '👉 等你' : '➡️ AI 接著做'}：${sum.next.text}`)
  }
  return {
    id: win.id,
    name: win.title,
    pose,
    look: lookOf(win.id, kindOf(win, sum)),
    ago: shortAgo(win.lastActivityAt, now),
    progress: total > 0 ? { done, total } : null,
    say,
    tip: lines.join('\n'),
  }
}

// 狀態標籤：桌面版的摘要說了算，沒有摘要才看忙不忙
function stateOf(win: Win, isFresh: boolean) {
  if (win.isRunning) return { badge: '🟢 工作中', rank: 0, isHot: true }
  const category = win.detail?.category
  if (category === 'blocked') return { badge: '🟠 等你回覆', rank: 1, isHot: true }
  if (category === 'review_ready') return { badge: '🔵 做好了，待你驗收', rank: 1, isHot: true }
  if (category === 'completed') return { badge: '✅ 做完了', rank: isFresh ? 2 : 3, isHot: isFresh }
  return { badge: isFresh ? '🔔 剛停下' : '⚪ 閒置', rank: isFresh ? 2 : 3, isHot: isFresh }
}

function cut(text: string, max: number) {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

// 正在跑的同步輪數，和最新一輪的編號
let inFlight = 0
let latestRun = 0

// 計時器：上一輪還沒跑完就跳過這一輪，不讓同步越疊越多
async function tick($: EngineInterface) {
  if (inFlight > 0) return
  await refresh($)
}

// 向桌面版問一次「我還開了哪些窗口、誰在忙」，再讀每個窗口的摘要
// 按鈕、窗口跑完一輪時也會叫；同時有兩輪在跑，只採用最新開始的那一輪，舊結果不覆蓋新結果
async function refresh($: EngineInterface, { isQuiet = false } = {}) {
  const run = ++latestRun
  inFlight++
  try {
    await refreshOnce($, run, isQuiet)
  } finally {
    inFlight--
  }
}

async function refreshOnce($: EngineInterface, run: number, isQuiet: boolean) {
  const before = await read($, wins)
  let list: Win[]
  try {
    const result = await $.mcp.call(SERVER, 'list_sessions', { limit: MAX_WINS })
    const text = textOf(result)
    if (result.isError) throw new Error(text || '桌面版沒有回應')
    const rows = JSON.parse(text) as unknown
    list = (Array.isArray(rows) ? rows : []).map(asWin).filter((one): one is Win => one !== undefined)
  } catch (err) {
    if (run !== latestRun) return
    const why = err instanceof Error ? err.message : String(err)
    const failedAt = await $.clock.now()
    await update($, error, () => `${hms(failedAt)} 同步失敗，讀不到其他窗口：${why}`)
    await $.store.set('lastRefresh', { ok: false, why, at: failedAt }).catch(() => undefined)
    return
  }
  list = await Promise.all(
    list.map(async win => ({
      ...win,
      detail: await readDetail($, win.id, win.lastActivityAt).catch(() => null),
    })),
  )
  // 讀的途中又有新一輪開始：交給新的那輪，這輪的結果丟掉
  if (run !== latestRun) return
  const now = await $.clock.now()
  const stopped = list.filter(
    win => !win.isRunning && before.some(old => old.id === win.id && old.isRunning),
  )
  await update($, justStopped, marks => {
    const next: Record<string, number> = {}
    for (const [id, at] of Object.entries(marks)) {
      const win = list.find(one => one.id === id)
      if (win !== undefined && !win.isRunning && now - at < FRESH_MS) next[id] = at
    }
    for (const win of stopped) next[win.id] = now
    return next
  })
  await update($, wins, () => list)
  await update($, loadedAt, () => now)
  await update($, error, () => null)
  // 留一筆診斷紀錄（只記數量，不記內容），方便確認真的讀得到
  const withDetail = list.filter(win => win.detail !== null).length
  await $.store.set('lastRefresh', { ok: true, count: list.length, withDetail, at: now }).catch(() => undefined)
  const marksNow = await loadHidden($)
  void digestAll($, list, marksNow).catch(() => undefined)
  if (!isQuiet) {
    for (const win of stopped.filter(one => !isHiddenNow(one, marksNow))) {
      const d = win.detail
      $.ui.toast(
        d !== null && d.needs !== ''
          ? `🟠「${win.title}」等你：${cut(d.needs, 60)}`
          : d !== null && d.done !== '' && !d.isStale
            ? `✅「${win.title}」：${cut(d.done, 60)}`
            : `🔔「${win.title}」停下來了，可能做完了`,
      )
    }
  }
}

async function forget($: EngineInterface, id: string) {
  await update($, justStopped, marks => {
    const { [id]: _gone, ...rest } = marks
    return rest
  })
}

async function note($: EngineInterface, id: string, text: string) {
  await update($, notes, all => ({ ...all, [id]: text }))
}

// 跳到那個窗口：用窗口專屬連結請桌面版打開
async function openWin($: EngineInterface, win: Win) {
  if (win.link === null) {
    await note($, win.id, '這個窗口沒有連結，請從左側欄點它')
    return
  }
  const ran = await $.process.run(['open', win.link])
  await forget($, win.id)
  await note($, win.id, ran.exitCode === 0 ? '已請桌面版打開' : `打不開：${ran.stderr.trim() || '未知原因'}`)
}

// 不離開目前窗口，把一句話送進別的窗口
async function sendTo($: EngineInterface, win: Win) {
  const text = ((await read($, drafts))[win.id] ?? '').trim()
  if (text === '') {
    await note($, win.id, '先在輸入框打字，再按送出')
    return
  }
  let result: string
  try {
    const sent = await $.mcp.call(SERVER, 'send_message', { session_id: win.id, message: text })
    const said = textOf(sent)
    if (sent.isError) throw new Error(said || '送不出去')
    result = /queued/i.test(said)
      ? '已排隊：它目前在忙，忙完就會接著做'
      : /delivered/i.test(said)
        ? '已送達，它開始做了'
        : `已送出：${said.split('\n')[0] ?? ''}`
  } catch (err) {
    // 備用路：mod 自己的送訊息功能（對方要正在執行）
    try {
      await $.session.send({ to: { sessionId: win.id }, text })
      result = '已送出（備用路）'
    } catch (err2) {
      const why = err2 instanceof Error ? err2.message : err instanceof Error ? err.message : String(err)
      await note($, win.id, `送不出去：${why}`)
      return
    }
  }
  await update($, drafts, all => ({ ...all, [win.id]: '' }))
  await forget($, win.id)
  await note($, win.id, `${result}（${cut(text, 20)}）`)
  $.ui.toast(`已傳給「${win.title}」`)
  await refresh($, { isQuiet: true })
}

function ago(at: number, now: number) {
  if (at === 0) return ''
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return '剛剛'
  if (min < 60) return `${min} 分鐘前`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours} 小時前`
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

// 同步時間要看得到秒，才分得出 5 秒更新有沒有在跑
function hms(at: number) {
  const d = new Date(at)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'hub',
      // 【面板】開頭讓「面板列」mod 列出按鈕
      description: `【面板】${PANE_TITLE}`,
    })
    // 每 10 秒看一次其他窗口，有人停下來就跳提示（重新載入時舊計時器會停，這裡再開一個新的）
    $.clock.every(POLL_MS, () => {
      void tick($).catch(() => undefined)
    })
    void refresh($, { isQuiet: true }).catch(() => undefined)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'hub' }, async $ => {
    await $.ui.open({ id: PANE, title: PANE_TITLE })
    await refresh($, { isQuiet: true })

    return {}
  })

  on('turn.complete', async ($, e, next) => {
    await refresh($)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Button, Text } = elements
    // 手機版沒有輸入框
    const Input = 'Input' in elements ? elements.Input : undefined
    // 只有桌面版（和手機）能畫圖；終端機維持文字卡片
    const Svg = 'Svg' in elements ? elements.Svg : undefined
    const Image = e.surface === 'desktop' && 'Image' in elements ? elements.Image : undefined
    const list = await read($, wins)
    const at = await read($, loadedAt)
    const problem = await read($, error)
    const marks = await read($, justStopped)
    const typed = await read($, drafts)
    const said = await read($, notes)
    const open = await read($, expanded)
    const tucked = await read($, hidden)
    const isTuckedOpen = await read($, isHiddenOpen)
    const sums = await read($, digests)
    const busyIds = await read($, digesting)
    const now = await $.clock.now()

    const sorted = [...list].sort(
      (a, b) =>
        stateOf(a, marks[a.id] !== undefined).rank - stateOf(b, marks[b.id] !== undefined).rank ||
        b.lastActivityAt - a.lastActivityAt,
    )
    const shown = sorted.filter(win => !isHiddenNow(win, tucked))
    const tuckedWins = sorted.filter(win => isHiddenNow(win, tucked))
    const busy = shown.filter(win => win.isRunning).length
    // 已完成：桌面版判定這一輪做完了（不在忙）
    const finished = shown.filter(win => !win.isRunning && win.detail?.category === 'completed').length
    const waiting = shown.filter(
      win => !win.isRunning && (win.detail?.category === 'blocked' || win.detail?.category === 'review_ready'),
    ).length
    // 閒置：不在忙，桌面版也還沒給分類（例如剛開、還沒寫摘要的窗口）；有才顯示，讓各類加起來等於總數
    const idle = shown.length - busy - finished - waiting

    const page = await read($, officePage)
    const selectedTheme = await read($, officeTheme)
    const showThemes = await read($, themeMenuOpen)
    const theme = OFFICE_THEMES.find(t=>t.id===selectedTheme) ?? OFFICE_THEMES[1]
    let drawing: OfficeDrawing | null = null
    let drawingError = ''
    if (Image !== undefined && shown.length > 0) {
      try { drawing = await renderOffice($, shown.map(win=>sceneChar(win,sums[win.id],now,marks[win.id] !== undefined)),page,theme.id) }
      catch (err) { drawingError = String(err) }
    }
    const imageColumns = Math.max(1, Math.min(255, Math.round(e.props.bodyColumns)))

    return (
      <Box flexDirection="column" gap="md">
        <Box justifyContent="space-between" alignItems="center" columnGap="sm" flexWrap="wrap">
          <Text weight="semibold">
            其他窗口 {shown.length} 個・🟢 {busy} 工作中・🟠 {waiting} 等你・✅ {finished} 已完成{idle > 0 ? `・⚪ ${idle} 閒置` : ''}
          </Text>
          <Box columnGap="sm" alignItems="center">
            {at > 0 && <Text dimColor size="footnote" tabular>更新於 {hms(at)}</Text>}
            <Button key="refresh" label="重新整理" onPress={() => refresh($)} />
          </Box>
        </Box>

        {problem !== null && <Text color="error">{problem}</Text>}
        {problem === null && at === 0 && <Text dimColor>讀取中…</Text>}
        {at > 0 && list.length === 0 && <Text dimColor>目前沒有其他窗口。</Text>}

        {/* 辦公室旁的同步狀態：時間、人數都取自最近一次真的讀到的窗口資料 */}
        {at > 0 && shown.length > 0 && (Image !== undefined || Svg !== undefined) && (
          <Text key="office-sync" size="footnote" dimColor tabular wrap="wrap">
            🔄 狀態同步 {hms(at)}（每 {POLL_MS / 1000} 秒）・🟢 工作中 {busy}・🟠 等你 {waiting}・✅ 已完成 {finished}{idle > 0 ? `・⚪ 閒置 ${idle}` : ''}
            {problem !== null ? '・⚠️ 最新一次同步失敗，畫面是上次成功的資料' : ''}
          </Text>
        )}
        {Image !== undefined && drawing !== null && (
          <Box flexDirection="column" gap="xs" width="100%">
            <Box columnGap="sm" alignItems="center" flexWrap="wrap">
              <Button key="theme-menu" label={showThemes ? '收起風格選單' : '選擇風格（20款）'} onPress={()=>update($,themeMenuOpen,v=>!v)} />
              <Text weight="semibold">{theme.name}</Text>
              <Button key="theme-prev" label="上一款" onPress={()=>update($,officeTheme,()=>OFFICE_THEMES[(OFFICE_THEMES.findIndex(t=>t.id===theme.id)+OFFICE_THEMES.length-1)%OFFICE_THEMES.length].id)} />
              <Button key="theme-next" label="下一款" onPress={()=>update($,officeTheme,()=>OFFICE_THEMES[(OFFICE_THEMES.findIndex(t=>t.id===theme.id)+1)%OFFICE_THEMES.length].id)} />
            </Box>
            {showThemes && <Box columnGap="xs" rowGap="xs" flexWrap="wrap">
              {OFFICE_THEMES.map(t=><Button key={`theme:${t.id}`} label={`${theme.id===t.id ? '● ' : ''}${t.name}`} onPress={async()=>{await update($,officeTheme,()=>t.id);await update($,themeMenuOpen,()=>false)}} />)}
            </Box>}
            <Image key="office" source={{png:drawing.png}} columns={imageColumns} rows={Math.max(1,Math.round(imageColumns/3))} alt={`${theme.name}六工位辦公室：${shown.length} 個窗口，${busy} 個工作中，${waiting} 個等你；全景顯示 ${drawing.visible} 位，第 ${drawing.page+1}/${drawing.pages} 批`} />
            <Box columnGap="sm" alignItems="center" flexWrap="wrap">
              <Text dimColor size="footnote">{theme.name} · 六工位 · 全景 {drawing.visible}/{drawing.total} 位 · 第 {drawing.page+1}/{drawing.pages} 批</Text>
              {drawing.pages > 1 && <Button key="office-next" label="下一批人物" onPress={()=>update($,officePage,()=>((drawing?.page ?? 0)+1)%(drawing?.pages ?? 1))} />}
            </Box>
          </Box>
        )}
        {drawingError !== '' && <Text color="error" size="footnote">辦公室繪圖暫時失敗：{drawingError}</Text>}
        {Image === undefined && Svg !== undefined && shown.length > 0 && (
          <Svg
            key="office"
            source={officeSvg(shown.map(win => sceneChar(win, sums[win.id], now, marks[win.id] !== undefined)))}
            alt={`像素辦公室：${shown.length} 個窗口，${busy} 個工作中，${waiting} 個等你`}
            isInteractive
          />
        )}

        {shown.map(win => {
          const isFresh = marks[win.id] !== undefined
          const state = stateOf(win, isFresh)
          const d = win.detail
          const isOpen = open[win.id] === true
          const showSummary = d !== null && !win.isRunning && !d.isStale
          const sum = sums[win.id]
          return (
            <Box
              key={`win:${win.id}`}
              flexDirection="column"
              gap="xs"
              paddingX="md"
              paddingY="sm"
              borderStyle="round"
              borderColor={state.isHot ? 'claude' : 'subtle'}
              hover={{ borderColor: 'claude' }}
            >
              <Box columnGap="xs" alignItems="center" flexWrap="wrap">
                {Image !== undefined && drawing?.avatars[win.id] !== undefined ? (
                  <Image key={`avatar:${win.id}`} source={{png:drawing.avatars[win.id]}} columns={4} rows={2} alt={`${win.title}的角色`} />
                ) : Svg !== undefined && Image === undefined ? (
                  <Svg key={`avatar:${win.id}`} source={avatarSvg(lookOf(win.id, kindOf(win, sum)), poseOf(win, sum, now, isFresh))} alt={KINDS[kindOf(win, sum)].label} width={32} height={32} />
                ) : null}
                {Svg !== undefined && (
                  <Text dimColor size="footnote">{KINDS[kindOf(win, sum)].label}</Text>
                )}
                <Text
                  color={win.isRunning ? 'success' : state.isHot ? 'claude' : undefined}
                  dimColor={!state.isHot}
                  size="footnote"
                  weight="semibold"
                >
                  {state.badge}
                </Text>
                <Text dimColor size="footnote" tabular>
                  {ago(win.lastActivityAt, now)}
                </Text>
              </Box>
              <Text weight="semibold" wrap="wrap">{win.title}</Text>
              <Text dimColor size="footnote" wrap="truncate-end">
                📁 {win.folder || '—'}{win.group !== null ? `・🗂️ ${win.group}` : ''}
              </Text>

              {sum !== undefined && sum.goal !== '' && (
                <Text size="footnote" weight="semibold" wrap="wrap">🎯 目標：{sum.goal}</Text>
              )}
              {sum !== undefined && sum.items.length > 0 && (
                <Box flexDirection="column">
                  <Text size="footnote" dimColor>📋 需求</Text>
                  {sum.items.map((item, k) => (
                    <Text key={`item:${win.id}:${k}`} size="footnote" wrap="wrap" dimColor={item.status === 'done'}>
                      {'   '}{item.status === 'done' ? '✅' : item.status === 'doing' ? '⏳' : '⬜'} {item.text}
                    </Text>
                  ))}
                </Box>
              )}
              {win.isRunning && <Text size="footnote" color="success">⏳ 還在做，做完會自動更新進度</Text>}
              {!win.isRunning && sum !== undefined && sum.next.who !== 'none' && sum.next.text !== '' && (
                <Text
                  size="footnote"
                  wrap="wrap"
                  weight="semibold"
                  color={sum.next.who === 'you' ? 'claude' : undefined}
                >
                  {sum.next.who === 'you' ? '👉 下一步（等你）' : '➡️ 下一步（AI 接著做）'}：{sum.next.text}
                </Text>
              )}
              {!win.isRunning && sum !== undefined && sum.next.who === 'none' && (
                <Text size="footnote" dimColor>🏁 目前沒有下一步</Text>
              )}
              {/* 還沒整理好時，先用桌面版的摘要頂著 */}
              {sum === undefined && busyIds[win.id] === true && (
                <Text size="footnote" dimColor>🧠 AI 整理中…</Text>
              )}
              {sum === undefined && showSummary && d.done !== '' && (
                <Text size="footnote" wrap="wrap">📋 它的回報：{d.done}</Text>
              )}
              {sum === undefined && showSummary && d.needs !== '' && (
                <Text size="footnote" color="claude" weight="semibold" wrap="wrap">👉 等你：{d.needs}</Text>
              )}
              {sum !== undefined && busyIds[win.id] === true && (
                <Text size="footnote" dimColor>🧠 有新進度，重新整理中…</Text>
              )}
              {d !== null && d.lastSaid !== '' && (
                <Text size="footnote" dimColor wrap="wrap">
                  🗣️ {d.lastSaidFrom === null ? '你最後說' : `「${d.lastSaidFrom}」最後傳來`}：{cut(d.lastSaid, 60)}
                </Text>
              )}
              {isOpen && d !== null && d.report !== '' && (
                <Box paddingX="sm" paddingY="xs" borderStyle="round" borderColor="subtle">
                  <Text size="footnote" wrap="wrap">{cut(d.report, 1500)}</Text>
                </Box>
              )}

              {Input !== undefined && (
                <Input
                  key={`draft:${win.id}`}
                  placeholder={d !== null && d.needs !== '' ? '回覆它，按 Enter 送出…' : '打字叫它做事，按 Enter 送出…'}
                  value={typed[win.id] ?? ''}
                  onInput={(value: string) => update($, drafts, all => ({ ...all, [win.id]: value }))}
                  onSubmit={async (value: string) => {
                    await update($, drafts, all => ({ ...all, [win.id]: value }))
                    await sendTo($, win)
                  }}
                />
              )}
              <Box columnGap="sm" flexWrap="wrap">
                {Input !== undefined && (
                  <Button key={`send:${win.id}`} variant="primary" label="送出" onPress={() => sendTo($, win)} />
                )}
                <Button key={`open:${win.id}`} label="開啟" onPress={() => openWin($, win)} />
                {d !== null && d.report !== '' && (
                  <Button
                    key={`more:${win.id}`}
                    label={isOpen ? '收合回報' : '看完整回報'}
                    onPress={() => update($, expanded, all => ({ ...all, [win.id]: !isOpen }))}
                  />
                )}
                <Button key={`hide:${win.id}`} label="🙈 收起" onPress={() => setHidden($, win.id, true)} />
              </Box>
              {said[win.id] !== undefined && <Text dimColor size="footnote" wrap="wrap">{said[win.id]}</Text>}
            </Box>
          )
        })}

        {tuckedWins.length > 0 && (
          <Box flexDirection="column" gap="xs">
            <Button
              key="tucked"
              plain
              label={`${isTuckedOpen ? '▾' : '▸'} 已收起 ${tuckedWins.length} 個`}
              onPress={() => update($, isHiddenOpen, value => !value)}
            />
            {isTuckedOpen &&
              tuckedWins.map(win => (
                <Box key={`tucked:${win.id}`} columnGap="sm" alignItems="center" justifyContent="space-between">
                  <Text dimColor size="footnote" wrap="truncate-end">
                    {stateOf(win, false).badge}・{win.title}
                  </Text>
                  <Button key={`unhide:${win.id}`} label="放回來" onPress={() => setHidden($, win.id, false)} />
                </Box>
              ))}
          </Box>
        )}
      </Box>
    )
  })
}
