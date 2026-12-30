import React, { useState } from 'react';
import { FileCard } from './instinct-shim';
import { Athlete, BibResetPlan, Boulder, boulderTenths, Comp, DeleteCompetitionPlan, Entry, Person, PersonPriv, Result, compLabel, isPublicComp, seasonOf, fmtClock, computeRanking, db, deleteStored, resizeImage, uploadImage } from './api';
import { useBeep, useCompData, useFormatRounds, useImages, useTimer } from './hooks';
import { AddAthlete, FillFromPeople, FillPlan, PeopleTab, groupMemberIds, planFill, usePeople } from './people';
import { Banner, BoulderPhotos, CombinedStandings, LiveHeader, TimerCard } from './components';
import { AdvanceCard, Format, FormatPicker, LinkedRounds, RoundRules, StageFields, emptyFormat, makeStages, roundName, validStages } from './comp-formats';

type Msg = { kind: 'error' | 'ok' | 'info'; text: string } | null;

const AGES = ['U9', 'U11', 'U13', 'U15', 'U17', 'U19', '15+', 'Open', 'Masters'];
const CAT_RE = /^(U9|U11|U13|U15|U17|U19|15\+|Open|Masters) (M|F|Mixed)$/;
const roundSeconds = (r: string) => (r === 'Semi' ? 300 : 240);
type CompStatus = 'setup' | 'live' | 'past';
const evStatus = (c: Comp): CompStatus => (c.event_id && (c.ev_status === 'setup' || c.ev_status === 'live' || c.ev_status === 'past') ? (c.is_active ? 'live' : c.ev_status) : c.is_active ? 'live' : 'past');
const firstOf = (cls: Comp[]): Comp | undefined => AGES.map((a) => cls.find((c) => c.category.split(' ')[0] === a)).find((c) => !!c) || cls[0];
const todayYmd = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const dateOf = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) : new Date(s);
const compDate = (c: Comp) => c.ev_date || c.created_at;
type CompGroup = { key: string; eid: string; name: string; round: string; date: string; status: CompStatus; hidden: boolean; cls: Comp[]; legacy?: Comp };
function buildGroups(comps: Comp[]): CompGroup[] {
    const keys: string[] = []; const out: CompGroup[] = [];
    for (const c of comps.slice().reverse()) {
        const key = c.event_id ? 'e:' + c.event_id : c.id;
        if (keys.includes(key)) continue;
        keys.push(key);
        const all = c.event_id ? comps.filter((x) => x.event_id === c.event_id) : [c];
        const used = all.filter((x) => !x.hidden && (x.n_athletes || 0) > 0);
        out.push({ key, eid: c.event_id || '', name: c.name, round: c.round, date: c.ev_date || all.reduce((m, x) => (x.created_at < m ? x.created_at : m), all[0].created_at), status: c.event_id ? (all.some((x) => x.is_active) ? 'live' : evStatus(c)) : evStatus(c), hidden: !!c.ev_hidden, cls: used.length && !(c.event_id && evStatus(c) === 'setup' && !all.some((x) => x.is_active)) ? used : all, legacy: c.event_id ? undefined : c });
    }
    return out;
}

