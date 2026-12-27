# made-files｜本對話產生之檔案總覽面板

Claude mods 系列（個人製作，非 Anthropic 官方）。Claude Code mod：把 Claude 在這個對話產生或修改的檔案列在旁邊面板，一鍵複製路徑、開啟、在 Finder 顯示；也列出這個對話部署上線的網站，以及訊息裡出現過的網址。

> 下面的圖是用示範資料畫的**示意圖**（0.8 版），不是實機截圖，沒有畫出後來加的「已上線網站」和「超連結」，實際外觀依你的版本而異。

## 1. 檔案自動列出來
![面板總覽](docs/01-overview.png)

Write／Edit／傳給你的檔案，以及用指令寫出的檔案都會記下來。最新的在最上面，改名、搬移、刪除會跟著更新，對話重開清單還在。

## 2. 一鍵複製、搜尋、篩選
![複製與搜尋](docs/02-search-copy.png)

- 「複製路徑」按下後變成「✓ 已複製」
- 5 個以上出現搜尋框
- 依類型篩選；程式檔預設收起
- 指令：`/files` 開面板、`/copy-path` 複製最新一個

> 2026-12-28 起改名：原本叫 copy-path（最早只有「複製路徑」功能），現在叫 made-files。指令 `/files`、`/copy-path` 不變。

## 3. 已上線網站、超連結
- 最上面列出這個對話部署上線的網站（用 wrangler／vercel／netlify 指令部署的），可打開、複製網址、移出清單。只認得 pages.dev、workers.dev、vercel.app、netlify.app、github.io 網址，自訂網域和推 GitHub 後自動部署的網站不會自動列入。網站名稱會連到該網站抓網頁標題。
- 「超連結」頁列出你和 Claude 訊息裡出現過的網址。
- 對話壓縮後再倒回或分支，之前的檔案、網站、超連結都還在。

## 安裝

```text
/plugin marketplace add vbcapp/claude-mods
```

```text
/plugin install made-files@claude-mods
```

裝好後輸入 `/reload-plugins`（或開新對話），再輸入 `/files` 確認面板打得開。

需求：macOS、支援 mod 的 Claude Code（在 2.1.358 驗證）、`jq`（讀超連結用；沒有的話超連結頁會是空的，請 Claude 幫你裝）。

## 限制
- 只支援 macOS（`pbcopy`、`open`、`/bin/sh`）。
- 指令寫出的檔案靠修改時間推測，可能多列或漏列。
- 會讀本機的對話紀錄：用第一則訊息的編號當存檔鍵、從整份紀錄找網址；對話壓縮後也會回讀之前的紀錄。清單存在本機，超過 30 天沒用自動清掉；除了連到已上線網站抓標題，不對外傳送。

## 測試
```bash
claude plugin test .
```

授權：MIT
