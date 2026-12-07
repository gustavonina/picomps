import React, { useState } from 'react';
import { FileCard } from './instinct-shim';
import { Athlete, Boulder, Comp, Result, compLabel, fmtClock, computeRanking, db, deleteStored, resizeImage, uploadImage } from './api';
import { useBeep, useCompData, useImages, useTimer } from './hooks';
import { Banner, BoulderPhotos, LiveHeader, RankingTable, ResultsGrid, TimerCard } from './components';

type Msg = { kind: 'error' | 'ok' | 'info'; text: string } | null;

const AGES = ['U11', 'U13', 'U15', 'U17', 'U19', '15+', 'Open'];
const CAT_RE = /^(U11|U13|U15|U17|U19|15\+|Open) (M|F|Mixed)$/;
const roundSeconds = (r: string) => (r === 'Semi' ? 300 : 240);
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
                        {!props.onToggle && <span className="bc-muted">{c.is_active ? 'Live' : new Date(c.created_at).toLocaleDateString()}</span>}
                    </button>
                    {props.onToggle && <button type="button" className={'bc-livebtn' + (c.is_active ? ' bc-livebtn-on' : '') + (ask === c.id ? ' bc-ask' : '')} disabled={props.busy} onClick={() => { if (c.is_active && ask !== c.id) { setAsk(c.id); return; } setAsk(''); props.onToggle!(c); }} aria-label={(c.is_active ? 'End comp: ' : 'Set live: ') + compLabel(c)}>{c.is_active ? (ask === c.id ? 'Sure? End' : 'End comp') : 'Set live'}</button>}
                </div>))}
        </div>
    );
}

function ViewTab(props: { data: ReturnType<typeof useCompData>; images: Record<string, string>; onPick: (id: string) => void }) {
    const { athletes, boulders, results, error, loadedAt, loading, comps, compId } = props.data;
    const cur = comps.find((c) => c.id === compId);
    const rows = computeRanking(athletes, results);
    const live = comps.filter((c) => c.is_active);
    const pickTop = (id: string) => { props.onPick(id); window.scrollTo(0, 0); };
    return (
        <>
            <LiveHeader loadedAt={loadedAt} error={error} />
            {error && <Banner kind="error">{error}</Banner>}
            {live.length > 0 && (
                <select className="bc-input" value={cur && !cur.is_active ? '' : compId} onChange={(e) => pickTop(e.target.value)} aria-label="Live comp">
                    {cur && !cur.is_active && <option value="" disabled>Choose a live comp</option>}
                    {live.map((c) => <option key={c.id} value={c.id}>{compLabel(c)}</option>)}
                </select>)}
            {cur && !cur.is_active && <div className="bc-compname">{compLabel(cur)} (past comp)</div>}
            {!loading && comps.length === 0 && !error && <Banner kind="info">No comps yet. The coach creates one in Coach mode.</Banner>}
            {!loading && comps.length > 0 && athletes.length === 0 && <Banner kind="info">No athletes yet. The coach adds them in Coach mode.</Banner>}
            {athletes.length > 0 && (
                <div className="bc-card"><h3 className="bc-h">Standings</h3><RankingTable rows={rows} /></div>
            )}
            {athletes.length > 0 && boulders.length > 0 && (
                <div className="bc-card"><h3 className="bc-h">Boulder by boulder</h3>
                    <ResultsGrid athletes={athletes} boulders={boulders} results={results} />
                    <span className="bc-muted">Points per boulder: top 25, zone 10, minus 0.1 per earlier attempt. Green = top, blue = zone.</span></div>
            )}
            {boulders.some((b) => !!b.image_path) && (<div className="bc-card"><h3 className="bc-h">Boulders</h3><BoulderPhotos boulders={boulders} images={props.images} /></div>)}
            {comps.some((c) => !c.is_active) && (
                <div className="bc-card"><h3 className="bc-h">Past comps ({comps.filter((c) => !c.is_active).length})</h3>
                    <select className="bc-input" value={cur && !cur.is_active ? cur.id : ''} onChange={(e) => { if (e.target.value) pickTop(e.target.value); }} aria-label="Past comp">
                        <option value="" disabled>Choose a past comp</option>
                        {comps.filter((c) => !c.is_active).slice().reverse().map((c) => <option key={c.id} value={c.id}>{compLabel(c)} · {new Date(c.created_at).toLocaleDateString()}</option>)}
                    </select>
                </div>)}
        </>
    );
}

