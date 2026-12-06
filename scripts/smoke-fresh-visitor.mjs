// Smoke test for the mobile bug fix: a fresh browser profile (no kotlin-engine flag anywhere),
// on a phone, checking a Kotlin lesson must compile with minikotlin, not print javac's
// "unnamed classes are a preview feature" noise. Serves dist/ like e2e.mjs does. The e2e suite
// always sets the flag itself, so it can't see this bug: only a profile with nothing set can.
// Run after npm run build: npm run test:smoke
import { launchChromium } from './browser.mjs';
import { serve } from './serve.mjs';

const { server, url: BASE } = await serve({});
const browser = await launchChromium();
const failures = [];
const expect = (cond, msg) => { if (!cond) { failures.push(msg); console.log('FAIL ' + msg); } else console.log('ok   ' + msg); };

// The reported bug: a phone (iPhone 13) with a clean profile. No addInitScript sets anything:
// localStorage starts empty, exactly like a fresh visitor.
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  hasTouch: true,
  isMobile: true,
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const requests = [];
page.on('request', (r) => requests.push(new URL(r.url()).pathname));

console.log('Lesson: learn/printing/first-program with NO flag set');
await page.goto(BASE + 'learn/printing/first-program/', { waitUntil: 'networkidle' });
expect(await page.locator('#check').count() > 0, 'Check button present');

// Answer the mobile-data question if it appears (its button is "Download now"/"Descargar ahora").
const dl = page.locator('button:has-text("Download now"), button:has-text("Descargar ahora")');
if (await dl.count() > 0) { await dl.first().click(); }

// Fill the blank like the learner would (a fill-in: type on a desktop, tap an option on a phone),
// then Check: the answer is right, so the result must be a pass through the Kotlin engine.
if (await page.locator('.fc-field').count()) {
  await page.locator('.fc-field').first().tap();
  await page.locator('.fc-opt', { hasText: /^println$/ }).first().tap();
} else {
  await page.locator('input.blank').first().fill('println');
}
await page.click('#check');
// The engine download can take a while; wait for the results panel, up to 3 minutes.
await page.waitForSelector('.results', { timeout: 180_000 }).catch(() => {});
const body = await page.evaluate(() => document.body.innerText);
expect(!body.includes('unnamed classes are a preview feature'), 'no javac "unnamed classes" error');
expect(!body.includes(';\' expected'), 'no javac ";" expected error');
expect(!/Not yet|Falló/.test(body), 'the filled-in answer passed the check (no Not yet/Falló)');
const kt = requests.filter((p) => p.includes('minikotlin.wasm') || p.includes('kotlin_char_rt.wasm') || p.includes('kotlin_math_rt.wasm'));
expect(kt.length > 0, 'minikotlin engine files fetched (' + kt.length + ' requests)');
expect(!requests.some((p) => p.includes('javac.wasm')), 'javac.wasm never fetched');

const flag = await page.evaluate(() => localStorage.getItem('kotlin-engine'));
expect(flag === null, 'no flag was written by the page itself');

// The Playground keeps javac with no module id: its hello-world example must run through javac.
console.log('Playground keeps the Java engine');
const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p2 = await ctx2.newPage();
const req2 = [];
p2.on('request', (r) => req2.push(new URL(r.url()).pathname));
await p2.goto(BASE + 'playground/', { waitUntil: 'networkidle' });
await p2.click('#run, button:has-text("Run"), #check').catch(() => {});
await p2.waitForTimeout(3_000);
expect(req2.some((p) => p.includes('javac.wasm')), 'Playground fetched javac.wasm');
expect(!req2.some((p) => p.includes('minikotlin.wasm')), 'Playground never fetched minikotlin');

expect(errors.length === 0, 'no page errors (' + (errors.length ? errors.join(' | ') : 'none') + ')');

await browser.close();
server.close();
console.log(failures.length === 0 ? '\nSMOKE PASS' : '\nSMOKE FAIL: ' + failures.length + ' checks');
process.exit(failures.length === 0 ? 0 : 1);