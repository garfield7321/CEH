// 產生測試用 PDF（題目皆為自編）。需要本機有 Edge 或 Chrome。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/browser.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures');
fs.mkdirSync(dir, { recursive: true });

const code = (s) => `<pre>${s}</pre>`;
const pic = `<svg width="220" height="120" xmlns="http://www.w3.org/2000/svg"><rect width="220" height="120" fill="#eef"/><rect x="10" y="45" width="55" height="30" fill="#fff" stroke="#000"/><rect x="85" y="45" width="55" height="30" fill="#fff" stroke="#000"/><rect x="160" y="45" width="50" height="30" fill="#fff" stroke="#000"/><path d="M65 60h20M140 60h20" stroke="#000" stroke-width="2"/><text x="20" y="65" font-size="13">PC</text><text x="92" y="65" font-size="13">Router</text><text x="165" y="65" font-size="13">Server</text></svg>`;

// [題幹, A, B, C, D, 答案]
export const QUIZ = [
  ['下列何者是網際網路通訊協定中負責將網域名稱轉換為 IP 位址的服務？', 'DNS', 'FTP', 'SMTP', 'DHCP', 'A'],
  ['二進位數 1011 轉換為十進位後的值為何？', '9', '10', '11', '13', 'C'],
  ['小明在瀏覽器網址列看到鎖頭圖示，且網址以 https 開頭。關於這個現象的敘述，下列何者最為正確？', '代表該網站內容一定真實可信，不會有詐騙', '代表瀏覽器與網站之間的傳輸內容經過加密', '代表該網站不會蒐集使用者的任何個人資料', '代表使用者的電腦已經安裝了防毒軟體', 'B'],
  [`執行下列 Python 程式後，輸出結果為何？${code('total = 0\nfor i in range(1, 6):\n    if i % 2 == 0:\n        total += i\n    else:\n        pass\nprint(total)')}`, '4', '6', '9', '15', 'B'],
  ['下列何者屬於「對稱式加密」演算法？', 'RSA', 'ECC', 'AES', 'DSA', 'C'],
  [`某班段考成績統計如下，哪一科的平均分數最高？<table><tr><td>科目</td><td>平均</td><td>最高分</td></tr><tr><td>國文</td><td>72</td><td>95</td></tr><tr><td>數學</td><td>65</td><td>100</td></tr><tr><td>英文</td><td>78</td><td>98</td></tr></table>`, '國文', '數學', '英文', '三科相同', 'C'],
  [`觀察下圖的網路架構，位於個人電腦與伺服器之間的設備是什麼？<div><img src="PIC" width="220" height="120"></div>`, '交換器', '路由器', '印表機', '防火牆', 'B'],
  ['若 <i>x</i><sup>2</sup> = 49 且 <i>x</i> &gt; 0，則 <i>x</i> 的值為何？', '5', '6', '7', '8', 'C'],
  ['收到自稱銀行的簡訊，要求點擊連結並輸入帳號密碼，最適當的處理方式為何？', '立即點擊連結確認', '轉傳給親友詢問', '回覆簡訊索取證明', '撥打銀行官方電話查證', 'D'],
  ['下列哪一種資料結構採用「後進先出」的存取方式？', '佇列（Queue）', '堆疊（Stack）', '陣列（Array）', '樹（Tree）', 'B'],
  ['一個位元組（Byte）等於多少位元（bit）？', '4', '8', '16', '32', 'B'],
  ['關於雲端運算的敘述，下列何者錯誤？', '可依需求調整資源', '使用者可透過網路存取服務', '完全不需要網路連線即可使用', '可降低自建機房的成本', 'C'],
  [`下列 C 語言程式片段執行後，變數 s 的值為何？${code('int s = 1;\nint i = 0;\nwhile (i < 4) {\n    s = s * 2;\n    i++;\n}')}`, '4', '8', '16', '32', 'C'],
  ['著作權法中，下列何種行為最可能構成侵權？', '將自己拍攝的照片上傳至個人網站', '未經授權將電影上傳供公眾下載', '引用他人文章一小段並註明出處', '閱讀圖書館借來的小說', 'B'],
  ['以氣泡排序法將 n 筆資料排序，最差情況的時間複雜度為何？', 'O(1)', 'O(log n)', 'O(n)', 'O(n²)', 'D'],
  ['下列何者為合法的 IPv4 位址？', '192.168.1.10', '256.10.0.1', '10.0.0', '172.16.300.4', 'A'],
  ['設定密碼時，下列哪一種做法的安全性最高？', '使用生日當密碼', '所有網站使用同一組密碼', '使用長度足夠且不重複的密碼並啟用雙重驗證', '把密碼貼在螢幕旁邊', 'C'],
  ['下列何者不是作業系統？', 'Linux', 'Windows', 'macOS', 'PowerPoint', 'D'],
  ['十六進位數 2F 轉換為十進位後的值為何？', '37', '47', '57', '215', 'B'],
  ['在關聯式資料庫中，用來唯一識別每一筆紀錄的欄位稱為什麼？', '主鍵', '外鍵', '索引', '檢視表', 'A'],
  ['下列何者最能說明「演算法」的意義？', '一種程式語言', '一種電腦硬體', '解決問題的有限步驟', '一種網路協定', 'C'],
  ['若要在網頁中加入超連結，應使用哪一個 HTML 標籤？', '&lt;p&gt;', '&lt;a&gt;', '&lt;img&gt;', '&lt;table&gt;', 'B'],
  ['下列何者是機器學習中「監督式學習」的必要條件？', '已標記的訓練資料', '量子電腦', null, '無線網路', 'A'], // 故意缺少 C 選項
  ['傳輸速率 100 Mbps 的網路，理論上傳輸 100 MB 的檔案約需多少秒？', '1 秒', '8 秒', '10 秒', '80 秒', 'B'],
  ['關於開放原始碼軟體的敘述，下列何者正確？', '一定沒有授權條款', '不能用於商業用途', '原始碼公開並依授權條款使用', '只能在 Linux 上執行', 'C'],
];
const opt = (q, i) => (q[i + 1] === null ? '' : `<div class="o">(${'ABCD'[i]}) ${q[i + 1]}</div>`);
const html = (body, css = '') => `<!doctype html><meta charset="utf-8"><style>body{font:12pt/1.7 "Microsoft JhengHei","Noto Sans TC",sans-serif;margin:0}h1{font-size:16pt;text-align:center}.q{margin:0 0 14pt;break-inside:avoid}.o{margin-left:20pt}pre{font:11pt/1.5 Consolas,"DejaVu Sans Mono",monospace;margin:4pt 0 4pt 24pt}table{border-collapse:collapse;margin:4pt 24pt}td{border:1px solid #000;padding:2pt 20pt}sup{font-size:8pt}${css}</style>${body}`;