function RunTab(props: { data: ReturnType<typeof useCompData>; auth: { pin: string; judge: boolean } }) {
    const { data, auth } = props;
    const { athletes, boulders, results, comps, compId } = data;
    const curComp = comps.find((c) => c.id === compId);
    const [msg, setMsg] = useState<Msg>(null);
    const [busy, setBusy] = useState(false);
    const [selB, setSelB] = useState(0);
    const [selA, setSelA] = useState(0);
    const [att, setAtt] = useState<Record<string, number>>({});
    const beep = useBeep();
    const timer = useTimer(beep);
    const secs = curComp ? curComp.round_seconds : 240;
    React.useEffect(() => { timer.reset(secs); setSelA(0); setSelB(0); }, [compId, secs]); // eslint-disable-line react-hooks/exhaustive-deps
    const act = async (label: string, fn: () => Promise<unknown>) => {
        setBusy(true);
        data.noteWrite();
        try { await fn(); await data.refresh(); setMsg({ kind: 'ok', text: label }); }
        catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
        setBusy(false);
    };
    const curA = athletes[Math.min(selA, Math.max(0, athletes.length - 1))];
    const curB = boulders[Math.min(selB, Math.max(0, boulders.length - 1))];
    const cur: Result | undefined = curA && curB ? results.find((r) => r.athlete_id === curA.id && r.boulder_id === curB.id) : undefined;
    const base: Result = cur || { athlete_id: curA ? curA.id : '', boulder_id: curB ? curB.id : '', zone: false, top: false, attempts_to_zone: 0, attempts_to_top: 0 };
    const save = (r: Result) => void act('Saved.', () => db.saveResult({ comp_id: compId, athlete_id: r.athlete_id, boulder_id: r.boulder_id, zone: r.zone, top: r.top, attempts_to_zone: r.attempts_to_zone, attempts_to_top: r.attempts_to_top }, auth));
    const key = base.athlete_id + '|' + base.boulder_id;
    const count = att[key] !== undefined ? att[key] : Math.max(base.attempts_to_top, base.attempts_to_zone, 0);
    const setCount = (n: number) => setAtt({ ...att, [key]: Math.max(0, Math.min(40, n)) });
    const n1 = Math.max(1, count);
    const hitZone = () => save({ ...base, zone: true, attempts_to_zone: n1 });
    const hitTop = () => save({ ...base, top: true, attempts_to_top: n1, zone: true, attempts_to_zone: base.zone ? base.attempts_to_zone : n1 });
    const clearTop = () => save({ ...base, top: false, attempts_to_top: 0 });
    const clearZone = () => save({ ...base, zone: false, attempts_to_zone: 0, top: false, attempts_to_top: 0 });
    const status = base.top ? 'Top on attempt ' + base.attempts_to_top : base.zone ? 'Zone on attempt ' + base.attempts_to_zone : 'No zone yet';

    return (
        <>
            {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
            <div className="bc-card bc-run">
                {!curA || !curB ? <span className="bc-muted">The coach has to add athletes and boulders first.</span> : (
                    <>
                        <div className="bc-bgrid" style={{ gridTemplateColumns: 'repeat(' + Math.min(boulders.length, 6) + ', minmax(0, 1fr))' }}>{boulders.map((b, i) => (
                            <button type="button" key={b.id} title={b.name} className={'bc-chip bc-bchip' + (b === curB ? ' bc-chip-on' : '')} aria-pressed={b === curB} onClick={() => setSelB(i)}>B{i + 1}</button>))}</div>
                        <div className="bc-now2"><div className="bc-muted">{curB.name}</div></div>
                        <div className="bc-athrow">
                            <button type="button" className="bc-mini" onClick={() => { setSelA(Math.max(0, selA - 1)); timer.reset(); }} aria-label="Previous athlete">‹</button>
                            <div className="bc-now"><b>{curA.name}</b><div className="bc-muted">{athletes.indexOf(curA) + 1} of {athletes.length}</div></div>
                            <button type="button" className="bc-mini" onClick={() => { setSelA(Math.min(athletes.length - 1, selA + 1)); timer.reset(); }} aria-label="Next athlete">›</button>
                        </div>
                        <TimerCard left={timer.left} running={timer.running} onStart={timer.start} onPause={timer.pause} onReset={timer.reset} />
                        <div className="bc-attrow">
                            <button type="button" className="bc-step" disabled={count <= 0} onClick={() => setCount(count - 1)} aria-label="Remove an attempt">−</button>
                            <span className="bc-attn">{count}</span>
                            <button type="button" className="bc-btn bc-btn-primary bc-attbtn bc-grow" onClick={() => setCount(count + 1)}>+ Attempt</button>
                        </div>
                        <div className="bc-row bc-nowrap">
                            <button type="button" className="bc-btn bc-zonebtn bc-grow" disabled={busy || base.zone} onClick={hitZone}>Zone{base.zone ? ' ✓' : ''}</button>
                            <button type="button" className="bc-btn bc-topbtn bc-grow" disabled={busy || base.top} onClick={hitTop}>Top{base.top ? ' ✓' : ''}</button>
                        </div>
                        <div className="bc-row bc-nowrap" style={{ justifyContent: 'space-between' }}>
                            <span className="bc-muted">{status}</span>
                            {(base.zone || base.top) && <button type="button" className="bc-clear" disabled={busy} onClick={base.top ? clearTop : clearZone}>{base.top ? 'Undo top' : 'Undo zone'}</button>}
                        </div>
                    </>
                )}
            </div>
        </>
    );
}

function JudgeTab(props: { data: ReturnType<typeof useCompData>; onPick: (id: string) => void }) {
    const { data } = props;
    const [found, setFound] = useState<{ id: string; code: string } | null>(null);
    const [input, setInput] = useState('');
    const [msg, setMsg] = useState('');
    const [busy, setBusy] = useState(false);
    const enter = async () => {
        setBusy(true); setMsg('');
        try {
            const id = await db.judgeComp(input);
            if (id) { props.onPick(id); setFound({ id, code: input }); setInput(''); } else setMsg('No live comp has that code.');
        } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
        setBusy(false);
    };
    if (found) {
        const cur = data.comps.find((c) => c.id === found.id);
        return (
            <>
                <div className="bc-row bc-nowrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="bc-muted">{cur ? compLabel(cur) : ''}</span>
                    <button type="button" className="bc-clear" onClick={() => setFound(null)}>Leave</button>
                </div>
                {data.compId === found.id ? <RunTab data={data} auth={{ pin: found.code, judge: true }} /> : <Banner kind="info">Loading…</Banner>}
            </>
        );
    }
    return (
        <div className="bc-card"><h3 className="bc-h">Judge code</h3>
            <input className="bc-input bc-jin" type="password" inputMode="numeric" maxLength={4} placeholder="••••" value={input} onChange={(e) => setInput(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown={(e) => { if (e.key === 'Enter' && input.length === 4) void enter(); }} />
            <button type="button" className="bc-btn bc-btn-primary" disabled={busy || input.length !== 4} onClick={() => void enter()}>Open judge console</button>
            {msg && <Banner kind="error">{msg}</Banner>}
            <span className="bc-muted">Kept in memory only. You enter it again after a reload.</span></div>
    );
}

function CoachTab(props: { data: ReturnType<typeof useCompData>; images: Record<string, string>; pin: string; onPick: (id: string | null) => void }) {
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
    const [names, setNames] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const [askEnd, setAskEnd] = useState(false);
    React.useEffect(() => { if (!askEnd) return; const t = setTimeout(() => setAskEnd(false), 5000); return () => clearTimeout(t); }, [askEnd]);
    const [sub, setSub] = useState<'setup' | 'comps'>('setup');
    const [nWithAth, setNWithAth] = useState(true);
    const [jCode, setJCode] = useState<string | null>(null);
    const [jNew, setJNew] = useState('');
    const [copyMsg, setCopyMsg] = useState('');
    const [copyText, setCopyText] = useState('');
    const copyCodes = async () => {
        setCopyMsg(''); setCopyText('');
        try {
            const live = comps.filter((c) => c.is_active);
            if (!live.length) { setCopyMsg('No live comps.'); return; }
            const lines: string[] = [];
            for (const c of live) {
                const code = await db.getJudgeCode(c.id, pin);
                lines.push([c.name, c.category, c.round].filter((x) => x && x.trim()).join(' ').toUpperCase() + ' ' + (code || '----'));
            }
            const text = lines.join('\n');
            let ok = false;
            try { await navigator.clipboard.writeText(text); ok = true; } catch { /* try fallback */ }
            if (!ok) {
                try {
                    const ta = document.createElement('textarea');
                    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
                    document.body.appendChild(ta); ta.focus(); ta.select();
                    ok = document.execCommand('copy');
                    document.body.removeChild(ta);
                } catch { /* show text instead */ }
            }
            if (ok) setCopyMsg('Copied ' + lines.length + ' judge code' + (lines.length === 1 ? '' : 's') + '.');
            else { setCopyText(text); setCopyMsg('Could not copy automatically. Select the text below.'); }
        } catch (e) { setCopyMsg(e instanceof Error ? e.message : String(e)); }
    };
    React.useEffect(() => {
        setJCode(null);
        if (!compId) return;
        let dead = false;
        db.getJudgeCode(compId, pin).then((c) => { if (!dead) setJCode(c || ''); }).catch(() => { if (!dead) setJCode(''); });
        return () => { dead = true; };
    }, [compId, pin]);

    const act = async (label: string, fn: () => Promise<unknown>) => {
        setBusy(true);
        data.noteWrite();
        try { await fn(); await data.refresh(); setMsg({ kind: 'ok', text: label }); }
        catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
        setBusy(false);
    };

    const test = () => act('Connection OK. Reading works and your coach code is accepted.', async () => {
        await db.comps();
        const ok = await db.checkPin(pin);
        if (!ok) throw new Error('The database rejected your coach code. Check it matches the one you put in the SQL script.');
    });

    const addAthletes = () => {
        const list = names.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
        if (!list.length) return;
        const start = athletes.length ? Math.max(...athletes.map((a) => a.order_index)) + 1 : 0;
        void act('Added ' + list.length + ' athlete(s).', async () => { await db.addAthletes(compId, list, start, pin); setNames(''); });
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
    const createComp = () => void act('Comp created and live.', async () => {
        const name = nName.trim();
        if (!name) throw new Error('Give the comp a name.');
        if (!CAT_RE.test(nCat)) throw new Error('Pick an age category and a gender.');
        if (!nRound) throw new Error('Pick a round.');
        const made = await db.createComp({ name, category: nCat.trim(), round: nRound.trim(), round_seconds: roundSeconds(nRound) }, pin);
        const id = made && made[0] ? made[0].id : '';
        if (!id) throw new Error('The comp was not created.');
        if (nCopy) {
            const [as, bs] = await Promise.all([db.athletes(nCopy), db.boulders(nCopy)]);
            if (as.length && nWithAth) await db.addAthletes(id, as.map((a) => a.name), 0, pin);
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
    const duplicate = () => {
        if (!curComp) return;
        setNName(curComp.name); setNCat(curComp.category); setNRound(curComp.round || ''); setNCopy(curComp.id); setNWithAth(true);
        setSub('comps');
        setMsg({ kind: 'info', text: 'Everything is copied: name, category, round, athletes and boulders. Change anything you want below, then create the copy.' });
    };
    const removeComp = () => void act('Comp deleted.', async () => {
        const paths = boulders.map((b) => b.image_path).filter((x): x is string => !!x);
        await db.deleteComp(compId, pin);
        for (const pth of paths) if ((await db.imageUsers(pth)).length === 0) await deleteStored(pth, pin);
        setConfirmClear(false); props.onPick(null);
    });

    const picker = comps.length > 0 && (
        <div className="bc-card"><h3 className="bc-h">Comp</h3>
            <select className="bc-input" value={compId} onChange={(e) => { props.onPick(e.target.value); setConfirmClear(false); setAskEnd(false); }} aria-label="Comp you are working on">
                {comps.some((c) => c.is_active) && <optgroup label="Live">{comps.filter((c) => c.is_active).slice().reverse().map((c) => <option key={c.id} value={c.id}>{compLabel(c)} · live</option>)}</optgroup>}
                {comps.some((c) => !c.is_active) && <optgroup label="Past">{comps.filter((c) => !c.is_active).slice().reverse().map((c) => <option key={c.id} value={c.id}>{compLabel(c)}</option>)}</optgroup>}
            </select>
        </div>);
    const subtabs = (
        <div className="bc-tabs" role="tablist" aria-label="Coach sections">
            {(['setup', 'comps'] as const).map((k) => (
                <button type="button" role="tab" key={k} aria-selected={sub === k} className={'bc-tab' + (sub === k ? ' bc-tab-on' : '')} onClick={() => setSub(k)}>{k === 'setup' ? 'Setup' : 'Comps'}</button>))}
        </div>);

    return (
        <>
            {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
            {subtabs}
            {sub !== 'comps' && picker}
            {sub !== 'comps' && comps.length === 0 && <Banner kind="info">No comps yet. Create one under Comps.</Banner>}


            {sub === 'setup' && compId && (<>
            <div className="bc-card"><h3 className="bc-h">Athletes ({athletes.length})</h3>
                {athletes.map((a, i) => (
                    <div className="bc-list-item" key={a.id}>
                        <span className="bc-muted">{i + 1}</span><span className="bc-list-name">{a.name}</span>
                        <button type="button" className="bc-mini" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                        <button type="button" className="bc-mini" disabled={busy || i === athletes.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                        <button type="button" className="bc-mini" disabled={busy} onClick={() => void act('Athlete removed.', () => db.remove('athletes', a.id, pin))} aria-label={'Remove ' + a.name}>✕</button>
                    </div>))}
                <textarea className="bc-textarea" placeholder="Names, one per line" value={names} onChange={(e) => setNames(e.target.value)} />
                <div className="bc-row">
                    <button type="button" className="bc-btn bc-btn-primary" disabled={busy || !names.trim()} onClick={addAthletes}>Add athletes</button>
                    <button type="button" className="bc-btn bc-btn-ghost" disabled={busy || athletes.length < 2} onClick={shuffle}>Shuffle order</button>
                </div>
            </div>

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
                {boulders.length > 0 && <span className="bc-muted">Tap a thumbnail to add or replace its photo. Edit a name in place.</span>}
                <button type="button" className="bc-btn bc-btn-secondary" disabled={busy} onClick={() => addBoulders(boulders.length === 0 ? 4 : 1)}>{boulders.length === 0 ? '+ Add 4 boulders' : '+ Add boulder'}</button>
            </div>

            {curComp && (<>
                <div className="bc-card"><h3 className="bc-h">Judge code</h3>
                    <span className="bc-muted">{jCode === null ? 'Loading…' : jCode ? 'Current code for this comp:' : 'No code yet. Judges can not use this comp until you set one.'}</span>
                    {jCode && <div className="bc-jcode">{jCode}</div>}
                    <div className="bc-row">
                        <input className="bc-input bc-grow" inputMode="numeric" maxLength={4} placeholder="New 4 digit code" value={jNew} onChange={(e) => setJNew(e.target.value.replace(/\D/g, '').slice(0, 4))} />
                        <button type="button" className="bc-btn bc-btn-primary" disabled={busy || jNew.length !== 4} onClick={() => void act('Judge code saved. The old code stopped working.', async () => { await db.setJudgeCode(compId, jNew, pin); setJCode(jNew); setJNew(''); })}>Save code</button>
                    </div>
                    <span className="bc-muted">Made automatically for every comp. You can change it, each comp needs a different code. Changing it locks out the old one.</span>
                </div>
            </>)}

            {curComp && (
                <div className="bc-card"><h3 className="bc-h">This comp</h3>
                    <span className="bc-muted">Editing: {compLabel(curComp)}{curComp.is_active ? ' (live)' : ''}</span>
                    <input className="bc-input" placeholder="Name" value={eName} onChange={(e) => setEName(e.target.value)} />
                    <CompFields cat={eCat} setCat={setECat} round={eRound} setRound={setERound} />
                    <div className="bc-row bc-nowrap bc-three">
                        <button type="button" className="bc-btn bc-btn-act" disabled={busy} onClick={saveComp}>Save</button>
                        <button type="button" className="bc-btn bc-btn-act" disabled={busy} onClick={duplicate}>Duplicate</button>
                    </div>
                    {!confirmClear ? (
                        <div className="bc-row bc-nowrap bc-three">
                            <button type="button" className={'bc-btn ' + (curComp.is_active ? (askEnd ? 'bc-btn-end bc-btn-end-ask' : 'bc-btn-end') : 'bc-btn-golive')} disabled={busy} onClick={() => { if (curComp.is_active && !askEnd) { setAskEnd(true); return; } setAskEnd(false); toggleLive(); }}>{curComp.is_active ? (askEnd ? 'Sure? End' : 'End comp') : 'Set live'}</button>
                            <button type="button" className="bc-btn bc-btn-danger" onClick={() => setConfirmClear(true)}>Delete this comp</button>
                        </div>
                    ) : (
                        <div className="bc-row bc-nowrap bc-three">
                            <button type="button" className="bc-btn bc-btn-ghost" onClick={() => setConfirmClear(false)}>Cancel</button>
                            <button type="button" className="bc-btn bc-btn-danger" disabled={busy} onClick={removeComp}>Yes, delete comp</button>
                        </div>)}
                </div>)}

            </>)}

            {sub === 'comps' && (<>
            <div className="bc-card"><h3 className="bc-h">New comp</h3>
                <input className="bc-input" placeholder="Name, e.g. Spring cup" value={nName} onChange={(e) => setNName(e.target.value)} />
                <CompFields cat={nCat} setCat={setNCat} round={nRound} setRound={setNRound} />
                <select className="bc-input" value={nCopy} onChange={(e) => setNCopy(e.target.value)} aria-label="Copy boulders from">
                    <option value="">Start empty</option>
                    {comps.slice().reverse().map((c) => <option key={c.id} value={c.id}>Copy from: {compLabel(c)}</option>)}
                </select>
                {nCopy && <label className="bc-muted bc-check"><input type="checkbox" checked={nWithAth} onChange={(e) => setNWithAth(e.target.checked)} /> Copy the athletes too (boulders are always copied)</label>}
                <button type="button" className="bc-btn bc-btn-primary" disabled={busy || !nName.trim() || !CAT_RE.test(nCat) || !nRound} onClick={createComp}>Create comp and set live</button>
                <span className="bc-muted">Other live comps stay live. Nothing is deleted.</span>
            </div>

            <CompList comps={comps.filter((c) => c.is_active)} title="Live comps" compId={compId} busy={busy} onToggle={toggleComp} onPick={(id) => { props.onPick(id); setSub('setup'); }}
                action={<button type="button" className="bc-copybtn" aria-label="Copy judge codes" title="Copy judge codes" onClick={() => void copyCodes()}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg><span>Codes</span></button>} />
            {copyMsg && <Banner kind={copyText ? 'error' : 'ok'}>{copyMsg}</Banner>}
            {copyText && <textarea className="bc-textarea" readOnly value={copyText} onFocus={(e) => e.target.select()} />}
            <CompList comps={comps.filter((c) => !c.is_active)} title="Past comps" compId={compId} busy={busy} onToggle={toggleComp} onPick={(id) => { props.onPick(id); setSub('setup'); }} />
            <div className="bc-card"><h3 className="bc-h">Connection</h3>
                <button type="button" className="bc-btn bc-btn-secondary" disabled={busy} onClick={test}>Test connection</button></div>
            </>)}
        </>
    );
}

export function App() {
    const [tab, setTab] = useState<'view' | 'judge' | 'coach'>('view');
    const [pin, setPin] = useState('');
    const [unlocked, setUnlocked] = useState(false);
    const [pinMsg, setPinMsg] = useState('');
    const [pick, setPick] = useState<string | null>(null);
    const data = useCompData(3000, pick);
    const images = useImages(data.boulders);

    const unlock = async () => {
        setPinMsg('Checking…');
        try { const ok = await db.checkPin(pin); if (ok) { setUnlocked(true); setPinMsg(''); } else setPinMsg('Wrong coach code.'); }
        catch (e) { setPinMsg(e instanceof Error ? e.message : String(e)); }
    };

    return (
        <FileCard>
            <div className="bc-app">
                <h1 className="bc-title">Picomps</h1>
                <div className="bc-tabs" role="tablist">
                    <button type="button" role="tab" className={'bc-tab' + (tab === 'view' ? ' bc-tab-on' : '')} onClick={() => setTab('view')}>Live view</button>
                    <button type="button" role="tab" className={'bc-tab' + (tab === 'judge' ? ' bc-tab-on' : '')} onClick={() => setTab('judge')}>Judge</button>
                    <button type="button" role="tab" className={'bc-tab' + (tab === 'coach' ? ' bc-tab-on' : '')} onClick={() => setTab('coach')}>Coach</button>
                </div>
                {tab === 'view' && <ViewTab data={data} images={images} onPick={(id) => setPick(id)} />}
                {tab === 'judge' && <JudgeTab data={data} onPick={setPick} />}
                {tab === 'coach' && !unlocked && (
                    <div className="bc-card"><h3 className="bc-h">Coach code</h3>
                        <input className="bc-input bc-jin" type="password" placeholder="••••" value={pin} onChange={(e) => setPin(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') void unlock(); }} />
                        <button type="button" className="bc-btn bc-btn-primary" disabled={!pin} onClick={() => void unlock()}>Open coach tools</button>
                        {pinMsg && <Banner kind={pinMsg === 'Checking…' ? 'info' : 'error'}>{pinMsg}</Banner>}
                        <span className="bc-muted">Kept in memory only. You enter it again after a reload.</span></div>)}
                {tab === 'coach' && unlocked && <CoachTab data={data} images={images} pin={pin} onPick={setPick} />}
            </div>
        </FileCard>
    );
}
