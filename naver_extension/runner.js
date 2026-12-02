const logBox = document.getElementById("log");
const btn = document.getElementById("go");
const log = (m, cls) => { const d = document.createElement("div"); if (cls) d.className = cls; d.textContent = m; logBox.appendChild(d); };

function waitLoaded(tabId) {
  return new Promise(resolve => {
    let done = false;
    const fin = () => { if (!done) { done = true; chrome.tabs.onUpdated.removeListener(on); resolve(); } };
    const on = (id, info) => { if (id === tabId && info.status === "complete") fin(); };
    chrome.tabs.onUpdated.addListener(on);
    setTimeout(fin, 30000);
  });
}

// ---------------------------------------------------------------- 검색 화면 안에서 실행되는 함수들
// 네이버 가격비교: 상품마다 한 번 나오는 '신고하기' / '정보 수정요청' 을 기준으로 상품 한 줄씩 읽는다
const SITES = {
  naver: { label: "네이버", url: kw => "https://search.shopping.naver.com/search/all?query=" + encodeURIComponent(kw), collect: collectNaver },
  coupang: { label: "쿠팡", url: kw => "https://www.coupang.com/np/search?component=&q=" + encodeURIComponent(kw) + "&channel=user", collect: collectCoupang },
};

// 키워드마다 새 탭으로 검색하고, 검색한 탭은 닫지 않고 남겨 둔다 (나중에 결과와 비교할 수 있게)
// 사이트마다 창 하나: 쿠팡은 시크릿 창, 네이버는 시크릿 창(로그인을 요구하면 일반 창)
async function newSearchTab(url, w) {
  if (w.id !== null) {
    try {
      const t = await chrome.tabs.create({ windowId: w.id, url, active: true });
      return t.id;
    } catch (e) { /* 웨일이 그 창에 탭 추가를 막으면 새 창으로 */ }
  }
  try {
    const win = await chrome.windows.create({ incognito: w.incog, focused: false, width: 1300, height: 900, url });
    w.id = win.id;
    const tabId = win.tabs && win.tabs[0] ? win.tabs[0].id : (await chrome.tabs.query({ windowId: win.id }))[0].id;
    await sleep(800);
    await chrome.tabs.get(tabId);
    return tabId;
  } catch (e) {
    if (w.incog) {
      log("시크릿 창을 열지 못해 일반 창으로 검색해요. (" + e.message + ")", "err");
      w.incog = false; w.id = null;
      return newSearchTab(url, w);
    }
    throw e;
  }
}

