import { chromium } from 'playwright-core';
// 使用系統已安裝的瀏覽器，不另外下載
export async function launch(opts = {}) {
  for (const channel of ['msedge', 'chrome', undefined]) {
    try { return await chromium.launch({ channel, ...opts }); } catch { /* 換下一個 */ }
  }
  throw new Error('找不到 Edge 或 Chrome');
}
