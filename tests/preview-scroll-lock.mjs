import { chromium } from 'playwright';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const db=new PGlite();
for(const p of ['./fixture-schema.sql','../db/001-comp-formats.sql','../db/003-advance-scored-defaults.sql']) await db.exec(await readFile(new URL(p,import.meta.url),'utf8'));
await db.exec(`set fixture.coach='yes';
insert into people(name) values ('Test Alex'),('Test Bea'),('Test Cam'),('Test Dani');
alter table people add column first_name text, add column last_name text;
update people set first_name='Test',last_name=split_part(name,' ',2);`);
const read=async(q,args=[]) => (await db.query(q,args)).rows;
const call=async(name,p)=> (await read(`select ${name}(${p.map((_,i)=>'$'+(i+1)).join(',')}) val`,p))[0].val;
const f=await call('admin_create_comp_format',['Sample linked rounds',2026,JSON.stringify([{advance_to:2,classes:[{category:'U13 M',count:2},{category:'U15 M',count:4}]},{advance_to:1,classes:[{category:'U13 M',count:2},{category:'U15 M',count:3}]},{advance_to:null,classes:[{category:'U13 M',count:1},{category:'U15 M',count:2}]}]),false]);
const e=(await read('select event_id from comp_format_rounds where series_id=$1 order by position',[f.series_id])).map(a=>a.event_id);
await read(`insert into athletes(comp_id,name,order_index,person_id) select $1,name,row_number() over (order by name),id from people`,[f.first_id]);
const server=createServer(async(req,res)=>{
  try {const file=req.url==='/'?'index.html':req.url.split('?')[0].slice(1); const data=await readFile(resolve(process.env.PAGES_TEST_DIR || 'docs',file)); res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(data);}
  catch {res.statusCode=404;res.end('Missing');}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome-stable',args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:390,height:650},serviceWorkers:'block'});
const errors=[];page.on('pageerror',err=>errors.push(String(err)));
page.setDefaultTimeout(7000);
let judgeWrites=0, failNext=false;
await db.exec('alter table results add column updated_at timestamptz; alter table results add unique (athlete_id,boulder_id)');
await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1' ? r.continue():r.abort());
await page.route('**/rest/v1/**',async r=>{
  const req=r.request(), u=new URL(req.url()), tbl=u.pathname.split('/').at(-1), val=(k)=>u.searchParams.get(k)?.replace(/^eq\./,'') || null;
  const body=req.postDataJSON() || {}; const admin=req.headers()['x-coach-pin']==='1234';
  const response=(json,status=200)=>r.fulfill({status,json:json??null,headers:{'access-control-allow-origin':'*'}});
  try {
   let rows=[];
   if(tbl==='coach_ok') return response(admin);
   if(tbl==='comps') rows=await read(`select c.*,jsonb_build_array(jsonb_build_object('count',(select count(*) from athletes a where a.comp_id=c.id))) athletes, to_jsonb(e) events from comps c join events e on e.id=c.event_id order by c.created_at`);
   else if(tbl==='athletes') rows=val('comp_id')?.startsWith('in.') ? [] : await read(`select * from athletes where ($1::uuid is null or comp_id=$1) order by order_index`,[val('comp_id')]);
   else if(tbl==='class_boulders') rows=await read(`select l.boulder_id,to_jsonb(b) boulders from class_boulders l join boulders b on b.id=l.boulder_id where l.comp_id=$1 order by b.order_index`,[val('comp_id')]);
   else if(tbl==='boulders') rows=await read(`select * from boulders where event_id=$1 order by order_index`,[val('event_id')]);
   else if(tbl==='people') rows=await read('select * from people');
   else if(tbl==='comp_format_rounds') rows=await read(`select f.* from comp_format_rounds f join events e on e.id=f.event_id where $1 or (not e.hidden and e.status<>'setup') order by position`,[admin]);
   else if(tbl==='app_settings') return response([{value:'true'}]);
   else if(tbl==='get_event_judge_code') return response(null);
   else if(tbl==='judge_events_for_code') return response(body.code_in==='2580' && (await read('select 1 from comps where event_id=$1 and is_active',[e[0]])).length ? [e[0]]:[]);
   else if(tbl==='results' && ['POST','PATCH'].includes(req.method())) {
     assert.equal(req.headers()['x-judge-pin'],'2580');
     assert.equal((await read('select is_active from comps where id=$1',[body.comp_id]))[0].is_active,true);
     if (failNext) { failNext=false; return response({message:'Could not save. Try again.'},503); }
     const args=[body.comp_id,body.athlete_id,body.boulder_id,body.zone,body.top,body.attempts_to_zone,body.attempts_to_top,body.updated_at];
     if(req.method()==='PATCH') {
       assert.equal(val('comp_id'),body.comp_id); assert.equal(val('athlete_id'),body.athlete_id); assert.equal(val('boulder_id'),body.boulder_id);
       rows=await read('update results set zone=$4,top=$5,attempts_to_zone=$6,attempts_to_top=$7,updated_at=$8 where comp_id=$1 and athlete_id=$2 and boulder_id=$3 and updated_at is not distinct from $9 returning id',[...args,val('updated_at')==='is.null'?null:val('updated_at')]);
     } else rows=await read('insert into results (comp_id,athlete_id,boulder_id,zone,top,attempts_to_zone,attempts_to_top,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',args);
     judgeWrites+=rows.length;
   } else if(tbl==='results') rows=await read('select * from results where comp_id=$1',[val('comp_id')]);
   else if(tbl==='admin_set_linked_round_state') return response(await call(tbl,[body.p_event,body.p_state]));
   else if(tbl==='admin_set_linked_class_open') { await call(tbl,[body.p_class,body.p_open]);return response(null); }
   else if(tbl==='admin_comp_format_advance') return response(await call(tbl,[body.p_event,body.p_expected,body.p_selected]));
   else if(tbl==='admin_set_format_dns') return response(await call(tbl,[body.p_athlete,body.p_dns]));
   else if(tbl==='comp_format_advanced') rows=await read('select * from comp_format_advanced($1)',[body.p_class]);
   return response(rows);
  } catch(err){console.error(tbl,err.message);return response({message:err.message},400);}
});
const tab=(n)=>page.getByRole('tab',{name:n,exact:true}); const button=(n)=>page.getByRole('button',{name:n,exact:true});
const completion=page.getByRole('dialog',{name:/ complete$/});
const lock=page.locator('.bc-judge-lock strong');
const score = async (zero=false) => {
 await button('+ Attempt').click();
 if(!zero) await button('Top').click();
 if (judgeWrites === 0) {
   await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
   await page.waitForFunction(() => {
     const box = (sel) => document.querySelector(sel).getBoundingClientRect();
     return box('.bc-judge-lock').bottom <= 0 && box('.bc-score-submit .bc-btn-act').top >= 0 && box('.bc-score-submit .bc-btn-act').bottom <= innerHeight - 63;
   });
   assert.equal(await page.locator('.bc-score-submit > .bc-muted').first().textContent(), 'Test Alex');
   assert.equal(await page.locator('.bc-score-submit button').count(),1);
   assert.equal(await lock.textContent(),'B1');
   assert.equal(await button('Save score').evaluate(el => el.getBoundingClientRect().width), await page.locator('.bc-score-submit').evaluate(el => el.getBoundingClientRect().width));
   await page.screenshot({path: process.env.SCROLL_SAVE_SHOT});
 }
 await button(zero?'Save 0.0':'Save score').click();
};
const scoreBoulder = async (shouldPrompt) => {
 for(let i=0;i<4;i++) {
  await score(i===1);
  if(i<3 || !shouldPrompt) {
   await page.getByText(i===1?'Saved 0.0 points.':'Saved 25.0 points.',{exact:true}).waitFor();
   assert.equal(await completion.count(),0);
  }
  if(i<3) {
   const next=page.locator('.bc-judge-next-athlete');
   await next.waitFor();
   assert.match(await next.innerText(),/Next athlete\s+\d+ · Test /);
   await page.waitForFunction(()=>{const c=document.querySelector('.bc-judge-next-athlete'); return !!c && c.getBoundingClientRect().bottom<=innerHeight-63;});
   const before=await lock.textContent();
   const writes=judgeWrites;
   await next.click();
   assert.equal(await lock.textContent(),before);
   assert.equal(judgeWrites,writes);
   assert.equal(await next.count(),0);
  }
  else assert.equal(await page.locator('.bc-judge-next-athlete').count(),0);
 }
 if(shouldPrompt) await completion.waitFor();
};
const goToFirstAthlete = async () => {
 for(let i=0;i<3;i++) await button('Previous athlete').click();
};
try {
 await call('admin_set_linked_round_state',[e[0],'live']);
 await call('admin_set_linked_class_open',[f.first_id,true]);
 await read("insert into athletes(comp_id,name,order_index,format_dns) values($1,'DNS Test',99,true)",[f.first_id]);
 const [b3]=await read("insert into boulders(event_id,order_index,name) values($1,3,'B3') returning id",[e[0]]);
 await read('insert into class_boulders(comp_id,boulder_id) values($1,$2)',[f.first_id,b3.id]);
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await tab('Judge').click(); await page.locator('input[type=password]').fill('2580'); await button('Open judge console').click();
 await button('B1').click(); await button('Lock to B1').click();
 await lock.waitFor();
 assert.equal(await page.locator('.bc-judge-lock').evaluate(el => getComputedStyle(el).position), 'static');
 await page.evaluate(() => window.scrollTo(0,0));
 await page.screenshot({path: process.env.SCROLL_TOP_SHOT});
 await scoreBoulder(true);
 assert.match(await completion.innerText(),/All 4 athletes/);
 assert.equal(judgeWrites,4);
 await completion.getByRole('button',{name:'B2',exact:true}).click();
 assert.match(await page.locator('.bc-now').innerText(), /4 · Test Dani/);
 assert.equal(await lock.textContent(),'B1');
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.keyboard.press('Escape'); await completion.waitFor({state:'hidden'});
 assert.equal(await lock.textContent(),'B1');
 assert.match(await page.locator('.bc-now').innerText(), /4 · Test Dani/);
 await button('Undo top').click(); await button('Save score').click();
 await page.getByRole('dialog',{name:'Replace saved score?'}).getByRole('button',{name:'Replace score'}).click();
 await page.getByText('Saved 10.0 points.',{exact:true}).waitFor();
 assert.equal(await completion.count(),0);
 await button('Switch boulder').click(); await button('B2').click(); await button('Switch to B2').click();
 assert.match(await page.locator('.bc-now').innerText(), /4 · Test Dani/);
 await goToFirstAthlete(); await scoreBoulder(true);
 assert.equal(await completion.getByRole('button',{name:'B1',exact:true}).count(),0);
 assert.equal(await completion.getByRole('button',{name:'Switch boulder',exact:true}).isDisabled(),true);
 await completion.getByRole('button',{name:'B3',exact:true}).click();
 assert.match(await page.locator('.bc-now').innerText(), /4 · Test Dani/);
 if (process.env.ROTATION_BEFORE_SHOT) await page.screenshot({path: process.env.ROTATION_BEFORE_SHOT});
 await completion.getByRole('button',{name:'Switch to B3',exact:true}).click();
 await completion.waitFor({state:'hidden'});
 assert.equal(await lock.textContent(),'B3');
 assert.equal(judgeWrites,9);
 assert.match(await page.locator('.bc-now').innerText(), /1 · Test Alex/);
 assert.match(await page.locator('.bc-now').innerText(), /1 of 4/);
 assert.equal(await button('Previous athlete').isDisabled(), true);
 assert.equal(await page.evaluate(() => window.scrollY), 0);
 if (process.env.ROTATION_AFTER_SHOT) await page.screenshot({path: process.env.ROTATION_AFTER_SHOT});
 await scoreBoulder(false);
 assert.equal((await read("select count(*)::int as cnt from results where boulder_id=$1 and zone",[b3.id]))[0].cnt,3);
 assert.equal(judgeWrites,13);
 assert.deepEqual(errors,[]);
 console.log('PASS: only final missing save, saved zero counts, DNS omitted, no overwrite popup, dismiss keeps lock, explicit next lock resets to first eligible athlete only at confirm, final station quiet');
} catch(e) { console.error((await page.locator('body').innerText()).slice(0,2200),errors); throw e; }
finally { await browser.close(); server.close(); await db.close(); }
