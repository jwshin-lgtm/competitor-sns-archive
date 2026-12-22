// 사이트의 JPG·PDF 버튼과 "메시지 만들기"를 화면 없는 Edge에서 실행해 파일로 저장한다.
// 사용: node tools/make_report.js <저장 폴더> [사이트 주소]
// 직접 누른 "제외"는 그 브라우저에만 있으므로 반영되지 않고, 기본 규칙(지난 보고 광고 제외)만 적용된다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// --publish: 글을 저장소 최상위 message.txt 로도 쓴다. 커밋·푸시하면 공개 주소에서 그대로 읽을 수 있다(dot 발송용).
const PUBLISH = process.argv.includes('--publish');
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const OUT = path.resolve(ARGS[0] || 'share/slack');
const URL_ = ARGS[1] || 'https://jwshin-lgtm.github.io/competitor-sns-archive/';
const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(fs.existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE_SCRIPT = `(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 100 && !(window.html2canvas && window.jspdf && document.querySelector('#grid .card')); i++) await sleep(300);
  if (!window.html2canvas || !window.jspdf) throw new Error('PDF/JPG 라이브러리를 불러오지 못했어요');
  const blobs = [];
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { blobs.push(b); return make(b); };
  HTMLAnchorElement.prototype.click = function () { if (!this.download) return HTMLElement.prototype.click.call(this); };
  let failed = null;
  window.alert = (m) => { failed = m; };
  window.confirm = () => false;
  const b64 = (blob) => new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result.split(',')[1]); f.readAsDataURL(blob); });
  async function run(id) {
    blobs.length = 0;
    const btn = document.getElementById(id);
    if (btn.disabled) throw new Error('담을 콘텐츠가 없어요');
    btn.click();
    for (let i = 0; i < 400 && !blobs.length && !failed; i++) await sleep(300);
    if (failed) throw new Error(failed);
    if (!blobs.length) throw new Error(id + ' 결과가 만들어지지 않았어요');
    return b64(blobs[0]);
  }
  const jpg = await run('jpg-btn');
  const pdf = await run('pdf-btn');
  document.getElementById('slack-btn').click();
  const text = document.getElementById('slack-text').value;
  document.getElementById('slack-close-btn').click();
  return { jpg, pdf, text, count: document.getElementById('sel-count').textContent, period: document.getElementById('f-period').value };
})()`;

async function main() {
  if (!EDGE) throw new Error('Edge/Chrome을 찾지 못했어요');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'snsreport-'));
  const browser = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(200);
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('브라우저 연결 실패')); });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    };
    const send = (method, params) => new Promise((res, rej) => {
      const n = ++id;
      waiting.set(n, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    await send('Page.enable', {});
    await send('Page.navigate', { url: URL_ + '?t=' + Date.now() });
    await sleep(4000);
    const r = await send('Runtime.evaluate', { expression: PAGE_SCRIPT, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    const v = r.result.value;
    const d = new Date();
    const code = String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    fs.mkdirSync(OUT, { recursive: true });
    const files = [[code + '_SNS모니터링.jpg', Buffer.from(v.jpg, 'base64')], [code + '_SNS모니터링.pdf', Buffer.from(v.pdf, 'base64')], ['안내.txt', v.text]];
    for (const [name, data] of files) fs.writeFileSync(path.join(OUT, name), data);
    if (PUBLISH) {
      // 머리말 날짜는 만든 날이 아니라 그 주의 화요일(발송일)로 고정한다
      const tue = new Date(d.getFullYear(), d.getMonth(), d.getDate() + ((2 - d.getDay() + 7) % 7));
      const stamp = String(tue.getFullYear()).slice(2) + '.' + String(tue.getMonth() + 1).padStart(2, '0') + '.' + String(tue.getDate()).padStart(2, '0');
      const target = path.join(__dirname, '..', 'message.txt');
      fs.writeFileSync(target, v.text.replace(/\(\d{2}\.\d{2}\.\d{2}\)/, '(' + stamp + ')') + '\n');
      console.log(target);
    }
    console.log('기간 ' + v.period + ' · ' + v.count + '건');
    for (const [name] of files) console.log(path.join(OUT, name) + ' (' + Math.round(fs.statSync(path.join(OUT, name)).size / 1024) + 'KB)');
    await send('Browser.close', {}).catch(() => {});
  } finally {
    if (ws) ws.close();
    await sleep(1500);
    browser.kill();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* 임시 프로필이 잠겨 있으면 남겨 둔다 */ }
  }
}

main().catch((e) => { console.error('실패: ' + e.message); process.exit(1); });
