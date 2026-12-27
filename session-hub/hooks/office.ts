// 像素辦公室：把每個窗口畫成一個小人（素材 LimeZu Modern Interiors，本機自用、需標註作者）
// 畫風參考 X 上最受歡迎的 Pixel Agents／Star Office UI：俯視 RPG 小格子、分區、狀態用動作＋位置＋頭上泡泡
// 只產生 SVG 字串；桌面版用 <Svg isInteractive> 畫出來（可跑動畫、滑過看說明，不能點）
import { CELL, FURN, HAIRS, LAYERS } from './pixel-assets'

// 小人狀態：打字／等你回覆／待你驗收／剛做完／去休息／趴著睡
export type Pose = 'work' | 'wait' | 'review' | 'fresh' | 'rest' | 'sleep'
// 窗口在做哪一類事（決定穿什麼）
export type Kind = 'video' | 'code' | 'deck' | 'copy' | 'people' | 'event' | 'research' | 'other'

export type Look = { body: string; hair: string; outfit: string; acc: string | null }

export type SceneChar = {
  id: string
  name: string
  pose: Pose
  look: Look
  // 多久前動過，例如「3分」「2時」「5天」
  ago: string
  // 需求完成幾項；沒有整理就是 null
  progress: { done: number; total: number } | null
  // 等你／待驗收時頭上冒的短句（下一步）
  say: string
  // 滑過小人時顯示的完整說明
  tip: string
}

export const KINDS: Record<Kind, { label: string; outfit: number | null; acc: string | null }> = {
  video: { label: '🎬 影片', outfit: 28, acc: 'beret' },
  code: { label: '💻 程式網站', outfit: 13, acc: null },
  deck: { label: '📊 簡報提案', outfit: 9, acc: null },
  copy: { label: '✍️ 文案社群', outfit: 21, acc: null },
  people: { label: '🤝 人脈LINE', outfit: 47, acc: null },
  event: { label: '🎪 活動議會', outfit: 22, acc: 'bopper' },
  research: { label: '🔍 研究查找', outfit: 16, acc: 'glasses' },
  other: { label: '🧩 其他', outfit: null, acc: null },
}
const CASUAL = [1, 15, 24, 25, 2]

export const POSE_INFO: Record<Pose, { label: string; color: string }> = {
  work: { label: '打字中', color: '#2f9e57' },
  wait: { label: '等你回覆', color: '#e5484d' },
  review: { label: '待你驗收', color: '#3e7bd6' },
  fresh: { label: '剛做完', color: '#d99a00' },
  rest: { label: '休息中', color: '#8a6d3b' },
  sleep: { label: '睡著了', color: '#7a7f99' },
}

export function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && value in KINDS
}

// 沒有 AI 整理時，先從窗口名稱和資料夾猜
export function guessKind(text: string): Kind {
  const t = text.toLowerCase()
  const rules: [Kind, RegExp][] = [
    ['video', /影片|剪輯|配音|hyperframes|youtube|短影音|v00\d/],
    ['deck', /簡報|提案|deck|pitch|投影片/],
    ['event', /議會|活動|派對|公關票|嘉賓|報名|票務/],
    ['people', /人脈|line|名單|好友|回覆|dd|會前/],
    ['copy', /文案|脆|threads|ig|貼文|社群|發文|部落格/],
    ['research', /研究|查|調查|議題|資料|分析/],
    ['code', /程式|網站|app|mod|部署|bug|api|前端|後端|儀表板|工具/],
  ]
  for (const [kind, re] of rules) if (re.test(t)) return kind
  return 'other'
}

