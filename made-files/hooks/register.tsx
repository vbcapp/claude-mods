import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderSurface } from 'claude-code'

import { findBashWrites } from './bash-writes'
import { readLinks } from './links'
import { findMoves, joinPath } from './moves'
import { findPast, readFirst } from './past'
import { asSites, fetchTitle, findSites, isDeploy } from './sites'
import type { Link, Site } from '../types'

// 記下這個對話裡產生過的檔案，最多 500 筆
const MAX_FILES = 500
const recentFiles = atom({ plugin: 'made-files', key: 'recentFiles' } as const, [])
const seenAt = atom({ plugin: 'made-files', key: 'seenAt' } as const, {})
const sites = atom({ plugin: 'made-files', key: 'sites' } as const, [])
const hasDeployed = atom({ plugin: 'made-files', key: 'hasDeployed' } as const, false)
const links = atom({ plugin: 'made-files', key: 'links' } as const, [])
// 倒回或分支之前的對話裡出現過的超連結
const pastLinks = atom({ plugin: 'made-files', key: 'pastLinks' } as const, [])
const view = atom({ plugin: 'made-files', key: 'view' } as const, 'files')
const query = atom({ plugin: 'made-files', key: 'query' } as const, '')
const copiedPath = atom({ plugin: 'made-files', key: 'copiedPath' } as const, null)
const conversationKey = atom({ plugin: 'made-files', key: 'conversationKey' } as const, null)
const isLoaded = atom({ plugin: 'made-files', key: 'isLoaded' } as const, false)
const isInherited = atom({ plugin: 'made-files', key: 'isInherited' } as const, false)
// 預設收起程式檔；使用者的選擇存在 $.store 的 pref:hiddenKinds，跨對話沿用
const DEFAULT_HIDDEN = ['code']
const hiddenKinds = atom({ plugin: 'made-files', key: 'hiddenKinds' } as const, DEFAULT_HIDDEN)
// 一次畫太多卡片會卡，先畫 60 張，按「再顯示」才多畫
const SHOW_STEP = 60
const showCount = atom({ plugin: 'made-files', key: 'showCount' } as const, SHOW_STEP)
const PREF_HIDDEN = 'pref:hiddenKinds'
const SEARCH_FROM = 5
const PANE = 'made-files'
const PANE_TITLE = '本對話產生之檔案總覽面板'

// 筆記本存到硬碟（$.store，~/.claude 裡這個 mod 自己的 JSON 檔），每個對話一格
const KEEP_DAYS = 30
const MAX_NOTEBOOKS = 200
const DAY_MS = 24 * 60 * 60 * 1000
type Saved = { files: string[]; seenAt: Record<string, number>; touchedAt: number }

function asSaved(value: unknown): Saved | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { files, seenAt: times, touchedAt } = value as Partial<Saved>
  if (!Array.isArray(files) || typeof touchedAt !== 'number') return undefined
  return { files: files.filter(one => typeof one === 'string'), seenAt: times ?? {}, touchedAt }
}

// 對話重新啟動會換一個新的工作階段編號，但第一則訊息的編號不變，拿它當筆記本的格子名稱
async function findConversationKey($: EngineInterface) {
  const known = await read($, conversationKey)
  if (known !== null) return known
  const first = await readFirst($, await $.session.id())
  if (first === null) return null
  await update($, conversationKey, () => first.key)
  return first.key
}

// 這次執行第一次用到時，把硬碟裡這個對話的筆記本讀回來，和目前的合併
async function loadSaved($: EngineInterface) {
  if (await read($, isLoaded)) return
  const key = await findConversationKey($)
  if (key === null) return
  await update($, isLoaded, () => true)
  // 上線網站另存一格（s:），還開著舊版面板的對話才不會把它蓋掉
  const online = asSites(((await $.store.get(`s:${key}`)) as { sites?: unknown } | undefined)?.sites)
  await update($, sites, list => [...list, ...online.filter(one => !list.some(had => had.url === one.url))])
  const saved = asSaved(await $.store.get(`c:${key}`))
  if (saved === undefined) return
  await mergeSaved($, saved)
  await save($)
}

