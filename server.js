// Полка игр: сервер для ноутбука. Без зависимостей, нужен Node.js 18+.
const http = require('http'), fs = require('fs/promises'), path = require('path'), crypto = require('crypto'), os = require('os');
const ROOT = __dirname, PORT = +process.env.PORT || 3000;
const PASS = process.env.ADMIN_PASSWORD || '';
const TOKEN = process.env.GITHUB_TOKEN || '', REPO = process.env.GITHUB_REPO || '';
const BRANCH = process.env.GITHUB_BRANCH || 'main', API = process.env.GITHUB_API || 'https://api.github.com';
const MAX = 6 * 1024 * 1024, RAMP = ' .:-=+*#%@';
const MIME = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const GH_ON = !!(TOKEN && REPO);

let chain = Promise.resolve();
const lock = fn => { const r = chain.then(fn); chain = r.catch(() => {}); return r; };

const readList = async () => { try { const a = JSON.parse(await fs.readFile(path.join(ROOT, 'games.json'), 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; } };
const writeList = a => fs.writeFile(path.join(ROOT, 'games.json'), JSON.stringify(a, null, 1) + '\n');

async function gh(method, p, body) {
  const r = await fetch(`${API}/repos/${REPO}/contents/${p}` + (method === 'GET' ? `?ref=${encodeURIComponent(BRANCH)}` : ''), {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'game-shelf', 'Content-Type': 'application/json' }
  });
  let json = {}; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
async function ghPut(p, content, message) {
  const g = await gh('GET', p);
  const r = await gh('PUT', p, { message, content: Buffer.from(content).toString('base64'), branch: BRANCH, sha: g.status === 200 ? g.json.sha : undefined });
  if (r.status >= 300) throw new Error(r.json.message || ('GitHub ' + r.status));
}
async function ghDel(p, message) {
  const g = await gh('GET', p); if (g.status !== 200) return;
  const r = await gh('DELETE', p, { message, sha: g.json.sha, branch: BRANCH });
  if (r.status >= 300) throw new Error(r.json.message || ('GitHub ' + r.status));
}

const TR = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'c',ч:'ch',ш:'sh',щ:'sch',ы:'y',э:'e',ю:'yu',я:'ya' };
const slugOf = t => (t.toLowerCase().split('').map(c => TR[c] ?? c).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'game') + '-' + Date.now().toString(36);
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const str = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';

function body(req) {
  return new Promise((res, rej) => {
    let n = 0; const c = [];
    req.on('data', d => { n += d.length; if (n > MAX) { rej(new Error('Файл слишком большой (больше 6 МБ).')); req.destroy(); } else c.push(d); });
    req.on('end', () => { try { res(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch { rej(new Error('Не получилось прочитать запрос.')); } });
    req.on('error', rej);
  });
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function auth(b) {
  if (!PASS) throw new Error('На сервере не задан ADMIN_PASSWORD.');
  if (typeof b.password !== 'string' || !same(b.password, PASS)) { await new Promise(r => setTimeout(r, 600)); throw new Error('Неверный пароль.'); }
}

async function addGame(b) {
  await auth(b);
  const t = str(b.t, 40); if (!t) throw new Error('Нужно название.');
  if (typeof b.html !== 'string' || !b.html.trim()) throw new Error('Нужен файл игры.');
  const slug = slugOf(t), f = `games/${slug}.html`;
  const e = { t, kind: str(b.kind, 40) || 'Игра', d: str(b.d, 300) || 'Игра, добавленная на полку.', how: str(b.how, 80) || 'Смотри в самой игре', f };
  if (Array.isArray(b.ascii)) {
    const a = b.ascii.slice(0, 36).map(l => String(l).slice(0, 64).split('').filter(c => RAMP.includes(c)).join(''));
    if (a.length) e.ascii = a;
  }
  return lock(async () => {
    await fs.writeFile(path.join(ROOT, f), b.html);
    const list = await readList(); list.push(e); await writeList(list);
    let github = 'off', warning = '';
    if (GH_ON) {
      try { await ghPut(f, b.html, `Добавлена игра: ${t}`); await ghPut('games.json', JSON.stringify(list, null, 1) + '\n', `Список игр: +${t}`); github = 'ok'; }
      catch (err) { github = 'fail'; warning = err.message; }
    }
    return { ok: true, github, warning };
  });
}

async function delGame(b) {
  await auth(b);
  const f = str(b.f, 80);
  if (!/^games\/[a-z0-9-]+\.html$/.test(f)) throw new Error('Такую игру удалить нельзя.');
  return lock(async () => {
    const list = await readList(), i = list.findIndex(g => g.f === f);
    if (i < 0) throw new Error('Эта игра добавлена не через форму, удалять её нужно вручную.');
    const [g] = list.splice(i, 1); await writeList(list);
    await fs.rm(path.join(ROOT, f), { force: true });
    let github = 'off', warning = '';
    if (GH_ON) {
      try { await ghDel(f, `Удалена игра: ${g.t}`); await ghPut('games.json', JSON.stringify(list, null, 1) + '\n', `Список игр: -${g.t}`); github = 'ok'; }
      catch (err) { github = 'fail'; warning = err.message; }
    }
    return { ok: true, github, warning };
  });
}

async function serveIndex(res) {
  const h = (await fs.readFile(path.join(ROOT, 'index.html'), 'utf8')).replace('<!--SERVER-->', '<script>window.SERVER_MODE=true;</script>');
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }); res.end(h);
}

http.createServer(async (req, res) => {
  try {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (req.method === 'POST' && (u === '/api/add' || u === '/api/delete')) {
      const b = await body(req);
      return send(res, 200, await (u === '/api/add' ? addGame(b) : delGame(b)));
    }
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Метод не поддерживается.' });
    if (u === '/' || u === '/index.html') return await serveIndex(res);
    if (u === '/games.json') return send(res, 200, await readList());
    if (/^\/(games|images)\/[\w.\-]+$/.test(u)) {
      const data = await fs.readFile(path.join(ROOT, u));
      res.writeHead(200, { 'Content-Type': MIME[path.extname(u).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(data);
    }
    res.writeHead(404); res.end('Не найдено');
  } catch (err) {
    if (err.code === 'ENOENT') { res.writeHead(404); return res.end('Не найдено'); }
    send(res, 200, { ok: false, error: err.message || 'Ошибка сервера.' });
  }
}).listen(PORT, () => {
  console.log(`Полка игр: http://localhost:${PORT}`);
  for (const l of Object.values(os.networkInterfaces()).flat()) if (l && l.family === 'IPv4' && !l.internal) console.log(`Для друзей в одной Wi-Fi сети: http://${l.address}:${PORT}`);
  console.log(PASS ? 'Пароль задан.' : 'ВНИМАНИЕ: ADMIN_PASSWORD не задан, добавлять игры нельзя.');
  console.log(GH_ON ? `GitHub: ${REPO}, ветка ${BRANCH}` : 'GitHub не подключён: игры сохраняются только на ноутбуке.');
});
