'use strict';
// Parser, special-character and failure/recovery regression tests (synthetic data only, no network).
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.resolve(__dirname, '..'); const { parseListing, normPath } = require('../builder/lib/discover'); const { decode } = require('../builder/lib/html'); const E = require('../engine/au-search-engine.js');
const { makeDataset } = require('./lib/mockdata'); const { createMock } = require('./lib/mocksite');
const R = []; const rec = (n, ok, d) => { R.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d && !ok ? ' :: ' + d : '')); };
const build = (base, out) => new Promise(res => { const p = cp.spawn(process.execPath, [path.join(root, 'builder', 'build_index.js'), '--base', base, '--out', out, '--pace', '0'], { stdio: ['ignore', 'pipe', 'pipe'] }); let o = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d); p.on('close', code => res({ code, o })); });
const page = lit => '<html><script>x={"blogPostListing":"' + lit + '"}</script></html>';
const lit = obj => JSON.stringify(JSON.stringify(obj)).slice(1, -1).replace(/'/g, "\\'").replace(/</g, '\\x3c');
const HARD = 'Here\'s "the" ‘old’ “town” & <Psyrrí> é ü Αθήνα &amp; C:\\x \u2028 end';
(async () => {
  const one = parseListing(page(lit({ posts: [{ id: 1, name: HARD, path: '/a' }], pagination: { total: 1 } })));
  rec('P1 quotes, apostrophes, ampersand, accents, Greek, backslash, \\x and line separator survive', !!one && one.posts[0].name === HARD, JSON.stringify(one));
  const esc2 = parseListing(page('{\\x22posts\\x22:[{\\x22path\\x22:\\x22\\/b\\x22,\\x22name\\x22:\\x22\\u0391\\x22}]}'));
  rec('P2 \\x22, \\/ and \\u escapes', !!esc2 && esc2.posts[0].path === '/b' && esc2.posts[0].name === 'Α');
  for (const [n, h] of [['no data', '<html></html>'], ['truncated literal', '<html>"blogPostListing":"{\\"posts'], ['invalid JSON', page('{oops')], ['posts missing', page(lit({ pagination: {} }))], ['post without path', page(lit({ posts: [{ id: 1 }] }))], ['null post', page(lit({ posts: [null] }))]]) rec('P3 malformed source rejected: ' + n, parseListing(h) === null);
  rec('P4 bad % sequence in a path does not throw', normPath('/100%') === '/100%');
  rec('P5 entities decoded once', decode('here&apos;s &quot;x&quot; &amp;amp; &Eacute;&eacute;&euml;&#39;&#x391;') === 'here\'s "x" &amp; Ééë\'Α');

  const ds = makeDataset(120, 11); const a = ds.arts;
  a[119].title = 'Here\'s the newest "Plaka" & Anafiotika guide'; a[119].desc = 'Don\'t miss Psyrrí & the “old” town'; a[0].title = 'L\'ancien café — Αθήνα walk'; a[0].secs[1].paras[0] += ' Ακρόπολη and Psyrrí.';
  const m = createMock(ds); const base = await m.listen(); const out = path.join(root, 'qa', 'parser_idx'); fs.rmSync(out, { recursive: true, force: true });
  const man = () => JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')); const idx = () => JSON.parse(fs.readFileSync(path.join(out, man().file), 'utf8'));
  let b = await build(base, out); const ix = b.code === 0 ? idx() : { docs: [] };
  rec('D1 120 articles with special characters all indexed, no duplicates', b.code === 0 && ix.docs.length === 120 && new Set(ix.docs.map(d => d.p)).size === 120, b.o.slice(-400));
  const d = id => ix.docs.find(x => x.id === id) || {};
  rec('D2 titles and descriptions are stored unencoded', d(a[119].id).t === a[119].title && d(a[119].id).d === a[119].desc && d(a[0].id).t === a[0].title, JSON.stringify(d(a[119].id)));
  if (b.code === 0) { const eng = E.load(ix); const hit = (q, id) => eng.search(q).results.some(r => r.doc.id === id);
    rec('D3 search finds them: apostrophe word, accent-free query, Greek', hit('plaka anafiotika', a[119].id) && hit('psyrri', a[0].id) && hit('Αθήνα', a[0].id) && hit('Ακροπολη', a[0].id)); }
  const good = () => fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'); let g = good();
  const same = () => { const x = JSON.parse(good()), y = JSON.parse(g); return x.sha256 === y.sha256 && x.generation === y.generation; };
  m.S.ctl.fail500.add('/blog-search'); b = await build(base, out); rec('F1 search feed down: build fails, index kept', b.code === 3 && same(), b.o.slice(-200)); m.S.ctl.fail500.clear();
  m.S.ctl.listing500At = 2; b = await build(base, out); rec('F2 listing page 2 down: build fails, index kept', b.code === 3 && same(), b.o.slice(-200)); m.S.ctl.listing500At = 0;
  m.S.ctl.truncate = a[50].slug; b = await build(base, out); rec('F3 truncated article page: build rejected, index kept', b.code === 2 && same() && /incomplete/.test(b.o), b.o.slice(-200)); m.S.ctl.truncate = null;
  m.ops.publish({ id: 9400001, slug: '/future-one', title: 'It\'s the next one', desc: 'New & "fresh"', ts: Date.now(), cat: ds.CATS[0], img: '', secs: [{ h: '', paras: ['zyzzyva lanes '.repeat(40)] }], cta: 'x' });
  b = await build(base, out); rec('F4 after recovery a newly published article is picked up automatically', b.code === 0 && idx().docs.length === 121 && E.load(idx()).search('zyzzyva').results[0].doc.p === '/future-one', b.o.slice(-300));
  m.ops.unpublish(9400001); b = await build(base, out); rec('F5 an unpublished article leaves the index', b.code === 0 && idx().docs.length === 120 && !idx().docs.some(x => x.p === '/future-one'));
  await m.close(); console.log('FAILS', R.filter(x => !x).length); process.exitCode = R.every(Boolean) ? 0 : 1;
})();