// 把一本筆記本併進目前的清單，依時間排序
async function mergeSaved($: EngineInterface, saved: Saved) {
  await update($, seenAt, times => {
    const next = { ...saved.seenAt }
    for (const [path, at] of Object.entries(times)) next[path] = Math.max(at, next[path] ?? 0)
    return next
  })
  const times = await read($, seenAt)
  await update($, recentFiles, list =>
    [...list, ...saved.files.filter(path => !list.includes(path))]
      .sort((a, b) => (times[b] ?? 0) - (times[a] ?? 0))
      .slice(0, MAX_FILES),
  )
}

// 倒回或分支出來的對話：把之前對話的網站、檔案接過來一次，超連結每次開啟時重讀
async function inheritPast($: EngineInterface) {
  if (await read($, isInherited)) return
  const key = await findConversationKey($)
  if (key === null) return
  await update($, isInherited, () => true)
  const past = await findPast($)
  if (past.length === 0) return
  // 接過一次就記下來，之後「移出清單」的網站才不會又跑回來
  const own = (await $.store.get(`s:${key}`)) as { isInherited?: unknown } | undefined
  if (own?.isInherited !== true) {
    await loadSaved($)
    for (const one of past) {
      const online = asSites(((await $.store.get(`s:${one.key}`)) as { sites?: unknown } | undefined)?.sites)
      await update($, sites, list => [...list, ...online.filter(site => !list.some(had => had.url === site.url))])
      const saved = asSaved(await $.store.get(`c:${one.key}`))
      if (saved !== undefined) await mergeSaved($, saved)
    }
    await save($)
    await saveSites($)
  }
  const found: Link[] = []
  for (const one of past) found.push(...(await readLinks($, one.id).catch(() => [])))
  await update($, pastLinks, () => found.filter((link, i) => found.findIndex(had => had.url === link.url) === i))
  await refreshLinks($)
}

async function save($: EngineInterface) {
  const key = await findConversationKey($)
  if (key === null) return
  const files = await read($, recentFiles)
  const times = await read($, seenAt)
  const kept: Record<string, number> = {}
  for (const path of files) {
    const at = times[path]
    if (at !== undefined) kept[path] = at
  }
  const notebook: Saved = { files, seenAt: kept, touchedAt: await $.clock.now() }
  await $.store.set(`c:${key}`, notebook)
}

async function saveSites($: EngineInterface) {
  const key = await findConversationKey($)
  if (key === null) return
  await $.store.set(`s:${key}`, { sites: await read($, sites), touchedAt: await $.clock.now(), isInherited: await read($, isInherited) })
}

// 自動清掉超過 30 天沒用到的對話筆記本，最多留 200 本
async function cleanup($: EngineInterface) {
  const now = await $.clock.now()
  const keys = (await $.store.keys()).filter(key => key.startsWith('c:'))
  const notebooks = await Promise.all(
    keys.map(async key => ({ key, saved: asSaved(await $.store.get(key)) })),
  )
  notebooks.sort((a, b) => (b.saved?.touchedAt ?? 0) - (a.saved?.touchedAt ?? 0))
  for (const [i, { key, saved }] of notebooks.entries()) {
    if (saved === undefined || now - saved.touchedAt > KEEP_DAYS * DAY_MS || i >= MAX_NOTEBOOKS) {
      await $.store.delete(key)
    }
  }
  // 網站清單跟著同一個對話的筆記本走；筆記本不在了、自己也超過 30 天才刪
  const left = new Set(await $.store.keys())
  for (const key of left) {
    if (!key.startsWith('s:') || left.has(`c:${key.slice(2)}`)) continue
    const at = ((await $.store.get(key)) as { touchedAt?: number } | undefined)?.touchedAt ?? 0
    if (now - at > KEEP_DAYS * DAY_MS) await $.store.delete(key)
  }
}

// 相對路徑接上工作階段的資料夾，變成完整路徑
async function absolute($: EngineInterface, path: string) {
  if (path.startsWith('/')) {
    return path
  }
  const cwd = await $.session.cwd()
  return `${cwd.replace(/\/$/, '')}/${path.replace(/^\.\//, '')}`
}

// 最新的放最前面，同一個檔案只留一筆
async function remember($: EngineInterface, paths: readonly string[]) {
  const full = await Promise.all(paths.map(path => absolute($, path)))
  const wasEmpty = (await read($, recentFiles)).length === 0
  if (wasEmpty) {
    void $.ui.open({ id: PANE, title: PANE_TITLE })
  }
  const now = await $.clock.now()
  await update($, seenAt, times => ({ ...times, ...Object.fromEntries(full.map(path => [path, now])) }))
  await update($, recentFiles, list =>
    [...full.reverse(), ...list.filter(one => !full.includes(one))].slice(0, MAX_FILES),
  )
}

