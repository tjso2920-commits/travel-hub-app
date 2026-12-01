/**
 * 저장 실패·읽기 실패 경고 + 프로필 로그인 버튼 검증 (2026-12-01, TRIP_ISSUES #11).
 * 후쿠오카에서 폰의 저장 목록이 비워졌는데 화면에 아무 경고가 없었다.
 * 실제 Chromium에서 localStorage가 막힌 상황·깨진 값·정상 상황을 각각 확인한다.
 * 지어낸 데이터만 쓴다.
 */
import { chromium } from 'playwright';

let fail = 0; const t = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fail++; };
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const url = 'file://' + process.cwd() + '/src/design/index.html';

async function open(init) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  if (init) await p.addInitScript(init);
  await p.goto(url);
  await p.waitForTimeout(500);
  return { p, errs, ctx };
}

// 1) 정상: 경고가 없어야 한다.
{
  const { p, errs, ctx } = await open();
  t('정상 상태에서는 저장 경고가 없음', (await p.locator('#storageProblemBanner').count()) === 0);
  t('정상 상태에서 시험용 키가 남지 않음', await p.evaluate(() => Object.keys(localStorage).every((k) => !/probe/.test(k))));
  t('정상 상태 오류 0', errs.length === 0);
  await ctx.close();
}

// 2) 저장이 막힌 브라우저(setItem이 던짐): 첫 화면에서 경고.
{
  const { p, errs, ctx } = await open(() => { Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); }; });
  const txt = await p.locator('#storageProblemBanner').textContent().catch(() => '');
  t('저장이 막히면 화면 맨 위에 경고가 뜸', /저장이 안 되고 있어요/.test(txt));
  t('저장 경고는 앱이 죽지 않고 화면은 그대로 쓸 수 있음', (await p.locator('.grid .spot').count()) > 0 && errs.length === 0);
  await ctx.close();
}

// 3) 저장된 값이 깨져 있음(JSON 오류): 읽기 경고.
{
  const { p, errs, ctx } = await open(() => { localStorage.setItem('cp1_foodmap_v1', '{깨진 값'); localStorage.setItem('cs1_foodmap_v1', '{깨진 값'); });
  const txt = await p.locator('#storageProblemBanner').textContent().catch(() => '');
  t('저장된 값이 깨져 있으면 읽지 못했다고 경고', /읽지 못했어요/.test(txt));
  t('읽기 경고에서도 오류 없이 샘플 화면으로 열림', errs.length === 0);
  await ctx.close();
}

// 4) 프로필: 로그인 전이면 "서버에서 불러오기" 로그인 버튼이 있고, 누르면 로그인 시트가 열림.
{
  const { p, errs, ctx } = await open();
  await p.evaluate(() => profile());
  await p.waitForTimeout(400);
  const hasBtn = await p.locator('[data-profile-login]').count();
  t('로그인 전 프로필에 서버에서 내 장소 불러오기 버튼이 있음', hasBtn === 1);
  const box = await p.locator('[data-profile-login]').boundingBox();
  t('그 버튼은 44px 이상', !!box && box.height >= 44 && box.width >= 44);
  await p.click('[data-profile-login]');
  await p.waitForTimeout(400);
  const sheetText = await p.textContent('#sheetContent');
  t('누르면 로그인(이메일) 시트가 열림', /이메일|로그인/.test(sheetText));
  t('프로필 로그인 흐름 오류 0', errs.length === 0);
  await ctx.close();
}

await b.close();
console.log(fail ? ('\n실패 ' + fail + '건') : '\n전체 통과');
process.exit(fail ? 1 : 0);
