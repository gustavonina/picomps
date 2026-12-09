// People: one list of athletes shared by all comps. Used by Admin > People and by the add-athlete card in Setup.
import React, { useCallback, useEffect, useState } from 'react';
import { Entry, Person, PersonPriv, db, joinName, norm } from './api';
import { Banner } from './components';

type Msg = { kind: 'error' | 'ok' | 'info'; text: string } | null;

export type PeopleData = {
    people: Person[];
    entries: Entry[];
    priv: Record<string, PersonPriv>;
    ready: boolean;
    error: string;
    reload: () => Promise<void>;
};

export function usePeople(pin: string): PeopleData {
    const [people, setPeople] = useState<Person[]>([]);
    const [entries, setEntries] = useState<Entry[]>([]);
    const [priv, setPriv] = useState<Record<string, PersonPriv>>({});
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const reload = useCallback(async () => {
        try {
            const [p, e, v] = await Promise.all([db.people(), db.peopleEntries(), db.peoplePriv(pin)]);
            const m: Record<string, PersonPriv> = {};
            v.forEach((x) => { m[x.person_id] = x; });
            setPeople(p); setEntries(e); setPriv(m); setError(''); setReady(true);
        } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    }, [pin]);
    useEffect(() => { void reload(); }, [reload]);
    return { people, entries, priv, ready, error, reload };
}

export const detail = (pv?: PersonPriv) => [pv && pv.gender, pv && pv.birth_year, pv && pv.club].filter(Boolean).join(' · ');
export const where = (entries: Entry[], id: string) => { const m = entries.filter((e) => e.person_id === id); if (!m.length) return 'not in a comp yet'; return compOf(m[m.length - 1]) + (m.length > 1 ? ' +' + (m.length - 1) : ''); };
const compOf = (e: Entry) => (e.comps ? e.comps.name + ' · ' + e.comps.category : 'Comp');

// The add-athlete card in Setup: type a few letters, pick the person, or create a new one.
export function AddAthlete(props: { ppl: PeopleData; inComp: Set<string>; busy: boolean; onAddPeople: (p: Person[]) => void; onCreate: (names: string[]) => void }) {
    const { ppl } = props;
    const [q, setQ] = useState('');
    const [bulk, setBulk] = useState(false);
    const [many, setMany] = useState('');
    const t = q.trim();
    const matches = t ? ppl.people.filter((p) => !props.inComp.has(p.id) && norm(p.name).includes(norm(t))).slice(0, 6) : [];
    const already = t ? ppl.people.filter((p) => props.inComp.has(p.id) && norm(p.name) === norm(t)) : [];
    const sameExists = t ? ppl.people.some((p) => norm(p.name) === norm(t)) : false;
    const count = (id: string) => ppl.entries.filter((e) => e.person_id === id).length;
    if (!ppl.ready) return <span className="bc-muted">{ppl.error ? 'Could not load the people list: ' + ppl.error : 'Loading people…'}</span>;
    return (
        <>
            {!bulk && <>
                <input className="bc-input" placeholder="Add athlete: type a name" aria-label="Add athlete by name" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
                {matches.map((p) => (
                    <button type="button" key={p.id} className="bc-sugg" disabled={props.busy} onClick={() => { props.onAddPeople([p]); setQ(''); }}>
                        <span><b>{p.name}</b>{detail(ppl.priv[p.id]) ? <small> · {detail(ppl.priv[p.id])}</small> : null}<small className="bc-sub">Last in {where(ppl.entries, p.id)}</small></span>
                        <small>Add</small>
                    </button>))}
                {already.length > 0 && <span className="bc-muted">{already[0].name} is already in this class.</span>}
                {t && <button type="button" className="bc-sugg bc-sugg-new" disabled={props.busy} onClick={() => { props.onCreate([t]); setQ(''); }}>
                    <span>+ New person “{t}”</span>{sameExists && !already.length ? <small>another with this name exists</small> : null}
                </button>}
                {!t && <span className="bc-muted">Type a few letters. Pick the person if they are in the list, or create a new one (first and last name).</span>}
            </>}
            {bulk && <>
                <textarea className="bc-textarea" placeholder="New names, one per line" value={many} onChange={(e) => setMany(e.target.value)} />
                <span className="bc-muted">Each line becomes a new person. Nobody is matched automatically. If a name was already in the list, merge them later in People.</span>
                <button type="button" className="bc-btn bc-btn-primary" disabled={props.busy || !many.trim()} onClick={() => { const l = many.split(/\n|,/).map((s) => s.trim()).filter(Boolean); if (l.length) { props.onCreate(l); setMany(''); } }}>Add as new people</button>
            </>}
            <button type="button" className="bc-btn bc-btn-ghost" onClick={() => setBulk(!bulk)}>{bulk ? 'Add one by one' : 'Paste several new names'}</button>
        </>
    );
}