// 記下部署上線的網站：最新的放最前面，同一個網站只留一筆
async function rememberSites($: EngineInterface, urls: readonly string[]) {
  if (urls.length === 0) return
  const isFirst = (await read($, sites)).length === 0 && (await read($, recentFiles)).length === 0
  const at = await $.clock.now()
  await update($, sites, list => [
    ...urls.map(url => ({ url, title: list.find(one => one.url === url)?.title ?? '', at })),
    ...list.filter(one => !urls.includes(one.url)),
  ])
  await saveSites($)
  if (isFirst) await update($, view, () => 'links')
  if (isFirst) void $.ui.open({ id: PANE, title: PANE_TITLE })
}

// 補上還沒有名稱的網站（剛部署完可能要等一下才抓得到標題）
async function nameSites($: EngineInterface) {
  const unnamed = (await read($, sites)).filter(one => one.title === '')
  if (unnamed.length === 0) return
  const titles = await Promise.all(unnamed.map(one => fetchTitle($, one.url).catch(() => '')))
  const named = new Map(unnamed.map((one, i) => [one.url, titles[i] ?? '']))
  if (![...named.values()].some(title => title !== '')) return
  await update($, sites, list => list.map(one => (one.title === '' ? { ...one, title: named.get(one.url) ?? '' } : one)))
  await saveSites($)
}

async function forgetSite($: EngineInterface, url: string) {
  await update($, sites, list => list.filter(one => one.url !== url))
  await saveSites($)
}

async function copyUrl($: EngineInterface, url: string, surface: RenderSurface) {
  const done = await $.ui.copy({ text: url, surface })
  if (!done.isCopied && (await $.process.run(['pbcopy'], { stdin: url })).exitCode !== 0) {
    $.ui.toast('複製失敗：找不到剪貼簿')
    return
  }
  await update($, copiedPath, () => url)
  await $.clock.sleep(2000)
  await update($, copiedPath, current => (current === url ? null : current))
}

// 重新讀對話紀錄，更新超連結清單
async function refreshLinks($: EngineInterface) {
  const found = await readLinks($)
  const past = await read($, pastLinks)
  await update($, links, () => [...found, ...past.filter(link => !found.some(one => one.url === link.url))])
}

async function switchView($: EngineInterface, to: 'files' | 'links') {
  await update($, view, () => to)
  await update($, query, () => '')
  await update($, showCount, () => SHOW_STEP)
  if (to === 'links') await refreshLinks($)
}

// Claude 用 mv 改名或搬走後，清單裡的舊路徑換成新路徑（整個資料夾改名也算）
async function followMoves($: EngineInterface, command: string) {
  const moves = findMoves(command, await $.session.cwd())
  if (moves.length === 0) {
    return
  }
  const renamed = new Map<string, string>()
  for (const path of await read($, recentFiles)) {
    let current = renamed.get(path) ?? path
    for (const move of moves) {
      const dest = joinPath(move.cwd, move.dest)
      for (const source of move.sources) {
        const from = joinPath(move.cwd, source)
        if (current !== from && !current.startsWith(`${from}/`)) continue
        const rest = current.slice(from.length)
        const name = from.split('/').pop() ?? ''
        // 「改成新名字」或「搬進資料夾」，看哪個真的存在
        const candidates = [`${dest}${rest}`, `${dest}/${name}${rest}`]
        for (const candidate of candidates) {
          if (await $.fs.exists(candidate)) {
            current = candidate
            break
          }
        }
      }
    }
    if (current !== path) renamed.set(path, current)
  }
  if (renamed.size > 0) {
    await update($, seenAt, times => {
      const next = { ...times }
      for (const [from, to] of renamed) {
        const at = times[from]
        if (at !== undefined) next[to] = at
      }
      return next
    })
    await update($, recentFiles, list => {
      const next = list.map(path => renamed.get(path) ?? path)
      return next.filter((path, i) => next.indexOf(path) === i)
    })
  }
}

// 拿掉已經被刪掉的檔案，回傳還在的
async function prune($: EngineInterface) {
  const files = await read($, recentFiles)
  const alive = await Promise.all(files.map(path => $.fs.exists(path)))
  const kept = files.filter((_, i) => alive[i])
  if (kept.length !== files.length) {
    await update($, recentFiles, list => list.filter(path => kept.includes(path)))
    await save($)
  }
  return kept
}

