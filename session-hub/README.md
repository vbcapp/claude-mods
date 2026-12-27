# session-hub｜多窗口總控面板

Claude mods 系列（個人製作，非 Anthropic 官方）。同時開很多個 Claude 窗口時，用一個面板看每個窗口在做什麼、哪個在等你回覆，還能直接幫它送一句話過去。

> 下面的圖是用示範資料畫的**示意圖**，不是實機截圖，實際外觀依你的版本而異。

## 1. 像素辦公室：一眼看出誰在等你
![多窗口總控面板示意圖](docs/01-office.png)

每個窗口是一個小人。前排六張桌子坐正在忙或等你的窗口，休息的去沙發、太久沒動的會睡著。頭上的牌子分六種：工作中、等你回覆、待你驗收、剛做完、休息中、睡著了。辦公室有 20 種風格可以切換。

## 2. 工位卡：目標、清單、下一步
- 每個窗口一張卡：你最後對它說了什麼、它回報了什麼、在等你什麼。
- 自動整理成「🎯 目標／📋 需求打勾清單／👉 下一步」（用最便宜的 haiku 模型，會花一點 token）。
- 卡片上可以「開啟」跳到那個窗口、「送出」代送一句話、「收起」暫時藏起來（有新動作會自動放回）。
- 每 10 秒自動同步一次狀態，標題列顯示工作中／等你／已完成／閒置各幾個。

指令：`/hub` 打開面板。

## 安裝

```text
/plugin marketplace add vbcapp/claude-mods
```

```text
/plugin install session-hub@claude-mods
```

需求：
- macOS、Claude Code **桌面版**（讀窗口狀態要用桌面版的工具；終端機版只會顯示文字）。
- `python3` 裝好 Pillow（畫辦公室用）。沒有的話請 Claude 幫你裝：`python3 -m pip install --user pillow`。

## 限制
- 讀的是桌面版存在本機的窗口紀錄（內部格式），桌面版改版可能失效。資料只在本機讀，不對外傳送。
- 「需求清單」由 AI 整理，可能漏或不準，以窗口裡的實際對話為準。
- 改了 mod 檔案後，已開著的窗口要輸入 `/reload-plugins` 才會換新版。

## 素材
- 辦公室與角色圖（`assets/`）由 AI 生成。
- `hooks/pixel-assets.ts` 在公開版是空的：原本的像素素材是 LimeZu「Modern Interiors」付費授權、不可散布。只影響沒有圖片元件時的備援畫面。你若自己買了素材，設定 `LIMEZU_DIR` 後執行 `tools/build_pixel_assets.py` 會重新產生，並請標註 Art: LimeZu。

## 測試
```bash
claude plugin test .
```

授權：MIT
