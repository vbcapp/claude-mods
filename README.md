# claude-mods｜Claude Code 面板 mod 合集

Claude mods 系列（個人製作，非 Anthropic 官方）。讓 Claude Code 桌面版更好用的面板 mod，每個 mod 一個資料夾。

| mod | 中文名稱 | 一句話 | 指令 |
|---|---|---|---|
| [made-files](made-files/) | 本對話產生之檔案總覽面板 | 列出這個對話產生的檔案、上線的網站和出現過的網址，一鍵複製 | `/files`、`/copy-path` |
| [session-hub](session-hub/) | 多窗口總控面板 | 一個面板看所有 Claude 窗口在做什麼、誰在等你，還能代送指令 | `/hub` |

## 安裝

在 Claude Code 對話框輸入（先加入這個合集，再挑要的 mod）：

```text
/plugin marketplace add vbcapp/claude-mods
```

```text
/plugin install session-hub@claude-mods
```

```text
/plugin install made-files@claude-mods
```

裝好後輸入 `/reload-plugins`（或開新對話）才會生效，再輸入各 mod 的指令確認面板打得開。

也可以直接跟你的 Claude 說：「幫我從 vbcapp/claude-mods 安裝 session-hub」。

需求：macOS、Claude Code 桌面版（在 2.1.358 實測安裝成功）。各 mod 的額外需求寫在各自的說明裡。

## 授權

MIT，見 [LICENSE](LICENSE)。
