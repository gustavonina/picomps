import React, { useEffect, useState } from 'react';
import { AdvancePreview, Comp, FormatRound, FormatStage, db } from './api';
import { Banner } from './components';

export const roundName = (label: string) => label === 'Quali' ? 'Qualifiers' : label === 'Semi' ? 'Semi-final' : label;
export type Format = 'single' | 'qf' | 'qsf';
const presets = { single: ['Single round', ['Quali']], qf: ['Quali + Final', ['Quali', 'Final']], qsf: ['Quali + Semi + Final', ['Quali', 'Semi', 'Final']] } as const;
export type FormatValues = { overrides: Record<string,string>; defaults: Record<string,string>; quotas: Record<string,string> };
export const emptyFormat: FormatValues = { overrides: {}, defaults: {}, quotas: {} };
const defaultBoulders = (r: string) => r === 'Quali' ? '6' : '4';
export function makeStages(format: Format, cats: string[], v: FormatValues): FormatStage[] {
    const rounds = presets[format][1];
    const parsed = (s: string, low: number, high: number) => /^\d+$/.test(s) && Number(s) >= low && Number(s) <= high ? Number(s) : NaN;
    return rounds.map((r,i) => ({
        advance_to: i === rounds.length - 1 ? null : parsed(v.quotas[r] ?? (rounds[i+1] === 'Semi' ? '10' : '6'),1,500),
        classes: cats.map(category => ({ category, count: parsed(v.overrides[r+category] ?? v.defaults[r] ?? defaultBoulders(r),0,30) })),
    }));
}
export const validStages = (s: FormatStage[]) => s.every(r => (r.advance_to === null || Number.isFinite(r.advance_to)) && r.classes.every(c => Number.isFinite(c.count)));
export function FormatPicker({ format, onChange }: {format:Format;onChange:(f:Format)=>void}) {
    return <div className="bc-row" role="group" aria-label="Competition format">{(Object.keys(presets) as Format[]).map(x =>
        <button type="button" key={x} className={'bc-chip' + (x===format ? ' bc-chip-on' : '')} aria-pressed={x===format} onClick={()=>onChange(x)}>{presets[x][0]}</button>)}</div>;
}
export function StageFields({ format, cats, values, onChange }: {format:Format;cats:string[];values:FormatValues;onChange:(v:FormatValues)=>void}) {
    const rounds = presets[format][1];
    const set = (key: keyof FormatValues, id:string, s:string) => onChange({...values,[key]:{...values[key],[id]:s.replace(/\D/g,'').slice(0,3)}});
    const input = (label:string, value:string, fn:(s:string)=>void) => <label className="bc-format-row"><span>{label}</span><input className="bc-input bc-format-count" inputMode="numeric" value={value} onChange={e=>fn(e.target.value)} /></label>;
    return <div className="bc-format-rows">{rounds.map((r,i)=><details className="bc-card" key={r} open={i===0 ? true : undefined}>
        <summary><b>{roundName(r)}</b></summary>
        {input('Default boulders', values.defaults[r] ?? defaultBoulders(r), s=>set('defaults',r,s))}
        {cats.map(c=><React.Fragment key={c}>{input(c + ' boulders',values.overrides[r+c] ?? values.defaults[r] ?? defaultBoulders(r),s=>set('overrides',r+c,s))}</React.Fragment>)}
        {i+1<rounds.length && input('Advance per class to ' + roundName(rounds[i+1]), values.quotas[r] ?? (rounds[i+1] === 'Semi' ? '10' : '6'), s=>set('quotas',r,s))}
    </details>)}</div>;
}
export function LinkedRounds({ round, formats, comps, current, onPick, onPreset }: {round:FormatRound;formats:FormatRound[];comps:Comp[];current:Comp;onPick:(id:string)=>void;onPreset?:(hasSemi:boolean)=>void}) {
    return <div className="bc-card"><h3 className="bc-h">Rounds</h3><div className="bc-row" role="tablist" aria-label="Linked rounds">{formats.filter(f=>f.series_id===round.series_id).map(f=>{
        const all=comps.filter(c=>c.event_id===f.event_id);
        const c=all.find(c=>c.category===current.category)||all[0]; if(!c) return null;
        const active = current.event_id===c.event_id;
        return <button type="button" key={f.event_id} role="tab" aria-selected={active} className={'bc-chip'+(active?' bc-chip-on':'')} onClick={()=>onPick(c.id)}>{roundName(c.round)} · {(c.ev_status==='past'?'Past':c.ev_status==='live'||all.some(c=>c.is_active)?'Live':'Setup')}</button>;
    })}</div>{onPreset && <button type="button" className="bc-btn bc-btn-secondary" onClick={()=>onPreset(!formats.some(f=>f.series_id===round.series_id&&f.position===3))}>{formats.some(f=>f.series_id===round.series_id&&f.position===3)?'Switch to Quali + Final':'Add a Semi-final'}</button>}</div>;
}
export function RoundRules({ round, pin, onRefresh }: { round:FormatRound;pin:string;onRefresh:()=>void }) {
    const [quota,setQuota] = useState(String(round.advance_to ?? ''));
    const [groups,setGroups] = useState(round.separate_groups);
    const [msg,setMsg] = useState('');
    const [busy,setBusy] = useState(false);
    useEffect(()=>{setQuota(String(round.advance_to ?? ''));setGroups(round.separate_groups);},[round.advance_to,round.separate_groups]);
    if (round.advance_to===null) return null;
    const commit = async () => {
        setBusy(true);
        try { await db.setFormatRules(round.event_id,Number(quota),groups,pin);setMsg('Round rules saved.');onRefresh(); }
        catch(e){setMsg(e instanceof Error?e.message:'Could not save round rules.');}
        finally{setBusy(false);}
    };
    return <div className="bc-card"><h3 className="bc-h">Advancement rules</h3>
        {round.locked ? <span className="bc-muted">Top {round.advance_to} per class, plus anyone tied at the cutoff. {round.separate_groups ? 'This round won’t be used to break ties in the next round.' : ''}</span> : <>
            <label className="bc-format-row"><span>Advance per class</span><input inputMode="numeric" className="bc-input bc-format-count" value={quota} onChange={e=>setQuota(e.target.value.replace(/\D/g,'').slice(0,3))} /></label>
            <label className="bc-check bc-muted"><input type="checkbox" checked={groups} onChange={e=>setGroups(e.target.checked)} /> Don't use this round to break ties in the next round</label>
            <button type="button" className="bc-btn bc-btn-secondary" disabled={busy || Number(quota)<1 || Number(quota)>500 || (Number(quota)===round.advance_to && groups===round.separate_groups)} onClick={()=>void commit()}>Save round rules</button>
        </>}{msg && <span role="status" className="bc-muted">{msg}</span>}
    </div>;
}
export function AdvanceCard({event,pin,onSaved,lockReason}: {event:string;pin:string;onSaved:()=>void;lockReason?:string}) {
    const [plan,setPlan]=useState<AdvancePreview|null>(null);
    const [selected,setSelected]=useState<Set<string>>(new Set());
    const [msg,setMsg]=useState(''); const [bad,setBad]=useState(false);
    const [busy,setBusy]=useState(false); const [confirm,setConfirm]=useState(false);
    const advance = async (apply:boolean) => {
        setBusy(true); setBad(false); setMsg('');
        try {
            const result = await db.advanceFormat(event,pin,apply && plan ? plan.token : null,apply ? [...selected] : null);
            if(result.status==='blocked'){setPlan(null);setBad(true);setMsg(result.reason);}
            else if(result.status==='applied'){setPlan(null);setMsg(`${result.count} athletes advanced to ${roundName(result.target)}. Earlier scores are unchanged.`);onSaved();}
            else {
                if (result.rows.some(r=>typeof r.has_score!=='boolean')) { setPlan(null); setBad(true); setMsg('Advancement could not check which scores were saved. Ask Admin to update the database.'); return; }
                setPlan(result);const dns=new Set(result.existing.filter(r=>r.dns).map(r=>r.source_id));
                setSelected(new Set(result.rows.filter(r=>r.has_score&&r.chosen&&!dns.has(r.id)).map(r=>r.id)));
                if (result.status==='stale') {setBad(true);setMsg('The roster or standings changed. Review this updated preview before confirming.');}
            }
        } catch(e){setBad(true);setMsg(e instanceof Error?e.message:'Could not load Advance.');}
        finally{setConfirm(false);setBusy(false);}
    };
    const dns=new Set(plan?.existing.filter(r=>r.dns).map(r=>r.source_id));
    const cats=[...new Set(plan?.rows.map(r=>r.category))];
    const drops=plan?.existing.filter(r=>r.source_id && !r.dns && !selected.has(r.source_id)) ?? [];
    const adds=plan?.rows.filter(r=>selected.has(r.id) && !r.was_in) ?? [];
    const overrides=plan?.rows.filter(r=>!r.has_score&&selected.has(r.id)) ?? [];
    if (lockReason) return <div className="bc-card"><h3 className="bc-h">Advance</h3><span className="bc-muted">{lockReason}</span></div>;
    return <div className="bc-card"><h3 className="bc-h">Advance</h3>
        {msg && <Banner kind={bad?'error':'ok'}>{msg}</Banner>}
        {!plan ? <button type="button" className="bc-btn bc-btn-primary" disabled={busy} onClick={()=>void advance(false)}>Preview who advances</button> : <>
            <b>{selected.size} to {roundName(plan.target)}</b><span className="bc-muted">Top {plan.cutoff} with saved scores per class, including ties at the cutoff. Athletes without a saved score are never selected automatically.</span>
            {cats.map(cat=>{const rows=plan.rows.filter(r=>r.category===cat);const cutoffRow=rows.filter(r=>r.has_score)[plan.cutoff-1];const tied=cutoffRow ? rows.filter(r=>r.rank===cutoffRow.rank&&r.chosen) : [];return <div key={cat}><h4>{cat}</h4>
                {tied.length>1 && rows.filter(r=>r.chosen).length>plan.cutoff && <span className="bc-muted">Tied at cutoff: {tied.map(r=>r.name).join(', ')}.</span>}
                {rows.map(r=><div key={r.id} className="bc-advance-row"><span>{r.has_score ? r.rank + ". " : ""}{r.name} · {r.has_score ? Number(r.points).toFixed(1) : "No scores recorded"}{dns.has(r.id) ? ' · DNS' : ''}</span>
                    <button type="button" className="bc-mini" disabled={busy||dns.has(r.id)} aria-label={(selected.has(r.id)?'Drop ':'Add ')+r.name} onClick={()=>{if(!r.has_score&&!selected.has(r.id)&&!window.confirm('Add ' + r.name + ' without any saved scores?')) return;setConfirm(false);setSelected(s=>{const t=new Set(s);t.has(r.id)?t.delete(r.id):t.add(r.id);return t;});}}>{selected.has(r.id)?'✕':'+'}</button></div>)}
            </div>;})}
            {!cats.length && <Banner kind="info">No eligible athletes with a matching visible class in the next round.</Banner>}
            {plan.existing.length>0 && <span className="bc-muted" role="status">Joining: {adds.map(a=>a.name).join(', ')||'none'}. Leaving: {drops.map(a=>a.name).join(', ')||'none'}. Manual entries and DNS stay.</span>}
            {confirm && <Banner kind="info">Set the next-round roster to this selection? Earlier results stay unchanged.{overrides.length>0 && ` Added manually without scores: ${overrides.map(r=>r.name).join(', ')}.`}</Banner>}
            <div className="bc-row"><button type="button" className="bc-btn bc-btn-ghost" disabled={busy} onClick={()=>{setPlan(null);setConfirm(false);}}>Cancel</button>
            <button type="button" className="bc-btn bc-btn-primary" disabled={busy||(!selected.size&&!drops.length)} onClick={()=>confirm?void advance(true):setConfirm(true)}>{confirm?'Yes, confirm advance':'Confirm advance'}</button></div>
        </>}
    </div>;
}
