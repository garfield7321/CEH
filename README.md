# PDF 題本線上作答系統

供高中教師進行隨堂測驗：上傳 PDF 題本，擷取並校對題目，選題發布後由學生用手機或電腦作答，繳交即自動批改。介面為繁體中文。

- **後端** Node.js＋Express　**資料庫** SQLite（本機檔案）、PostgreSQL（例如 Supabase、Neon）或 Turso
- **PDF** pdf.js 擷取文字與圖片，掃描頁自動使用 Tesseract OCR（繁中＋英文，離線可用）
- **前端** 原生 HTML／CSS／JavaScript，無須建置

## 在自己的電腦啟動

需要 [Node.js](https://nodejs.org/) 20 以上。

```
npm install
npm start
```

- 教師端：<http://localhost:3000/teacher>（第一次使用先建立帳號）
- 學生端：終端機會列出「同一網路的手機」網址。若手機連不上，請在 Windows 防火牆允許 Node.js，並確認學校 Wi-Fi 沒有隔離裝置。

資料存在 `data/quiz.db`，備份時複製整個 `data` 資料夾即可。

## 部署成公開網站

GitHub 只能存放程式碼，**GitHub Pages 無法執行後端與資料庫**，因此需另外使用主機。建議 Render＋Supabase（皆有免費方案，限制以官網為準）：

1. 到 [Supabase](https://supabase.com/dashboard) 用 GitHub 登入並建立專案（區域建議 Singapore），按 **Connect** 複製 **Session pooler** 連線字串（`postgresql://…pooler.supabase.com:5432/postgres`），把 `[YOUR-PASSWORD]` 換成資料庫密碼。也可改用 [Neon](https://neon.com/)。
2. 到 [Render](https://render.com/) 用 GitHub 登入，選 **New → Blueprint**，選擇本儲存庫；系統會讀取 `render.yaml`。
3. 把連線字串填入 `DATABASE_URL` 後部署。連線字串含密碼，請勿公開或寫入程式碼。
4. 在 Render 的 Environment 頁查看自動產生的 `TEACHER_SIGNUP_CODE`，建立教師帳號時需輸入。

> 沒有設定雲端資料庫也能啟動，但免費主機重新啟動後**試卷與成績會全部消失**，教師端會顯示警告。
> 免費主機閒置後會休眠，考試前請先開啟網站喚醒。
> Supabase 免費專案連續一週沒有活動會暫停（資料保留），需到 Supabase 管理畫面按恢復；寒暑假後請先確認。

也可用 Docker：`docker build -t pdf-quiz . && docker run -p 3000:3000 -v pdfquiz:/data pdf-quiz`

| 環境變數 | 說明 |
| --- | --- |
| `PORT` | 連接埠，預設 3000 |
| `DATA_DIR` | 本機資料庫位置，預設 `data` |
| `TEACHER_SIGNUP_CODE` | 教師註冊碼。**公開網站務必設定**，否則任何人都能註冊教師帳號 |
| `DATABASE_URL` | PostgreSQL 連線字串，設定後改用雲端資料庫 |
| `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN` | 改用 Turso（未設定 `DATABASE_URL` 時才生效） |

## 教師操作流程

1. **建立試卷**：輸入名稱與題數（發布前可修改）。
2. **匯入 PDF**：上傳題本，可指定頁碼範圍，也可匯入多份。附有答案頁會自動擷取；也能另傳答案檔或「貼上答案」。
3. **校對與選題**：左側勾選題目，中間編輯，右側對照原始 PDF。紅色提示表示內容需修正。圖片、公式、表格擷取不理想時，用「框選擷取圖片」從 PDF 直接截取。每題按「確認校對，下一題」。
4. **排序與配分**：調整順序；預設等權，或自訂每題配分（合計須為 100）。
5. **設定與發布**：設定成績與答案公布方式。題數相符且每題都校對完成才能發布。
6. **測驗連結**：把 QR Code、連結或六碼代碼給學生。「結束並收卷」會收回作答中的試卷。
7. **作答與成績**：查看逐題作答、匯出 CSV。學生換裝置時按「允許換裝置」。

題目語法：程式碼用 ` ``` ` 包住；公式用 `\( x^2 \)` 或 `$$ … $$`；表格用 `| 欄 | 欄 |`。編輯器上方有按鈕可插入。

## 學生操作流程

1. 開啟連結或輸入代碼，填寫班級、座號、姓名。
2. 選擇選項後按**確定**，出現「答案已確認」才會計分；改選後須再按一次「確定」。
3. 可用「上一題」「下一題」或上方題號切換。作答自動儲存，重新整理可接續。
4. 最後一題按**繳交**，檢查未完成的題目後按「確認繳交」。繳交後不能修改。

## 測試

```
npm test           # PDF 擷取與後端
npm run test:e2e   # 瀏覽器驗收，需已安裝 Edge 或 Chrome；畫面存於 test-output/
```

測試題本為自編內容，位於 `tests/fixtures`，可用 `npm run make:fixtures` 重新產生。

## 已知限制

- PDF 擷取無法保證完全正確，因此所有匯入題目都必須由教師校對。複雜公式與向量繪製的圖需用框選擷取。
- 學生以班級、座號、姓名識別，沒有密碼，適合隨堂測驗，不適合高風險考試。
- 題本可能受著作權保護，請確認有權使用後再提供給學生。`.gitignore` 已排除 PDF 與資料庫。