function CompFields(props: { cat: string; setCat: (v: string) => void; round: string; setRound: (v: string) => void }) {
    const [age, gender] = props.cat.split(' ');
    return (
        <>
            <select className="bc-input" value={AGES.includes(age) ? age : ''} onChange={(e) => props.setCat((e.target.value + ' ' + (gender || '')).trim())} aria-label="Age category">
                <option value="" disabled>Age category</option>
                {AGES.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
            <div className="bc-seg" role="group" aria-label="Gender">
                {['M', 'F', 'Mixed'].map((g) => <button type="button" key={g} className={'bc-chip' + (gender === g ? ' bc-chip-on' : '')} aria-pressed={gender === g} onClick={() => props.setCat(((AGES.includes(age) ? age : '') + ' ' + g).trim())}>{g}</button>)}
            </div>
            <div className="bc-seg" role="group" aria-label="Round">
                {['Quali', 'Semi', 'Final'].map((r) => <button type="button" key={r} className={'bc-chip' + (props.round === r ? ' bc-chip-on' : '')} aria-pressed={props.round === r} onClick={() => props.setRound(r)}>{r}</button>)}
            </div>
        </>
    );
}

function CompList(props: { comps: Comp[]; compId: string; onPick: (id: string) => void; title?: string; action?: React.ReactNode; onToggle?: (c: Comp) => void; busy?: boolean }) {
    const [ask, setAsk] = useState('');
    React.useEffect(() => { if (!ask) return; const t = setTimeout(() => setAsk(''), 5000); return () => clearTimeout(t); }, [ask]);
    if (props.comps.length === 0) return null;
    const list = props.comps.slice().reverse();
    return (
        <div className="bc-card"><div className="bc-row bc-nowrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}><h3 className="bc-h">{props.title || 'Comps'} ({list.length})</h3>{props.action}</div>
            {list.map((c) => (
                <div className="bc-comprow" key={c.id}>
                    <button type="button" className={'bc-compbtn' + (c.id === props.compId ? ' bc-tab-on' : '')} onClick={() => props.onPick(c.id)}>
                        <span className="bc-list-name">{compLabel(c)}</span>
                        {!props.onToggle && <span className="bc-muted">{c.is_active ? 'Live' : dateOf(compDate(c)).toLocaleDateString()}</span>}
                    </button>
                    {props.onToggle && <button type="button" className={'bc-livebtn' + (c.is_active ? ' bc-livebtn-on' : '') + (ask === c.id ? ' bc-ask' : '')} disabled={props.busy} onClick={() => { if (c.is_active && ask !== c.id) { setAsk(c.id); return; } setAsk(''); props.onToggle!(c); }} aria-label={(c.is_active ? 'End comp: ' : 'Set live: ') + compLabel(c)}>{c.is_active ? (ask === c.id ? 'Sure? End' : 'End comp') : 'Set live'}</button>}
                </div>))}
        </div>
    );
}

function HistoryTab(props: { comps: Comp[]; onOpen: (id: string) => void }) {
    const [q, setQ] = useState('');
    const groups = buildGroups(props.comps.filter(isPublicComp));
    const term = q.trim().toLowerCase();
    const shown = groups.filter((g) => !term || (g.name + ' ' + g.round + ' ' + g.cls.map((c) => c.category).join(' ')).toLowerCase().includes(term));
    const months: { label: string; items: typeof groups }[] = [];
    const liveNow = shown.filter((g) => g.status === 'live');
    if (liveNow.length) months.push({ label: 'Live', items: liveNow });
    for (const g of shown.filter((x) => x.status === 'past')) {
        const label = 'Past · ' + dateOf(g.date).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        const last = months[months.length - 1];
        if (last && last.label === label) last.items.push(g); else months.push({ label, items: [g] });
    }
    return (
        <>
            <div className="bc-card"><h3 className="bc-h">Comps ({groups.length})</h3>
                <input className="bc-input" placeholder="Search by name, round or class" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search comps" />
            </div>
            {groups.length === 0 && <Banner kind="info">No competitions yet. Live and past competitions show up here.</Banner>}
            {groups.length > 0 && shown.length === 0 && <Banner kind="info">Nothing matches.</Banner>}
            {months.map((m) => (
                <div className="bc-card" key={m.label}><h3 className="bc-h">{m.label}</h3>
                    {m.items.map((g) => (
                        <div className="bc-comprow" key={g.key}>
                            <button type="button" className="bc-compbtn" onClick={() => { const f = g.legacy || firstOf(g.cls); if (f) props.onOpen(f.id); }}>
                                <span className="bc-list-name">{g.name}{g.round ? ' · ' + g.round : ''}</span>
                                <span className="bc-muted">{g.cls.length === 1 ? g.cls[0].category : g.cls.length + ' classes'} · {dateOf(g.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                            </button>
                        </div>))}
                </div>))}
        </>
    );
}

function CoachCompsTab(props: { comps: Comp[]; formats: ReturnType<typeof useFormatRounds>['formats']; busy: boolean; askEnd: string; onOpen: (id: string) => void; onState: (eid: string, to: CompStatus) => void; onHide: (eid: string, v: boolean) => void; onDelete: (id: string, legacy?: boolean) => void; onLegacy: (c: Comp) => void; onDuplicate: (g: CompGroup, name: string, withAthletes: boolean, withBoulders: boolean) => void }) {
    const [q, setQ] = useState('');
    const [dupKey, setDupKey] = useState('');
    const [dupName, setDupName] = useState('');
    const [dupAth, setDupAth] = useState(true);
    const [dupBo, setDupBo] = useState(true);
    const [openKey, setOpenKey] = useState('');
    const [openSeries,setOpenSeries] = useState<string|null>(null);
    type CompetitionItem = { key: string; name: string; date: string; status: CompStatus; rounds: CompGroup[]; linked: boolean };
    const all: CompetitionItem[] = [];
    const fmtByEvent = new Map(props.formats.map(f=>[f.event_id,f]));
    for (const g of buildGroups(props.comps)) {
        const linked=fmtByEvent.get(g.eid);
        const key=linked ? 'series:'+linked.series_id : g.key;
        const item=all.find(i=>i.key===key);
        if (item) {
            item.rounds.push(g);
            if (g.status==='live' || (g.status==='setup' && item.status==='past')) item.status=g.status;
            if (g.date<item.date) item.date=g.date;
        } else all.push({key,name:g.name,date:g.date,status:g.status,rounds:[g],linked:!!linked});
    }
    for (const item of all) item.rounds.sort((l,r)=>(fmtByEvent.get(l.eid)?.position ?? 0)-(fmtByEvent.get(r.eid)?.position ?? 0));
    const term = q.trim().toLowerCase();
    const shown = all.filter(item=>!term || [item.name,...item.rounds.flatMap(g=>[g.round,roundName(g.round),...g.cls.map(c=>c.category)])].join(' ').toLowerCase().includes(term));
    const sections: { label: string; items: CompetitionItem[] }[] = [];
    const live = shown.filter((g) => g.status === 'live'); const setup = shown.filter((g) => g.status === 'setup');
    if (live.length) sections.push({ label: 'Live', items: live });
    if (setup.length) sections.push({ label: 'Setup', items: setup });
    for (const g of shown.filter((x) => x.status === 'past')) {
        const label = 'Past · ' + dateOf(g.date).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        const last = sections[sections.length - 1];
        if (last && last.label === label) last.items.push(g); else sections.push({ label, items: [g] });
    }
    const row = (g: CompGroup, nested = false) => { const open = openKey === g.key; return (
        <div key={g.key}>
            <div className="bc-comprow">
                <button type="button" className={'bc-compbtn' + (open ? ' bc-tab-on' : '')} aria-expanded={open} onClick={() => setOpenKey(open ? '' : g.key)}>
                    <span className="bc-list-name">{nested ? g.round : g.name + (g.round ? ' · ' + g.round : '')}</span>
                    <span className="bc-muted">{g.cls.length === 1 ? g.cls[0].category : g.cls.length + ' classes'}{g.hidden ? ' · hidden' : ''}{nested ? ' · ' + (g.status==='live'?'Live':g.status==='setup'?'Setup':'Past') : ' · ' + dateOf(g.date).toLocaleDateString('en-GB', { day:'numeric',month:'short' })}</span>
                </button>
            </div>
            {open && (
                <div className="bc-cc-open">
                    <div className="bc-row">{g.cls.map((c) => <button type="button" key={c.id} className="bc-chip" onClick={() => props.onOpen(c.id)}>{c.category} · {c.n_athletes || 0}</button>)}</div>
                    <div className="bc-row bc-nowrap bc-three">
                        {g.legacy
                            ? <button type="button" className={'bc-btn ' + (g.legacy.is_active ? 'bc-btn-end' : 'bc-btn-golive')} disabled={props.busy} onClick={() => props.onLegacy(g.legacy as Comp)}>{g.legacy.is_active ? 'End' : 'Set live'}</button>
                            : g.status === 'live'
                                ? <button type="button" className={'bc-btn bc-btn-end' + (props.askEnd === g.eid ? ' bc-btn-end-ask' : '')} disabled={props.busy} onClick={() => props.onState(g.eid, 'past')}>{props.askEnd === g.eid ? 'End?' : 'End'}</button>
                                : <button type="button" className="bc-btn bc-btn-golive" disabled={props.busy} onClick={() => props.onState(g.eid, g.status === 'past' ? 'setup' : 'live')}>{g.status === 'past' ? 'Back to setup' : 'Set live'}</button>}
                        {!g.legacy && <button type="button" className="bc-btn bc-btn-act" disabled={props.busy} onClick={() => props.onHide(g.eid, !g.hidden)}>{g.hidden ? 'Private' : 'Public'}</button>}
                        {!nested && <button type="button" className="bc-btn bc-btn-danger" disabled={props.busy} onClick={() => props.onDelete(g.legacy?.id || g.eid, !!g.legacy)}>Delete</button>}
                    </div>
                    {!g.legacy && (dupKey !== g.key
                        ? <button type="button" className="bc-btn bc-btn-secondary" disabled={props.busy} onClick={() => { setDupKey(g.key); setDupName(g.name + ' (copy)'); setDupAth(true); setDupBo(true); }}>{nested?'Duplicate round':'Duplicate'}</button>
                        : <div className="bc-cc-open">
                            <input className="bc-input" value={dupName} onChange={(e) => setDupName(e.target.value)} aria-label="Name of the copy" />
                            <span className="bc-muted">Copies all {props.comps.filter((c) => c.event_id === g.eid).length} classes, including empty ones. Results are never copied. The copy starts in Setup.</span>
                            <label className="bc-muted bc-check"><input type="checkbox" checked={dupAth} onChange={(e) => setDupAth(e.target.checked)} /> Athletes</label>
                            <label className="bc-muted bc-check"><input type="checkbox" checked={dupBo} onChange={(e) => setDupBo(e.target.checked)} /> Boulders (with photos)</label>
                            <div className="bc-row bc-nowrap bc-three">
                                <button type="button" className="bc-btn bc-btn-ghost" onClick={() => setDupKey('')}>Cancel</button>
                                <button type="button" className="bc-btn bc-btn-primary" disabled={props.busy || !dupName.trim()} onClick={() => { props.onDuplicate(g, dupName.trim(), dupAth, dupBo); setDupKey(''); }}>{nested?'Duplicate round':'Duplicate'}</button>
                            </div>
                        </div>)}
                </div>)}
        </div>); };
    const competitionRow = (item: CompetitionItem) => {
        if (!item.linked) return row(item.rounds[0]);
        const open=openSeries===item.key;
        return <div key={item.key} className="bc-comp-series">
            <button type="button" className={'bc-compbtn'+(open?' bc-tab-on':'')} aria-expanded={open} onClick={()=>{setOpenSeries(open?null:item.key);setOpenKey('');}}>
                <span className="bc-list-name">{item.name}</span>
                <span className="bc-muted">{item.rounds.length} rounds · {dateOf(item.date).toLocaleDateString('en-GB',{day:'numeric',month:'short'})} <span aria-hidden="true">{open?'▴':'▾'}</span></span>
            </button>
            {open && <div className="bc-comp-series-rounds" aria-label={item.name+' rounds'}>{item.rounds.map(g=>row(g,true))}<button type="button" className="bc-btn bc-btn-danger" disabled={props.busy} onClick={()=>props.onDelete(item.rounds[0].eid)}>Delete</button></div>}
        </div>;
    };
    return (
        <>
            <div className="bc-card"><h3 className="bc-h">Comps ({all.length})</h3>
                <input className="bc-input" placeholder="Search by name, round or class" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search comps" />
            </div>
            {all.length === 0 && <Banner kind="info">No comps yet. Create one in the Create tab.</Banner>}
            {all.length > 0 && shown.length === 0 && <Banner kind="info">Nothing matches.</Banner>}
            {sections.map((m) => <div className="bc-card" key={m.label}><h3 className="bc-h">{m.label} ({m.items.length})</h3>{m.items.map(competitionRow)}</div>)}
        </>
    );
}

function ViewTab(props: { data: ReturnType<typeof useCompData>; images: Record<string, string>; onPick: (id: string) => void }) {
    const { athletes, boulders, results, error, loadedAt, loading, comps, compId } = props.data;
    const cur = comps.find((c) => c.id === compId);
    const rows = computeRanking(athletes, results);
    const curPublic = !!cur && isPublicComp(cur);
    const pickTop = (id: string) => { props.onPick(id); window.scrollTo(0, 0); };
    const { formats } = useFormatRounds(loadedAt);
    const pubGroups = buildGroups(comps.filter(isPublicComp));
    const seriesOf = (g: CompGroup) => formats.find(f => f.event_id === g.eid)?.series_id;
    const groupKey = (g: CompGroup) => seriesOf(g) || g.key;
    const byActivity = [...pubGroups.filter(g => g.status==='live'), ...pubGroups.filter(g => g.status==='past')];
    const options = byActivity.filter((g,i) => byActivity.findIndex(x => groupKey(x) === groupKey(g)) === i)
        .map(g => ({ key: groupKey(g), label: seriesOf(g) ? g.name : g.legacy ? compLabel(g.legacy) : g.name + (g.round ? ' · ' + g.round : ''), live: g.status === 'live' }));
    const format = formats.find(f=>f.event_id===cur?.event_id);
    const [advance, setAdvance] = useState<{key:string; label:string; ids:Set<string>}|null>(null);
    React.useEffect(()=>{
        let stop=false;
        if (!format?.advance_to || cur?.ev_status!=='past' || !curPublic) { setAdvance(null); return; }
        void db.publicAdvanced(compId).then(rows=>{if(!stop)setAdvance(rows.length ? {key:compId,label:rows[0].next_round,ids:new Set(rows.map(r=>r.entry_id))} : null);}).catch(()=>{if(!stop)setAdvance(null);});
        return ()=>{stop=true;};
    },[compId,format?.advance_to,cur?.ev_status,curPublic,loadedAt]);
    const split = (c: Comp) => { const p = c.category.split(' '); return { age: p[0] || '', g: p[1] || '' }; };
    const eventKey = cur && curPublic ? (cur.event_id ? 'e:' + cur.event_id : cur.id) : '';
    const curKey = format?.series_id || eventKey;
    const inList = options.some((o) => o.key === curKey);
    const curGroup = pubGroups.find(g => g.key === eventKey);
    const publicRounds = format ? pubGroups.filter(g=>seriesOf(g)===format.series_id).sort((l,r)=>(formats.find(f=>f.event_id===l.eid)?.position??0)-(formats.find(f=>f.event_id===r.eid)?.position??0)) : [];
    const evClasses = cur && cur.event_id && curGroup ? curGroup.cls : [];
    const curAge = cur ? split(cur).age : '';
    const curGender = cur ? split(cur).g : '';
    const ageList = AGES.filter((a) => evClasses.some((c) => split(c).age === a));
    const genderList = ['M', 'F', 'Mixed'].filter((g) => evClasses.some((c) => split(c).age === curAge && split(c).g === g));
    const pickClass = (age: string, g: string) => {
        const inAge = evClasses.filter((c) => split(c).age === age);
        const t = inAge.find((c) => split(c).g === g) || inAge[0];
        if (t) pickTop(t.id);
    };
    const pickKey = (k: string) => {
        const g = byActivity.find((x) => groupKey(x) === k);
        const first = g ? (g.legacy || firstOf(g.cls)) : undefined;
        if (first) pickTop(first.id);
    };
    return (
        <>
            <LiveHeader loadedAt={loadedAt} error={error} isLive={curGroup?.status === 'live'} />
            {error && <Banner kind="error">{error}</Banner>}
            {options.length > 0 && (
                <select className="bc-input" value={inList ? curKey : ''} onChange={(e) => pickKey(e.target.value)} aria-label="Competition">
                    {!inList && <option value="" disabled>Choose a comp</option>}
                    {options.some((o) => o.live) && <optgroup label="Live">{options.filter((o) => o.live).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</optgroup>}
                    {options.some((o) => !o.live) && <optgroup label="Past">{options.filter((o) => !o.live).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</optgroup>}
                </select>)}
            {publicRounds.length>0 && <div className="bc-row bc-results-rounds" role="tablist" aria-label="Round">{publicRounds.map(g=>{
                const active=g.key===eventKey; const row=g.cls.find(c=>c.category===cur?.category)||firstOf(g.cls);
                return row && <button type="button" role="tab" aria-selected={active} key={g.key} className={'bc-chip'+(active?' bc-chip-on':'')} onClick={()=>pickTop(row.id)}>{g.round}</button>;
            })}</div>}
            {evClasses.length > 0 && (
                <div className="bc-classnav">
                    <div className="bc-scroll" role="tablist" aria-label="Age category">
                        {ageList.map((a) => <button type="button" role="tab" key={a} aria-selected={a === curAge} className={'bc-chip' + (a === curAge ? ' bc-chip-on' : '')} onClick={() => pickClass(a, genderList.includes(curGender) || !curGender ? curGender : '')}>{a}</button>)}
                    </div>
                    <div className="bc-seg" role="tablist" aria-label="Gender">
                        {genderList.map((g) => <button type="button" role="tab" key={g} aria-selected={g === curGender} className={'bc-chip' + (g === curGender ? ' bc-chip-on' : '')} onClick={() => pickClass(curAge, g)}>{g}</button>)}
                    </div>
                </div>)}
            {cur && curPublic && !cur.is_active && !cur.event_id && <div className="bc-compname">{compLabel(cur)} (past comp)</div>}
            {!loading && options.length === 0 && !error && <Banner kind="info">No live or past competitions yet.</Banner>}
            {!loading && curPublic && comps.length > 0 && athletes.length === 0 && <Banner kind="info">No athletes yet. The coach adds them in the Admin tab.</Banner>}
            {curPublic && athletes.length > 0 && (
                <div className="bc-card"><h3 className="bc-h">Standings</h3>
                    <CombinedStandings rows={rows} boulders={boulders} results={results} finished={curGroup?.status==='past'} />
                    {advance?.key===compId && <span className="bc-muted">✓ {advance.ids.size} advanced to {roundName(advance.label)}.</span>}
                </div>
            )}
            {curPublic && boulders.some((b) => !!b.image_path) && (<div className="bc-card"><h3 className="bc-h">Boulders</h3><BoulderPhotos boulders={boulders} images={props.images} /></div>)}
        </>
    );
}

type JudgeDraft = { key: string; score: Result; count: number; baseline?: Result };
const judgeDraftKey = (id: string) => 'picomps.judge-draft.' + id;
function readJudgeDraft(id: string): JudgeDraft | null {
    if (!id) return null;
    try { const value = JSON.parse(sessionStorage.getItem(judgeDraftKey(id)) || 'null') as JudgeDraft | null; return value?.score.comp_id === id ? value : null; }
    catch { return null; }
}
function storeJudgeDraft(id: string, draft: JudgeDraft | null) {
    if (!id) return;
    try { if (draft) sessionStorage.setItem(judgeDraftKey(id), JSON.stringify(draft)); else sessionStorage.removeItem(judgeDraftKey(id)); }
    catch { /* the current tab still holds the draft in memory */ }
}

const judgeLockKey = (id: string) => 'picomps.judge-lock.' + id;
function readJudgeLock(id: string) {
    try { return sessionStorage.getItem(judgeLockKey(id)) || ''; } catch { return ''; }
}
function storeJudgeLock(id: string, boulder: string) {
    try { sessionStorage.setItem(judgeLockKey(id), boulder); } catch { /* keep the lock in this mounted console */ }
}
const sameJudgeRevision = (a?: Result, b?: Result) => (!a || !b) ? a === b
    : a.id === b.id && a.updated_at === b.updated_at && a.zone === b.zone && a.top === b.top
        && a.attempts_to_zone === b.attempts_to_zone && a.attempts_to_top === b.attempts_to_top;

function RunTab(props: { data: ReturnType<typeof useCompData>; auth: { pin: string; judge: boolean }; guard: React.MutableRefObject<() => boolean> }) {
    const { data, auth } = props;
    const { athletes: allAthletes, boulders, results, comps, compId } = data;
    const athletes = allAthletes.filter(a=>!a.format_dns);
    const curComp = comps.find((c) => c.id === compId);
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState<JudgeDraft | null>(() => readJudgeDraft(compId));
    const [selB, setSelB] = useState(() => readJudgeLock(compId));
    const [choosingBoulder, setChoosingBoulder] = useState(false);
    const [candidate, setCandidate] = useState('');
    const [completedBoulder, setCompletedBoulder] = useState('');
    const [nextBoulder, setNextBoulder] = useState('');
    const nextDialog = React.useRef<HTMLDialogElement>(null);
    const stayButton = React.useRef<HTMLButtonElement>(null);
    const athleteHeader = React.useRef<HTMLDivElement>(null);
    const restartRotation = React.useRef(false);
    const [replacing, setReplacing] = useState<JudgeDraft | null>(null);
    const overwriteDialog = React.useRef<HTMLDialogElement>(null);
    const cancelReplace = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => {
        const dialog = overwriteDialog.current;
        if (replacing && dialog && !dialog.open) { dialog.showModal(); cancelReplace.current?.focus(); }
        else if (!replacing && dialog?.open) dialog.close();
    }, [replacing]);
    const [selA, setSelA] = useState(draft?.score.athlete_id || '');
    const updateDraft = (next: JudgeDraft | null) => { storeJudgeDraft(compId, next); setDraft(next); };
    const [notice, setNotice] = useState<{ key: string; msg: NonNullable<Msg> } | null>(null);
    const [sessionAttempts, setSessionAttempts] = useState<Record<string, number>>({});
    const beep = useBeep();
    const timer = useTimer(beep);
    const [showTimer, setShowTimer] = useState<boolean | null>(null);
    React.useEffect(() => { let dead = false; const go = () => { void db.getShowTimer().then((v) => { if (!dead) setShowTimer(v); }); }; go(); const t = setInterval(go, 3000); return () => { dead = true; clearInterval(t); }; }, []);
    const secs = curComp ? curComp.round_seconds : 240;
    React.useEffect(() => { timer.reset(secs); }, [compId, secs]); // eslint-disable-line react-hooks/exhaustive-deps
    const curA = athletes.find(a => a.id === selA) || athletes[0];
    const curB = boulders.find(b => b.id === selB);
    const picking = !curB || choosingBoulder;
    const isComplete = (boulder: string, roster: typeof athletes, saved: Result[]) => {
        const done = new Set(saved.filter(r => r.boulder_id === boulder && r.comp_id === compId).map(r => r.athlete_id));
        return roster.length > 0 && roster.every(a => done.has(a.id));
    };
    const nextChoices = boulders.filter(b => b.id !== curB?.id && !isComplete(b.id, athletes, results));
    const nextChoice = nextChoices.find(b => b.id === nextBoulder);
    const showNext = !!curB && completedBoulder === curB.id && !!curComp?.is_active
        && !picking && nextChoices.length > 0 && isComplete(curB.id, athletes, results);
    const stay = () => { setCompletedBoulder(''); setNextBoulder(''); };
    React.useEffect(() => {
        const modal = nextDialog.current;
        if (showNext && modal && !modal.open) { modal.showModal(); stayButton.current?.focus(); }
        else if (!showNext && modal?.open) {
            modal.close(); stay();
            if (restartRotation.current) {
                restartRotation.current = false;
                athleteHeader.current?.focus({preventScroll: true});
                window.scrollTo(0, 0);
            }
        }
    }, [showNext]);
    const chosenB = boulders.find(b => b.id === candidate);
    const key = compId + '|' + curA?.id + '|' + curB?.id;
    const cur = curA && curB ? results.find(r => r.athlete_id === curA.id && r.boulder_id === curB.id) : undefined;
    const active = draft?.key === key ? draft : null;
    const base = active?.score || cur || { comp_id: compId, athlete_id: curA?.id || '', boulder_id: curB?.id || '', zone: false, top: false, attempts_to_zone: 0, attempts_to_top: 0 };
    const count = active?.count ?? Math.max(sessionAttempts[key] ?? 0, base.attempts_to_top, base.attempts_to_zone, 0);
    const edit = (score: Result, countNext = count) => {
        setNotice(null);
        updateDraft({ key, score, count: countNext, baseline: active ? active.baseline : cur });
    };
    const guard = () => {
        if (busy) return false;
        if (draft && !window.confirm('Discard the unsaved score? Choose Cancel to keep editing.')) return false;
        updateDraft(null); setNotice(null); return true;
    };
    React.useEffect(() => {
        props.guard.current = guard;
        const unload = (ev: BeforeUnloadEvent) => { if (draft || busy) { ev.preventDefault(); ev.returnValue = ''; } };
        window.addEventListener('beforeunload', unload);
        return () => { props.guard.current = () => true; window.removeEventListener('beforeunload', unload); };
    }, [draft, busy, props.guard]); // eslint-disable-line react-hooks/exhaustive-deps
    const choose = (fn: () => void) => { if (guard()) fn(); };
    const changed = () => setNotice({ key, msg: { kind: 'error', text: 'This score changed elsewhere. Check the latest score before entering it again.' } });
    const commitLock = (id: string) => {
        if (selB !== id) timer.reset();
        storeJudgeLock(compId, id); setSelB(id); setChoosingBoulder(false); setCandidate(''); stay();
    };
    const lock = () => {
        if (!chosenB || busy || !curComp?.is_active) return;
        // Resuming the same boulder keeps its draft; a change runs the existing discard guard first.
        if (draft && draft.score.boulder_id !== chosenB.id && !guard()) return;
        commitLock(chosenB.id);
    };
    const save = async (confirmed?: JudgeDraft) => {
        if (busy || picking || !active || !curA || !curB || !curComp?.is_active) return;
        if (confirmed && confirmed !== active) return;
        if (!sameJudgeRevision(cur, active.baseline)) { setReplacing(null); changed(); return; }
        if (active.baseline && !confirmed) { setReplacing(active); return; }
        setReplacing(null);
        const { zone, top, attempts_to_zone, attempts_to_top } = active.score;
        setBusy(true); setNotice(null); data.noteWrite();
        try {
            await db.saveJudgeScore({ comp_id: compId, athlete_id: curA.id, boulder_id: curB.id, zone, top, attempts_to_zone, attempts_to_top }, auth.pin, active.baseline);
            const refreshed = await data.refresh();
            if (!active.baseline && refreshed?.compId === compId && refreshed.judgingOpen) {
                const currentRoster = refreshed.athletes.filter(a => !a.format_dns);
                if (refreshed.boulders.some(b => b.id === curB.id) && isComplete(curB.id, currentRoster, refreshed.results)
                    && refreshed.boulders.some(b => b.id !== curB.id && !isComplete(b.id, currentRoster, refreshed.results))) {
                    setNextBoulder(''); setCompletedBoulder(curB.id);
                }
            }
            setSessionAttempts(a => ({...a, [key]: active.count}));
            updateDraft(null); setNotice({ key, msg: { kind: 'ok', text: 'Saved ' + (boulderTenths(active.score)/10).toFixed(1) + ' points.' } });
        } catch (e) { setNotice({key, msg:{ kind:'error', text:e instanceof Error ? e.message : 'Score not saved. Try again.' }}); }
        finally { setBusy(false); }
    };
    const n1 = Math.max(1, count);
    const hitZone = () => edit({ ...base, zone: true, attempts_to_zone: n1 }, n1);
    const hitTop = () => edit({ ...base, top: true, attempts_to_top: n1, zone: true, attempts_to_zone: base.zone ? base.attempts_to_zone : n1 }, n1);
    const clearTop = () => edit({ ...base, top: false, attempts_to_top: 0 });
    const clearZone = () => edit({ ...base, zone: false, attempts_to_zone: 0, top: false, attempts_to_top: 0 });
    const status = base.top ? 'Top on attempt ' + base.attempts_to_top : base.zone ? 'Zone on attempt ' + base.attempts_to_zone : active ? 'No Top or Zone' : cur ? '0.0 saved' : 'No score entered';
    const zero = !!active && !base.top && !base.zone;
    const hasScoreToSave = !!active && (!zero || count > 0 || !!cur);
    const athleteIndex = athletes.findIndex(a => a === curA);
    const msg = notice?.key === key ? notice.msg : null;
    const following = athleteIndex >= 0 ? athletes[athleteIndex + 1] : undefined;
    const offerFollowing = !!following && msg?.kind === 'ok' && !draft && !!curB && !isComplete(curB.id, athletes, results);
    const nextAthleteButton = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => {
        if (offerFollowing && curComp?.is_active) nextAthleteButton.current?.scrollIntoView({block: 'nearest'});
    }, [offerFollowing, curComp?.is_active]);
    const closed = !curComp?.is_active;
    const editDisabled = busy || closed;

    return (
        <>
            <div className="bc-card bc-run">
                {closed && <Banner kind="info">{draft ? 'Judging is closed. Your draft has not been submitted. Ask Admin to reopen this class, then tap Save.' : 'Judging is closed for this class.'}</Banner>}
                {picking && boulders.length > 0 ? (
                    <section className="bc-judge-pick" aria-labelledby="judge-boulder-title">
                        <h3 id="judge-boulder-title">{curB ? 'Switch boulder' : 'Choose your boulder'}</h3>
                        <p className="bc-muted">{curB ? 'Currently locked to ' + curB.name + '. Pick a different boulder, then confirm.' : 'Pick the boulder you are judging. Scores will stay on that boulder until you switch.'}</p>
                        {draft && <p className="bc-muted">{boulders.find(b=>b.id===draft.score.boulder_id) ? 'Unsaved score on ' + boulders.find(b=>b.id===draft.score.boulder_id)?.name + '.' : 'An unsaved score belongs to a boulder that is no longer available.'}</p>}
                        <div className="bc-judge-choices" aria-label="Boulders">
                            {boulders.map(b => <button key={b.id} type="button" className={'bc-chip' + (candidate === b.id ? ' bc-chip-on' : '')} aria-pressed={candidate === b.id} disabled={closed || busy || b.id === curB?.id} onClick={() => setCandidate(b.id)}>{b.name}</button>)}
                        </div>
                        <div className="bc-judge-actions">
                            {curB && <button type="button" className="bc-btn bc-btn-secondary" onClick={() => { setChoosingBoulder(false); setCandidate(''); }}>Cancel</button>}
                            <button type="button" className="bc-btn bc-btn-primary" disabled={closed || busy || !chosenB} onClick={lock}>{chosenB ? (curB ? 'Switch to ' : 'Lock to ') + chosenB.name : curB ? 'Confirm switch' : 'Lock boulder'}</button>
                        </div>
                    </section>
                ) : !curB ? <span className="bc-muted">There are no boulders assigned to this class.</span> : (
                    <>
                        <div className="bc-judge-lock">
                            <div><span className="bc-judge-lock-label">Boulder locked</span><strong>{curB.name}</strong></div>
                            {boulders.length > 1 && <button type="button" className="bc-btn bc-btn-secondary" disabled={busy || closed} onClick={() => { setCandidate(''); setChoosingBoulder(true); }}>Switch boulder</button>}
                        </div>
                        {draft && !active && <Banner kind="error">This draft is for an athlete or boulder no longer available. It has not been submitted.</Banner>}
                        {!curA ? <span className="bc-muted">There are no athletes to score in this class.</span> : <>
                        <div className="bc-athrow">
                            <button type="button" className="bc-mini" disabled={busy || athleteIndex <= 0} onClick={() => choose(() => { setSelA(athletes[athleteIndex - 1].id); timer.reset(); })} aria-label="Previous athlete">‹</button>
                            <div className="bc-now" ref={athleteHeader} tabIndex={-1}><b>{curA.bib != null ? curA.bib + ' · ' : ''}{curA.name}</b><div className="bc-muted">{athletes.indexOf(curA) + 1} of {athletes.length}</div></div>
                            <button type="button" className="bc-mini" disabled={busy || athleteIndex >= athletes.length - 1} onClick={() => choose(() => { setSelA(athletes[athleteIndex + 1].id); timer.reset(); })} aria-label="Next athlete">›</button>
                        </div>
                        {showTimer === true && !closed && <TimerCard left={timer.left} running={timer.running} onStart={timer.start} onPause={timer.pause} onReset={timer.reset} />}
                        <div className="bc-attrow">
                            <button type="button" className="bc-step" disabled={editDisabled || count <= Math.max(base.attempts_to_top, base.attempts_to_zone, 0)} onClick={() => edit(base, count - 1)} aria-label="Remove an attempt">−</button>
                            <span className="bc-attn">{count}</span>
                            <button type="button" className="bc-btn bc-btn-primary bc-attbtn bc-grow" disabled={editDisabled || count >= 40} onClick={() => edit(base, count + 1)}>+ Attempt</button>
                        </div>
                        <div className="bc-row bc-nowrap">
                            <button type="button" className="bc-btn bc-zonebtn bc-grow" disabled={editDisabled || base.zone} onClick={hitZone}>Zone{base.zone ? ' ✓' : ''}</button>
                            <button type="button" className="bc-btn bc-topbtn bc-grow" disabled={editDisabled || base.top} onClick={hitTop}>Top{base.top ? ' ✓' : ''}</button>
                        </div>
                        <div className="bc-row bc-nowrap" style={{ justifyContent: 'space-between' }}>
                            <span className="bc-muted">{status}</span>
                            {(base.zone || base.top) && <button type="button" className="bc-clear" disabled={editDisabled} onClick={base.top ? clearTop : clearZone}>{base.top ? 'Undo top' : 'Undo zone'}</button>}
                        </div>
                        <div className="bc-score-submit">
                            <span className="bc-muted">{curA.name}</span>
                            <button type="button" className="bc-btn bc-btn-act" disabled={editDisabled || !hasScoreToSave} onClick={() => void save()}>{busy ? 'Saving…' : zero ? 'Save 0.0' : 'Save score'}</button>
                            {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : <div className="bc-muted" role="status">{hasScoreToSave ? 'Not saved yet' : cur ? 'Score saved' : 'Nothing saved for this boulder'}</div>}
                            {offerFollowing && following && <button ref={nextAthleteButton} type="button" className="bc-btn bc-btn-secondary bc-judge-next-athlete" disabled={editDisabled} onClick={() => choose(() => {
                                setSelA(following.id); timer.reset(); window.scrollTo(0,0);
                            })}>
                                <span><span>Next athlete</span><b>{following.bib != null ? following.bib + ' · ' : ''}{following.name}</b></span>
                                <span aria-hidden="true">›</span>
                            </button>}
                        </div>
                        </>}
                    </>
                )}
            </div>
            <dialog ref={nextDialog} className="bc-judge-dialog bc-judge-next" aria-labelledby="next-boulder-title" aria-describedby="next-boulder-description" onCancel={(event) => { event.preventDefault(); stay(); }}>
                {showNext && curB && <>
                    <span className="bc-judge-lock-label">All scores saved</span>
                    <h3 id="next-boulder-title">{curB.name} complete</h3>
                    <p id="next-boulder-description">All {athletes.length} athletes in this class have a saved score on {curB.name}. Pick an unfinished boulder or stay here.</p>
                    <div className="bc-judge-choices" aria-label="Unfinished boulders">
                        {nextChoices.map(b => <button key={b.id} type="button" className={'bc-chip' + (nextBoulder === b.id ? ' bc-chip-on' : '')} aria-pressed={nextBoulder === b.id} onClick={() => setNextBoulder(b.id)}>{b.name}</button>)}
                    </div>
                    <div className="bc-judge-actions">
                        <button ref={stayButton} type="button" className="bc-btn bc-btn-secondary" onClick={stay}>Stay on {curB.name}</button>
                        <button type="button" className="bc-btn bc-btn-primary" disabled={!nextChoice || busy || !!draft} onClick={() => { if (nextChoice && !draft && !busy && curComp?.is_active) { restartRotation.current = true; setSelA(athletes[0]?.id || ''); commitLock(nextChoice.id); } }}>{nextChoice ? 'Switch to ' + nextChoice.name : 'Switch boulder'}</button>
                    </div>
                </>}
            </dialog>
            <dialog ref={overwriteDialog} className="bc-judge-dialog" aria-labelledby="replace-score-title" aria-describedby="replace-score-description" onCancel={(event) => { event.preventDefault(); setReplacing(null); }}>
                {replacing && <>
                    <h3 id="replace-score-title">Replace saved score?</h3>
                    <p id="replace-score-description">{curA?.bib != null ? curA.bib + ' · ' : ''}{curA?.name} · {curB?.name}</p>
                    <dl className="bc-judge-score-compare">
                        <div><dt>Saved score</dt><dd>{(boulderTenths(replacing.baseline!)/10).toFixed(1)}</dd></div>
                        <div><dt>New score</dt><dd>{(boulderTenths(replacing.score)/10).toFixed(1)}</dd></div>
                    </dl>
                    <div className="bc-judge-actions">
                        <button ref={cancelReplace} type="button" className="bc-btn bc-btn-secondary" onClick={() => setReplacing(null)}>Cancel</button>
                        <button type="button" className="bc-btn bc-btn-danger" disabled={closed || busy} onClick={() => void save(replacing)}>Replace score</button>
                    </div>
                </>}
            </dialog>
        </>
    );
}

function JudgeTab(props: { data: ReturnType<typeof useCompData>; onPick: (id: string) => void; guard: React.MutableRefObject<() => boolean> }) {
    const { data } = props;
    const [code, setCode] = useState<string | null>(null);
    const [evIds, setEvIds] = useState<string[]>([]);
    const [selId, setSelId] = useState('');
    const [input, setInput] = useState('');
    const [msg, setMsg] = useState('');
    const [busy, setBusy] = useState(false);
    const live = data.comps.filter((c) => c.is_active && !!c.event_id && evIds.includes(c.event_id)).slice().reverse();
    const pinned = data.comps.find(c => c.id === selId && !!c.event_id && evIds.includes(c.event_id));
    const cur = pinned || live[0];
    const visibleClasses = pinned && !pinned.is_active ? [pinned, ...live] : live;
    const curId = cur ? cur.id : '';
    React.useEffect(() => { if (code !== null && curId) { setSelId(curId); props.onPick(curId); } }, [code, curId]); // eslint-disable-line react-hooks/exhaustive-deps
    const enter = async () => {
        setBusy(true); setMsg('');
        try {
            const ids = await db.judgeEvents(input);
            if (ids && ids.length) { setEvIds(ids); setCode(input); setInput(''); } else setMsg('Wrong judge code, or that comp is not live.');
        } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
        setBusy(false);
    };
    if (code !== null) {
        return (
            <>
                {cur && <div className="bc-compname">{cur.name}{cur.round ? ' · ' + cur.round : ''}</div>}
                <div className="bc-row bc-nowrap" style={{ alignItems: 'center' }}>
                    {visibleClasses.length > 0 ? (
                        <select className="bc-input bc-grow" value={curId} onChange={(e) => { if (props.guard.current()) setSelId(e.target.value); }} aria-label="Class to judge">
                            {visibleClasses.map((c) => <option key={c.id} value={c.id}>{c.category}{c.is_active ? '' : ' · Closed'}</option>)}
                        </select>
                    ) : <span className="bc-muted bc-grow">This comp is not live right now.</span>}
                </div>
                {cur && (data.compId === cur.id ? <RunTab key={cur.id} data={data} guard={props.guard} auth={{ pin: code, judge: true }} /> : <Banner kind="info">Loading…</Banner>)}
            </>
        );
    }
    return (
        <div className="bc-card"><h3 className="bc-h">Judge code</h3>
            <input className="bc-input bc-jin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={4} placeholder="••••" value={input} onChange={(e) => setInput(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown={(e) => { if (e.key === 'Enter' && input.length === 4) void enter(); }} />
            <button type="button" className="bc-btn bc-btn-primary" disabled={busy || input.length !== 4} onClick={() => void enter()}>Open judge console</button>
            {msg && <Banner kind="error">{msg}</Banner>}
            </div>
    );
}

function CoachTab(props: { data: ReturnType<typeof useCompData>; images: Record<string, string>; pin: string; onPick: (id: string | null) => void; onProfile: (id: string) => void }) {
    const { data, pin } = props;
    const { athletes, boulders, results, comps, compId } = data;
    const curComp = comps.find((c) => c.id === compId);
    const [nName, setNName] = useState('');
    const [nCat, setNCat] = useState('');
    const [nRound, setNRound] = useState('');
    const [nCopy, setNCopy] = useState('');
    const [eName, setEName] = useState('');
    const [eCat, setECat] = useState('');
    const [eRound, setERound] = useState('');
    const [editFor, setEditFor] = useState('');
    if (curComp && editFor !== curComp.id) { setEditFor(curComp.id); setEName(curComp.name); setECat(curComp.category); setERound(curComp.round); }
    const [msg, setMsg] = useState<Msg>(null);
    const [busy, setBusy] = useState(false);
    const [askEnd, setAskEnd] = useState(false);
    React.useEffect(() => { if (!askEnd) return; const t = setTimeout(() => setAskEnd(false), 5000); return () => clearTimeout(t); }, [askEnd]);
    const ppl = usePeople(pin);
    const [sub, setSub] = useState<'setup' | 'create' | 'comps' | 'people'>('setup');
    const [nWithAth, setNWithAth] = useState(true);
    const [jCode, setJCode] = useState<string | null>(null);
    const [jNew, setJNew] = useState('');
    const [tShow, setTShow] = useState(true);
    React.useEffect(() => { void db.getShowTimer().then(setTShow); }, []);

    const evId = curComp && curComp.event_id ? curComp.event_id : '';
    const { formats, formatError, refreshFormats } = useFormatRounds(data.loadedAt, pin);
    const formatRound = formats.find(f=>f.event_id===evId);
    const rosterLocked = !!formatRound?.roster_locked;
    const nextRound = formats.find(f=>f.series_id===formatRound?.series_id && f.position===(formatRound?.position ?? 0)+1);
    const [nvFormat,setNvFormat] = useState<Format>('single');
    const [nvFormatValues,setNvFormatValues] = useState(emptyFormat);
    const [nvPrivate,setNvPrivate] = useState(false);
    React.useEffect(() => {
        let dead = false;
        setJCode(null);
        if (!evId) return;
        db.getEventJudgeCode(evId, pin).then((c) => { if (!dead) setJCode(c || ''); }).catch(() => { if (!dead) setJCode(''); });
        return () => { dead = true; };
    }, [pin, evId]);
    const [wall, setWall] = useState<Boulder[]>([]);
    const [links, setLinks] = useState<string[]>([]);
    const [askUntick, setAskUntick] = useState('');
    const [showEmpty, setShowEmpty] = useState<Record<string, boolean>>({});
    const [askEv, setAskEv] = useState('');
    const [nvName, setNvName] = useState('');
    const [nvRound, setNvRound] = useState('');
    const [nvAges, setNvAges] = useState<string[]>([]);
    const [nvG, setNvG] = useState<Record<string, string[]>>({});
    const [nvYear, setNvYear] = useState(new Date().getFullYear());
    const [nvDate, setNvDate] = useState(todayYmd());
    const [nvFill, setNvFill] = useState(true);
    const [nvSrc, setNvSrc] = useState<'all' | 'groups'>('all');
    const [nvGroups, setNvGroups] = useState<string[]>([]);
    const nvCats = AGES.filter(a=>nvAges.includes(a)).flatMap(a=>['M','F','Mixed'].filter(g=>(nvG[a]||[]).includes(g)).map(g=>a+' '+g));
    const nvStages = makeStages(nvFormat,nvCats,nvFormatValues);
    const noteRef = React.useRef('');
    const [eeFor, setEeFor] = useState('');
    const [eeName, setEeName] = useState('');
    const [eeRound, setEeRound] = useState('');
    const [eeDate, setEeDate] = useState('');
    const [eeAges, setEeAges] = useState<string[]>([]);
    const [eeG, setEeG] = useState<Record<string, string[]>>({});
    if (curComp && curComp.event_id && eeFor !== curComp.event_id) {
        const cl = comps.filter((x) => x.event_id === curComp.event_id);
        const ag = AGES.filter((x) => cl.some((c) => c.category.split(' ')[0] === x));
        const gg: Record<string, string[]> = {};
        for (const x of ag) gg[x] = cl.filter((c) => c.category.split(' ')[0] === x).map((c) => c.category.split(' ')[1]);
        setEeFor(curComp.event_id); setEeName(curComp.name); setEeRound(curComp.round); setEeDate((curComp.ev_date || curComp.created_at || '').slice(0, 10)); setEeAges(ag); setEeG(gg);
    }
    const wallImages = useImages(wall);
    const loadWall = async () => {
        if (!evId) { setWall([]); setLinks([]); return; }
        try { const [w, l] = await Promise.all([db.wallBoulders(evId), db.classLinks(compId)]); setWall(w); setLinks(l); } catch { /* keeps the old list */ }
    };
    React.useEffect(() => { setAskUntick(''); void loadWall(); }, [evId, compId]); // eslint-disable-line react-hooks/exhaustive-deps
    React.useEffect(() => { if (!askEv) return; const t = setTimeout(() => setAskEv(''),5000); return () => clearTimeout(t); }, [askEv]);
    const act = async (label: string, fn: () => Promise<unknown>) => {
        setBusy(true);
        data.noteWrite();
        try { await fn(); await data.refresh(); await loadWall(); setMsg({ kind: 'ok', text: label + (noteRef.current ? ' ' + noteRef.current : '') }); noteRef.current = ''; }
        catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
        setBusy(false);
    };

    const test = () => act('Connection OK. Reading works and your coach code is accepted.', async () => {
        await db.comps();
        const ok = await db.checkPin(pin);
        if (!ok) throw new Error('The database rejected your coach code. Check it matches the one you put in the SQL script.');
    });

    const nextIdx = () => (athletes.length ? Math.max(...athletes.map((a) => a.order_index)) + 1 : 0);
    const nextBib = async (): Promise<number | null> => {
        if (!evId || !sibs.some((c) => c.is_active)) return null;
        const all = await db.eventAthletes(sibs.map((c) => c.id));
        return 1 + Math.max(0, ...all.map((a) => a.bib || 0));
    };
    const checkRosterEditable = async () => {
        if (!evId) return;
        const current = (await db.formatRounds(pin)).find(f => f.event_id === evId);
        if (current?.roster_locked) {
            void refreshFormats();
            throw new Error('This round is locked. Athletes cannot be added or removed.');
        }
    };
    const addPeople = (list: { id: string; name: string }[]) => {
        void act(list.length === 1 ? 'Added ' + list[0].name + '.' : 'Added ' + list.length + ' athletes.', async () => {
            await checkRosterEditable();
            const bib0 = await nextBib();
            await db.addEntries(compId, list.map((p, k) => ({ name: p.name, person_id: p.id, bib: bib0 == null ? null : bib0 + k })), nextIdx(), pin);
            await ppl.reload();
        });
    };
    const addNewPeople = (list: string[]) => {
        void act(list.length === 1 ? 'Added ' + list[0] + ' as a new person.' : 'Added ' + list.length + ' new people.', async () => {
            await checkRosterEditable();
            const bib0 = await nextBib();
            const made = await db.createPeople(list, pin);
            await db.addEntries(compId, made.map((p, k) => ({ name: p.name, person_id: p.id, bib: bib0 == null ? null : bib0 + k })), nextIdx(), pin);
            await ppl.reload();
        });
    };
    const applyFill = (plan: FillPlan) => {
        const n = plan.perClass.reduce((k, x) => k + x.people.length, 0);
        void act('Added ' + n + ' athlete' + (n === 1 ? '' : 's') + ' from people.', async () => {
            await checkRosterEditable();
            const bib0 = await nextBib();
            let bibK = 0;
            for (const x of plan.perClass) {
                const cur = await db.athletes(x.comp.id);
                const start = cur.length ? Math.max(...cur.map((a) => a.order_index)) + 1 : 0;
                await db.addEntries(x.comp.id, x.people.map((p) => ({ name: p.name, person_id: p.id, bib: bib0 == null ? null : bib0 + bibK++ })), start, pin);
            }
            await ppl.reload();
        });
    };
    const move = (i: number, d: number) => {
        const a = athletes[i], b = athletes[i + d];
        if (!a || !b) return;
        void act('Order updated.', async () => {
            await db.patch('athletes', a.id, { order_index: b.order_index }, pin);
            await db.patch('athletes', b.id, { order_index: a.order_index }, pin);
        });
    };
    const shuffle = () => void act('Order shuffled.', async () => {
        const ids = athletes.map((a) => a.id).sort(() => Math.random() - 0.5);
        for (let i = 0; i < ids.length; i++) await db.patch('athletes', ids[i], { order_index: i }, pin);
    });
    const addBoulders = (n: number) => {
        void act(n === 1 ? 'Boulder added.' : 'Added ' + n + ' boulders.', async () => {
            let start = boulders.length ? Math.max(...boulders.map((b) => b.order_index)) + 1 : 0;
            for (let k = 0; k < n; k++) { await db.addBoulder(compId, 'B' + (start + 1), null, start, pin); start++; }
        });
    };
    const renameB = (b: Boulder, v: string) => {
        const name = v.trim();
        if (!name || name === b.name) return;
        void act('Renamed.', () => db.patch('boulders', b.id, { name }, pin));
    };
    const photoB = (b: Boulder, f: File | null) => {
        if (!f) return;
        void act('Photo saved.', async () => {
            const old = b.image_path;
            const path = await uploadImage(await resizeImage(f), pin);
            await db.patch('boulders', b.id, { image_path: path }, pin);
            if (old && (await db.imageUsers(old)).length === 0) await deleteStored(old, pin);
        });
    };
    const moveB = (i: number, d: number) => {
        const list = boulders.slice();
        if (!list[i] || !list[i + d]) return;
        const moved = list.splice(i, 1)[0];
        list.splice(i + d, 0, moved);
        void act('Order updated.', async () => {
            for (let k = 0; k < list.length; k++) {
                const b = list[k];
                const body: Record<string, unknown> = {};
                if (b.order_index !== k) body.order_index = k;
                if (/^(Boulder |B)\d+$/.test(b.name) && b.name !== 'B' + (k + 1)) body.name = 'B' + (k + 1);
                if (Object.keys(body).length) await db.patch('boulders', b.id, body, pin);
            }
        });
    };
    const removeBoulder = (b: Boulder) => void act('Boulder removed.', async () => {
        await db.remove('boulders', b.id, pin);
        if (b.image_path && (await db.imageUsers(b.image_path)).length === 0) await deleteStored(b.image_path, pin);
    });
    const addWall = (n: number) => {
        void act(n === 1 ? 'Boulder added to the wall.' : 'Added ' + n + ' boulders to the wall.', async () => {
            let start = wall.length ? Math.max(...wall.map((b) => b.order_index)) + 1 : 0;
            for (let k = 0; k < n; k++) { await db.addWallBoulder(evId, 'B' + (start + 1), start, pin); start++; }
        });
    };
    const renameW = (b: Boulder, v: string) => {
        const name = v.trim();
        if (!name || name === b.name) return;
        void act('Renamed in every class.', () => db.patch('boulders', b.id, { name }, pin));
    };
    const photoW = (b: Boulder, f: File | null) => {
        if (!f) return;
        void act('Photo saved for every class.', async () => {
            const old = b.image_path;
            const path = await uploadImage(await resizeImage(f), pin);
            await db.patch('boulders', b.id, { image_path: path }, pin);
            if (old && (await db.imageUsers(old)).length === 0) await deleteStored(old, pin);
        });
    };
    const moveW = (i: number, d: number) => {
        const list = wall.slice();
        if (!list[i] || !list[i + d]) return;
        const moved = list.splice(i, 1)[0];
        list.splice(i + d, 0, moved);
        void act('Wall order updated.', async () => {
            for (let k = 0; k < list.length; k++) {
                const b = list[k];
                const body: Record<string, unknown> = {};
                if (b.order_index !== k) body.order_index = k;
                if (/^(Boulder |B)\d+$/.test(b.name) && b.name !== 'B' + (k + 1)) body.name = 'B' + (k + 1);
                if (Object.keys(body).length) await db.patch('boulders', b.id, body, pin);
            }
        });
    };
    const removeW = (b: Boulder) => void act('Boulder removed from the wall.', async () => {
        if (await db.boulderHasResults(b.id)) throw new Error(b.name + ' has scores in at least one class. Untick it in those classes first (that deletes its scores there).');
        await db.remove('boulders', b.id, pin);
        if (b.image_path && (await db.imageUsers(b.image_path)).length === 0) await deleteStored(b.image_path, pin);
    });
    const toggleLink = (b: Boulder) => {
        if (!links.includes(b.id)) { void act(b.name + ' is in this class.', () => db.linkBoulders(compId, [b.id], pin)); return; }
        if (results.some((r) => r.boulder_id === b.id)) { setMsg({ kind: 'info', text: b.name + ' has scores in this class, so it can not be removed from it.' }); return; }
        void act(b.name + ' removed from this class.', () => db.unlinkBoulder(compId, b.id, pin));
    };
    const linkAll = () => void act('All wall boulders are in this class.', () => db.linkBoulders(compId, wall.filter((b) => !links.includes(b.id)).map((b) => b.id), pin));
    const createEvent = () => void act('Competition created. It is in setup, set it live when it is ready.', async () => {
        const name = nvName.trim();
        if (!name) throw new Error('Give the competition a name.');
        if (nvFormat==='single' && !nvRound) throw new Error('Pick a round.');
        const cats = nvCats;
        if (!cats.length) throw new Error('Pick at least one age and gender.');
        const secs = roundSeconds(nvRound);
        let made: Comp[];
        if (nvFormat === 'single') {
            if (!validStages(nvStages)) throw new Error('Check the boulder counts.');
            const ev = await db.createEvent({name,round:nvRound,round_seconds:secs,season_year:nvYear,hidden:nvPrivate,event_date:nvDate || null},pin);
            const eid=ev?.[0]?.id;
            if(!eid) throw new Error('The competition was not created.');
            made=await db.createClasses(eid,{name,round:nvRound,round_seconds:secs},cats,pin);
            const stage=nvStages[0];
            const wall=await Promise.all(Array.from({length:Math.max(...stage.classes.map(c=>c.count))},(_,k)=>db.addWallBoulder(eid,'B'+(k+1),k,pin)));
            await Promise.all(made.map(c=>{
                const n=stage.classes.find(x=>x.category===c.category)?.count || 0;
                return n ? db.linkBoulders(c.id,wall.slice(0,n).map(x=>x[0].id),pin) : Promise.resolve();
            }));
        } else {
            if(!validStages(nvStages)) throw new Error('Check the boulder and advance counts.');
            const created=await db.createFormat(name,nvYear,nvStages,nvPrivate,pin);
            props.onPick(created.first_id);
            try {
                const after=await db.comps();
                const eid=after.find(c=>c.id===created.first_id)?.event_id;
                made=eid ? after.filter(c=>c.event_id===eid) : [];
                if(!made.length && nvFill) noteRef.current='Add your roster in Setup.';
                if (eid && nvDate) await db.setEventDate(eid, nvDate, pin);
            } catch { made=[]; noteRef.current='Add your roster in Setup.'; }
            void refreshFormats();
        }
        if (nvFill && made && made.length) {
            const plan = planFill(ppl, made, nvYear, nvSrc === 'groups' ? groupMemberIds(ppl, nvGroups) : undefined);
            for (const x of plan.perClass) await db.addEntries(x.comp.id, x.people.map((p) => ({ name: p.name, person_id: p.id })), 0, pin);
            await ppl.reload();
            const n = plan.perClass.reduce((k, x) => k + x.people.length, 0);
            noteRef.current = ('Filled from ' + (nvSrc === 'groups' ? 'groups' : 'people') + ': ' + n + ' added' + (plan.unplaced.length ? ', ' + plan.unplaced.length + ' skipped (' + (nvSrc === 'groups' ? 'no class fits or missing details' : 'missing gender or birth year') + ')' : '') + '.');
        }
        if (made && made[0]) props.onPick(made[0].id);
        setSub('setup');
        setNvName(''); setNvRound(''); setNvFormat('single'); setNvFormatValues(emptyFormat); setNvPrivate(false); setNvAges([]); setNvG({}); setNvSrc('all'); setNvGroups([]);
    });
    const setEventState = (eid: string, to: CompStatus) => {
        const cls = comps.filter((c) => c.event_id === eid);
        if (formats.some(f=>f.event_id===eid)) {
            void act(to==='live'?'Round is live. Open the classes you want to judge.':to==='past'?'Round ended. Judging is closed.':'Round is in Setup.',async()=>{await db.linkedState(eid,to,pin);void refreshFormats();});
            return;
        }
        if (to === 'live') {
            const ready = cls.filter((c) => !c.hidden && (c.n_athletes || 0) > 0);
            if (!ready.length) { setMsg({ kind: 'error', text: 'No class has athletes yet. Add athletes to the classes you want to run first.' }); return; }
            void act('Competition is live. ' + ready.length + ' class' + (ready.length === 1 ? '' : 'es') + ' running.', async () => {
                await db.setEventLive(ready.map((c) => c.id), true, pin);
                const off = cls.filter((c) => c.is_active && !ready.includes(c)).map((c) => c.id);
                if (off.length) await db.setEventLive(off, false, pin);
                await db.setEventStatus(eid, 'live', pin);
                const lists: Athlete[][] = [];
                for (const c of cls) lists.push(await db.athletes(c.id));
                let nextBib = 1 + Math.max(0, ...lists.flat().map((a) => a.bib || 0));
                const updates: { id: string; bib: number }[] = [];
                for (const l of lists) for (const a of l) if (a.bib == null) updates.push({ id: a.id, bib: nextBib++ });
                if (updates.length) await db.assignBibs(updates, pin);
            });
            return;
        }
        void act(to === 'past' ? 'Competition ended. It is in the past comps now.' : 'Competition is in setup.', async () => {
            const on = cls.filter((c) => c.is_active).map((c) => c.id);
            if (on.length) await db.setEventLive(on, false, pin);
            await db.setEventStatus(eid, to, pin);
        });
    };
    const [judgingClose, setJudgingClose] = useState<{ what: string; apply: () => void } | null>(null);
    const closeDialog = React.useRef<HTMLDialogElement>(null);
    React.useEffect(() => { if (judgingClose && !closeDialog.current?.open) closeDialog.current?.showModal(); }, [judgingClose]);
    const askStateEv = (eid: string, to: CompStatus) => {
        if (to === 'past') { setJudgingClose({ what:'End this round?', apply:()=>setEventState(eid,to) }); return; }
        setEventState(eid, to);
    };
    const setClassJudging = (c: Comp) => {
        const apply = () => void act(c.is_active?'Judging closed.':'Judging open.',async()=>{await db.linkedClassOpen(c.id,!c.is_active,pin);void refreshFormats();});
        if (c.is_active) setJudgingClose({ what:'Close judging for ' + c.category + '?', apply });
        else apply();
    };
    const duplicateEvent = (g: CompGroup, name: string, withAthletes: boolean, withBoulders: boolean) => void act('Copied. "' + name + '" is in Setup.', async () => {
        const first = g.cls[0];
        const classes = comps.filter((c) => c.event_id === g.eid);
        const nid = await db.duplicateEvent({ eid: g.eid, round: g.round, round_seconds: first ? first.round_seconds : 240, classes }, name, withAthletes, withBoulders, pin);
        if (nid) props.onPick(nid);
        setSub('setup'); window.scrollTo(0, 0);
    });
    const hideEvent = (eid: string, v: boolean) => void act(v ? 'Hidden from the public.' : 'Visible to the public again.', () => db.setEventHidden(eid, v, pin));
    const saveEventEdit = () => {
        if (!curComp || !curComp.event_id) return;
        const eid = curComp.event_id;
        const cls = comps.filter((c) => c.event_id === eid);
        const name = eeName.trim();
        if (!name) { setMsg({ kind: 'error', text: 'Give the competition a name.' }); return; }
        if (!eeRound) { setMsg({ kind: 'error', text: 'Pick a round.' }); return; }
        const cats = AGES.filter((x) => eeAges.includes(x)).flatMap((x) => ['M', 'F', 'Mixed'].filter((g) => (eeG[x] || []).includes(g)).map((g) => x + ' ' + g));
        if (!cats.length) { setMsg({ kind: 'error', text: 'Pick at least one age and gender.' }); return; }
        const drop = cls.filter((c) => !cats.includes(c.category));
        const blocked = drop.filter((c) => (c.n_athletes || 0) > 0);
        if (blocked.length) { setMsg({ kind: 'error', text: blocked.map((c) => c.category).join(', ') + ' still has athletes. Remove them in that class first, or keep the class.' }); return; }
        const have = cls.map((c) => c.category);
        const add = cats.filter((x) => !have.includes(x));
        const secs = roundSeconds(eeRound);
        void act('Competition saved.', async () => {
            if (formatRound) {
                if (eeRound !== curComp.round) throw new Error('The linked round type cannot be renamed here.');
                if (name !== curComp.name) throw new Error('The name is shared by all linked rounds.');
                if (curComp.ev_status !== 'setup' && (drop.length || add.length)) throw new Error('Classes can only change in Setup.');
            } else if (name !== curComp.name || eeRound !== curComp.round) await db.updateEvent(eid, { name, round: eeRound, round_seconds: secs }, pin);
            const wasDate = (curComp.ev_date || curComp.created_at || '').slice(0, 10);
            if (eeDate && eeDate !== wasDate) await db.setEventDate(eid, eeDate, pin);
            for (const c of drop) await db.deleteComp(c.id, pin);
            if (add.length) await db.createClasses(eid, { name, round: eeRound, round_seconds: secs }, add, pin);
            if (drop.some((c) => c.id === compId)) props.onPick(null);
        });
    };
    const [deletion, setDeletion] = useState<{id:string; legacy:boolean; plan?:DeleteCompetitionPlan; error?:string} | null>(null);
    const [deleteName, setDeleteName] = useState('');
    const [deleteStep, setDeleteStep] = useState<1|2>(1);
    const confirmName = React.useRef<HTMLInputElement>(null);
    React.useEffect(()=>{if(deleteStep===2) confirmName.current?.focus();},[deleteStep]);
    const [deleting, setDeleting] = useState(false);
    const deleteDialog = React.useRef<HTMLDialogElement>(null);
    React.useEffect(()=>{if(deletion && !deleteDialog.current?.open) deleteDialog.current?.showModal();},[deletion]);
    const removeEvent = async (id: string, legacy = false, plan?: DeleteCompetitionPlan) => {
        if (deleting || (plan && (!plan.token || deleteStep!==2 || deleteName!==plan.name))) return;
        setDeletion({id,legacy,plan}); setDeleting(true);
        if (!plan) {setDeleteName('');setDeleteStep(1);}
        try {
            const reply = await db.deleteCompetition(id,legacy,pin,plan?.token,plan ? deleteName : null);
            if (reply.status==='deleted') {
                setDeletion(null); props.onPick(null); await data.refresh(); void refreshFormats(); await ppl.reload();
                setMsg({kind:'ok',text:reply.name + ' deleted.'});
            } else {
                setDeleteName(''); setDeleteStep(1); setDeletion({id,legacy,plan:reply,error:reply.status==='stale'?'The competition changed. Review the new preview before confirming.':undefined});
            }
        } catch(e){setDeletion({id,legacy,plan,error:e instanceof Error?e.message:'Could not check the competition.'});}
        finally {setDeleting(false);}
    };
    const createComp = () => void act('Comp created and live.', async () => {
        const name = nName.trim();
        if (!name) throw new Error('Give the comp a name.');
        if (!CAT_RE.test(nCat)) throw new Error('Pick an age category and a gender.');
        if (!nRound) throw new Error('Pick a round.');
        const made = await db.createComp({ name, category: nCat.trim(), round: nRound.trim(), round_seconds: roundSeconds(nRound) }, pin);
        const id = made && made[0] ? made[0].id : '';
        if (!id) throw new Error('The comp was not created.');
        if (nCopy) {
            const [as, bs] = await Promise.all([db.athletes(nCopy), db.boulders(nCopy, (comps.find((c) => c.id === nCopy) || {} as Comp).event_id)]);
            if (as.length && nWithAth) await db.addEntries(id, as.filter((a) => !!a.person_id).map((a) => ({ name: a.name, person_id: a.person_id as string })), 0, pin);
            for (const b of bs) await db.addBoulder(id, b.name, b.image_path, b.order_index, pin);
        }
        if (!nCopy) for (let k = 0; k < 4; k++) await db.addBoulder(id, 'B' + (k + 1), null, k, pin);
        await db.setLive(id, true, pin);
        props.onPick(id);
        setSub('setup');
        setNName(''); setNCat(''); setNRound(''); setNCopy('');
    });
    const saveComp = () => void act('Comp saved.', async () => {
        if (!eName.trim()) throw new Error('The name can not be empty.');
        if (curComp && eCat.trim() !== curComp.category && !CAT_RE.test(eCat.trim())) throw new Error('Pick an age category and a gender.');
        const roundOk = ['Quali', 'Semi', 'Final'].includes(eRound.trim());
        if (curComp && eRound.trim() !== curComp.round && !roundOk) throw new Error('Pick a round.');
        const body: Record<string, unknown> = { name: eName.trim(), category: eCat.trim(), round: eRound.trim() };
        if (roundOk) body.round_seconds = roundSeconds(eRound.trim());
        await db.patch('comps', compId, body, pin);
    });
    const toggleComp = (c: Comp) => void act(c.is_active ? 'Comp ended, it left the live view.' : 'Now live for everyone.', () => db.setLive(c.id, !c.is_active, pin));
    const toggleLive = () => void act(curComp && curComp.is_active ? 'Taken off the live view.' : 'Now live for everyone.', () => db.setLive(compId, !(curComp && curComp.is_active), pin));
    const curC = comps.find((c) => c.id === compId);
    const entries: { key: string; label: string; status: CompStatus; first: string }[] = [];
    for (const c of comps.slice().reverse()) {
        const key = c.event_id ? 'e:' + c.event_id : c.id;
        if (entries.some((e) => e.key === key)) continue;
        const sib = c.event_id ? comps.filter((x) => x.event_id === c.event_id) : [c];
        const st: CompStatus = c.event_id ? (sib.some((x) => x.is_active) ? 'live' : evStatus(c)) : evStatus(c);
        entries.push({ key, label: c.event_id ? c.name + ' · ' + c.round : compLabel(c), status: st, first: (sib.find((x) => !x.hidden) || sib[0]).id });
    }
    const curKey = curC ? (curC.event_id ? 'e:' + curC.event_id : curC.id) : '';
    const curEntry = entries.find((e) => e.key === curKey);
    const sibs = curC && curC.event_id ? comps.filter((c) => c.event_id === curC.event_id) : [];
    const [bibSnapshot, setBibSnapshot] = useState<{ event: string; rows: Athlete[] }>({ event: '', rows: [] });
    const bibList = bibSnapshot.event === evId ? bibSnapshot.rows : [];
    const [bibResetOpen, setBibResetOpen] = useState(false);
    const [bibResetLoading, setBibResetLoading] = useState(false);
    const [bibResetPlan, setBibResetPlan] = useState<BibResetPlan | null>(null);
    const [bibResetError, setBibResetError] = useState('');
    const [bibResetChanged, setBibResetChanged] = useState(false);
    const bibResetDialog = React.useRef<HTMLDialogElement>(null);
    const bibResetTrigger = React.useRef<HTMLButtonElement>(null);
    const bibResetEvent = React.useRef(evId);
    bibResetEvent.current = evId;
    React.useEffect(() => {
        if (bibResetOpen && bibResetDialog.current && !bibResetDialog.current.open) bibResetDialog.current.showModal();
    }, [bibResetOpen]);
    const closeBibReset = () => {
        if (bibResetLoading) return;
        bibResetDialog.current?.close(); setBibResetOpen(false);
        bibResetTrigger.current?.focus();
    };
    const requestBibReset = async (expected: string | null) => {
        if (!evId || bibResetLoading) return;
        if (!expected) { setBibResetPlan(null); setBibResetChanged(false); setBibResetOpen(true); }
        setBibResetError(''); setBibResetLoading(true);
        try {
            const reply = await db.resetBibs(evId, pin, expected);
            if (bibResetEvent.current !== evId || !bibResetDialog.current?.open) return;
            if (reply.status === 'preview' || reply.status === 'stale') {
                setBibResetPlan(reply); setBibResetChanged(reply.status === 'stale');
            } else if (reply.status === 'blocked') {
                setBibResetError(reply.reason); setBibResetPlan(null);
            } else if (reply.status === 'applied') {
                bibResetDialog.current.close(); setBibResetOpen(false); setBibOpen(true);
                setMsg({ kind: 'ok', text: reply.changed ? `Bibs reset for ${reply.total} ${reply.total === 1 ? 'athlete' : 'athletes'}.` : 'Bibs already match the preview.' });
                setBibSnapshot({ event: '', rows: [] });
                await data.refresh();
                const all = await db.eventAthletes(sibs.map((c) => c.id));
                if (bibResetEvent.current === evId) setBibSnapshot({ event: evId, rows: all.filter((a) => a.bib != null).sort((x, y) => (x.bib || 0) - (y.bib || 0)) });
                bibResetTrigger.current?.focus();
            }
        } catch (e) {
            if (bibResetEvent.current === evId) {
                setBibResetError(e instanceof Error ? e.message : 'Could not check the bib reset.');
                setBibResetPlan(null);
            }
        } finally { setBibResetLoading(false); }
    };
    const [bibOpen, setBibOpen] = useState(false);
    React.useEffect(() => {
        let dead = false;
        if (!evId) { setBibSnapshot({ event: '', rows: [] }); return; }
        void db.eventAthletes(sibs.map((c) => c.id)).then((all) => { if (!dead) setBibSnapshot({ event: evId, rows: all.filter((a) => a.bib != null).sort((x, y) => (x.bib || 0) - (y.bib || 0)) }); });
        return () => { dead = true; };
    }, [evId, compId, athletes, comps]); // eslint-disable-line react-hooks/exhaustive-deps
    const catOf = (cid: string) => { const c = comps.find((x) => x.id === cid); return c ? c.category : ''; };
    const bibProfile = (id: string) => { const p = ppl.priv[id]; return [p?.birth_year, p?.club].filter(Boolean).join(' · '); };
    const [bibExporting, setBibExporting] = useState(false);
    const bibButton = React.useRef<HTMLButtonElement>(null);
    const bibEvent = React.useRef(evId);
    bibEvent.current = evId;
    const exportBibs = async () => {
        if (!curC || !bibList.length || bibExporting) return;
        setBibExporting(true); setMsg(null);
        try {
            if (!(await db.checkPin(pin))) throw new Error('The admin code is no longer valid. Sign in again to download the PDF.');
            const ids = [...new Set(bibList.flatMap((a) => a.person_id ? [a.person_id] : []))];
            const [{ makeBibPdf }, details] = await Promise.all([import('./bib-pdf'), db.bibDetails(ids, pin)]);
            const byId = new Map(details.map((p) => [p.person_id, p]));
            const rows = bibList.map((a) => {
                const p = a.person_id ? byId.get(a.person_id) : undefined;
                return { bib: a.bib!, name: a.name, category: catOf(a.comp_id || ''), birthYear: p?.birth_year, club: p?.club };
            });
            const pdf = await makeBibPdf('Picomps', curC.name, curC.round, rows);
            if (bibEvent.current !== evId || !bibButton.current) return;
            const url = URL.createObjectURL(pdf);
            const slug = [curC.name, curC.round].join(' ').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 90);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${slug || 'competition'}-bibs.pdf`;
            document.body.append(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (e) {
            if (bibEvent.current === evId && bibButton.current) setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Could not download the bib list PDF.' });
        } finally { setBibExporting(false); }
    };
    const locked = !!(curC && curC.event_id && curEntry && curEntry.status === 'past');
    const stLabel: Record<CompStatus, string> = { setup: 'Setup', live: 'Live', past: 'Past' };
    const picker = comps.length > 0 && (
        <div className="bc-card"><h3 className="bc-h">Competition</h3>
            <select className="bc-input" value={curKey} onChange={(e) => { const en = entries.find((x) => x.key === e.target.value); if (en) props.onPick(en.first); setAskEnd(false); }} aria-label="Competition you are working on">
                {(['setup', 'live', 'past'] as const).filter((st) => entries.some((e) => e.status === st)).map((st) => <optgroup key={st} label={stLabel[st]}>{entries.filter((e) => e.status === st).map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}</optgroup>)}
            </select>
            {curC && curC.event_id && curEntry && (
                <div className="bc-row bc-nowrap" style={{ alignItems: 'center' }}>
                    <span className={'bc-state bc-state-' + curEntry.status}>{stLabel[curEntry.status]}</span>
                    <span className="bc-grow" />
                    {curEntry.status === 'live'
                        ? <button type="button" className={'bc-btn bc-btn-end' + (askEv === curC.event_id ? ' bc-btn-end-ask' : '')} disabled={busy} onClick={() => askStateEv(curC.event_id as string, 'past')}>{askEv === curC.event_id ? 'End?' : 'End'}</button>
                        : <button type="button" className="bc-btn bc-btn-golive" disabled={busy} onClick={() => askStateEv(curC.event_id as string, curEntry.status === 'past' ? 'setup' : 'live')}>{curEntry.status === 'past' ? 'Back to setup' : 'Set live'}</button>}
                </div>)}
            {locked && <span className="bc-muted">Ended and locked. Back to setup to edit it.</span>}
            {curC && curC.event_id && curEntry && curEntry.status === 'setup' && <span className="bc-muted">In setup. Only you see it.</span>}
            {sibs.length > 0 && <>
                <div className="bc-row">{sibs.map((c) => <button type="button" key={c.id} className={'bc-chip' + (c.id === compId ? ' bc-chip-on' : '')} onClick={() => { props.onPick(c.id); setAskEnd(false); }}>{c.category} · {c.n_athletes || 0}</button>)}</div>
            </>}
        </div>);
    const subtabs = (
        <div className="bc-tabs" role="tablist" aria-label="Admin sections">
            {(['setup', 'create', 'comps', 'people'] as const).map((k) => (
                <button type="button" role="tab" key={k} aria-selected={sub === k} className={'bc-tab' + (sub === k ? ' bc-tab-on' : '')} onClick={() => setSub(k)}>{k === 'setup' ? 'Setup' : k === 'create' ? 'Create' : k === 'comps' ? 'Comps' : 'People'}</button>))}
        </div>);

    const judgeCard = (
        <div className="bc-card"><h3 className="bc-h">{formatRound ? 'Manage judging' : 'Judge code'}</h3>
                {formatRound && <div className="bc-format-rows">{sibs.filter(c=>!c.hidden).map(c=><div className="bc-format-row" key={c.id}>
                    <span>{c.category} · {c.is_active ? 'Open' : 'Closed'}</span>
                    <button type="button" className="bc-btn bc-btn-secondary" disabled={busy||curC?.ev_status!=='live'} onClick={()=>setClassJudging(c)}>{c.is_active?'Close':'Open'}</button>
                </div>)}</div>}
                {evId ? <>
                    <span className="bc-muted">{jCode === null ? 'Loading…' : jCode ? formatRound ? 'This code opens this round’s open classes only:' : 'Judges of ' + (curComp ? curComp.name : '') + ' use this code. It works for every class of this comp and only for this comp:' : 'No code yet. Save one below.'}</span>
                    {jCode && <div className="bc-jcode">{jCode}</div>}
                    <div className="bc-row">
                        <input className="bc-input bc-grow" inputMode="numeric" maxLength={4} placeholder="New 4 digit code" value={jNew} onChange={(e) => setJNew(e.target.value.replace(/\D/g, '').slice(0, 4))} />
                        <button type="button" className="bc-btn bc-btn-act" disabled={busy || jNew.length !== 4} onClick={() => void act('Judge code saved. The old code stopped working.', async () => { await db.setEventJudgeCode(evId, jNew, pin); setJCode(jNew); setJNew(''); })}>Save</button>
                    </div>
                </> : <span className="bc-muted">Pick a competition above to see its judge code.</span>}
                <label className="bc-muted bc-check"><input type="checkbox" checked={tShow} disabled={busy} onChange={(e) => { const v = e.target.checked; void act(v ? 'Timer shown in the judge console.' : 'Timer hidden in the judge console.', async () => { await db.setShowTimer(v, pin); setTShow(v); }); }} /> Display timer in judge console</label>
        </div>
    );
    return (
        <>
            {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
            {subtabs}
            {judgingClose && <dialog ref={closeDialog} className="bc-bib-dialog" aria-labelledby="judge-close-title" onCancel={()=>setJudgingClose(null)}>
                <h3 id="judge-close-title">{judgingClose.what}</h3>
                <p>Ask each judge to save their scores before closing. This screen cannot see unsaved scores on other devices.</p>
                <div className="bc-bib-dialog-actions">
                    <button type="button" className="bc-btn bc-btn-secondary" autoFocus onClick={()=>setJudgingClose(null)}>Keep judging open</button>
                    <button type="button" className="bc-btn bc-btn-end" onClick={()=>{const apply=judgingClose.apply;setJudgingClose(null);apply();}}>Judges have saved</button>
                </div>
            </dialog>}
            {deletion && <dialog ref={deleteDialog} className="bc-bib-dialog" aria-labelledby="delete-comp-title" onCancel={e=>{e.preventDefault();if(!deleting)setDeletion(null);}}>
                <h3 id="delete-comp-title">{deletion.plan ? `Delete ${deletion.plan.name}?` : 'Delete competition'}</h3>
                {deletion.error && <p role="alert">{deletion.error}</p>}
                {deleting && !deletion.plan && <p role="status">Checking competition…</p>}
                {deletion.plan && <>
                    <small className="bc-muted">Step {deleteStep} of 2</small>
                    {deletion.plan.live && <Banner kind="error">This competition is live. Deleting it stops judging immediately.</Banner>}
                    <p>Permanently delete the whole competition. This cannot be undone in the app.</p>
                    <p><b>{deletion.plan.rounds.join(' · ')}</b><br/>{deletion.plan.classes} classes · {deletion.plan.entries} entries · {deletion.plan.boulders} boulders · {deletion.plan.scores} saved scores</p>
                    <p>Other competitions and athlete profiles stay.</p>
                    {deleteStep===2 && <label>Type <b>{deletion.plan.name}</b> to confirm
                        <input ref={confirmName} className="bc-input" autoComplete="off" aria-label="Competition name to confirm" value={deleteName} onChange={e=>setDeleteName(e.target.value)} disabled={deleting}/>
                    </label>}
                </>}
                <div className="bc-bib-dialog-actions">
                    <button type="button" className="bc-btn bc-btn-secondary" autoFocus disabled={deleting} onClick={()=>setDeletion(null)}>Cancel</button>
                    {deletion.plan && deleteStep===1 && <button type="button" className="bc-btn bc-btn-secondary" disabled={deleting || !deletion.plan.token} onClick={()=>setDeleteStep(2)}>Continue</button>}
                    {deletion.plan && deleteStep===2 && <button type="button" className="bc-btn bc-btn-secondary" disabled={deleting} onClick={()=>{setDeleteStep(1);setDeleteName('');}}>Back</button>}
                    {deletion.plan && deleteStep===2 && <button type="button" className="bc-btn bc-btn-end" disabled={deleting || deleteName!==deletion.plan.name} onClick={()=>void removeEvent(deletion.id,deletion.legacy,deletion.plan)}>{deleting?'Deleting…':'Delete permanently'}</button>}
                </div>
            </dialog>}
            {sub === 'people' && <PeopleTab ppl={ppl} pin={pin} onChanged={() => void data.refresh()} onProfile={props.onProfile} />}
            {sub === 'setup' && picker}
            {sub === 'setup' && formatRound && curC && <React.Fragment key={evId}>
                <LinkedRounds round={formatRound} formats={formats} comps={comps} current={curC} onPick={props.onPick} onPreset={formatRound.position===1&&!formatRound.locked&&!busy ? hasSemi=>{
                    if (window.confirm(hasSemi?'Add a Semi-final and use the default cutoffs?':'Remove the unused Semi-final and use the default Final cutoff?'))
                        void act('Format saved.',async()=>{await db.editLinkedFormat(evId,hasSemi,pin);void refreshFormats();});
                } : undefined} />
                <RoundRules round={formatRound} pin={pin} onRefresh={()=>void refreshFormats()} />
                {formatRound.advance_to!==null && curC.ev_status==='past' && <AdvanceCard event={evId} pin={pin} onSaved={()=>{void data.refresh();void refreshFormats();}}
                    lockReason={nextRound?.roster_locked ? 'Advance is locked. The next round opened for judging or has scores. Mark any non-starter DNS in that round.' : undefined}/>}
            </React.Fragment>}
            {sub === 'setup' && compId && evId && (
            <div className="bc-card">
                <div className="bc-row bc-bib-header">
                    <h3 className="bc-h">Bib list ({bibList.length})</h3>
                    <div className="bc-row bc-nowrap bc-bib-controls">
                    <button type="button" ref={bibResetTrigger} className="bc-btn bc-btn-secondary bc-bib-export" onClick={() => void requestBibReset(null)} disabled={bibResetLoading || curEntry?.status !== 'setup' || sibs.some((c) => c.is_active)}>Reset</button>
                    <button type="button" ref={bibButton} className="bc-btn bc-btn-act bc-bib-export" onClick={() => void exportBibs()} disabled={bibExporting || bibResetLoading || !bibList.length} aria-label="Download bib list PDF">{bibExporting ? 'Preparing…' : 'PDF'}</button>
                    <button type="button" className="bc-mini" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} aria-expanded={bibOpen} disabled={!bibList.length} aria-label={bibOpen ? 'Hide bib list' : 'Show bib list'} onClick={() => setBibOpen(!bibOpen)}>
                        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" style={{ display: 'block' }}><path d={bibOpen ? 'M2 8 L6 4 L10 8' : 'M2 4 L6 8 L10 4'} stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                    </div>
                </div>
                {(curEntry?.status !== 'setup' || sibs.some((c) => c.is_active)) && <small className="bc-muted bc-bib-guard">Reset is available in Setup with all classes closed and no saved results.</small>}
                {bibResetOpen && <dialog ref={bibResetDialog} className="bc-bib-dialog" aria-labelledby="bib-reset-title" onCancel={(e) => { e.preventDefault(); closeBibReset(); }}>
                    <h3 id="bib-reset-title">{bibResetPlan ? `Reset bibs for ${bibResetPlan.name}${bibResetPlan.round ? ' · ' + bibResetPlan.round : ''}?` : 'Reset bibs'}</h3>
                    {bibResetError && <p role="alert">{bibResetError}</p>}
                    {bibResetLoading && !bibResetPlan && <p role="status">Checking competition…</p>}
                    {bibResetPlan && <>
                        {bibResetChanged && <p role="status">The roster changed. Check the updated preview before confirming.</p>}
                        <p>This will reassign bib numbers from 1 for {bibResetPlan.rows.length} {bibResetPlan.rows.length === 1 ? 'athlete' : 'athletes'} across all classes.</p>
                        <p>Previously printed bibs and older PDFs may be out of date.</p>
                        <div className="bc-bib-reset-list" tabIndex={0} aria-label="Old and new bib numbers">
                            <table><thead><tr><th scope="col">Athlete / class</th><th scope="col">Old</th><th scope="col">New</th></tr></thead>
                            <tbody>{bibResetPlan.rows.map((r) => <tr key={r.id}><td><strong>{r.name}</strong><small>{r.category}</small></td><td>{r.old_bib ?? '—'}</td><td>{r.new_bib}</td></tr>)}</tbody></table>
                        </div>
                    </>}
                    <div className="bc-bib-dialog-actions">
                        <button type="button" className="bc-btn bc-btn-secondary" autoFocus onClick={closeBibReset} disabled={bibResetLoading}>{bibResetError ? 'Close' : 'Cancel'}</button>
                        {bibResetPlan && <button type="button" className="bc-btn bc-btn-end" disabled={bibResetLoading} onClick={() => void requestBibReset(bibResetPlan.token)}>{bibResetLoading ? 'Resetting…' : 'Reset'}</button>}
                    </div>
                </dialog>}
                {bibOpen && bibList.map((a) => (
                    <div className="bc-bib-row" key={a.id}>
                        <span className="bc-muted bc-bib-num">{a.bib}</span>
                        <div className="bc-bib-person"><strong>{a.name}</strong>
                            {a.person_id && bibProfile(a.person_id) && <small className="bc-muted">{bibProfile(a.person_id)}</small>}
                        </div>
                        <span className="bc-muted bc-bib-class">{catOf(a.comp_id || '')}</span>
                    </div>))}
            </div>)}
            {sub === 'setup' && comps.length === 0 && <Banner kind="info">No comps yet. Create one under Comps.</Banner>}



            {sub === 'setup' && compId && (<>
            {evId && !locked && !rosterLocked && sibs.length > 0 && curC && <FillFromPeople ppl={ppl} classes={sibs} season={seasonOf(curC)} busy={busy} onSeason={(y) => void act('Season year set to ' + y + '.', () => db.setSeasonYear(evId, y, pin))} onApply={applyFill} />}
            <div className="bc-card"><h3 className="bc-h">Athletes ({athletes.length})</h3>
                {rosterLocked && <Banner kind="info">Judging has started. You can no longer add or remove athletes in this round. Use DNS for non-starters with no scores.</Banner>}
                {athletes.map((a, i) => (
                    <div className="bc-list-item" key={a.id}>
                        <span className="bc-muted">{i + 1}</span><span className="bc-list-name">{a.name}{a.format_dns && <small className="bc-standing-note">DNS</small>}</span>
                        {formatRound && <button type="button" className="bc-mini bc-mini-text" disabled={busy || (!a.format_dns && results.some(r=>r.athlete_id===a.id))} onClick={()=>void act(a.format_dns?'DNS cleared.':'Marked DNS. Other rounds are unchanged.',()=>db.formatDns(a.id,!a.format_dns,pin))}>{a.format_dns?'Undo DNS':'DNS'}</button>}
                        {!locked && <><button type="button" className="bc-mini" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                        <button type="button" className="bc-mini" disabled={busy || i === athletes.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                        {!rosterLocked && <button type="button" className="bc-mini" disabled={busy} onClick={() => void act('Athlete removed.', async () => {
                            await checkRosterEditable();
                            await db.removeAthlete(compId, a.id, pin);
                            await ppl.reload();
                        })} aria-label={'Remove ' + a.name}>✕</button>}</>}
                    </div>))}
                {!locked && !rosterLocked && <AddAthlete ppl={ppl} inComp={new Set(athletes.map((a) => a.person_id).filter((x): x is string => !!x))} busy={busy} onAddPeople={addPeople} onCreate={addNewPeople} />}
                {!locked && <button type="button" className="bc-btn bc-btn-ghost" disabled={busy || athletes.length < 2} onClick={shuffle}>Shuffle order</button>}
            </div>

            {!evId && (<>
            <div className="bc-card"><h3 className="bc-h">Boulders ({boulders.length})</h3>
                {boulders.map((b, i) => (
                    <div className="bc-brow" key={b.id}>
                        <label className="bc-thumbwrap" aria-label={'Photo for ' + b.name}>
                            {b.image_path && props.images[b.image_path] ? <img className="bc-thumb" src={props.images[b.image_path]} alt="" /> : <span className="bc-thumb bc-thumb-empty">+ photo</span>}
                            <input type="file" accept="image/*" className="bc-hidden" disabled={busy} onChange={(e) => { photoB(b, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
                        </label>
                        <div className="bc-bbtns">
                            <button type="button" className="bc-mini bc-mini-s" disabled={busy || i === 0} onClick={() => moveB(i, -1)} aria-label="Move up">↑</button>
                            <button type="button" className="bc-mini bc-mini-s" disabled={busy || i === boulders.length - 1} onClick={() => moveB(i, 1)} aria-label="Move down">↓</button>
                            <button type="button" className="bc-mini bc-mini-s" disabled={busy} onClick={() => removeBoulder(b)} aria-label={'Remove ' + b.name}>✕</button>
                        </div>
                        <input className="bc-input bc-bname" key={b.id + '|' + b.name} defaultValue={b.name} aria-label={'Name of boulder ' + (i + 1)} onBlur={(e) => renameB(b, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                    </div>))}
                <button type="button" className="bc-btn bc-btn-secondary" disabled={busy} onClick={() => addBoulders(boulders.length === 0 ? 4 : 1)}>{boulders.length === 0 ? '+ Add 4 boulders' : '+ Add boulder'}</button>
            </div>
            </>)}
            {evId && locked && <div className="bc-card"><h3 className="bc-h">Boulders in this class ({links.filter((id) => wall.some((b) => b.id === id)).length} of {wall.length})</h3><span className="bc-muted">{wall.filter((b) => links.includes(b.id)).map((b) => b.name).join(', ') || 'None'}</span></div>}
            {evId && !locked && (<>
            <div className="bc-card">
                <div className="bc-row bc-nowrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 className="bc-h">Boulders in this class ({links.filter((id) => wall.some((b) => b.id === id)).length} of {wall.length})</h3>
                    {wall.length > 0 && <button type="button" className="bc-mini bc-mini-text" disabled={busy || wall.every((b) => links.includes(b.id))} onClick={linkAll}>Select all</button>}
                </div>
                {wall.length === 0 && <span className="bc-muted">The wall has no boulders yet. Add them in the card below.</span>}
                <div className="bc-pickgrid">
                    {wall.map((b) => { const on = links.includes(b.id); const sc = results.some((r) => r.boulder_id === b.id); return (
                        <button type="button" key={b.id} aria-pressed={on} disabled={busy} title={sc ? b.name + ' has scores in this class' : b.name} className={'bc-chip bc-pick' + (on ? ' bc-chip-on' : '') + (on && sc ? ' bc-pick-scored' : '')} onClick={() => toggleLink(b)}>
                            {b.name}
                        </button>); })}
                </div>
                <span className="bc-muted">Blue boulders have scores and can not be removed.</span>
            </div>
            <div className="bc-card"><h3 className="bc-h">Wall boulders ({wall.length})</h3>
                <span className="bc-muted">{curComp ? curComp.name : ''}: created once, shared by all its classes.</span>
                {wall.map((b, i) => (
                    <div className="bc-brow" key={b.id}>
                        <label className="bc-thumbwrap" aria-label={'Photo for ' + b.name}>
                            {b.image_path && wallImages[b.image_path] ? <img className="bc-thumb" src={wallImages[b.image_path]} alt="" /> : <span className="bc-thumb bc-thumb-empty">+ photo</span>}
                            <input type="file" accept="image/*" className="bc-hidden" disabled={busy} onChange={(e) => { photoW(b, e.target.files && e.target.files[0] ? e.target.files[0] : null); e.target.value = ''; }} />
                        </label>
                        <div className="bc-bbtns">
                            <button type="button" className="bc-mini bc-mini-s" disabled={busy || i === 0} onClick={() => moveW(i, -1)} aria-label="Move up">↑</button>
                            <button type="button" className="bc-mini bc-mini-s" disabled={busy || i === wall.length - 1} onClick={() => moveW(i, 1)} aria-label="Move down">↓</button>
                            <button type="button" className="bc-mini bc-mini-s" disabled={busy} onClick={() => removeW(b)} aria-label={'Remove ' + b.name}>✕</button>
                        </div>
                        <input className="bc-input bc-bname" key={b.id + '|' + b.name} defaultValue={b.name} aria-label={'Name of wall boulder ' + (i + 1)} onBlur={(e) => renameW(b, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
                    </div>))}
                {wall.length > 0 && <span className="bc-muted">Tap a thumbnail to add or replace its photo. Edit a name in place. Changes show in every class.</span>}
                <button type="button" className="bc-btn bc-btn-secondary" disabled={busy} onClick={() => addWall(1)}>+ Add boulder to the wall</button>
            </div>
            </>)}


            {curComp && evId && !locked && (
                <div className="bc-card"><h3 className="bc-h">Edit competition</h3>
                    <input className="bc-input" disabled={!!formatRound} placeholder="Name" value={eeName} onChange={(e) => setEeName(e.target.value)} aria-label="Competition name" />
                    <div className="bc-row bc-nowrap" style={{ alignItems: 'center' }}>
                        <span className="bc-muted bc-grow">Competition date</span>
                        <input className="bc-input" type="date" value={eeDate} onChange={(e) => setEeDate(e.target.value)} aria-label="Competition date" style={{ maxWidth: 176 }} />
                    </div>
                    {!formatRound && <div className="bc-seg" role="group" aria-label="Round">
                        {['Quali', 'Semi', 'Final'].map((r) => <button type="button" key={r} className={'bc-chip' + (eeRound === r ? ' bc-chip-on' : '')} aria-pressed={eeRound === r} onClick={() => setEeRound(r)}>{r}</button>)}
                    </div>}
                    <span className="bc-muted">Age categories</span>
                    <div className="bc-row">
                        {AGES.map((a) => <button type="button" key={a} className={'bc-chip' + (eeAges.includes(a) ? ' bc-chip-on' : '')} aria-pressed={eeAges.includes(a)} onClick={() => setEeAges(eeAges.includes(a) ? eeAges.filter((x) => x !== a) : [...eeAges, a])}>{a}</button>)}
                    </div>
                    {AGES.filter((a) => eeAges.includes(a)).map((a) => (
                        <div className="bc-row bc-nowrap" key={a} style={{ alignItems: 'center' }}>
                            <b style={{ minWidth: 64 }}>{a}</b>
                            <div className="bc-seg bc-grow" role="group" aria-label={'Genders for ' + a}>
                                {['M', 'F', 'Mixed'].map((g) => { const on = (eeG[a] || []).includes(g); return <button type="button" key={g} className={'bc-chip' + (on ? ' bc-chip-on' : '')} aria-pressed={on} onClick={() => setEeG({ ...eeG, [a]: on ? (eeG[a] || []).filter((x) => x !== g) : [...(eeG[a] || []), g] })}>{g}</button>; })}
                            </div>
                        </div>))}
                    <span className="bc-muted">Untick a class to remove it (only if it has no athletes). New classes start empty.</span>
                    <button type="button" className="bc-btn bc-btn-primary" disabled={busy} onClick={saveEventEdit}>Save competition</button>
                    <button type="button" className="bc-btn bc-btn-act" disabled={busy} onClick={() => hideEvent(evId, !curComp.ev_hidden)}>{curComp.ev_hidden ? 'Private' : 'Public'}</button>
                    <button type="button" className="bc-btn bc-btn-danger" disabled={busy} onClick={() => void removeEvent(evId)}>Delete</button>
                </div>)}
            {curComp && !evId && (
                <div className="bc-card"><h3 className="bc-h">This comp</h3>
                    <span className="bc-muted">Editing: {compLabel(curComp)}{curComp.is_active ? ' (live)' : ''}</span>
                    <input className="bc-input" placeholder="Name" value={eName} onChange={(e) => setEName(e.target.value)} />
                    <CompFields cat={eCat} setCat={setECat} round={eRound} setRound={setERound} />
                    {evId && <label className="bc-muted bc-check"><input type="checkbox" checked={!!curComp.hidden} disabled={busy} onChange={(e) => { const v = e.target.checked; void act(v ? 'Class hidden.' : 'Class visible.', () => db.patch('comps', compId, v ? { hidden: true, is_active: false } : { hidden: false }, pin)); }} /> Hide this class (kept out of the lists and the competition live button)</label>}
                    <div className="bc-row bc-nowrap bc-three">
                        <button type="button" className="bc-btn bc-btn-act" disabled={busy} onClick={saveComp}>Save</button>
                    </div>
                        <div className="bc-row bc-nowrap bc-three">
                            <button type="button" className={'bc-btn ' + (curComp.is_active ? (askEnd ? 'bc-btn-end bc-btn-end-ask' : 'bc-btn-end') : 'bc-btn-golive')} disabled={busy} onClick={() => { if (curComp.is_active && !askEnd) { setAskEnd(true); return; } setAskEnd(false); toggleLive(); }}>{curComp.is_active ? (askEnd ? 'Sure? End' : 'End comp') : 'Set live'}</button>
                            <button type="button" className="bc-btn bc-btn-danger" onClick={() => void removeEvent(compId,true)}>Delete this comp</button>
                        </div>
                </div>)}

            </>)}

            {sub === 'setup' && judgeCard}

            {sub === 'create' && (<>
            <div className="bc-card"><h3 className="bc-h">New competition</h3>
                <input className="bc-input" placeholder="Name, e.g. Spring cup" value={nvName} onChange={(e) => setNvName(e.target.value)} />
                {!formatError && <FormatPicker format={nvFormat} onChange={setNvFormat} />}
                <span className="bc-muted">Visibility</span>
                <div className="bc-seg" role="group" aria-label="Competition visibility">
                    <button type="button" className={'bc-chip'+(!nvPrivate?' bc-chip-on':'')} aria-pressed={!nvPrivate} onClick={()=>setNvPrivate(false)}>Public</button>
                    <button type="button" className={'bc-chip'+(nvPrivate?' bc-chip-on':'')} aria-pressed={nvPrivate} onClick={()=>setNvPrivate(true)}>Private</button>
                </div>
                <small className="bc-muted">{nvPrivate ? 'Hidden from public Results. You can still run judging.' : 'Rounds show in public Results once they go live.'}</small>
                {nvFormat==='single' && <div className="bc-seg" role="group" aria-label="Round">
                    {['Quali', 'Semi', 'Final'].map((r) => <button type="button" key={r} className={'bc-chip' + (nvRound === r ? ' bc-chip-on' : '')} aria-pressed={nvRound === r} onClick={() => setNvRound(r)}>{r}</button>)}
                </div>}
                <span className="bc-muted">Age categories</span>
                <div className="bc-row">
                    {AGES.map((a) => <button type="button" key={a} className={'bc-chip' + (nvAges.includes(a) ? ' bc-chip-on' : '')} aria-pressed={nvAges.includes(a)} onClick={() => setNvAges(nvAges.includes(a) ? nvAges.filter((x) => x !== a) : [...nvAges, a])}>{a}</button>)}
                </div>
                {AGES.filter((a) => nvAges.includes(a)).map((a) => (
                    <div className="bc-row bc-nowrap" key={a} style={{ alignItems: 'center' }}>
                        <b style={{ minWidth: 64 }}>{a}</b>
                        <div className="bc-seg bc-grow" role="group" aria-label={'Genders for ' + a}>
                            {['M', 'F', 'Mixed'].map((g) => { const on = (nvG[a] || []).includes(g); return <button type="button" key={g} className={'bc-chip' + (on ? ' bc-chip-on' : '')} aria-pressed={on} onClick={() => setNvG({ ...nvG, [a]: on ? (nvG[a] || []).filter((x) => x !== g) : [...(nvG[a] || []), g] })}>{g}</button>; })}
                        </div>
                    </div>))}
                <StageFields format={nvFormat} cats={nvCats} values={nvFormatValues} onChange={setNvFormatValues} />
                <div className="bc-row bc-nowrap" style={{ alignItems: 'center' }}>
                    <span className="bc-muted bc-grow">Competition date</span>
                    <input className="bc-input" type="date" value={nvDate} onChange={(e) => setNvDate(e.target.value)} aria-label="Competition date" style={{ maxWidth: 176 }} />
                </div>
                <small className="bc-muted">Shown in the comp lists. Defaults to today; change it for a comp held on another day.</small>
                <div className="bc-row bc-nowrap" style={{ alignItems: 'center' }}>
                    <span className="bc-muted bc-grow">Season year (for ages)</span>
                    <button type="button" className="bc-mini" onClick={() => setNvYear(nvYear - 1)} aria-label="Previous year">−</button>
                    <b style={{ minWidth: 48, textAlign: 'center' }}>{nvYear}</b>
                    <button type="button" className="bc-mini" onClick={() => setNvYear(nvYear + 1)} aria-label="Next year">+</button>
                </div>
                <label className="bc-muted bc-check"><input type="checkbox" checked={nvFill} onChange={(e) => setNvFill(e.target.checked)} /> Fill the classes with people who fit (by gender and birth year)</label>
                {nvFill && <>
                    <div className="bc-seg" role="group" aria-label="Fill source">
                        <button type="button" className={'bc-chip' + (nvSrc === 'all' ? ' bc-chip-on' : '')} aria-pressed={nvSrc === 'all'} onClick={() => setNvSrc('all')}>Everyone who fits</button>
                        <button type="button" className={'bc-chip' + (nvSrc === 'groups' ? ' bc-chip-on' : '')} aria-pressed={nvSrc === 'groups'} onClick={() => setNvSrc('groups')}>Selected groups</button>
                    </div>
                    {nvSrc === 'groups' && <>
                        {ppl.groups.length === 0 && <span className="bc-muted">No groups yet. Create them in Admin, People, Groups.</span>}
                        <div className="bc-row">{ppl.groups.map((g) => { const on = nvGroups.includes(g.id); return <button type="button" key={g.id} aria-pressed={on} className={'bc-chip' + (on ? ' bc-chip-on' : '')} onClick={() => setNvGroups(on ? nvGroups.filter((x) => x !== g.id) : [...nvGroups, g.id])}>{g.name}</button>; })}</div>
                    </>}
                </>}
                <button type="button" className="bc-btn bc-btn-primary" disabled={busy || !nvName.trim() || (nvFormat==='single' && !nvRound) || !validStages(nvStages) || !nvCats.length || (nvFill && nvSrc === 'groups' && nvGroups.length === 0)} onClick={createEvent}>Create competition</button>
                <span className="bc-muted">Classes without athletes stay out of Results.</span>
            </div>


            </>)}

            {sub === 'comps' && (<>
            <CoachCompsTab comps={comps} formats={formats} busy={busy} askEnd={askEv} onOpen={(id) => { props.onPick(id); setSub('setup'); window.scrollTo(0, 0); }} onState={askStateEv} onHide={hideEvent} onDelete={(id,legacy)=>void removeEvent(id,legacy)} onLegacy={toggleComp} onDuplicate={duplicateEvent} />
            <div className="bc-card"><h3 className="bc-h">Connection</h3>
                <button type="button" className="bc-btn bc-btn-secondary" disabled={busy} onClick={test}>Test connection</button></div>
            </>)}
        </>
    );
}


type ProfRow = { comp: Comp; rank: number; points: number; tops: number; zones: number; flashes: number };
function ProfileView(props: { personId: string; comps: Comp[]; pin: string; onBack: () => void }) {
    const [person, setPerson] = useState<Person | null>(null);
    const [priv, setPriv] = useState<PersonPriv | null>(null);
    const [rows, setRows] = useState<ProfRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    useState(() => { window.scrollTo(0, 0); });
    React.useEffect(() => {
        let dead = false;
        (async () => {
            try {
                const pid = props.personId;
                const [ps, es] = await Promise.all([db.person(pid), db.entriesFor(pid)]);
                let pv: PersonPriv[] = [];
                try { pv = (await db.peoplePriv(props.pin)).filter((x) => x.person_id === pid); } catch { pv = []; }
                if (dead) return;
                setPerson(ps[0] || null);
                setPriv(pv[0] || null);
                const byComp = new Map(props.comps.map((c) => [c.id, c]));
                const pub = es.map((e) => ({ e, c: byComp.get(e.comp_id) })).filter((x): x is { e: Entry; c: Comp } => !!x.c && isPublicComp(x.c));
                const out: ProfRow[] = [];
                for (const { e, c } of pub) {
                    const [as, rs] = await Promise.all([db.athletes(c.id), db.results(c.id)]);
                    if (dead) return;
                    const row = computeRanking(as, rs).find((r) => r.athlete.id === e.id);
                    if (row) out.push({ comp: c, rank: row.rank, points: row.points, tops: row.tops, zones: row.zones, flashes: rs.filter((x) => x.athlete_id === e.id && x.top && x.attempts_to_top === 1).length });
                }
                out.sort((a, b) => (compDate(a.comp) < compDate(b.comp) ? -1 : 1));
                setRows(out);
                setError('');
            } catch (e) { if (!dead) setError(e instanceof Error ? e.message : String(e)); }
            if (!dead) setLoading(false);
        })();
        return () => { dead = true; };
    }, [props.personId, props.pin]);
    const totT = rows.reduce((n, r) => n + r.tops, 0);
    const totZ = rows.reduce((n, r) => n + r.zones, 0);
    const totF = rows.reduce((n, r) => n + r.flashes, 0);
    const avg = rows.length ? rows.reduce((n, r) => n + r.points, 0) / rows.length : 0;
    const det = [priv && priv.gender, priv && priv.birth_year, priv && priv.club].filter(Boolean).join(' · ');
    return (
        <>
            <button type="button" className="bc-btn bc-btn-ghost" onClick={props.onBack}>← Back</button>
            {loading && <div className="bc-card"><span className="bc-muted">Loading profile…</span></div>}
            {error && <Banner kind="error">{error}</Banner>}
            {!loading && !error && !person && <div className="bc-card"><Banner kind="info">This athlete is not linked to a person anymore.</Banner></div>}
            {person && <>
                <div className="bc-card">
                    <h3 className="bc-h">{person.name}</h3>
                    <span className="bc-muted">{det || 'No details yet.'}</span>
                </div>
                <div className="bc-card"><h3 className="bc-h">Totals</h3>
                    <div className="bc-stats">
                        <span><b>{rows.length}</b><small>comps</small></span>
                        <span><b>{totT}</b><small>tops</small></span>
                        <span><b>{totZ}</b><small>zones</small></span>
                        <span><b>{totF}</b><small>flashes</small></span>
                        <span><b>{avg.toFixed(1)}</b><small>avg pts</small></span>
                    </div>
                </div>
                <div className="bc-card"><h3 className="bc-h">Comp history</h3>
                    {rows.length === 0 && <span className="bc-muted">No comps yet.</span>}
                    {rows.map((r) => (
                        <div className="bc-list-item" key={r.comp.id}>
                            <span className="bc-muted">#{r.rank}</span>
                            <span className="bc-list-name">{compLabel(r.comp)}<small className="bc-sub">{dateOf(compDate(r.comp)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</small></span>
                            <span className="bc-muted">{r.points.toFixed(1)} pts · {r.tops}t {r.zones}z</span>
                        </div>))}
                </div>
            </>}
        </>
    );
}

export function App() {
    const [tab, setTab] = useState<'view' | 'history' | 'judge' | 'coach'>('view');
    const judgeGuard = React.useRef<() => boolean>(() => true);
    const navigate = (next: typeof tab) => {
        if (next === tab || (tab === 'judge' && !judgeGuard.current())) return;
        setTab(next);
        if (window.matchMedia('(max-width: 767px)').matches) window.scrollTo(0, 0);
    };
    const [pin, setPin] = useState('');
    const [unlocked, setUnlocked] = useState(false);
    const [pinMsg, setPinMsg] = useState('');
    const [pick, setPick] = useState<string | null>(null);
    const [profileId, setProfileId] = useState('');
    const data = useCompData(3000, pick, tab === 'view');
    const images = useImages(data.boulders);

    const unlock = async () => {
        setPinMsg('Checking…');
        try { const ok = await db.checkPin(pin); if (ok) { setUnlocked(true); setPinMsg(''); } else setPinMsg('Wrong coach code.'); }
        catch (e) { setPinMsg(e instanceof Error ? e.message : String(e)); }
    };

    return (
        <FileCard>
            <div className={profileId ? "bc-app" : "bc-app bc-with-primary-tabs"}>
                <h1 className="bc-title">Picomps</h1>
                {profileId ? <ProfileView personId={profileId} comps={data.comps} pin={pin} onBack={() => setProfileId('')} /> : (<>
                <div className="bc-tabs bc-primary-tabs" role="tablist" aria-label="Main sections">
                    <button type="button" role="tab" aria-selected={tab === 'view'} className={'bc-tab' + (tab === 'view' ? ' bc-tab-on' : '')} onClick={() => navigate('view')}>Results</button>
                    <button type="button" role="tab" aria-selected={tab === 'history'} className={'bc-tab' + (tab === 'history' ? ' bc-tab-on' : '')} onClick={() => navigate('history')}>Comps</button>
                    <button type="button" role="tab" aria-selected={tab === 'judge'} className={'bc-tab' + (tab === 'judge' ? ' bc-tab-on' : '')} onClick={() => navigate('judge')}>Judge</button>
                    <button type="button" role="tab" aria-selected={tab === 'coach'} className={'bc-tab' + (tab === 'coach' ? ' bc-tab-on' : '')} onClick={() => navigate('coach')}>Admin</button>
                </div>
                {tab === 'view' && <ViewTab data={data} images={images} onPick={(id) => setPick(id)} />}
                {tab === 'history' && <HistoryTab comps={data.comps} onOpen={(id) => { setPick(id); setTab('view'); window.scrollTo(0, 0); }} />}
                {tab === 'judge' && <JudgeTab data={data} onPick={setPick} guard={judgeGuard} />}
                {tab === 'coach' && !unlocked && (
                    <div className="bc-card"><h3 className="bc-h">Admin code</h3>
                        <input className="bc-input bc-jin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="off" placeholder="••••" value={pin} onChange={(e) => setPin(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') void unlock(); }} />
                        <button type="button" className="bc-btn bc-btn-primary" disabled={!pin} onClick={() => void unlock()}>Open admin tools</button>
                        {pinMsg && <Banner kind={pinMsg === 'Checking…' ? 'info' : 'error'}>{pinMsg}</Banner>}
                        </div>)}
                {tab === 'coach' && unlocked && <CoachTab data={data} images={images} pin={pin} onPick={setPick} onProfile={(id) => setProfileId(id)} />}
                </>)}
            </div>
        </FileCard>
    );
}
