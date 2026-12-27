import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'session-hub',
  component: 'Pane',
  requestId: 'session-hub',
  props: {
    title: '多窗口總控面板',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

function rows(isRunning: boolean) {
  return [
    {
      sessionId: 'local_a',
      title: '影片剪輯',
      cwd: '/Volumes/x/影片剪輯大師',
      isArchived: false,
      isRunning,
      lastActivityAt: '2026-11-17T10:00:00.000Z',
      group: null,
      link: 'claude://claude.ai/epitaxy/local_a',
    },
    {
      sessionId: 'local_b',
      title: '問卷設計',
      cwd: '/Volumes/x/資料',
      isArchived: false,
      isRunning: false,
      lastActivityAt: '2026-11-17T09:00:00.000Z',
      group: { id: 'g', name: '活動' },
      link: 'claude://claude.ai/epitaxy/local_b',
    },
  ]
}

function answer(value: unknown) {
  return { value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } }
}

test('列出其他窗口、送出指令、跳過去', async ($, on) => {
  let isRunning = true
  const sent: unknown[] = []
  const opened: string[][] = []
  on('command.register', () => ({ value: { command: 'hub' } }))
  on('clock.now', () => ({ value: Date.parse('2026-11-17T10:30:00.000Z') }))
  on('clock.every', () => ({ value: {} }))
  const store: Record<string, unknown> = {}
  on('store.set', (_, e) => {
    store[String(e.key)] = e.value
    return { value: undefined }
  })
  on('store.get', (_, e) => ({ value: store[String(e.key)] }))
  on('store.delete', (_, e) => {
    delete store[String(e.key)]
    return { value: undefined }
  })
  const asked: string[] = []
  on('model.complete', (_, e) => {
    asked.push(String(e.model))
    return {
      value: {
        isAnswered: true,
        text: JSON.stringify({
          goal: '做出 10 題問卷',
          items: [
            { text: '問卷 10 題', status: 'done' },
            { text: '加開放題', status: 'todo' },
          ],
          next: { who: 'you', text: '決定要不要加開放題' },
        }),
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('mcp.call', (_, e) => {
    if (e.tool === 'list_sessions') return answer(rows(isRunning))
    sent.push(e.args)
    return {
      value: {
        content: [{ type: 'text', text: 'Message delivered. (delivery: delivered; message_id: m1)' }],
        isError: false,
      },
    }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/plug/session-hub' } }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'open') opened.push([...e.argv])
    if (String(e.argv[1]).endsWith('/tools/render_office.py')) {
      const input = JSON.parse(e.init?.stdin ?? '{}')
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='
      return {value:{exitCode:0,stdout:JSON.stringify({png,avatars:{local_a:png,local_b:png},pages:2,page:input.page ?? 0,visible:2,total:2}),stderr:''}}
    }
    if (e.argv[0] === '/bin/sh' && String(e.argv[2]).includes('HOME')) {
      if (String(e.argv[2]).startsWith('printf')) return { value: { exitCode: 0, stdout: '/Users/t', stderr: '' } }
      const line = JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: '幫我把問卷做成 10 題' } })
      return { value: { exitCode: 0, stdout: `${line}\n`, stderr: '' } }
    }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  const base = '/Users/t/Library/Application Support/Claude/claude-code-sessions'
  on('fs.list', (_, e) => {
    const path = String(e.path)
    if (path === base) return { value: [{ name: 'acc', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }
    if (path === `${base}/acc`) return { value: [{ name: 'org', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }
    return { value: [{ name: 'local_b.json', kind: 'file', size: 1, mtimeMs: 0, isLink: false }] }
  })
  on('fs.read', () => ({
    value: JSON.stringify({
      cliSessionId: 'cli_b',
      lastAssistantUuid: 'u1',
      postTurnSummaryFor: 'u1',
      postTurnSummary: { status_category: 'blocked', status_detail: '問卷 10 題做好了', needs_action: '選要不要加開放題' },
      lastTurnReport: '問卷 10 題做好了，請選要不要加開放題。',
    }),
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'hub', args: '' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /其他窗口/ }))?.text).toBe('其他窗口 2 個・🟢 1 工作中・🟠 1 等你・✅ 0 已完成')
  expect((await ui.find({ type: 'Text', text: /^🟢 工作中$/ }))?.text).toBe('🟢 工作中')
  // 桌面版使用原生PNG，避免SVG內嵌圖片被宿主拒絕。
  const office = ((await ui.find({ type: 'Image' })) as {props?:{source?:{png?:string};alt?:string;columns?:number}} | undefined)?.props
  expect(office?.alt).toContain('北歐森林六工位辦公室：2 個窗口，1 個工作中，1 個等你')
  expect(office?.source?.png).toBeDefined()
  expect(office?.columns).toBe(60)
  expect(await ui.find({type:'Button',key:'office-next'})).toBeDefined()
  await ui.press({key:'office-next'})
  expect((await ui.find({type:'Text',text:/北歐森林 · 六工位 · 全景/}))?.text).toContain('第 2/2 批')

  // 它停下來了：重新整理後標成「剛停下」
  isRunning = false
  await ui.press({ key: 'refresh' })
  expect((await ui.find({ type: 'Text', text: /剛停下/ }))?.text).toBe('🔔 剛停下')

  // 另一個窗口：你上次說了什麼、它做好什麼、等你什麼
  expect((await ui.find({ type: 'Text', text: /^🟠/ }))?.text).toBe('🟠 等你回覆')
  expect((await ui.find({ type: 'Text', text: /你最後說/ }))?.text).toBe('🗣️ 你最後說：幫我把問卷做成 10 題')
  // AI 整理成：目標／需求清單／下一步（用最便宜的 haiku）
  expect(asked).toEqual(['haiku'])
  expect((await ui.find({ type: 'Text', text: /目標/ }))?.text).toBe('🎯 目標：做出 10 題問卷')
  expect((await ui.find({ type: 'Text', text: /^ +✅/ }))?.text).toBe('   ✅ 問卷 10 題')
  expect((await ui.find({ type: 'Text', text: /⬜/ }))?.text).toBe('   ⬜ 加開放題')
  expect((await ui.find({ type: 'Text', text: /下一步/ }))?.text).toBe('👉 下一步（等你）：決定要不要加開放題')
  await ui.press({ key: 'more:local_b' })
  expect((await ui.find({ type: 'Text', text: /請選要不要/ }))?.text).toBe('問卷 10 題做好了，請選要不要加開放題。')

  // 不離開目前窗口，打字叫它做事
  await ui.input({ key: 'draft:local_b', text: '幫我把問卷改成 5 題' })
  expect(sent).toEqual([{ session_id: 'local_b', message: '幫我把問卷改成 5 題' }])
  expect((await ui.find({ type: 'Text', text: /已送達/ }))?.text).toBe('已送達，它開始做了（幫我把問卷改成 5 題）')

  // 點一下跳過去
  await ui.press({ key: 'open:local_a' })
  expect(opened).toEqual([['open', 'claude://claude.ai/epitaxy/local_a']])

  // 收起：卡片不見，移到「已收起」區；放回來又出現
  await ui.press({ key: 'hide:local_b' })
  expect(await ui.find({ type: 'Text', text: /^問卷設計$/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /其他窗口/ }))?.text).toBe('其他窗口 1 個・🟢 0 工作中・🟠 0 等你・✅ 0 已完成・⚪ 1 閒置')
  await ui.press({ key: 'tucked' })
  expect((await ui.find({ type: 'Text', text: /・問卷設計/ }))?.text).toBe('🟠 等你回覆・問卷設計')
  await ui.press({ key: 'unhide:local_b' })
  expect((await ui.find({ type: 'Text', text: /^問卷設計$/ }))?.text).toBe('問卷設計')
  await ui.unmount()
})

test('讀不到窗口時說原因', async ($, on) => {
  on('command.register', () => ({ value: { command: 'hub' } }))
  on('clock.now', () => ({ value: Date.parse('2026-11-17T10:30:00.000Z') }))
  on('clock.every', () => ({ value: {} }))
  on('store.set', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: '沒有這個工具' }], isError: true } }))

  await $.command.run({ command: 'hub', args: '' })
  // 終端機畫不出圖，不放辦公室
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Svg' })).toBeUndefined()
  await term.unmount()
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // 失敗訊息帶發生時間（到秒），看得出是不是最新一次同步失敗
    expect((await ui.find({ type: 'Text', text: /讀不到/ }))?.text).toMatch(/^\d\d:\d\d:\d\d 同步失敗，讀不到其他窗口：沒有這個工具$/)
    await ui.unmount()
  }
})

