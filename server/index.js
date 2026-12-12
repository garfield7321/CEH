import { app } from './app.js';
import { initDb } from './db.js';
import { lanUrls } from './util.js';

await initDb();
const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`PDF 題本線上作答系統已啟動\n  教師端 http://localhost:${port}/teacher\n  學生端 http://localhost:${port}/`);
  for (const u of lanUrls(port)) console.log(`  同一網路的手機 ${u}/`);
});