async function runSite(site, run, kws, wantIncog) {
  const S = SITES[site];
  const w = { id: null, incog: wantIncog };
  try {
    for (let i = 0; i < kws.length; i++) {
      const kw = kws[i], url = S.url(kw);
      log(`[${S.label}] (${i + 1}/${kws.length}) '${kw}' 새 탭에서 검색 중...`);
      let tabId;
      let data = { blocked: false, url, items: [] };
      try { tabId = await newSearchTab(site === "coupang" ? "https://www.coupang.com/" : url, w); }
      catch (e) { log(`[${S.label}] 탭을 열지 못했어요: ${e.message}`, "err"); break; }
      await waitLoaded(tabId); await sleep(2500 + Math.random() * 2000);
      if (site === "coupang") {   // 사람처럼: 쿠팡 메인 → 검색창에 입력 → 검색
        const typed = await chrome.scripting.executeScript({ target: { tabId }, args: [kw], func: async (kw) => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          if (/사용권한이 없습니다|Access Denied/i.test((document.body && document.body.innerText || "").slice(0, 2000))) return "blocked";
          const q = document.querySelector('#headerSearchKeyword, input[name="q"], input[type="search"]');
          if (!q) return "noinput";
          q.focus(); q.value = "";
          for (const ch of kw) { q.value += ch; q.dispatchEvent(new Event("input", { bubbles: true })); await sleep(120 + Math.random() * 180); }
          await sleep(500 + Math.random() * 600);
          const b = document.querySelector('#headerSearchBtn, button.search-btn, form button[type="submit"]');
          if (b) b.click(); else if (q.form) q.form.submit(); else return "nobutton";
          return "ok";
        } }).then(x => x[0].result).catch(() => "error");
        if (typed === "blocked") {
          data = { blocked: true, url: "https://www.coupang.com/", items: [] };
        } else {
          if (typed !== "ok") await chrome.tabs.update(tabId, { url });   // 검색창을 못 찾으면 검색 주소로
          const t0 = Date.now();
          while (Date.now() - t0 < 20000) {
            try { if (/\/np\/search|\/search\?/.test((await chrome.tabs.get(tabId)).url || "")) break; } catch (e) {}
            await sleep(500);
          }
          await waitLoaded(tabId); await sleep(2500 + Math.random() * 2500);
        }
      }
      let readErr = "";
      const collectNow = () => withLock(async () => {
        if (site === "naver") {   // 가려진 창은 아래쪽 상품을 안 불러와서, 읽는 동안 앞으로 띄운다
          try { await chrome.tabs.update(tabId, { active: true }); const t = await chrome.tabs.get(tabId); await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {}
          await sleep(600);
        }
        return (await chrome.scripting.executeScript({ target: { tabId }, func: S.collect }))[0].result;
      });
      if (!data.blocked) {
        try { data = await collectNow(); }
        catch (e) { readErr = e.message || String(e); }
      }
      if (readErr) {
        let cur = "";
        try { cur = (await chrome.tabs.get(tabId)).url || ""; } catch (e) {}
        if (/nid\.naver\.com|login/i.test(cur)) data.login = true;
        else log(`[${S.label}] '${kw}' 화면을 읽지 못했어요: ${readErr} (${cur})`, "err");
      }
      if (data.login && w.incog) {
        // 시크릿 창에서 네이버가 로그인을 요구 -> 로그인된 일반 창으로 바꿔서 같은 키워드부터 다시
        log(`[${S.label}] 시크릿 창에서 로그인을 요구해서, 일반 창으로 바꿔 검색할게요.`, "err");
        const old = w.id;
        w.incog = false; w.id = null;
        try { if (old !== null) await chrome.windows.remove(old); } catch (e) {}
        tabId = await newSearchTab(url, w);
        await waitLoaded(tabId); await sleep(2500 + Math.random() * 2000);
        try { data = await collectNow(); }
        catch (e) { log(`[${S.label}] '${kw}' 화면을 읽지 못했어요: ${e.message}`, "err"); }
      }
      if (data.captcha) {
        log(`[${S.label}] ⚠️ 보안 확인이 떴어요. 앞으로 띄운 창에서 직접 풀어 주세요 (3분 기다려요)`, "err");
        try { await chrome.tabs.update(tabId, { active: true }); const t = await chrome.tabs.get(tabId); await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {}
        for (let k = 0; k < 60; k++) {
          await sleep(3000);
          try {
            const still = (await chrome.scripting.executeScript({ target: { tabId },
              func: () => /보안 확인|자동입력 방지|영수증|정답을 입력|실제 사용자/.test((document.body.innerText || "").slice(0, 3000)) }))[0].result;
            if (!still) break;
          } catch (e) {}
        }
        await sleep(2000);
        try { data = await collectNow(); } catch (e) {}
      }
      if (!data.blocked && !data.login) await addShots(tabId, data);
      try {
        await fetch(API + "/result", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ run_id: run, site, keyword: kw, incognito: w.incog, ...data }) });
      } catch (e) { log("순위 확인 프로그램과 연결이 끊겼어요. run.bat 이 켜져 있는지 확인해 주세요.", "err"); break; }
      if (data.blocked) { log(`[${S.label}] 접속이 제한됐어요. ${S.label} 확인을 멈출게요. 몇 시간 뒤에 다시 해 주세요.`, "err"); break; }
      log(`[${S.label}] '${kw}' 완료 (${(data.items || []).length}개 상품) — 탭은 남겨 둘게요`, "ok");
      if (i < kws.length - 1) await sleep(site === "naver" ? 60000 + Math.random() * 60000 : 70000 + Math.random() * 80000);
    }
  } catch (e) { log(`[${S.label}] 오류로 멈췄어요: ${e.message}`, "err"); }
}

