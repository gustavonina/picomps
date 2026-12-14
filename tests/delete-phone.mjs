import { chromium } from 'playwright';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const db=new PGlite();
for(const p of ['./fixture-schema.sql','../db/001-comp-formats.sql','../db/004-admin-delete-competition.sql']) await db.exec(await readFile(new URL(p,import.meta.url),'utf8'));
await db.exec(`alter table boulders add column comp_id uuid references comps; set fixture.coach='yes';
insert into people(name) values ('Test Alex'),('Test Bea'),('Test Cam'),('Test Dani');
alter table people add column first_name text, add column last_name text;
update people set first_name='Test',last_name=split_part(name,' ',2);`);
const read=async(q,args=[]) => (await db.query(q,args)).rows;
const call=async(name,p)=> (await read(`select ${name}(${p.map((_,i)=>'$'+(i+1)).join(',')}) val`,p))[0].val;
const f=await call('admin_create_comp_format',['Sample linked rounds',2026,JSON.stringify([{advance_to:2,classes:[{category:'U13 M',count:2},{category:'U15 M',count:4}]},{advance_to:1,classes:[{category:'U13 M',count:2},{category:'U15 M',count:3}]},{advance_to:null,classes:[{category:'U13 M',count:1},{category:'U15 M',count:2}]}]),false]);
const e=(await read('select event_id from comp_format_rounds where series_id=$1 order by position',[f.series_id])).map(a=>a.event_id);
await read(`insert into athletes(comp_id,name,order_index,person_id) select $1,name,row_number() over (order by name),id from people`,[f.first_id]);
const server=createServer(async(req,res)=>{
  try {const file=req.url==='/'?'index.html':req.url.split('?')[0].slice(1); const data=await readFile(resolve('docs',file)); res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(data);}
  catch {res.statusCode=404;res.end('Missing');}
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome-stable',args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
const errors=[];page.on('pageerror',err=>errors.push(String(err)));
page.setDefaultTimeout(7000);
let judgeWrites=0, failNext=false;
await db.exec('alter table results add column updated_at timestamptz; alter table results add unique (athlete_id,boulder_id)');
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
   else if(tbl==='admin_delete_competition') { assert.equal(admin,true); return response(await call(tbl,[body.p_id,body.p_legacy,body.p_expected,body.p_name])); }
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
try {
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await tab('Admin').click();await page.locator('input[type=password]').fill('1234');await button('Open admin tools').click();
 await tab('Create').click();await button('Quali + Semi + Final').click();await button('U13').click();await button('M').click();
 await page.getByLabel('U13 M boulders').first().fill('7');
 await page.screenshot({path:'/downloads/picomps-working-create.png'});
 await tab('Setup').click(); await tab('Qualifiers · Setup').click();await button('U13 M · 4').click(); await button('Set live').click();
 await page.getByText('Round is live. Open the classes you want to judge.',{exact:true}).waitFor();
 await page.getByRole('heading',{name:'Manage judging'}).scrollIntoViewIfNeeded();
 await page.getByText('U13 M · Closed',{exact:true}).locator('..').getByRole('button',{name:'Open'}).click(); await page.getByText('Judging open.',{exact:true}).waitFor();
 await tab('Judge').click(); await page.locator('input[type=password]').fill('2580'); await button('Open judge console').click();
 assert.equal(await button('Save score').isDisabled(),true);
 await button('+ Attempt').click(); await button('Top').click();
 assert.equal(judgeWrites,0);
 await page.getByText('Not saved yet',{exact:true}).waitFor();
 const capture=async name=>{await page.locator('.bc-score-submit').evaluate(el=>el.scrollIntoView({block:'end'})); await page.screenshot({path:`/downloads/${name}.png`});};
 await capture('picomps-judge-top-draft');
 await button('Save score').click(); await page.getByText('Saved 25.0 points.',{exact:true}).waitFor();
 assert.equal(judgeWrites,1);
 await button('B2').click(); await page.getByText('Nothing saved for this boulder',{exact:true}).waitFor();
 await button('+ Attempt').click();
 page.once('dialog',d=>d.dismiss()); await button('B1').click();
 await page.getByText('Not saved yet',{exact:true}).waitFor();
 await capture('picomps-judge-zero-draft');
 failNext=true;
 await button('Save 0.0').click(); await page.getByText('Could not save. Try again.',{exact:true}).waitFor();
 assert.equal(judgeWrites,1);
 await button('Save 0.0').click(); await page.getByText('Saved 0.0 points.',{exact:true}).waitFor();
 await capture('picomps-judge-zero-saved');
 assert.equal(judgeWrites,2);
 assert.deepEqual((await read('select top,zone from results order by top desc')), [{top:true,zone:true},{top:false,zone:false}]);
 await button('Undo top').count().then(n=>assert.equal(n,0));
 await button('B1').click(); await button('Undo top').click();
 await read("update results set updated_at=now()+interval '1 minute' where top");
 await button('Save score').click(); await page.getByText('This score changed elsewhere. Check the latest score before entering it again.',{exact:true}).waitFor();
 assert.equal(judgeWrites,2);
 page.once('dialog',d=>d.accept());
 await tab('Admin').click();
 await page.getByRole('tablist',{name:'Admin sections'}).getByRole('tab',{name:'Comps',exact:true}).click();
 await page.getByRole('button',{name:/^Sample linked rounds/}).click();
 const deleteButton=button('Delete competition');
 await deleteButton.click();
 const modal=page.getByRole('dialog',{name:'Delete Sample linked rounds?'});
 await modal.waitFor();
 await modal.getByText('Step 1 of 2').waitFor();
 await modal.getByText('This competition is live. Deleting it stops judging immediately.').waitFor();
 await page.screenshot({path:'/downloads/picomps-delete-step-1.png'});
 assert.equal(await button('Delete permanently').count(),0);
 assert.equal((await read('select count(*)::int as n from events where id=any($1)',[e]))[0].n,3);
 await button('Continue').click();
 await modal.getByText('Step 2 of 2').waitFor();
 await page.getByRole('textbox',{name:'Competition name to confirm'}).fill('Wrong competition');
 assert.equal(await button('Delete permanently').isDisabled(),true);
 await page.getByRole('textbox',{name:'Competition name to confirm'}).fill('Sample linked rounds');
 await page.screenshot({path:'/downloads/picomps-delete-step-2.png'});
 await button('Back').click();
 assert.equal(await button('Delete permanently').count(),0);
 await button('Continue').click();
 await button('Cancel').click();
 assert.equal((await read('select count(*)::int as n from events where id=any($1)',[e]))[0].n,3);
 await deleteButton.click(); await button('Continue').click();
 await page.getByRole('textbox',{name:'Competition name to confirm'}).fill('Sample linked rounds');
 await button('Delete permanently').click();
 await page.getByText('Sample linked rounds deleted.',{exact:true}).waitFor();
 assert.equal((await read('select count(*)::int as n from events where id=any($1)',[e]))[0].n,0);
 assert.equal((await read('select count(*)::int as n from people'))[0].n,4);
 assert.equal((await read("select count(*)::int as n from events where name='Existing'"))[0].n,1);
 assert.equal((await read('select count(*)::int as n from results'))[0].n,0);
 assert.deepEqual(errors,[]);
 console.log('PASS: 390px phone deletion of a live linked comp with a saved score, two distinct steps, name check, Back and Cancel, shared People preserved');
} catch (e) { console.error((await page.locator('body').innerText()).slice(0,3500),errors); throw e; } finally { await browser.close();server.close();await db.close(); }
