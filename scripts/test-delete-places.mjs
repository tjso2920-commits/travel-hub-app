/**
 * 장소 삭제 검증 — 실제 Chromium + 실제 서버(테스트 모드) (2026-12-01, TRIP_ISSUES #8).
 * 후쿠오카에서 한국·다른 도시·필요 없는 장소가 같이 들어와도 지울 방법이 없었다.
 * 확인: 지우기 전 확인 화면(취소하면 그대로), 지운 뒤 삭제 표시·백업·방문 기록 정리,
 * 서버에서도 사라지고 되살아나지 않음, 되돌리기(새 id로 다시 담기·방문 기록 이전),
 * 터치 영역 44px. 지어낸 데이터만 쓴다.
 */
process.env.APP_ENV = 'test';
process.env.FORCE_TEST_MODE = 'true';
process.env.DB_PATH = ':memory:';

import { chromium } from 'playwright';
const { createServer } = await import('../server/index.mjs');
const { sentEmailsForTest } = await import('../server/adapters/email.mjs');

let fail = 0; const t = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fail++; };
const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const apiBase = `http://127.0.0.1:${server.address().port}`;

const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const p = await b.newPage({ viewport: { width: 390, height: 844 } });
const errs = [];
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
p.on('dialog', (d) => d.dismiss());
await p.addInitScript((base) => { window.API_BASE = base; }, apiBase);
await p.goto('file://' + process.cwd() + '/src/design/index.html');
await p.waitForTimeout(300);

await p.evaluate(() => {
  foodMap.places = [
    { id: 'd1', name: '지울가게1', lat: 33.59, lng: 130.40, cat: '맛집·식당', catConfirmed: true, city: '후쿠오카', cityConfirmed: true, sourceLists: [] },
    { id: 'd2', name: '지울가게2', lat: 33.591, lng: 130.402, cat: '카페·디저트', catConfirmed: true, city: '후쿠오카', cityConfirmed: true, sourceLists: [] },
    { id: 'd3', name: '남길가게', lat: 33.593, lng: 130.405, cat: '관광·명소', catConfirmed: true, city: '후쿠오카', cityConfirmed: true, sourceLists: [] },
    { id: 'd4', name: '서울가게', lat: 37.56, lng: 126.97, cat: '맛집·식당', catConfirmed: true, city: '서울', cityConfirmed: true, sourceLists: [] },
  ];
  foodMap.visits = [{ placeId: 'd1', visited: true, wantRevisit: false, visitedDates: [{ date: '2026-10-25' }], notes: '맛있음' }];
  A.saveFoodMap(foodMap);
});
await p.reload();
await p.waitForTimeout(400);

// 서버에 올려 두 기기 시나리오의 기준을 만든다.
const email = 'delete-tester@example.com';
await p.evaluate((em) => A.api('/api/auth/request-code', { method: 'POST', body: { email: em } }), email);
await p.waitForTimeout(100);
const code = sentEmailsForTest.filter((e) => e.to === email).pop().body.match(/(\d{6})/)[1];
const lr = await p.evaluate(({ em, c }) => A.api('/api/auth/verify-code', { method: 'POST', body: { email: em, code: c } }), { em: email, c: code });
await p.evaluate(({ em, tok }) => { foodMap.session = { token: tok, email: em }; A.saveFoodMap(foodMap); }, { em: email, tok: lr.json.token });
await p.reload();
await p.waitForTimeout(400);
await p.evaluate(() => daSyncPush(A.sessionToken(foodMap)));
const serverNames = async () => (await p.evaluate(() => A.api('/api/places', { token: A.sessionToken(foodMap) }))).json.places.map((x) => x.name).sort();
t('지우기 전: 서버에 4곳이 올라가 있음', (await serverNames()).length === 4);

// 후쿠오카에서 2곳 선택 → 삭제 버튼 → 확인 화면
await p.evaluate(() => { city = '후쿠오카'; updateCity(); selecting = true; selected.add('d1'); selected.add('d2'); render(); });
await p.waitForTimeout(200);
const delBox = await p.locator('#bulkDelete').boundingBox();
t('삭제 버튼이 보이고 44px 이상', !!delBox && delBox.height >= 44 && delBox.width >= 44);
await p.click('#bulkDelete');
await p.waitForTimeout(250);
const confirmText = await p.textContent('#sheetContent');
t('지우기 전에 몇 곳인지·이름을 보여 주는 확인 화면이 뜸', confirmText.includes('2곳을 지울까요?') && confirmText.includes('지울가게1') && confirmText.includes('지울가게2'));
t('확인 화면에 다른 기기에서도 사라지고 방문 표시·메모도 안 보이게 된다고 알림', confirmText.includes('다른 기기') && confirmText.includes('방문 표시'));
const confirmBox = await p.locator('#deleteConfirmBtn').boundingBox();
t('"지우기" 버튼은 44px 이상', !!confirmBox && confirmBox.height >= 44);