// 放進剪貼簿：先請畫面自己複製，不行就用 macOS 的 pbcopy
async function copyPath(
  $: EngineInterface,
  path: string,
  surface?: RenderSurface,
  { isQuiet = false } = {},
) {
  if (!(await $.fs.exists(path))) {
    $.ui.toast(`檔案已不存在，已從清單移除：${path.split('/').pop() ?? path}`)
    await prune($)
    return false
  }
  const copied = await $.ui.copy({ text: path, surface })
  if (!copied.isCopied) {
    const ran = await $.process.run(['pbcopy'], { stdin: path })
    if (ran.exitCode !== 0) {
      $.ui.toast(`複製失敗：${ran.stderr.trim() || '找不到剪貼簿'}`)
      return false
    }
  }
  if (!isQuiet) {
    $.ui.toast(`已複製路徑：${path}`)
  }
  return true
}

// 面板裡按了「複製路徑」：按鈕變成「✓ 已複製」兩秒
async function copyFromPane($: EngineInterface, path: string, surface: RenderSurface) {
  if (!(await copyPath($, path, surface, { isQuiet: true }))) {
    return
  }
  await update($, copiedPath, () => path)
  await $.clock.sleep(2000)
  await update($, copiedPath, current => (current === path ? null : current))
}

async function openWith($: EngineInterface, argv: string[]) {
  const ran = await $.process.run(argv)
  if (ran.exitCode !== 0) {
    $.ui.toast(`打不開：${ran.stderr.trim() || '檔案可能已不存在'}`)
  }
}