// ---------------------------------------------------------------- 네이버: 사람처럼 (메인 → 검색 → 쇼핑 탭 → 가격비교)
function waitNewTab(openerId, winId, ms) {
  return new Promise(resolve => {
    const on = t => { if (t.openerTabId === openerId || t.windowId === winId) { chrome.tabs.onCreated.removeListener(on); resolve(t.id); } };
    chrome.tabs.onCreated.addListener(on);
    setTimeout(() => { chrome.tabs.onCreated.removeListener(on); resolve(null); }, ms);
  });
}
async function waitUrl(tabId, re, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const t = await chrome.tabs.get(tabId); if (re.test(t.url || "")) return true; } catch (e) { return false; }
    await sleep(500);
  }
  return false;
}
const human = (a, b) => sleep(a + Math.random() * (b - a));

async function naverOneKeyword(tabId, kw) {
  // 1) 네이버 메인 (새 탭에서 이미 열려 있음)
  if (!/^https:\/\/(www\.)?naver\.com/.test((await chrome.tabs.get(tabId)).url || "")) {
    await chrome.tabs.update(tabId, { url: "https://www.naver.com/" });
  }
  await waitLoaded(tabId); await human(2000, 4000);
  // 2) 검색창에 입력하고 검색
  const ok = (await chrome.scripting.executeScript({ target: { tabId }, args: [kw], func: async (kw) => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const q = document.querySelector('#query, input[name="query"]');
    if (!q) return false;
    q.focus(); q.value = "";
    for (const ch of kw) { q.value += ch; q.dispatchEvent(new Event("input", { bubbles: true })); await sleep(120 + Math.random() * 180); }
    await sleep(400 + Math.random() * 500);
    const btn = document.querySelector('#search-btn, #search_btn, button.btn_search, button[type="submit"]');
    if (btn) btn.click(); else if (q.form) q.form.submit(); else return false;
    return true;
  } }))[0].result;
  if (!ok) await chrome.tabs.update(tabId, { url: "https://search.naver.com/search.naver?query=" + encodeURIComponent(kw) });
  await waitUrl(tabId, /search\.naver\.com/, 15000);
  await waitLoaded(tabId); await human(2500, 4500);
  // 3) 쇼핑 탭 클릭 (새 탭으로 열리지 않게 같은 탭에서 열기)
  const win = (await chrome.tabs.get(tabId)).windowId;
  const newTab = waitNewTab(tabId, win, 15000);
  const pick = (await chrome.scripting.executeScript({ target: { tabId }, args: [kw], func: (kw) => {
    const SHOP = /search\.shopping\.naver\.com|shopping\.naver\.com\/(ns\/)?search|where=shop|ssc=tab\.shop/;
    const txt = el => (el.innerText || el.textContent || "").replace(/\s+/g, "");
    const all = [...document.querySelectorAll("a")];
    // 1) '쇼핑' 글자가 있는 짧은 링크(탭) 중 쇼핑 주소로 가는 것  2) 쇼핑 주소로 가는 짧은 링크  3) '쇼핑' 글자 링크
    const a = all.find(x => /^쇼핑/.test(txt(x)) && txt(x).length <= 8 && SHOP.test(x.href || "")) ||
              all.find(x => SHOP.test(x.href || "") && txt(x).length <= 8 && /쇼핑/.test(txt(x) + (x.getAttribute("aria-label") || ""))) ||
              all.find(x => /^쇼핑(새창|새\s*창)?$/.test(txt(x)));
    if (a) {
      try { a.removeAttribute("target"); a.target = "_self"; } catch (e) {}
      a.scrollIntoView({ block: "center" });
      a.click();
      return { how: "탭 클릭", href: a.href || "" };
    }
    // 쇼핑 탭을 못 찾으면 검색 화면에서 쇼핑 검색 주소로 이동(검색 화면에서 넘어간 것으로 남음)
    const url = "https://search.shopping.naver.com/ns/search?query=" + encodeURIComponent(kw);
    location.href = url;
    return { how: "주소 이동", href: url };
  } }))[0].result || {};
  const href = pick.href;
  log(`[네이버] '${kw}' 쇼핑으로 이동 (${pick.how || "?"})`);
  let shopTab = tabId;
  const nt = await Promise.race([newTab, waitUrl(tabId, /shopping\.naver\.com/, 15000).then(() => null)]);
  if (nt) shopTab = nt;
  if (!/shopping\.naver\.com/.test((await chrome.tabs.get(shopTab)).url || "") && href && /^https?:/.test(href)) {
    await chrome.tabs.update(tabId, { url: href });   // 눌러도 안 넘어가면 쇼핑 탭 주소로 직접
    shopTab = tabId;
  }
  if (!(await waitUrl(shopTab, /shopping\.naver\.com/, 20000))) {
    return { data: { error: "쇼핑 탭으로 들어가지 못했어요.", items: [], url: (await chrome.tabs.get(shopTab)).url }, shopTab };
  }
  await waitLoaded(shopTab); await human(3000, 5000);
  // 4) 화면을 건드리지 않고 읽기 (데이터가 없으면 그때만 화면 칸 읽기)
  let data = (await chrome.scripting.executeScript({ target: { tabId: shopTab }, func: collectNaverPassive }))[0].result;
  if ((data.items || []).length < 5 && !data.blocked && !data.login && !data.captcha) {
    data = (await chrome.scripting.executeScript({ target: { tabId: shopTab }, func: collectNaver }))[0].result;
    data.source = "screen";
  }
  return { data, shopTab };
}

