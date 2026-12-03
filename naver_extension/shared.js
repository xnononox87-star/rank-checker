// 순위 확인 창(runner)과 H 버튼(background)이 같이 쓰는 함수들
const API = "http://127.0.0.1:8765";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function collectNaver() {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // 아래로 내려야 상품이 더 불러와져서, 맨 아래에서 상품 수가 더 안 늘 때까지 천천히 내린다
  const count = () => [...document.querySelectorAll("a, button, span, em, div, p")]
    .filter(el => /^\s*(신고하기|정보\s*수정\s*요청)\s*$/.test(el.textContent || "") && el.children.length <= 1).length;
  let last = -1, still = 0;
  for (let i = 0; i < 60 && still < 4; i++) {
    window.scrollBy(0, 700 + Math.random() * 400); await sleep(500 + Math.random() * 400);
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 50) {
      await sleep(900);
      const n = count();
      if (n === last) still++; else { still = 0; last = n; }
    }
  }
  window.scrollTo(0, 0);
  const text = document.body.innerText || "";
  const head = text.slice(0, 3000);
  const blocked = /접속이 일시적으로 제한|비정상적인 접근/.test(head);
  const login = /nid\.naver\.com/.test(location.host) || (!!document.querySelector('input[type="password"]') && /로그인/.test(head));
  const captcha = !blocked && !login && /보안 확인|자동입력 방지|영수증|정답을 입력|실제 사용자/.test(head);
  // '신고하기' 글자를 가진 가장 안쪽 요소 (앞에 종 모양 아이콘이 붙어 있어도 찾도록)
  const MK = /^\s*(신고하기|정보\s*수정\s*요청)\s*$/;
  const leafs = [...document.querySelectorAll("a, button, span, em, div, p")].filter(el =>
    MK.test(el.textContent || "") && ![...el.children].some(c => MK.test(c.textContent || "")));
  const boxes = [];
  for (const mk of leafs) {
    let box = mk;
    while (box.parentElement && box.parentElement !== document.body &&
           !leafs.some(o => o !== mk && box.parentElement.contains(o))) box = box.parentElement;
    if (!boxes.includes(box)) boxes.push(box);
  }
  boxes.sort((x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
  const SKIP = /^(톡톡|톡톡문의|문의|공유|찜하기|장바구니|구매하기|상세보기|N\+.*|네이버페이|오늘출발|도착보장|무료배송|구매정보|적립|쇼핑몰별 최저가|전체보기.*|광고.*|등록일.*|찜.*|리뷰.*|.*pay.*|포인트.*|배송비.*|무료|최저|원|[\d,.]+원?|[\d.]+%.*|\(.*\)|★.*|구성 별 정보.*|판매처.*|신고하기|정보\s*수정\s*요청|.*>.*)$/i;
  const srcOf = i => [i.currentSrc, i.src, i.dataset && i.dataset.src, i.getAttribute("data-src")].find(u => u && /^https?:/.test(u)) || "";
  const items = boxes.map((box, idx) => {
    box.setAttribute("data-hgg-idx", String(idx));
    const alts = [...box.querySelectorAll("img[alt]")].map(i => i.alt).filter(Boolean).join("\n");
    const lines = (box.innerText || "").split("\n").map(l => l.trim()).filter(Boolean);
    const links = [...box.querySelectorAll("a")].map(a => (a.innerText || "").trim()).filter(t => t.length >= 8 && !/신고|수정요청|구매정보|전체보기/.test(t));
    const title = links[0] || lines.find(l => l.length >= 10) || "";
    const mi = lines.findIndex(l => /^(신고하기|정보\s*수정\s*요청)$/.test(l) || /신고하기$/.test(l));
    const after = mi >= 0 ? lines.slice(mi + 1) : [];
    const catalog = after.includes("쇼핑몰별 최저가");
    const names = after.map(l => l.replace(/\s*[\d,]+원?$/, "").trim()).filter(l => l && !SKIP.test(l) && l.length <= 30);
    const im = [...box.querySelectorAll("img")].find(i => srcOf(i) && !/icon|logo|badge|npay/i.test(srcOf(i)));
    // 판매처가 글자 없이 로고 이미지로만 나오면 그 이미지 이름(alt)을 판매처로
    const logoAlt = [...box.querySelectorAll("img[alt]")].map(i => (i.alt || "").trim())
      .find(a => a && a !== title && a.length <= 30 && !/톡톡|npay|네이버페이|배지|badge|아이콘/i.test(a)) || "";
    return { title, mall: catalog ? "" : (names[0] || logoAlt), mall_list: catalog ? names.join("\n") : "",
             text: lines.join("\n").slice(0, 1500), alts, idx, img: im ? srcOf(im) : "" };
  }).filter(it => it.title);
  const images = [...document.querySelectorAll("img")].map(i => ({ src: srcOf(i), alt: i.alt || "",
    text: ((i.closest("li, [class*=item]") || i.parentElement || {}).innerText || "").slice(0, 300) })).filter(x => x.src).slice(0, 300);
  return { text: text.slice(0, 60000), blocked, captcha, login, url: location.href, items, images };
}

// 네이버 가격비교를 화면을 건드리지 않고 읽기: 페이지에 이미 들어 있는 상품 데이터(__NEXT_DATA__)를 그대로 읽는다
function collectNaverPassive() {
  const text = document.body ? (document.body.innerText || "") : "";
  const head = text.slice(0, 3000);
  const blocked = /접속이 일시적으로 제한|비정상적인 접근/.test(head);
  const login = /nid\.naver\.com/.test(location.host) || (!!document.querySelector('input[type="password"]') && /로그인/.test(head));
  const captcha = !blocked && !login && /보안 확인|자동입력 방지|영수증|정답을 입력|실제 사용자/.test(head);
  let items = [];
  try {
    const el = document.getElementById("__NEXT_DATA__");
    const root = el ? JSON.parse(el.textContent) : null;
    // 상품 목록처럼 생긴 배열(상품명·판매처가 들어 있는 객체 여러 개)을 찾아 가장 긴 것을 쓴다
    let best = [];
    const seen = new Set();
    const walk = (o, d) => {
      if (!o || typeof o !== "object" || d > 14 || seen.has(o)) return;
      seen.add(o);
      if (Array.isArray(o)) {
        const prods = o.map(x => (x && x.item) ? x.item : x).filter(x => x && typeof x === "object" && (x.productTitle || x.productName));
        if (prods.length >= 5 && prods.length > best.length) best = prods;
        o.forEach(x => walk(x, d + 1));
      } else Object.values(o).forEach(x => walk(x, d + 1));
    };
    walk(root, 0);
    items = best.map(p => {
      const malls = [];
      for (const k of ["lowMallList", "mallInfoCache", "lowMallInfo", "mallList"]) {
        const v = p[k];
        if (Array.isArray(v)) v.forEach(m => m && (m.name || m.mallName) && malls.push(m.name || m.mallName));
      }
      return { title: (p.productTitle || p.productName || "").replace(/<[^>]+>/g, ""),
               mall: p.mallName || (p.mallInfo && p.mallInfo.name) || "",
               mall_list: malls.join("\n"),
               text: [p.productTitle, p.productName, p.mallName, p.brand, p.maker,
                      (p.lowPrice || p.price) ? `${p.lowPrice || p.price}원` : "",
                      p.reviewCount != null ? `리뷰 ${p.reviewCount}` : "",
                      p.purchaseCnt != null ? `구매 ${p.purchaseCnt}` : "",
                      p.keepCnt != null ? `찜 ${p.keepCnt}` : "",
                      p.scoreInfo ? `평점 ${p.scoreInfo}` : ""].filter(Boolean).join("\n"),
               ad: !!(p.adId || p.adcrUrl), img: p.imageUrl || p.productImageUrl || "", alts: "" };
    });
  } catch (e) {}
  // 화면에 이미 그려진 상품 칸 수(스크롤 없이)
  const domCount = [...document.querySelectorAll("a, button, span, em, div, p")]
    .filter(el => /^\s*(신고하기|정보\s*수정\s*요청)\s*$/.test(el.textContent || "") && el.children.length <= 1).length;
  return { text: text.slice(0, 60000), blocked, captcha, login, url: location.href, items, domCount, source: "data" };
}

// 쿠팡: 상품 칸이 가장 많이 모여 있는 목록 = 검색 결과 본문 (배너·추천 줄은 뺀다), 왼쪽 위부터 순서대로
async function collectCoupang() {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 25; i++) {
    window.scrollBy(0, 900 + Math.random() * 500); await sleep(450 + Math.random() * 450);
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 50) break;
  }
  window.scrollTo(0, 0);
  const text = document.body.innerText || "";
  const blocked = /Access Denied|접근이 차단|비정상적인|사용권한이 없습니다/.test(text.slice(0, 2000)) || /denied/i.test(document.title);
  const cards = new Map();
  for (const a of document.querySelectorAll('a[href*="/vp/products/"]')) {
    const card = a.closest("li") || a.parentElement;
    if (!card || cards.has(card)) continue;
    // 화면에 실제로 보이는 상품 칸만 (숨겨진 빈 칸·자리표시 칸은 순위에서 뺀다)
    const r = card.getBoundingClientRect();
    const cs = getComputedStyle(card);
    if (r.width < 50 || r.height < 50 || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
    if (!/[\d,]+\s*원/.test(card.innerText || "")) continue;   // 가격이 없는 칸은 상품이 아님
    cards.set(card, a);
  }
  const groups = new Map();
  for (const c of cards.keys()) { const p = c.parentElement; if (!groups.has(p)) groups.set(p, []); groups.get(p).push(c); }
  let mainParent = null, max = 0;
  for (const [p, g] of groups) if (g.length > max) { max = g.length; mainParent = p; }
  let lists = mainParent ? [mainParent] : [];
  const gp = mainParent && mainParent.parentElement;
  if (gp) {
    const sibs = [...gp.children].filter(el => el !== mainParent && el.tagName === mainParent.tagName &&
      el.className === mainParent.className && groups.has(el) && groups.get(el).length >= 2);
    if (sibs.length) lists = [...gp.children].filter(el => el === mainParent || sibs.includes(el));
  }
  const srcOf = i => [i.currentSrc, i.src, i.dataset && i.dataset.src, i.getAttribute("data-src")].find(u => u && /^(https?:)?\/\//.test(u)) || "";
  const items = [];
  for (const l of lists) for (const box of l.children) {
    if (!cards.has(box)) continue;
    const a = cards.get(box);
    const m = a.href.match(/\/vp\/products\/(\d+)/) || [null, ""];
    const ids = [m[1]];
    for (const k of ["itemId", "vendorItemId"]) { const mm = a.href.match(new RegExp(k + "=(\\d+)")); if (mm) ids.push(mm[1]); }
    const t = (box.innerText || "").trim();
    const nameEl = box.querySelector('.name, [class*="productName"], [class*="ProductUnit_productName"], [class*="title"]');
    const name = (nameEl ? nameEl.innerText.trim() : "") || (t.split("\n").find(x => x.trim().length > 8) || "").trim();
    const priceM = t.match(/([\d,]+)\s*원/);
    const im = [...box.querySelectorAll("img")].find(i => srcOf(i));
    let img = im ? srcOf(im) : "";
    if (img.startsWith("//")) img = "https:" + img;
    box.setAttribute("data-hgg-idx", String(items.length));
    items.push({ idx: items.length, product_id: m[1], ids, name, price: priceM ? priceM[1] : "", img,
                 text: t.slice(0, 500), alts: [...box.querySelectorAll("img[alt]")].map(i => i.alt).filter(Boolean).join("\n") });
  }
  return { blocked, url: location.href, items };
}

// ---------------------------------------------------------------- 우리 상품 칸 캡처 (썸네일)
let OURS = { brands: [], ids: [] };
const norm = x => (x || "").replace(/\s+/g, "").toLowerCase();
function isOurs(it) {
  const t = norm([it.title, it.name, it.mall, it.mall_list, it.text, it.alts].join(" "));
  return OURS.brands.some(b => b && t.includes(norm(b))) || (it.ids || []).some(id => OURS.ids.includes(id));
}
let capLock = Promise.resolve();
function withLock(fn) { const p = capLock.then(fn, fn); capLock = p.catch(() => {}); return p; }

async function captureItem(tabId, idx) {
  return withLock(async () => {
    try {
      const tab = await chrome.tabs.get(tabId);
      await chrome.windows.update(tab.windowId, { focused: true });   // 가려진 창은 화면이 안 그려져서 잠깐 앞으로
      const r = (await chrome.scripting.executeScript({ target: { tabId }, args: [idx], func: (i) => {
        const el = document.querySelector(`[data-hgg-idx="${i}"]`);
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const b = el.getBoundingClientRect();
        return { x: b.left, y: b.top, w: b.width, h: b.height, dpr: window.devicePixelRatio || 1 };
      } }))[0].result;
      if (!r) return "";
      await sleep(900);
      const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 80 });
      const bmp = await createImageBitmap(await (await fetch(shot)).blob());
      const side = Math.min(r.w, r.h);              // 칸의 왼쪽 위 정사각형 = 상품 사진 자리
      const c = new OffscreenCanvas(180, 180);
      c.getContext("2d").drawImage(bmp, r.x * r.dpr, Math.max(0, r.y) * r.dpr, side * r.dpr, side * r.dpr, 0, 0, 180, 180);
      const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.8 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = ""; for (let k = 0; k < bytes.length; k += 8192) bin += String.fromCharCode(...bytes.subarray(k, k + 8192));
      return "data:image/jpeg;base64," + btoa(bin);
    } catch (e) { return ""; }
  });
}

async function addShots(tabId, data) {
  // 사진 주소가 있으면 그 사진을 그대로 쓰고, 창을 앞으로 띄워 캡처하지 않는다 (다른 일 하는 데 방해되지 않게)
  let captured = false;
  for (const it of (data.items || [])) {
    if (!isOurs(it)) continue;
    it.ours_js = true;
    if (it.img && /^https?:/.test(it.img)) continue;
    it.shot = await captureItem(tabId, it.idx);
    captured = true;
  }
  if (captured) { try { await chrome.scripting.executeScript({ target: { tabId }, func: () => window.scrollTo(0, 0) }); } catch (e) {} }
}

// ---------------------------------------------------------------- 실행