// 跟面板一樣的時間格式（本機時區），測試不綁定時區
function hms(at: number) {
  const d = new Date(at)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

test('每 10 秒自動同步：窗口停下來，人數、狀態、同步時間跟著變；上一輪沒跑完不疊加', async ($, on) => {
  const start = Date.parse('2026-11-17T10:30:00.000Z')
  const clock = mock.clock(on, { now: start })
  mock.store(on)
  let isRunning = true
  let listCalls = 0
  let slowMs = 0
  on('command.register', () => ({ value: { command: 'hub' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('mcp.call', async (_, e) => {
    if (e.tool !== 'list_sessions') return answer('ok')
    listCalls++
    if (slowMs > 0) await clock.sleep(slowMs)
    return answer(rows(isRunning))
  })
  on('process.run', (_, e) => {
    if (String(e.argv[1]).endsWith('/tools/render_office.py')) {
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='
      return { value: { exitCode: 0, stdout: JSON.stringify({ png, avatars: { local_a: png, local_b: png }, pages: 1, page: 0, visible: 2, total: 2 }), stderr: '' } }
    }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('fs.list', () => ({ value: [] }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const sync = async () => (await ui.find({ type: 'Text', text: /狀態同步/ }))?.text ?? ''
  expect(await sync()).toContain(`🔄 狀態同步 ${hms(start)}（每 10 秒）・🟢 工作中 1・🟠 等你 0`)
  expect((await ui.find({ type: 'Text', text: /^🟢 工作中$/ }))?.text).toBe('🟢 工作中')

  // 真實窗口停下來，不按任何按鈕：10 秒後自動反映到人數、卡片狀態和同步時間
  isRunning = false
  await clock.advance(10_000)
  expect(await sync()).toContain(`🔄 狀態同步 ${hms(start + 10_000)}（每 10 秒）・🟢 工作中 0`)
  expect((await ui.find({ type: 'Text', text: /剛停下/ }))?.text).toBe('🔔 剛停下')
  expect((await ui.find({ type: 'Text', text: /其他窗口/ }))?.text).toBe('其他窗口 2 個・🟢 0 工作中・🟠 0 等你・✅ 0 已完成・⚪ 2 閒置')

  // 又開始工作：下一個 10 秒反映回來
  isRunning = true
  await clock.advance(10_000)
  expect(await sync()).toContain(`🔄 狀態同步 ${hms(start + 20_000)}（每 10 秒）・🟢 工作中 1`)

  // 桌面版回得很慢（22 秒）：這段期間的計時器輪次跳過，不會疊出好幾輪同時跑
  slowMs = 22_000
  const before = listCalls
  await clock.advance(25_000)
  expect(listCalls - before).toBe(1)
  // 慢的那輪回來後照常更新
  slowMs = 0
  await clock.advance(10_000)
  expect(await sync()).toContain('🟢 工作中 1')
  await ui.unmount()
})