function hash(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

// 同一個窗口永遠長一樣；同一類穿同一套，髮型和膚色依窗口編號抽
export function lookOf(id: string, kind: Kind): Look {
  const h = hash(id)
  const k = KINDS[kind]
  const outfit = k.outfit ?? CASUAL[h % CASUAL.length]
  return {
    body: `body${(Math.floor(h / 7) % 4) + 1}`,
    hair: `hair${HAIRS[Math.floor(h / 31) % HAIRS.length]}`,
    outfit: `outfit${outfit}`,
    acc: k.acc,
  }
}

function esc(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function clip(text: string, max: number) {
  const chars = [...text.replace(/\s+/g, ' ').trim()]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}

// 粗估文字寬度（中文一個字約等於字級，英數約一半）
function textW(text: string, size: number) {
  return [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? size : size * 0.6), 0)
}

const FONT = `font-family="-apple-system,'PingFang TC','Noto Sans TC',sans-serif"`
const INK = '#3b3346'

// 桌面版的 Svg 不准夾帶圖片，所以小人和家具都畫成純向量（每排同色像素＝一條 1px 線）
// 小人先把身體、眼睛、衣服、頭髮、配件疊成一張，再只畫看得到的像素，省字數
const figures = new Map<string, string>()
function figure(layers: string[]) {
  const key = layers.join('+')
  const hit = figures.get(key)
  if (hit !== undefined) return hit
  const W = CELL.w
  const grid: (string | null)[] = new Array(W * CELL.h).fill(null)
  for (const name of layers) {
    const runs = LAYERS[name]?.front
    if (runs === undefined) continue
    for (let i = 0; i < runs.r.length; i += 4) {
      const [y, x, n, ci] = [runs.r[i], runs.r[i + 1], runs.r[i + 2], runs.r[i + 3]]
      for (let k = 0; k < n; k++) grid[y * W + x + k] = runs.p[ci]
    }
  }
  const paths = new Map<string, { d: string[]; x: number; y: number }>()
  for (let y = 0; y < CELL.h; y++) {
    let x = 0
    while (x < W) {
      const color = grid[y * W + x]
      if (color === null) {
        x++
        continue
      }
      const start = x
      while (x < W && grid[y * W + x] === color) x++
      const path = paths.get(color)
      if (path === undefined) {
        paths.set(color, { d: [`M${start} ${y}.5h${x - start}`], x, y })
      } else {
        path.d.push(`m${start - path.x} ${y - path.y}h${x - start}`)
        path.x = x
        path.y = y
      }
    }
  }
  const out = [...paths].map(([color, path]) => `<path stroke="${color}" d="${path.d.join('')}"/>`).join('')
  figures.set(key, out)
  return out
}

// 一張 SVG 裡同一個小人／家具只畫一次，存成花紋（pattern），擺放時畫一個用它填色的方塊
// （桌面版會濾掉引用元件的寫法，只有 fill="url(#…)" 這種花紋填色能用）
class Defs {
  private used = new Map<string, string>()
  private place(key: string, body: string, w: number, h: number, x: number, y: number, showH = h) {
    if (!this.used.has(key)) {
      this.used.set(
        key,
        `<pattern id="${key}" width="${w}" height="${h}" patternUnits="userSpaceOnUse"><g fill="none" stroke-width="1">${body}</g></pattern>`,
      )
    }
    return `<rect transform="translate(${x} ${y})" width="${w}" height="${showH}" fill="url(#${key})"/>`
  }
  // showH：只畫上面幾 px（坐在沙發上，腿被坐墊擋住）
  person(look: Look, extra: string | null, x: number, y: number, showH = CELL.h) {
    const layers = [look.body, 'eyes', look.outfit, look.hair, look.acc, extra].filter((one): one is string => one !== null)
    return this.place(`p${hash(layers.join('+')).toString(36)}`, figure(layers), CELL.w, CELL.h, x, y, showH)
  }
  furn(name: string, x: number, y: number) {
    const f = FURN[name]
    if (f === undefined) return '' // 公開版沒附像素素材時，家具就不畫
    return this.place(`f-${name}`, f.svg, f.w, f.h, x, y)
  }
  render() {
    return [...this.used.values()].join('')
  }
}

function person(defs: Defs, look: Look, x: number, y: number, extra: string | null = null, showH = CELL.h) {
  return defs.person(look, extra, x, y, showH)
}

// 打字中：身體上下輕輕晃
function typing(inner: string) {
  return `<g>${inner}<animateTransform attributeName="transform" type="translate" values="0 0;0 -1;0 0;0 0" dur="0.6s" repeatCount="indefinite"/></g>`
}

// 頭上的對話泡泡：彩色小方塊（圖示）＋白底短句
function bubble(cx: number, bottom: number, pose: Pose, say: string) {
  const color = POSE_INFO[pose].color
  const bob = `<animateTransform attributeName="transform" type="translate" values="0 0;0 -2;0 0" dur="1s" repeatCount="indefinite"/>`
  if (pose === 'work') {
    // 打字中：三個點輪流亮
    const dots = [0, 1, 2]
      .map(
        i =>
          `<rect x="${cx - 9 + i * 7}" y="${bottom - 11}" width="4" height="4" fill="${INK}"><animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" begin="${i * 0.2}s" repeatCount="indefinite"/></rect>`,
      )
      .join('')
    return `<rect x="${cx - 14}" y="${bottom - 17}" width="28" height="16" rx="5" fill="#fff" stroke="${INK}" stroke-width="1.5"/>${dots}`
  }
  if (pose === 'sleep') {
    return (
      `<g font-family="monospace" font-weight="700" fill="#6b7bd6">` +
      `<text x="${cx + 4}" y="${bottom - 2}" font-size="12"><animate attributeName="opacity" values="0;1;1;0" dur="2.4s" repeatCount="indefinite"/>z</text>` +
      `<text x="${cx + 13}" y="${bottom - 12}" font-size="16"><animate attributeName="opacity" values="0;0;1;0" dur="2.4s" repeatCount="indefinite"/>Z</text></g>`
    )
  }
  if (pose === 'rest') return ''
  const icon = pose === 'wait' ? '!' : pose === 'review' ? '✓' : '★'
  const text = say !== '' ? clip(say, 8) : POSE_INFO[pose].label
  const w = Math.round(textW(text, 10) + 26)
  const x = cx - w / 2
  const y = bottom - 20
  return (
    `<g>${pose === 'fresh' ? '' : bob}` +
    `<path d="M${cx - 4} ${bottom - 2} l4 5 l4 -5 z" fill="#fff" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="18" rx="5" fill="#fff" stroke="${INK}" stroke-width="1.5"/>` +
    `<rect x="${x + 3}" y="${y + 3}" width="12" height="12" rx="3" fill="${color}"/>` +
    `<text x="${x + 9}" y="${y + 13}" font-size="10" font-weight="800" text-anchor="middle" fill="#fff" ${FONT}>${icon}</text>` +
    `<text x="${x + 19}" y="${y + 13}" font-size="10" font-weight="600" fill="${INK}" ${FONT}>${esc(text)}</text></g>`
  )
}

// 名牌：狀態色點＋名字＋多久前；下面一條需求進度
function plate(c: SceneChar, cx: number, y: number) {
  const name = clip(c.name, 7)
  const nameW = textW(name, 10.5)
  const agoW = textW(c.ago, 8.5)
  const w = Math.round(nameW + agoW + 22)
  // 靠邊的名牌往內收，不要超出畫面
  const x = Math.max(2, Math.min(SCENE.w - w - 2, cx - w / 2))
  const color = POSE_INFO[c.pose].color
  let out =
    `<rect x="${x}" y="${y}" width="${w}" height="15" rx="4" fill="#2b2838" opacity="0.88"/>` +
    `<circle cx="${x + 7}" cy="${y + 7.5}" r="3" fill="${color}"/>` +
    `<text x="${x + 13}" y="${y + 11}" font-size="10.5" font-weight="600" fill="#fff" ${FONT}>${esc(name)}</text>` +
    `<text x="${x + w - 4}" y="${y + 11}" font-size="8.5" text-anchor="end" fill="#c9c3d9" ${FONT}>${esc(c.ago)}</text>`
  if (c.progress !== null && c.progress.total > 0) {
    const bw = 44
    const bx = x + w / 2
    const fill = Math.round((bw * c.progress.done) / c.progress.total)
    out +=
      `<rect x="${bx - bw / 2 - 1}" y="${y + 17}" width="${bw + 2}" height="6" rx="2" fill="#2b2838" opacity="0.8"/>` +
      `<rect x="${bx - bw / 2}" y="${y + 18}" width="${fill}" height="4" rx="1" fill="#5fd38d"/>` +
      `<text x="${bx + bw / 2 + 4}" y="${y + 23}" font-size="8" fill="${INK}" ${FONT}>${c.progress.done}/${c.progress.total}</text>`
  }
  return out
}

// 場景：左邊工作區（木地板、3×3 書桌），右邊茶水休息區（米色磁磚、流理台、沙發）
export const SCENE = { w: 540, h: 492 }
const WALL = 76
const SPLIT = 348
const COLS = [60, 174, 288]
const ROWS = [156, 284, 412]
const DESK_SEATS = ROWS.flatMap(y => COLS.map(x => ({ x, y })))
export const MAX_SEATS = DESK_SEATS.length
const SOFA = { x: 370, y: 330 }
const SOFA_SEATS = [0, 1, 2].map(i => ({ x: SOFA.x + 24 + i * 48, y: SOFA.y }))
// 站在流理台前拿咖啡（腳大約在 y=124）
const CAFE_SEATS = [0, 1, 2].map(i => ({ x: 418 + i * 44, y: 106 }))

function room(defs: Defs, counts: string, lean: boolean) {
  const W = SCENE.w
  const H = SCENE.h
  const p: string[] = []
  p.push(`<defs>`)
  // 木地板
  p.push(`<pattern id="wood" width="48" height="16" patternUnits="userSpaceOnUse">`)
  p.push(`<rect width="48" height="16" fill="#c98f5a"/><rect width="48" height="1" fill="#b07a49"/>`)
  p.push(`<rect y="8" width="48" height="1" fill="#b98250" opacity="0.6"/><rect x="30" y="1" width="1" height="15" fill="#b07a49"/>`)
  p.push(`<rect x="6" y="3" width="12" height="1" fill="#d9a36d"/><rect x="34" y="11" width="9" height="1" fill="#d9a36d"/></pattern>`)
  // 米色磁磚
  p.push(`<pattern id="tile" width="32" height="32" patternUnits="userSpaceOnUse">`)
  p.push(`<rect width="32" height="32" fill="#f1e8d6"/><rect width="16" height="16" fill="#e6dac2"/><rect x="16" y="16" width="16" height="16" fill="#e6dac2"/></pattern>`)
  p.push(`</defs>`)
  // 地板
  p.push(`<rect y="${WALL}" width="${SPLIT}" height="${H - WALL}" fill="url(#wood)"/>`)
  p.push(`<rect x="${SPLIT}" y="${WALL}" width="${W - SPLIT}" height="${H - WALL}" fill="url(#tile)"/>`)
  // 牆：上緣深色、牆面暖色、踢腳板
  p.push(`<rect width="${W}" height="${WALL}" fill="#f6e3c0"/><rect x="${SPLIT}" width="${W - SPLIT}" height="${WALL}" fill="#dceee6"/>`)
  p.push(`<rect width="${W}" height="12" fill="#2f2b3d"/><rect y="${WALL - 6}" width="${W}" height="6" fill="#9c6b45"/>`)
  // 隔間牆（中間留門）
  p.push(`<rect x="${SPLIT - 4}" y="${WALL}" width="8" height="70" fill="#2f2b3d"/><rect x="${SPLIT - 4}" y="${WALL + 120}" width="8" height="${H - WALL - 120}" fill="#2f2b3d"/>`)
  // 工作區牆：窗戶、時鐘、白板（寫今天的狀況）
  for (const x of [22, 236]) {
    p.push(
      `<rect x="${x}" y="20" width="58" height="40" fill="#fff" stroke="#7a5638" stroke-width="3"/>` +
        `<rect x="${x + 3}" y="23" width="52" height="34" fill="#bfe7ff"/><rect x="${x + 27}" y="22" width="3" height="36" fill="#7a5638"/>` +
        `<path d="M${x + 8} 50 l10 -10 l5 0 l-10 10 z" fill="#fff" opacity="0.7"/>`,
    )
  }
  p.push(
    `<rect x="104" y="16" width="112" height="48" rx="2" fill="#fdfdfb" stroke="#7a5638" stroke-width="3"/>` +
      `<text x="160" y="34" font-size="10" text-anchor="middle" font-weight="700" fill="${INK}" ${FONT}>今日戰況</text>` +
      `<text x="160" y="52" font-size="10" text-anchor="middle" fill="${INK}" ${FONT}>${esc(counts)}</text>`,
  )
  p.push(`<circle cx="318" cy="38" r="12" fill="#fff" stroke="${INK}" stroke-width="2"/><path d="M318 38 v-7 M318 38 h5" stroke="${INK}" stroke-width="2"/>`)
  // 茶水區：流理台、咖啡機、盆栽
  p.push(`${defs.furn('counter2', SPLIT + 8, WALL - 44)}`)
  p.push(`${defs.furn('coffee', SPLIT + 20, WALL - 62)}`)
  p.push(`${defs.furn('plant', W - 42, WALL - 30)}`)
  // 休息區地毯＋角落植物
  p.push(`<rect x="${SOFA.x - 6}" y="${SOFA.y + 54}" width="156" height="58" rx="4" fill="#5f8fb0"/><rect x="${SOFA.x}" y="${SOFA.y + 60}" width="144" height="46" rx="3" fill="none" stroke="#e8d7a8" stroke-width="2"/>`)
  if (!lean) {
    p.push(`${defs.furn('palm', W - 66, SOFA.y - 50)}`)
    p.push(`${defs.furn('tree', SPLIT + 8, H - 104)}`)
  }
  // 茶水區中間：小咖啡桌＋檯燈
  p.push(`<rect x="${SPLIT + 26}" y="214" width="150" height="62" rx="6" fill="#e8c9a0" opacity="0.55"/>`)
  p.push(`${defs.furn('ctable', SPLIT + 78, 222)}`)
  if (!lean) p.push(`${defs.furn('lamp', W - 40, 186)}`)
  p.push(`${defs.furn('plant', 6, H - 34)}`)
  return p.join('')
}

// 桌面版單張上限 131072 字元：超過就拿掉裝飾植物和檯燈再畫一次
export const SVG_LIMIT = 131072
const BOARD = { work: '打字', wait: '等回覆', review: '待驗收' }
export function officeSvg(chars: SceneChar[], opts: { credit?: boolean } = {}) {
  const full = drawOffice(chars, opts, false)
  return full.length < SVG_LIMIT - 2000 ? full : drawOffice(chars, opts, true)
}

function drawOffice(chars: SceneChar[], opts: { credit?: boolean }, lean: boolean) {
  const defs = new Defs()
  const counts = (['work', 'wait', 'review'] as const)
    .map(pose => `${BOARD[pose]} ${chars.filter(c => c.pose === pose).length}`)
    .join('・')
  // 沙發是從背面看：坐的人畫在沙發後面，只露出上半身
  const sofaPeople: string[] = []
  const cafePeople: string[] = []
  const desks: string[] = []
  const overlay: string[] = []
  const seated = chars.slice(0, MAX_SEATS)
  let sofaUsed = 0
  let cafeUsed = 0
  seated.forEach((c, i) => {
    const tip = `<title>${esc(c.tip)}</title>`
    // 休息的人去沙發、茶水間；坐滿了就留在位子上
    const spot =
      c.pose === 'rest' && sofaUsed < SOFA_SEATS.length
        ? { at: 'sofa' as const, ...SOFA_SEATS[sofaUsed++] }
        : c.pose === 'rest' && cafeUsed < CAFE_SEATS.length
          ? { at: 'cafe' as const, ...CAFE_SEATS[cafeUsed++] }
          : { at: 'desk' as const, ...DESK_SEATS[i] }
    const desk = DESK_SEATS[i]
    // 每個人的書桌：人在桌後面向你，桌上一台筆電、一本寫字板
    const deskParts: string[] = []
    if (spot.at === 'desk') {
      const x = desk.x - 24
      const y = desk.y - 76 + (c.pose === 'sleep' ? 5 : 0)
      if (c.pose === 'work') {
        deskParts.push(`<g>${tip}${typing(person(defs, c.look, x, y))}</g>`)
      } else {
        deskParts.push(`<g>${tip}${person(defs, c.look, x, y, c.pose === 'fresh' ? 'mug' : null)}</g>`)
      }
    }
    deskParts.push(`${defs.furn('desk', desk.x - 44, desk.y)}`)
    deskParts.push(`${defs.furn('laptop', desk.x - 34, desk.y - 10)}`)
    if (spot.at === 'desk' && c.pose === 'work') {
      deskParts.push(
        `<rect x="${desk.x - 30}" y="${desk.y - 13}" width="22" height="3" fill="#9ff3ff" opacity="0.35"><animate attributeName="opacity" values="0.15;0.5;0.15" dur="1.4s" repeatCount="indefinite"/></rect>`,
      )
    }
    deskParts.push(`${defs.furn('clip', desk.x + 2, desk.y - 6)}`)
    desks.push(deskParts.join(''))
    if (spot.at === 'desk') {
      overlay.push(bubble(desk.x, desk.y - 56 + (c.pose === 'sleep' ? 6 : 0), c.pose, c.say))
      overlay.push(plate(c, desk.x, desk.y + 20))
      return
    }
    // 空桌子上留一張「去喝咖啡」小紙條
    overlay.push(`<text x="${desk.x}" y="${desk.y + 31}" font-size="9" text-anchor="middle" fill="#fff8e6" ${FONT}>☕ 去休息</text>`)
    if (spot.at === 'sofa') {
      sofaPeople.push(`<g>${tip}${person(defs, c.look, spot.x - 24, SOFA.y - 66, 'mug')}</g>`)
      overlay.push(plate(c, spot.x, SOFA.y + 80 + (sofaUsed - 1) * 24))
    } else {
      cafePeople.push(`<g>${tip}${person(defs, c.look, spot.x - 24, spot.y - 70, 'mug')}</g>`)
      overlay.push(plate(c, spot.x, spot.y + 22 + (cafeUsed - 1) * 24))
    }
  })
  const more = chars.length - seated.length
  const body = [
    room(defs, counts, lean),
    sofaPeople.join(''),
    `${defs.furn('sofa', SOFA.x, SOFA.y)}`,
    cafePeople.join(''),
    desks.join(''),
    overlay.join(''),
    more > 0 ? `<text x="8" y="${SCENE.h - 6}" font-size="10" fill="#fff" ${FONT}>還有 ${more} 位在走廊，看下面的卡片</text>` : '',
    opts.credit === false || Object.keys(LAYERS).length === 0
      ? ''
      : `<text x="${SCENE.w - 4}" y="${SCENE.h - 4}" font-size="8" text-anchor="end" fill="#00000066" font-family="sans-serif">Art: LimeZu</text>`,
  ].join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SCENE.w} ${SCENE.h}" width="${SCENE.w * 4}" height="${SCENE.h * 4}" shape-rendering="crispEdges"><defs>${defs.render()}</defs>${body}</svg>`
}

// 工位卡上的小頭像（正面上半身）
export function avatarSvg(look: Look, pose: Pose) {
  const defs = new Defs()
  const extra = pose === 'rest' || pose === 'fresh' ? 'mug' : null
  const body = person(defs, look, 0, 0, extra)
  const ring = POSE_INFO[pose].color
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 20 48 48" width="48" height="48" shape-rendering="crispEdges"><defs>${defs.render()}</defs><rect x="0" y="20" width="48" height="48" rx="8" fill="${ring}" opacity="0.18"/>${body}</svg>`
}