// 檔案類型分類：面板上方的篩選按鈕照這個順序排
const KINDS: { id: string; label: string; exts: string[] }[] = [
  { id: 'doc', label: '📝 文件', exts: ['md', 'txt', 'pdf', 'docx', 'doc', 'pptx', 'key', 'xlsx', 'csv', 'tsv', 'canvas', 'rtf', 'pages', 'numbers'] },
  { id: 'web', label: '🌐 網頁', exts: ['html', 'htm'] },
  { id: 'launch', label: '🚀 啟動檔', exts: ['command', 'app', 'webloc'] },
  { id: 'image', label: '🖼️ 圖片', exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'] },
  { id: 'media', label: '🎬 影音', exts: ['mp4', 'mov', 'webm', 'mp3', 'wav', 'm4a'] },
  { id: 'code', label: '🧩 程式', exts: ['py', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'sh', 'css', 'json', 'yaml', 'yml', 'toml', 'glsl', 'tsbuildinfo', 'log'] },
  { id: 'other', label: '📦 其他', exts: [] },
]

function kindOf(name: string) {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return KINDS.find(kind => kind.exts.includes(ext))?.id ?? 'other'
}

async function loadHidden($: EngineInterface) {
  const saved = await $.store.get(PREF_HIDDEN)
  if (Array.isArray(saved)) {
    const kinds = saved.filter((one): one is string => typeof one === 'string')
    await update($, hiddenKinds, () => kinds)
  }
}

async function toggleKind($: EngineInterface, id: string) {
  await update($, hiddenKinds, list => (list.includes(id) ? list.filter(one => one !== id) : [...list, id]))
  await update($, showCount, () => SHOW_STEP)
  await $.store.set(PREF_HIDDEN, await read($, hiddenKinds))
}

const ICONS: Record<string, string> = {
  md: '📝', txt: '📄', html: '🌐', htm: '🌐', pdf: '📕', docx: '📘', doc: '📘',
  pptx: '📙', key: '📙', xlsx: '📗', csv: '📗', json: '🧾', yaml: '🧾', yml: '🧾',
  png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', webp: '🖼️', svg: '🖼️',
  mp4: '🎬', mov: '🎬', webm: '🎬', mp3: '🎵', wav: '🎵', m4a: '🎵',
  py: '🐍', ts: '🧩', tsx: '🧩', js: '🧩', jsx: '🧩', sh: '⚙️', css: '🎨',
  zip: '📦', canvas: '🗺️', command: '🚀',
}

function iconFor(name: string) {
  const dot = name.lastIndexOf('.')
  return (dot > 0 && ICONS[name.slice(dot + 1).toLowerCase()]) || '📄'
}

// 只留最後兩層資料夾，最有辨識度的部分不會被切掉
function shortFolder(folder: string) {
  const parts = folder.split('/').filter(Boolean)
  return parts.length <= 2 ? folder : `…/${parts.slice(-2).join('/')}`
}

// 今天的只寫時間，其他日子加上日期
function timeLabel(at: number | undefined, now: number) {
  if (at === undefined) return ''
  const d = new Date(at)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return new Date(now).toDateString() === d.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'copy-path',
      description: '複製 Claude 最近產生或修改的檔案路徑',
    })
    await $.command.register({
      name: 'files',
      // 【面板】開頭讓「面板列」mod 列出按鈕
      description: `【面板】${PANE_TITLE}`,
    })
    await loadSaved($)
    await loadHidden($)
    await cleanup($)
    await refreshLinks($).catch(() => undefined)
    // 之前的對話可能很大，讓它在背景讀，不擋開啟
    void inheritPast($).catch(() => undefined)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'copy-path' }, async $ => {
    await loadSaved($)
    const [newest] = await prune($)
    if (newest === undefined) {
      return { text: '這次對話還沒有 Claude 產生的檔案' }
    }
    const isCopied = await copyPath($, newest)

    return { text: isCopied ? `已複製：${newest}` : '複製失敗' }
  })

  on('command.run', { command: 'files' }, async $ => {
    await loadSaved($)
    await $.ui.open({ id: PANE, title: PANE_TITLE })
    void nameSites($).catch(() => undefined)
    await refreshLinks($).catch(() => undefined)
    void inheritPast($).catch(() => undefined)

    return {}
  })

  // 只記成功的工具呼叫；記錄出錯也不影響工具本身
  on('tool.call', async ($, e, next) => {
    const startedAt = e.tool === 'Bash' ? await $.clock.now() : 0
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) {
      return ran
    }
    await loadSaved($)
    if (e.tool === 'Write' || e.tool === 'Edit') {
      await remember($, [e.file_path])
    } else if (e.tool === 'NotebookEdit') {
      await remember($, [e.notebook_path])
    } else if (e.tool === 'SendUserFile') {
      await remember($, e.files)
    } else if (e.tool === 'Bash') {
      await followMoves($, e.command)
      // 用指令寫出的檔案（重新導向、腳本存檔、轉檔輸出等）也記下來
      const written = await findBashWrites($, e.command, startedAt).catch(() => [])
      if (written.length > 0) await remember($, written)
      // 部署上線：輸出裡有網址就直接記；沒有的話，等這一輪結束看回覆裡的網址
      const output = ran.text ?? ''
      if (isDeploy(e.command, output)) {
        const urls = findSites(output)
        if (urls.length > 0) await rememberSites($, urls)
        else await update($, hasDeployed, () => true)
      }
    } else {
      return ran
    }
    await save($)
    return ran
  }).catch(($, e, next) => next(e))

  // 每輪對話結束時，把刪掉的檔案從清單拿掉
  on('turn.complete', async ($, e, next) => {
    await loadSaved($)
    await prune($)
    if (e.agentId === undefined) await refreshLinks($).catch(() => undefined)
    if (e.agentId === undefined) void inheritPast($).catch(() => undefined)
    if (e.agentId === undefined && (await read($, hasDeployed))) {
      await update($, hasDeployed, () => false)
      if (e.reason === 'answer') await rememberSites($, findSites(e.answer))
      void nameSites($).catch(() => undefined)
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Button, Text } = elements
    // 手機版沒有輸入框，就不顯示搜尋
    const Input = 'Input' in elements ? elements.Input : undefined
    const all = await read($, recentFiles)
    const alive = await Promise.all(all.map(path => $.fs.exists(path)))
    const files = all.filter((_, i) => alive[i])

    const online = await read($, sites)

    const found = await read($, links)

    if (files.length === 0 && online.length === 0 && found.length === 0) {
      return (
        <Box flexDirection="column" alignItems="center" paddingY="lg" gap="sm">
          <Text size="title">🗂️</Text>
          <Text weight="semibold">還沒有檔案</Text>
          <Text dimColor>Claude 在這個對話產生檔案、部署網站後，會自動列在這裡。</Text>
        </Box>
      )
    }

    const times = await read($, seenAt)
    const copied = await read($, copiedPath)
    const words = (await read($, query)).trim().toLowerCase()
    const hidden = await read($, hiddenKinds)
    const limit = await read($, showCount)
    const kindOfPath = new Map(files.map(path => [path, kindOf(path.slice(path.lastIndexOf('/') + 1))]))
    const counts = new Map<string, number>()
    for (const kind of kindOfPath.values()) counts.set(kind, (counts.get(kind) ?? 0) + 1)
    const present = KINDS.filter(kind => (counts.get(kind.id) ?? 0) > 0)
    const hiddenCount = present
      .filter(kind => hidden.includes(kind.id))
      .reduce((sum, kind) => sum + (counts.get(kind.id) ?? 0), 0)
    const matched = files
      .filter(path => !hidden.includes(kindOfPath.get(path) ?? 'other'))
      .filter(path => words === '' || path.toLowerCase().includes(words))
    const shown = matched.slice(0, limit)
    const now = await $.clock.now()

    const tab = await read($, view)
    // 上線網站也算超連結；已經列在上面的不再重複
    const others = found.filter(link => !online.some(site => site.url === link.url || site.url === `${link.url}/`))
    const tabs = (
      <Box columnGap="sm" flexWrap="wrap">
        <Button key="view:files" variant={tab === 'files' ? 'primary' : 'secondary'} label={`📁 檔案 ${files.length}`} onPress={() => switchView($, 'files')} />
        <Button key="view:links" variant={tab === 'links' ? 'primary' : 'secondary'} label={`🔗 超連結 ${online.length + others.length}`} onPress={() => switchView($, 'links')} />
      </Box>
    )

    if (tab === 'links') {
      const match = (one: { title: string; url: string }) => words === '' || `${one.title} ${one.url}`.toLowerCase().includes(words)
      const onlineHits = online.filter(match)
      const hits = others.filter(match)
      const now = await $.clock.now()
      return (
        <Box flexDirection="column" gap="md">
          {tabs}
          <Text dimColor size="footnote">你和 Claude 訊息裡出現過的網址，最新的在最上面</Text>
          {Input !== undefined && online.length + others.length >= SEARCH_FROM && (
            <Input
              key="search"
              placeholder="🔍 搜尋名稱或網址…"
              value={words}
              onInput={(value: string) => update($, query, () => value)}
              onSubmit={(value: string) => update($, query, () => value)}
            />
          )}
          {hits.length === 0 && onlineHits.length === 0 && (
            <Text dimColor>{words === '' ? '這個對話還沒有出現超連結。' : `找不到符合「${words}」的超連結。`}</Text>
          )}
        {onlineHits.length > 0 && (
          <Box flexDirection="column" gap="sm">
            <Box justifyContent="space-between" alignItems="center">
              <Text weight="semibold">🌐 已上線網站 {online.length} 個</Text>
              <Text dimColor size="footnote">知道網址的人都能打開</Text>
            </Box>
            {onlineHits.map(site => (
              <Box
                key={`site:${site.url}`}
                flexDirection="column"
                gap="xs"
                paddingX="md"
                paddingY="sm"
                borderStyle="round"
                borderColor="subtle"
                hover={{ borderColor: 'claude' }}
              >
                <Text dimColor size="footnote" tabular>最後部署 {timeLabel(site.at, now)}</Text>
                <Text weight="semibold" wrap="wrap">{site.title || site.url.replace(/^https:\/\/|\/$/g, '')}</Text>
                <Text dimColor size="footnote" wrap="truncate-end">{site.url}</Text>
                <Box columnGap="sm" flexWrap="wrap" marginTop="xs">
                  <Button key={`visit:${site.url}`} variant="primary" label="打開網站" onPress={() => openWith($, ['open', site.url])} />
                  <Button
                    key={`url:${site.url}`}
                    label={copied === site.url ? '✓ 已複製' : '複製網址'}
                    onPress={press => copyUrl($, site.url, press.surface)}
                  />
                  <Button key={`forget:${site.url}`} label="移出清單" onPress={() => forgetSite($, site.url)} />
                </Box>
              </Box>
            ))}
          </Box>
        )}

          {onlineHits.length > 0 && hits.length > 0 && <Text weight="semibold">💬 對話裡出現過 {hits.length} 個</Text>}
          {hits.slice(0, limit).map(link => (
            <Box
              key={`link:${link.url}`}
              flexDirection="column"
              gap="xs"
              paddingX="md"
              paddingY="sm"
              borderStyle="round"
              borderColor="subtle"
              hover={{ borderColor: 'claude' }}
            >
              <Text weight="semibold" wrap="wrap">{link.title || link.url.replace(/^https?:\/\/|\/$/g, '').slice(0, 60)}</Text>
              <Text dimColor size="footnote" wrap="truncate-end">{link.url}</Text>
              <Box columnGap="sm" flexWrap="wrap" marginTop="xs">
                <Button key={`go:${link.url}`} variant="primary" label="打開" onPress={() => openWith($, ['open', link.url])} />
                <Button
                  key={`copy:${link.url}`}
                  label={copied === link.url ? '✓ 已複製' : '複製網址'}
                  onPress={press => copyUrl($, link.url, press.surface)}
                />
              </Box>
            </Box>
          ))}
          {hits.length > limit && (
            <Button key="more" label={`再顯示（還有 ${hits.length - limit} 個）`} onPress={() => update($, showCount, count => count + SHOW_STEP)} />
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap="md">
        {tabs}
        <Box justifyContent="space-between" alignItems="center">
          <Text weight="semibold">共 {files.length} 個檔案</Text>
          <Text dimColor size="footnote">最新的在最上面</Text>
        </Box>

        {/* 檔案類型篩選：亮的是有顯示的，按一下收起或打開 */}
        {present.length > 1 && (
          <Box flexDirection="column" gap="xs">
            <Box columnGap="sm" rowGap="xs" flexWrap="wrap">
              {present.map(kind => (
                <Button
                  key={`kind:${kind.id}`}
                  variant={hidden.includes(kind.id) ? 'secondary' : 'primary'}
                  label={`${kind.label} ${counts.get(kind.id) ?? 0}`}
                  onPress={() => toggleKind($, kind.id)}
                />
              ))}
            </Box>
            {hiddenCount > 0 && (
              <Text dimColor size="footnote">已收起 {hiddenCount} 個（灰色按鈕的類型），按一下就會顯示</Text>
            )}
          </Box>
        )}

        {Input !== undefined && files.length >= SEARCH_FROM && (
          <Input
            key="search"
            placeholder="🔍 搜尋檔名或資料夾…"
            value={words}
            onInput={(value: string) => update($, query, () => value)}
            onSubmit={(value: string) => update($, query, () => value)}
          />
        )}

        {shown.length === 0 && (
          <Text dimColor>{words === '' ? '目前顯示的類型裡沒有檔案。' : `找不到符合「${words}」的檔案。`}</Text>
        )}

        {shown.map((path, i) => {
          const slash = path.lastIndexOf('/')
          const name = path.slice(slash + 1)
          const isNewest = path === files[0]
          const isCopied = copied === path
          return (
            <Box
              key={`card:${path}`}
              flexDirection="column"
              gap="xs"
              paddingX="md"
              paddingY="sm"
              borderStyle="round"
              borderColor={isNewest ? 'claude' : 'subtle'}
              hover={{ borderColor: 'claude' }}
            >
              {/* 標籤和時間獨立一行，不跟檔名搶寬度 */}
              <Box columnGap="xs" alignItems="center">
                {isNewest && i === 0 && <Text color="claude" size="footnote" weight="semibold">● 最新</Text>}
                <Text dimColor size="footnote" tabular>{timeLabel(times[path], now)}</Text>
              </Box>
              {/* 長檔名直接換行，整個名字都看得到 */}
              <Text weight="semibold" wrap="wrap">
                {iconFor(name)} {name}
              </Text>
              <Text dimColor size="footnote" wrap="truncate-end">
                📁 {shortFolder(path.slice(0, slash) || '/')}
              </Text>
              <Box columnGap="sm" flexWrap="wrap" marginTop="xs">
                <Button
                  key={path}
                  variant="primary"
                  label={isCopied ? '✓ 已複製' : '複製路徑'}
                  onPress={press => copyFromPane($, path, press.surface)}
                />
                <Button
                  key={`open:${path}`}
                  label="開啟"
                  onPress={() => openWith($, ['open', path])}
                />
                <Button
                  key={`reveal:${path}`}
                  label="在 Finder 顯示"
                  onPress={() => openWith($, ['open', '-R', path])}
                />
              </Box>
            </Box>
          )
        })}

        {matched.length > shown.length && (
          <Button
            key="more"
            label={`再顯示 ${Math.min(SHOW_STEP, matched.length - shown.length)} 個（還有 ${matched.length - shown.length} 個）`}
            onPress={() => update($, showCount, count => count + SHOW_STEP)}
          />
        )}
      </Box>
    )
  })
}