// 취소하면 아무것도 안 지워짐
await p.click('#sheetContent [data-dismiss]');
await p.waitForTimeout(200);
t('취소하면 장소가 그대로임', (await p.evaluate(() => foodMap.places.length)) === 4);

// 실제 삭제
await p.click('#bulkDelete');
await p.waitForTimeout(200);
await p.click('#deleteConfirmBtn');
await p.waitForTimeout(500);
const afterDel = await p.evaluate(() => ({
  names: foodMap.places.map((x) => x.name),
  deleted: (foodMap.deletedPlaceIds || []).map((d) => d.id).sort(),
  visits: (foodMap.visits || []).map((v) => v.placeId),
  backup: Object.keys(localStorage).some((k) => /deleted_backup_v1$/.test(k)),
  sheet: document.getElementById('sheetContent').textContent,
}));
t('선택한 2곳만 지워지고 나머지는 남음', afterDel.names.length === 2 && afterDel.names.includes('남길가게') && afterDel.names.includes('서울가게'));
t('이 브라우저에 지운 내용 백업이 남음', afterDel.backup);
t('지운 직후 "되돌리기"를 안내함', afterDel.sheet.includes('2곳을 지웠어요') && afterDel.sheet.includes('되돌리기'));

// 서버에서도 사라지고, 다시 동기화해도 되살아나지 않음
await p.evaluate(() => daSyncPush(A.sessionToken(foodMap)));
await p.waitForTimeout(300);
const afterServer = await serverNames();
t('서버에서도 지워짐', afterServer.length === 2 && !afterServer.includes('지울가게1') && !afterServer.includes('지울가게2'));
// 서버에 남은 삭제 표시: 옛 id로 다시 올려도 되살아나지 않고 "다른 곳에서 지워짐"으로 보고된다.
const revive = await p.evaluate(() => A.api('/api/places', { method: 'PUT', token: A.sessionToken(foodMap), body: { places: [{ id: 'd1', name: '지울가게1', lat: 33.59, lng: 130.40, cat: '맛집·식당', sourceLists: [] }] } }));
t('옛 id로 다시 올려도 서버가 되살리지 않음(삭제 표시)', JSON.stringify(revive.json || {}).includes('deleted-elsewhere'));
await p.evaluate(() => daSyncPullAndMerge && daSyncPullAndMerge(A.sessionToken(foodMap)));
await p.waitForTimeout(400);
t('다시 받아와도 지운 장소가 되살아나지 않음', (await p.evaluate(() => foodMap.places.map((x) => x.name))).every((n) => !n.startsWith('지울가게')));

// 되돌리기: 새 id로 다시 담기, 방문 기록 이전
await p.evaluate(() => { document.getElementById('deleteUndoBtn') && document.getElementById('deleteUndoBtn').click(); });
await p.waitForTimeout(500);
const afterUndo = await p.evaluate(() => ({
  places: foodMap.places.map((x) => ({ id: x.id, name: x.name })),
  visits: (foodMap.visits || []).map((v) => ({ placeId: v.placeId, notes: v.notes })),
}));
const restored = afterUndo.places.filter((x) => x.name.startsWith('지울가게'));
t('되돌리면 2곳이 다시 담김', restored.length === 2);
t('되돌린 장소는 새 id를 씀(서버의 삭제 표시와 안 부딪힘)', restored.every((x) => x.id !== 'd1' && x.id !== 'd2'));
const r1 = restored.find((x) => x.name === '지울가게1');
t('방문 기록·메모도 새 id로 되돌아옴', afterUndo.visits.some((v) => v.placeId === r1.id && v.notes === '맛있음'));
await p.evaluate(() => daSyncPush(A.sessionToken(foodMap)));
await p.waitForTimeout(300);
const afterUndoServer = await serverNames();
t('되돌린 장소가 서버에도 다시 올라감', afterUndoServer.length === 4 && afterUndoServer.includes('지울가게1'));

t('콘솔/런타임 오류 0', errs.length === 0);
if (errs.length) console.log('  ', errs.slice(0, 5));
await b.close();
server.close();
console.log(fail ? ('\n실패 ' + fail + '건') : '\n전체 통과');
process.exit(fail ? 1 : 0);
