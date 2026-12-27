// 桌面版替每個窗口寫的摘要＋你最後對它說的話
export type Detail = {
  // completed 做完了／blocked 等你／review_ready 待你驗收；沒有摘要是 null
  category: string | null
  // 一句話：它做好了什麼
  done: string
  // 需要你做什麼（沒有就是空字串）
  needs: string
  // 它最後一則完整回報
  report: string
  // 摘要還沒跟上最新一輪
  isStale: boolean
  // 你最後對它說的話
  lastSaid: string
  // 那句話從哪個窗口傳來（你親手打的就是 null）
  lastSaidFrom: string | null
  // 它最新一輪的編號：變了才重新整理
  turnKey: string
}

// AI 整理出來的「目標／需求清單／下一步」
export type Digest = {
  key: string
  goal: string
  items: { text: string; status: 'done' | 'doing' | 'todo' }[]
  next: { who: 'you' | 'ai' | 'none'; text: string }
  // 這個窗口在做哪一類事（像素辦公室換裝用）；舊的整理結果沒有
  kind?: string
  at: number
}

// 一個窗口（桌面版的一個對話）的樣子
export type Win = {
  id: string
  title: string
  folder: string
  isRunning: boolean
  lastActivityAt: number
  link: string | null
  group: string | null
  detail: Detail | null
}

declare module 'claude-code' {
  interface PluginState {
    'session-hub': {
      // 最近一次讀到的其他窗口
      wins: Shaped<Win[]>
      // 最近一次讀取的時間（毫秒），還沒讀過是 0
      loadedAt: number
      // 讀取失敗時的原因，成功是 null
      error: string | null
      // 剛從「工作中」變成「停下來」的窗口：id → 停下的時間
      justStopped: Record<string, number>
      // 每個窗口輸入框裡還沒送出的字
      drafts: Record<string, string>
      // 每個窗口最近一次送出／開啟的結果
      notes: Record<string, string>
      // 展開完整回報的窗口
      expanded: Record<string, boolean>
      // 你收起來的窗口：id → 收起的時間（所有窗口共用，存在 $.store）
      hidden: Record<string, number>
      // 「已收起」區是否打開
      isHiddenOpen: boolean
      officePage: number
      // 像素辦公室目前的風格 id（預設 nordic）
      officeTheme: string
      // 風格選單是否打開
      themeMenuOpen: boolean
      // 每個窗口 AI 整理好的結構（從 $.store 讀來，所有窗口共用）
      digests: Shaped<Record<string, Digest>>
      // 正在整理的窗口
      digesting: Record<string, boolean>
    }
  }
}