async function runNaverHuman(run, kws, wantIncog) {
  // 키워드마다 새 탭: 네이버 메인 → 검색 → 쇼핑 탭 → 가격비교. 확인한 탭은 닫지 않고 남겨 둔다
  const w = { id: null, incog: wantIncog };
  const openTab = async () => { const id = await newSearchTab("https://www.naver.com/", w); await waitLoaded(id); return id; };
  log(`[네이버] 키워드마다 새 탭에서 네이버 메인 → 검색 → 쇼핑 탭 순서로 확인할게요. 확인한 탭은 그대로 남겨 둬요.`);
  for (let i = 0; i < kws.length; i++) {
    const kw = kws[i];
    log(`[네이버] (${i + 1}/${kws.length}) '${kw}' 새 탭에서 네이버 메인부터 검색 중...`);
    let tabId, res;
    try { tabId = await openTab(); res = await naverOneKeyword(tabId, kw); }
    catch (e) { log(`[네이버] '${kw}' 진행 중 오류: ${e.message}`, "err"); continue; }
    let { data, shopTab } = res;
    if (data.login && w.incog) {
      log("[네이버] 시크릿 창에서 로그인을 요구해서 일반 창으로 바꿀게요.", "err");
      w.incog = false; w.id = null;
      try { tabId = await openTab(); ({ data, shopTab } = await naverOneKeyword(tabId, kw)); } catch (e) {}
    }
    if (data.error) {
      log(`[네이버] '${kw}' ${data.error} (${data.url || ""})`, "err");
      try { await fetch(API + "/result", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: run, site: "naver", keyword: kw, incognito: w.incog, ...data }) }); } catch (e) {}
      if (i < kws.length - 1) await human(40000, 90000);
      continue;
    }
    if (data.captcha) {
      log("[네이버] ⚠️ 보안 확인이 떴어요. 앞으로 띄운 창에서 직접 풀어 주세요 (3분 기다려요)", "err");
      try { await chrome.tabs.update(shopTab, { active: true }); await chrome.windows.update((await chrome.tabs.get(shopTab)).windowId, { focused: true }); } catch (e) {}
      for (let k = 0; k < 60; k++) {
        await sleep(3000);
        try { const st = (await chrome.scripting.executeScript({ target: { tabId: shopTab }, func: collectNaverPassive }))[0].result; if (!st.captcha) { data = st; break; } } catch (e) {}
      }
    }
    // 우리 상품 썸네일: 데이터에 사진 주소가 있으면 그대로, 없을 때만 캡처
    if (data.source === "screen" && !data.blocked) await addShots(shopTab, data);
    try {
      await fetch(API + "/result", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: run, site: "naver", keyword: kw, incognito: w.incog, ...data }) });
    } catch (e) { log("순위 확인 프로그램과 연결이 끊겼어요.", "err"); break; }
    if (shopTab !== tabId) { try { await chrome.tabs.remove(tabId); } catch (e) {} }  // 쇼핑이 따로 열렸으면 빈 검색 탭만 정리
    if (data.blocked) { log("[네이버] 접속이 제한됐어요. 네이버 확인을 멈출게요. 며칠 쉬었다가 다시 해 주세요.", "err"); break; }
    log(`[네이버] '${kw}' 완료 (${(data.items || []).length}개 상품) — 탭은 남겨 뒀어요`, "ok");
    if (i < kws.length - 1) await human(40000, 90000);   // 사람처럼 40초~1분30초 불규칙 간격
  }
}

