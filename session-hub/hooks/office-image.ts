import type { EngineInterface } from 'claude-code'
import type { SceneChar } from './office'

export type OfficeDrawing = { png: string; avatars: Record<string, string>; pages: number; page: number; visible: number; total: number; officeSize?: number[]; avatarSize?: number; imageBytes?: number; visibleIds?: string[]; poses?: Record<string,string> }
type Identity = { avatars: Record<string, number>; seats: string[] }
// 換電腦也能跑：mod 位置向引擎要，python3 依序試、挑第一個裝了 Pillow 的。
const PYTHONS = ['python3','/opt/homebrew/bin/python3','/usr/local/bin/python3','/Library/Frameworks/Python.framework/Versions/Current/bin/python3','/usr/bin/python3']
let python: { bin: string; root: string } | null = null

async function findPython($: EngineInterface): Promise<{ bin: string; root: string }> {
  if (python !== null) return python
  const env = await $.process.hookEnv()
  const root = env.CLAUDE_PLUGIN_ROOT
  if (!root) throw new Error('找不到 session-hub 的資料夾位置')
  for (const bin of PYTHONS) {
    const ok = await $.process.run([bin,'-c','import PIL'], {timeoutMs:5000}).then(r=>r.exitCode === 0, ()=>false)
    if (ok) return python = {bin,root}
  }
  throw new Error('這台電腦的 python3 都沒有裝 Pillow（畫辦公室要用），請 Claude 幫你安裝：python3 -m pip install --user pillow')
}
let lastKey = ''
let lastDrawing: OfficeDrawing | null = null

export function assignIdentity(chars: SceneChar[], previous: Identity): Identity {
  // 暫時收起／不在本窗口列表裡的身份也保留，回來時不換造型。
  const avatars: Record<string, number> = {}
  for (const [id,n] of Object.entries(previous.avatars)) if (Number.isInteger(n) && n >= 0 && n < 20) avatars[id] = n
  const used = new Set(Object.values(avatars))
  for (const c of [...chars].sort((a,b)=>a.id.localeCompare(b.id))) {
    if (avatars[c.id] !== undefined) continue
    let hash = 2166136261
    for (const ch of c.id) hash = Math.imul(hash ^ ch.charCodeAt(0),16777619)
    const n = Array.from({length:20},(_,i)=>i).find(i=>!used.has(i)) ?? ((hash >>> 0)%20)
    avatars[c.id] = n; used.add(n)
  }
  const selected = chars.filter(c=>c.pose !== 'rest').slice(0,6)
  const ids = new Set(selected.map(c=>c.id))
  const seats = Array.from({length:6},(_,i)=>{const id=previous.seats[i] ?? '';return ids.has(id) ? id : ''})
  for (const c of selected) if (!seats.includes(c.id)) seats[seats.indexOf('')] = c.id
  return {avatars,seats}
}

export async function renderOffice($: EngineInterface, chars: SceneChar[], page: number, theme = 'nordic'): Promise<OfficeDrawing> {
  const saved = await $.store.get('office-identities-v1').catch(()=>undefined)
  const raw = saved !== null && typeof saved === 'object' ? saved as Partial<Identity> : {}
  const old: Identity = { avatars: raw.avatars && typeof raw.avatars === 'object' ? raw.avatars : {}, seats: Array.isArray(raw.seats) ? raw.seats : [] }
  const identity = assignIdentity(chars,old)
  if (JSON.stringify(identity) !== JSON.stringify(old)) await $.store.set('office-identities-v1',identity)
  const ordered = [...chars.filter(c=>c.pose !== 'rest'), ...chars.filter(c=>c.pose === 'rest').sort((a,b)=>(identity.avatars[a.id] ?? 0)-(identity.avatars[b.id] ?? 0))]
  const input = { chars: ordered.map(c=>({...c,avatar:identity.avatars[c.id]})), seats:identity.seats, page, theme }
  const key = JSON.stringify(input)
  if (lastKey === key && lastDrawing !== null) return lastDrawing
  const py = await findPython($)
  const run = await $.process.run([py.bin,py.root+'/tools/render_office.py'], {stdin:key,timeoutMs:10000})
  if (run.exitCode !== 0 || run.isStdoutTruncated) throw new Error(run.stderr?.slice(-300) || '繪圖器沒有完成')
  const result = JSON.parse(run.stdout) as OfficeDrawing
  if (!result.png || !result.avatars || !Number.isInteger(result.pages) || result.pages < 1) throw new Error('辦公室圖片資料不完整')
  await $.store.set('lastOfficeFrame', {at:await $.clock.now(),theme,page:result.page,pages:result.pages,visible:result.visible,total:result.total,visibleIds:result.visibleIds ?? [],poses:result.poses ?? {},officeSize:result.officeSize ?? [],avatarSize:result.avatarSize ?? 0,imageBytes:result.imageBytes ?? 0}).catch(()=>undefined)
  lastKey = key; lastDrawing = result
  return result
}