export function PeopleTab(props: { ppl: PeopleData; pin: string; onChanged: () => void }) {
    const { ppl, pin } = props;
    const [q, setQ] = useState('');
    const [open, setOpen] = useState('');
    const [msg, setMsg] = useState<Msg>(null);
    const [busy, setBusy] = useState(false);
    const [first, setFirst] = useState('');
    const [last, setLast] = useState('');
    const [gender, setGender] = useState('');
    const [year, setYear] = useState('');
    const [club, setClub] = useState('');
    const [mergeQ, setMergeQ] = useState('');
    const [target, setTarget] = useState<Person | null>(null);
    const [askDel, setAskDel] = useState(false);
    const [newName, setNewName] = useState('');

    const act = async (label: string, fn: () => Promise<unknown>) => {
        setBusy(true);
        try { await fn(); await ppl.reload(); props.onChanged(); setMsg({ kind: 'ok', text: label }); }
        catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
        setBusy(false);
    };
    const count = (id: string) => ppl.entries.filter((e) => e.person_id === id).length;
    const nameCount: Record<string, number> = {};
    ppl.people.forEach((p) => { nameCount[norm(p.name)] = (nameCount[norm(p.name)] || 0) + 1; });
    const dupes = ppl.people.filter((p) => nameCount[norm(p.name)] > 1).length;
    const shown = ppl.people.filter((p) => !q.trim() || norm(p.name).includes(norm(q)));
    const LIMIT = 60;
    const toggle = (p: Person) => {
        if (open === p.id) { setOpen(''); return; }
        const pv = ppl.priv[p.id];
        setOpen(p.id); setFirst(p.first_name); setLast(p.last_name); setGender(pv && pv.gender ? pv.gender : ''); setYear(pv && pv.birth_year ? String(pv.birth_year) : ''); setClub(pv && pv.club ? pv.club : '');
        setMergeQ(''); setTarget(null); setAskDel(false);
    };
    const save = (p: Person) => {
        const n = joinName(first, last);
        const y = year.trim() ? parseInt(year, 10) : null;
        if (!first.trim()) { setMsg({ kind: 'error', text: 'A person needs a first name.' }); return; }
        if (y !== null && (y < 1940 || y > 2030)) { setMsg({ kind: 'error', text: 'Birth year looks wrong. Use four digits, like 2012.' }); return; }
        void act('Saved.', async () => {
            if (n !== p.name) await db.renamePerson(p.id, first, last, pin);
            await db.savePriv({ person_id: p.id, gender: gender || null, birth_year: y, club: club.trim() || null }, pin);
        });
    };
    const merge = (from: Person, to: Person) => {
        const a = new Set(ppl.entries.filter((e) => e.person_id === from.id).map((e) => e.comp_id));
        if (ppl.entries.some((e) => e.person_id === to.id && a.has(e.comp_id))) { setMsg({ kind: 'error', text: from.name + ' and ' + to.name + ' are in the same class of one comp. Remove one of them there first, then merge.' }); setTarget(null); return; }
        void act('Merged into ' + to.name + '.', async () => { await db.mergePeople(from.id, to, pin); setOpen(''); setTarget(null); });
    };
    const create = () => {
        const n = newName.trim(); if (!n) return;
        void act('Added ' + n + '.', async () => { await db.createPeople([n], pin); setNewName(''); });
    };

    return (
        <>
            {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
            <div className="bc-card"><h3 className="bc-h">People ({ppl.people.length})</h3>
                <span className="bc-muted">One list for all comps. Each athlete in a class points at a person here, so the same athlete in several comps is one person.</span>
                {dupes > 0 && <span className="bc-muted">{dupes} people share a name with someone else. Check them below. Nothing is merged automatically.</span>}
                {!ppl.ready && <span className="bc-muted">{ppl.error ? 'Could not load: ' + ppl.error : 'Loading…'}</span>}
                <input className="bc-input" placeholder="Search people" aria-label="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
                {shown.slice(0, LIMIT).map((p) => {
                    const on = open === p.id; const pv = ppl.priv[p.id]; const n = count(p.id); const dup = nameCount[norm(p.name)] > 1;
                    const mine = ppl.entries.filter((e) => e.person_id === p.id);
                    const cands = mergeQ.trim() ? ppl.people.filter((x) => x.id !== p.id && norm(x.name).includes(norm(mergeQ))).slice(0, 5) : ppl.people.filter((x) => x.id !== p.id && norm(x.name) === norm(p.name)).slice(0, 5);
                    return (
                        <div key={p.id} className="bc-person">
                            <button type="button" className="bc-sugg" aria-expanded={on} onClick={() => toggle(p)}>
                                <span><b>{p.name}</b>{detail(pv) ? <small> · {detail(pv)}</small> : null}</span>
                                <small>{dup ? 'same name · ' : ''}{n} {n === 1 ? 'entry' : 'entries'}</small>
                            </button>
                            {on && (
                                <div className="bc-pedit">
                                    <div className="bc-row bc-nowrap">
                                        <input className="bc-input" placeholder="First name" aria-label="First name" value={first} onChange={(e) => setFirst(e.target.value)} />
                                        <input className="bc-input" placeholder="Last name" aria-label="Last name" value={last} onChange={(e) => setLast(e.target.value)} />
                                    </div>
                                    <div className="bc-row bc-nowrap">
                                        <select className="bc-input" aria-label="Gender" value={gender} onChange={(e) => setGender(e.target.value)}>
                                            <option value="">Gender</option><option value="F">F</option><option value="M">M</option>
                                        </select>
                                        <input className="bc-input" inputMode="numeric" maxLength={4} placeholder="Birth year" aria-label="Birth year" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} />
                                    </div>
                                    <input className="bc-input" placeholder="Club (optional)" aria-label="Club" value={club} onChange={(e) => setClub(e.target.value)} />
                                    <span className="bc-muted">Gender, birth year and club are only readable with your admin code. They are never shown in Results.</span>
                                    <button type="button" className="bc-btn bc-btn-primary" disabled={busy} onClick={() => save(p)}>Save</button>
                                    {mine.length > 0 && <span className="bc-muted">In: {mine.map(compOf).join(', ')}</span>}
                                    {mine.length === 0 && <span className="bc-muted">Not in any comp yet.</span>}
                                    {!target && <>
                                        <input className="bc-input" placeholder={'Merge ' + p.name + ' into… (type a name)'} aria-label="Merge into" value={mergeQ} onChange={(e) => setMergeQ(e.target.value)} />
                                        {cands.map((c) => <button type="button" key={c.id} className="bc-sugg" onClick={() => setTarget(c)}><span><b>{c.name}</b>{detail(ppl.priv[c.id]) ? <small> · {detail(ppl.priv[c.id])}</small> : null}<small className="bc-sub">{where(ppl.entries, c.id)}</small></span><small>Pick</small></button>)}
                                    </>}
                                    {target && <div className="bc-confirm">
                                        <span>Merge “{p.name}” ({where(ppl.entries, p.id)}) into “{target.name}” ({where(ppl.entries, target.id)})? {n === 1 ? 'Its 1 entry moves' : 'Its ' + n + ' entries move'} to {target.name}. Results stay with each entry. The first one is removed from the list.</span>
                                        <div className="bc-row bc-nowrap">
                                            <button type="button" className="bc-btn bc-btn-primary bc-grow" disabled={busy} onClick={() => merge(p, target)}>Merge</button>
                                            <button type="button" className="bc-btn bc-btn-ghost bc-grow" onClick={() => setTarget(null)}>Cancel</button>
                                        </div></div>}
                                    {n === 0 && <button type="button" className={'bc-btn bc-btn-end' + (askDel ? ' bc-btn-end-ask' : '')} disabled={busy} onClick={() => { if (!askDel) { setAskDel(true); setTimeout(() => setAskDel(false), 5000); return; } void act('Deleted.', async () => { await db.deletePerson(p.id, pin); setOpen(''); }); }}>{askDel ? 'Delete? Tap again' : 'Delete person'}</button>}
                                </div>)}
                        </div>);
                })}
                {shown.length > LIMIT && <span className="bc-muted">Showing {LIMIT} of {shown.length}. Search to find the others.</span>}
                {ppl.ready && shown.length === 0 && <span className="bc-muted">{q ? 'No one matches.' : 'No people yet. Add athletes in Setup, or add one below.'}</span>}
            </div>
            <div className="bc-card"><h3 className="bc-h">New person</h3>
                <div className="bc-row bc-nowrap">
                    <input className="bc-input bc-grow" placeholder="First and last name" aria-label="New person full name"  value={newName} onChange={(e) => setNewName(e.target.value)} />
                    <button type="button" className="bc-btn bc-btn-act" disabled={busy || !newName.trim()} onClick={create}>Add</button>
                </div>
            </div>
        </>
    );
}
