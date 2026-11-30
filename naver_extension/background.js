importScripts("shared.js");

// H 버튼:
//  - 네이버 가격비교·쿠팡 검색 화면에서 누르면 → 지금 보고 있는 화면을 읽어서 순위 프로그램에 보낸다 (반자동)
//  - 다른 화면에서 누르면 → 순위 확인 창을 연다
function badge(text, color) {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}
async function handleClick(tab) {
  const u = tab.url || "";
  const isN = /search\.shopping\.naver\.com\/(search|ns)/.test(u);
  const isC = /coupang\.com\/np\/search/.test(u);
  if (!isN && !isC) { chrome.tabs.create({ url: chrome.runtime.getURL("runner.html") }); return; }
  const site = isN ? "naver" : "coupang";
  let kw = "";
  try { kw = new URL(u).searchParams.get(isN ? "query" : "q") || ""; } catch (e) {}
  badge("…", "#888");
  try { OURS = await (await fetch(API + "/ours")).json(); }
  catch (e) { badge("off", "#c00"); return; }     // 순위 프로그램(run.bat)이 꺼져 있음
  try {
    const data = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: isN ? collectNaver : collectCoupang }))[0].result;
    await addShots(tab.id, data);
    const d = new Date(), p = n => String(n).padStart(2, "0");
    const run = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_999999`;   // 오늘 반자동 확인은 한 묶음
    await fetch(API + "/result", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_id: run, site, keyword: kw, manual: true, incognito: tab.incognito, ...data }) });
    await fetch(API + "/done", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ run_id: run }) });
    badge(String((data.items || []).filter(isOurs).length || "✓"), "#0a7a3b");
  } catch (e) { badge("!", "#c00"); }
  setTimeout(() => badge(""), 8000);
}
chrome.action.onClicked.addListener(handleClick);

// 순위 프로그램에서 [순위 확인 시작]을 누르면 자동으로 네이버 확인을 시작한다 (15초마다 확인)
function ensureAlarm() { chrome.alarms.create("poll", { periodInMinutes: 0.25 }); }
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
ensureAlarm();

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== "poll") return;
  // 프로그램이 업데이트돼서 폴더의 확장 파일이 새것이면 스스로 새로고침 (↻ 안 눌러도 됨)
  try {
    const v = (await (await fetch(API + "/ext_version")).json()).version;
    const running = await chrome.tabs.query({ url: chrome.runtime.getURL("runner.html") + "*" });
    if (v && v !== chrome.runtime.getManifest().version && running.length === 0) {
      const { tried } = await chrome.storage.local.get("tried");
      if (tried !== v) { await chrome.storage.local.set({ tried: v }); chrome.runtime.reload(); return; }
    }
  } catch (e) {}
  try {
    const j = await (await fetch(API + "/pending")).json();
    if (j && j.run_id) {
      const url = chrome.runtime.getURL("runner.html") + "?auto=1&run=" + j.run_id +
        "&kws=" + encodeURIComponent(JSON.stringify(j.keywords || [])) +
        "&sites=" + encodeURIComponent(JSON.stringify(j.sites || ["naver"]));
      chrome.tabs.create({ url, active: false });
    }
  } catch (e) { /* 순위 프로그램이 꺼져 있으면 아무것도 안 함 */ }
});
