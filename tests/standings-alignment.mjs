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

try {
 await call('admin_set_linked_round_state',[e[0],'live']);
 await call('admin_set_linked_class_open',[f.first_id,true]);
 for (const n of [3,4]) {
   const [b] = await read(`insert into boulders(event_id,order_index,name) values($1,$2,$3) returning id`,[e[0],n,'B'+n]);
   await read('insert into class_boulders(comp_id,boulder_id) values($1,$2)',[f.first_id,b.id]);
 }
 await read(`insert into results(comp_id,athlete_id,boulder_id,zone,top,attempts_to_zone,attempts_to_top)
   select a.comp_id,a.id,b.id, a.order_index <= 2 or b.order_index <= 2,
     a.order_index <= 2 or (a.order_index=3 and b.order_index=1),
     case when a.order_index <= 2 or b.order_index <= 2 then 1 else 0 end,
     case when a.order_index <= 2 and b.order_index=3 then 2 when a.order_index <= 2 or (a.order_index=3 and b.order_index=1) then 1 else 0 end
   from athletes a join class_boulders l on l.comp_id=a.comp_id join boulders b on b.id=l.boulder_id
   where a.comp_id=$1 and (a.order_index < 4 or b.order_index < 3)`,[f.first_id]);
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 const card=page.locator('.bc-card').filter({has:page.getByRole('heading',{name:'Standings',exact:true})});
 await card.waitFor();
 const rows=card.locator('.bc-combined-athlete');
 assert.equal(await rows.count(),4);
 assert.equal(await rows.nth(0).locator('.bc-combined-total').innerText(),'99.9');
 assert.equal(await rows.nth(1).locator('.bc-combined-total').innerText(),'99.9');
 for (const width of [320,390,720]) {
   await page.setViewportSize({width, height:760});
   const measured=await rows.evaluateAll(items=>items.map(row=> {
     const rect=s=>row.querySelector(s).getBoundingClientRect();
     return {start:rect('.bc-combined-boulders').left-rect('.bc-combined-name').left,
       firstSquare:rect('.bc-combined-mark').left-rect('.bc-combined-name').left,
       boulders:[...row.querySelectorAll('.bc-combined-boulder')].map(tile=>{
         const box=s=>tile.querySelector(s).getBoundingClientRect();
         const center=s=>box(s).left+box(s).width/2;
         return {deltaLabel:center('.bc-combined-boulder-label')-center('.bc-combined-mark'),deltaScore:center('.bc-combined-score')-center('.bc-combined-mark'),width:box('.bc-combined-mark').width,height:box('.bc-combined-mark').height,scoreWidth:box('.bc-combined-score').width};
       })};
   }));
   assert(measured.every(row => row.start===0 && Math.abs(row.firstSquare)<=1 && row.boulders.every(b=>Math.abs(b.deltaLabel)<=0.1 && Math.abs(b.deltaScore)<=0.1 && b.width===b.height && b.scoreWidth<=b.width+1)),JSON.stringify(measured));
   if (width===390) console.log('Square and 25.0 width:', measured[0].boulders[0].width, measured[0].boulders[0].scoreWidth);
   const spacing = await rows.first().evaluate(row=>{
     const card=row.closest('.bc-card').getBoundingClientRect();
     const bounds=s=>row.querySelector(s).getBoundingClientRect();
     const marks=row.querySelectorAll('.bc-combined-mark');
     const gap=marks[1].getBoundingClientRect().left-marks[0].getBoundingClientRect().right;
     return {left:bounds('.bc-combined-rank').left-card.left,right:card.right-bounds('.bc-combined-total').right,
       rankAlign:getComputedStyle(row.querySelector('.bc-combined-rank')).textAlign,gap};
   });
   assert.deepEqual(spacing,{left:15,right:15,rankAlign:'start',gap:9});
   if(width===390) console.log('Rank and total layout edge inset, actual square gap:',spacing);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
   assert(await rows.evaluateAll(items => items.every(row => row.querySelector('.bc-combined-boulders').getBoundingClientRect().right <= row.querySelector('.bc-combined-total').getBoundingClientRect().left)));
 }
 await page.setViewportSize({width:390,height:780});
 await card.evaluate(el=>window.scrollTo(0, el.getBoundingClientRect().top+window.scrollY-70));
 await page.screenshot({path:process.env.STANDINGS_SHOT});
 assert.deepEqual(errors,[]);
 console.log('PASS: labels and scores center on squares; the group starts at athlete name at 320/390/720px; totals unchanged and no overflow');
} catch(e) { console.error((await page.locator('body').innerText()).slice(0,2200),errors); throw e; }
finally { await browser.close(); server.close(); await db.close(); }