const browser = await launch();
const page = await browser.newPage();
const furniture = { displayHeaderFooter: true, headerTemplate: '<div style="font-size:9px;width:100%;text-align:center">資訊科技隨堂測驗題本</div>', footerTemplate: '<div style="font-size:9px;width:100%;text-align:center">第 <span class="pageNumber"></span> 頁</div>', margin: { top: '22mm', bottom: '20mm', left: '18mm', right: '18mm' }, format: 'A4', printBackground: true };

// 1. 25 題題本＋答案頁（插圖以點陣圖嵌入）
await page.setViewportSize({ width: 440, height: 240 });
await page.setContent(`<body style="margin:0;zoom:2">${pic}`);
const png = (await page.screenshot({ clip: { x: 0, y: 0, width: 440, height: 240 } })).toString('base64');
const body = QUIZ.map((q, i) => `<div class="q">${i + 1}. ${q[0].replace('PIC', `data:image/png;base64,${png}`)}${[0, 1, 2, 3].map((k) => opt(q, k)).join('')}</div>`).join('');
const key = Array.from({ length: 5 }, (_, r) => `<p>${QUIZ.slice(r * 5, r * 5 + 5).map((q, k) => `${r * 5 + k + 1}. ${q[5]}`).join('　　')}</p>`).join('');
await page.setContent(html(`<h1>資訊科技　第一次小考</h1>${body}<div style="break-before:page"><h1>參考答案</h1>${key}</div>`));
await page.pdf({ path: path.join(dir, 'quiz-25.pdf'), ...furniture });

// 2. 掃描版：前 5 題轉成圖片，PDF 內沒有文字層
const five = [0, 1, 4, 8, 16].map((n, i) => `<div class="q">${i + 1}. ${QUIZ[n][0]}${[0, 1, 2, 3].map((k) => opt(QUIZ[n], k)).join('')}</div>`).join('');
await page.setViewportSize({ width: 794, height: 1123 });
await page.setContent(html(`<div style="padding:50px 60px;font-size:15pt">${five}</div>`));
const scan = await browser.newPage({ deviceScaleFactor: 2.5, viewport: { width: 794, height: 1123 } });
await scan.setContent(html(`<div style="padding:50px 60px;font-size:15pt">${five}</div>`));
const shot = (await scan.screenshot({ type: 'jpeg', quality: 85 })).toString('base64');
await page.setContent(`<style>body{margin:0}img{width:210mm;height:296mm;display:block}</style><img src="data:image/jpeg;base64,${shot}">`);
await page.pdf({ path: path.join(dir, 'scan-5.pdf'), format: 'A4', printBackground: true });

// 3. 臺灣考卷常見版面：雙欄、題號前括號寫答案、選項排在同一行
const two = QUIZ.filter((q) => q[3] !== null && !/<(pre|table|div)/.test(q[0])).slice(0, 18)
  .map((q, i) => `<div class="q">（ ${q[5]} ）${i + 1}. ${q[0]}<div>${'ABCD'.split('').map((k, n) => `（${k}）${q[n + 1]}`).join('　')}</div></div>`).join('');
await page.setContent(html(`<div style="columns:2;column-gap:14mm;font-size:10.5pt">${two}</div>`));
await page.pdf({ path: path.join(dir, 'two-column.pdf'), ...furniture });
await browser.close();
console.log('已產生', fs.readdirSync(dir).join('、'));
