export type RecentFiles = string[]
export type SeenAt = Record<string, number>
// 這個對話部署上線的網站：網址、網頁標題（還沒抓到是空字串）、最後一次部署的時間（毫秒）
export type Site = { url: string; title: string; at: number }

// 對話裡出現過的超連結；title 是 Markdown 連結的文字，沒有就是空字串
export type Link = { url: string; title: string }

declare module 'claude-code' {
  interface PluginState {
    'made-files': {
      recentFiles: RecentFiles
      // 每個檔案最後一次被 Claude 產生或修改的時間（毫秒）
      seenAt: SeenAt
      sites: Site[]
      links: Link[]
      // 倒回或分支之前的對話裡出現過的超連結
      pastLinks: Link[]
      // 面板目前看的是哪一頁
      view: 'files' | 'links'
      // 這一輪有沒有跑過部署；有的話，這一輪回覆裡的網址也算上線網站
      hasDeployed: boolean
      query: string
      copiedPath: string | null
      // 這個對話的固定編號（第一則訊息的編號），找不到時是 null
      conversationKey: string | null
      // 這次執行是否已經從硬碟讀回筆記本
      isLoaded: boolean
      // 這次執行是否已經找過之前的對話（倒回或分支前）
      isInherited: boolean
      // 面板裡被收起來的檔案類型（例如 'code'），跨對話記住
      hiddenKinds: string[]
      // 面板一次畫出幾張卡片
      showCount: number
    }
  }
}
