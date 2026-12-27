import type { EngineInterface } from 'claude-code'

import type { Site } from '../types'

// 從「真的有部署的指令」和「部署後的回覆」找出上線網址，只看查詢網站、讀程式碼時提到的網址不算
const HOST = '[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:pages\\.dev|workers\\.dev|vercel\\.app|netlify\\.app|github\\.io|vibes\\.com\\.tw)'
const URLS = new RegExp(`https://(${HOST})(/[^\\s"'\`<>()\\\\|，。；、）」*]*)?`, 'gi')

// 命令列部署
const CLI = /(?:^|[\s;&|(])(?:npx\s+(?:--yes\s+|-y\s+)?)?(?:wrangler(?:@\S+)?\s+(?:pages\s+)?deploy|vercel\s+(?:deploy|--prod)|netlify\s+deploy|gh-pages\s+-d)(?=\s|$|[;&|)])/
// 用瀏覽器在 Cloudflare 後台上傳：要真的有開瀏覽器，而且按了部署
const isDashboard = (command: string, output: string) =>
  /ego-browser\s+nodejs/.test(command) &&
  ((/儲存並部署|部署網站|Save and deploy/i.test(command) && /\.click\(/.test(command)) || /已組建並部署至|has been (?:built and )?deployed to/i.test(output))

export const isDeploy = (command: string, output: string) => CLI.test(command) || isDashboard(command, output)

// 同一個網站只留一筆：去掉 Cloudflare 每次部署的預覽編號（5d8eec1d.xxx.pages.dev）
function normalHost(host: string) {
  const lower = host.toLowerCase()
  const m = /^[0-9a-f]{8}\.([a-z0-9-]+\.pages\.dev)$/.exec(lower)
  return m?.[1] ?? lower
}

export function findSites(text: string): string[] {
  const found: string[] = []
  for (const m of text.matchAll(URLS)) {
    const host = normalHost(m[1] ?? '')
    // 共用網域底下用路徑分專案，保留第一層路徑；其他一律用首頁
    const first = /^\/([^/?#]+)/.exec(m[2] ?? '')?.[1]
    const isShared = /\.(?:github\.io|vibes\.com\.tw)$/.test(host)
    const url = `https://${host}/${isShared && first !== undefined ? `${first}/` : ''}`
    if (!found.includes(url)) found.push(url)
  }
  return found
}

export function asSites(value: unknown): Site[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (one): one is Site =>
      typeof one === 'object' && one !== null && typeof one.url === 'string' && typeof one.title === 'string' && typeof one.at === 'number',
  )
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }

// 用網頁自己的標題當名稱；抓不到就先空著，下次打開面板再試
export async function fetchTitle($: EngineInterface, url: string) {
  const ran = await $.process.run(['curl', '-sL', '--fail', '--max-time', '8', '--range', '0-65535', url])
  const raw = /<title[^>]*>([^<]*)<\/title>/i.exec(ran.stdout.slice(0, 70000))?.[1] ?? ''
  return raw.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (all, name: string) => ENTITIES[name] ?? all).trim().slice(0, 80)
}
