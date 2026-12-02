/**
 * 端到端冒烟：载入样例 → 仿真 → 判读 → 验证漏检率 → 热像图 → 报告
 * 运行：npx playwright test（或 npx tsx scripts/e2e-smoke.ts）
 */
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:5180/';
const errors: string[] = [];

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1680, height: 1000 } });
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text() + ' @ ' + (m.location().url || '')); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url() + ' ' + (r.failure()?.errorText || '')));
page.on('response', (r) => { if (r.status() === 404) errors.push('404: ' + r.url()); });

await page.goto(BASE);
await page.waitForSelector('text=载入 30 层测试楼样例');
await page.click('text=载入 30 层测试楼样例');
await page.waitForSelector('text=测试楼·30层南立面（内置样例）');
console.log('✓ 项目载入（30 层样例，含 24 处空鼓）');

// 立面建模页
await page.click('nav.nav >> text=立面建模');
await page.waitForSelector('text=立面参数（按楼层与窗洞参数化生成）');
await page.screenshot({ path: './smoke-shots/1-facade.png' });
console.log('✓ 立面建模页渲染');

// 仿真
await page.click('nav.nav >> text=仿真');
await page.click('text=运行全天表面温度仿真');
await page.waitForSelector('text=最佳拍摄时段推荐', { timeout: 60000 });
const bestText = await page.locator('.stat .v').first().textContent();
console.log('✓ 仿真完成，推荐窗口', bestText);
await page.screenshot({ path: './smoke-shots/2-simulation.png' });

// 切温差模式
await page.click('text=温差 ΔT');
await page.waitForTimeout(500);

// 判读
await page.click('nav.nav >> text=判读');
await page.waitForSelector('text=开始自动圈选疑似空鼓');
await page.click('text=开始自动圈选疑似空鼓');
await page.waitForSelector('text=验证指标', { timeout: 30000 });
const missRate = await page.locator('.stat .v').first().textContent();
console.log('✓ 判读完成，界面漏检率显示：', missRate);
await page.screenshot({ path: './smoke-shots/3-interpretation.png' });

// 热像图
await page.click('nav.nav >> text=热像图');
await page.waitForSelector('text=真实红外热像图导入');
await page.click('text=生成模拟实拍图（测试用）');
await page.waitForSelector('text=无人机红外实拍');
await page.screenshot({ path: './smoke-shots/4-import.png' });
console.log('✓ 合成热像图生成并叠加');

// 报告
await page.click('nav.nav >> text=报告');
await page.waitForSelector('text=报告摘要与导出');
await page.waitForSelector('text=导出 PNG 标注图');
await page.screenshot({ path: './smoke-shots/5-report.png' });
console.log('✓ 报告页渲染');

// IndexedDB 持久化检查
const dbNames = await page.evaluate(() => indexedDB.databases ? indexedDB.databases() : []);
console.log('✓ IndexedDB 数据库:', JSON.stringify(dbNames));

if (errors.length) {
  console.log('\n浏览器侧错误:');
  for (const e of errors) console.log('  ✗', e);
} else {
  console.log('\n✓ 无浏览器控制台/页面错误');
}
await browser.close();
process.exit(errors.length ? 1 : 0);
