import { chromium } from 'playwright';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

const out = process.argv[2] || '/downloads/delete-btn-preview.png';

const db = new PGlite();
await db.exec(await readFile(new URL('./fixture-schema.sql', import.meta.url), 'utf8'));
await db.exec(await readFile(new URL('../db/001-comp-formats.sql', import.meta.url), 'utf8'));
await db.exec(`set fixture.coach='yes';`);
const read = async (q, args = []) => (await db.query(q, args)).rows;

// Fixture: one live comp (2 classes) and one setup comp (8 classes), like the real CDM list
const [live] = await read(`insert into events(name,round,status) values ('Competicao Teste','Final','live') returning id`);
await read(`insert into comps(event_id,name,category,round,is_active)
  select $1,'Competicao Teste',c,'Final',true from (values ('U13 M'),('U13 F')) v(c)`, [live.id]);
const [setup] = await read(`insert into events(name,round,status) values ('4ª Open CDM','Final','setup') returning id`);
await read(`insert into comps(event_id,name,category,round,is_active)
  select $1,'4ª Open CDM',c,'Final',false from (values ('U11 M'),('U13 M'),('U13 F'),('U15 M'),('U15 F'),('U17 M'),('U19 M'),('U19 F')) v(c)`, [setup.id]);
// a couple of athletes so the chips show counts like the real screen
await read(`insert into people(name) values ('Test Alex'),('Test Bea'),('Test Cam'),('Test Dani')`);
await read(`insert into athletes(comp_id,name,order_index,person_id)
  select c.id, p.name, row_number() over (partition by c.id order by p.name), p.id
  from comps c join people p on p.name in ('Test Alex','Test Bea')
  where c.category in ('U11 M','U13 M','U15 M','U17 M','U19 M') and c.event_id=$1
  limit 5`, [setup.id]);

const server = createServer(async (req, res) => {
  try {
    const file = req.url === '/' ? 'index.html' : req.url.split('?')[0].slice(1);
    const data = await readFile(resolve('docs', file));
    res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(data);
  } catch { res.statusCode = 404; res.end('Missing'); }
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
const errors = []; page.on('pageerror', err => errors.push(String(err)));
page.setDefaultTimeout(7000);
await page.route('**/*', r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort());
await page.route('**/rest/v1/**', async r => {
  const req = r.request(), u = new URL(req.url()), tbl = u.pathname.split('/').at(-1), val = (k) => u.searchParams.get(k)?.replace(/^eq\./, '') || null;
  const body = req.postDataJSON() || {}; const admin = req.headers()['x-coach-pin'] === '1234';
  const response = (json, status = 200) => r.fulfill({ status, json: json ?? null, headers: { 'access-control-allow-origin': '*' } });
  try {
    let rows = [];
    if (tbl === 'coach_ok') return response(admin);
    if (tbl === 'comps' && req.method() === 'PATCH') return response([]);
    if (tbl === 'events' && req.method() === 'PATCH') return response(null);
    if (tbl === 'comps') rows = await read(`select c.*,jsonb_build_array(jsonb_build_object('count',(select count(*) from athletes a where a.comp_id=c.id))) athletes, jsonb_build_array(jsonb_build_object('count',(select count(*) from class_boulders b where b.comp_id=c.id))) class_boulders, to_jsonb(e) events from comps c join events e on e.id=c.event_id order by c.created_at`);
    else if (tbl === 'athletes') rows = await read(`select * from athletes where ($1::uuid is null or comp_id=$1) order by order_index`, [val('comp_id')]);
    else if (tbl === 'class_boulders') rows = [];
    else if (tbl === 'boulders') rows = [];
    else if (tbl === 'people') rows = await read('select * from people');
    else if (tbl === 'comp_format_rounds') rows = [];
    else if (tbl === 'app_settings') return response([{ value: 'true' }]);
    else if (tbl === 'get_event_judge_code') return response(null);
    else if (tbl === 'results') rows = [];
    return response(rows);
  } catch (e) { return response({ message: String(e) }, 500); }
});

await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.getByRole('tab', { name: 'Admin', exact: true }).click();
await page.locator('input[type=password]').fill('1234');
await page.getByRole('button', { name: 'Open admin tools', exact: true }).click();
await page.getByRole('tab', { name: 'People', exact: true }).waitFor();
await page.getByRole('tab', { name: 'Comps', exact: true }).last().click();
await page.getByRole('button', { name: /4ª Open CDM/ }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: out });
if (errors.length) { console.log('PAGE ERRORS:', errors); process.exitCode = 1; }
console.log('saved', out);
await browser.close(); server.close(); await db.close();