async function start(run, kws, sites, auto) {
  btn.disabled = true; logBox.innerHTML = "";
  try { OURS = await (await fetch(API + "/ours")).json(); } catch (e) {}
  let wantIncog = false;
  try { wantIncog = await chrome.extension.isAllowedIncognitoAccess(); } catch (e) {}
  log(wantIncog ? "웨일 시크릿 창에서 키워드마다 새 탭으로 검색할게요. (끝나도 탭은 남겨 둬요)" : "⚠️ 시크릿 창 사용이 허용되지 않아 일반 창으로 검색해요.", wantIncog ? "" : "err");
  log(`키워드 ${kws.length}개 × ${sites.map(s => SITES[s].label).join("·")} (차단을 피하려고 키워드 사이 쿠팡 40~80초, 네이버 1~2분씩 쉬어요)`);
  // 네이버는 CH님이 직접 하는 순서 그대로(시크릿 창 → 네이버 메인 → 검색 → 쇼핑 탭), 쿠팡은 시크릿 창 새 탭
  await Promise.all(sites.map(s => s === "naver" ? runNaverHuman(run, kws, wantIncog) : runSite(s, run, kws, wantIncog)));
  try { await fetch(API + "/done", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ run_id: run }) }); } catch (e) {}
  log("끝났어요! 순위 확인 프로그램 화면에 자동으로 반영돼요. 검색한 창·탭은 비교해 보시라고 남겨 뒀어요.", "ok");
  btn.disabled = false;
  if (auto) { await sleep(3000); try { const t = await chrome.tabs.getCurrent(); if (t) chrome.tabs.remove(t.id); } catch (e) {} }
}

btn.onclick = async () => {
  let job;
  try { job = await (await fetch(API + "/keywords")).json(); }
  catch (e) { log("순위 확인 프로그램에 연결하지 못했어요. run.bat 을 먼저 켜 주세요.", "err"); return; }
  start(job.run_id, job.keywords || [], ["naver", "coupang"], false);
};

// 순위 프로그램이 시킨 자동 실행
const q = new URLSearchParams(location.search);
if (q.get("auto") === "1") {
  document.title = "HGG 순위 확인 (자동)";
  start(q.get("run"), JSON.parse(q.get("kws") || "[]"), JSON.parse(q.get("sites") || '["naver"]'), true);
}
