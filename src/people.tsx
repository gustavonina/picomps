// People: one list of athletes shared by all comps. Used by Admin > People and by the add-athlete card in Setup.
import React, { useCallback, useEffect, useState } from 'react';
import { Comp, Entry, Group, GroupMember, Person, PersonPriv, db, fitsClass, joinName, norm } from './api';
import { Banner } from './components';

type Msg = { kind: 'error' | 'ok' | 'info'; text: string } | null;

export type PeopleData = {
    people: Person[];
    entries: Entry[];
    priv: Record<string, PersonPriv>;
    groups: Group[];
    members: GroupMember[];
    ready: boolean;
    error: string;
    reload: () => Promise<void>;
};

export function usePeople(pin: string): PeopleData {
    const [people, setPeople] = useState<Person[]>([]);
    const [entries, setEntries] = useState<Entry[]>([]);
    const [priv, setPriv] = useState<Record<string, PersonPriv>>({});
    const [groups, setGroups] = useState<Group[]>([]);
    const [members, setMembers] = useState<GroupMember[]>([]);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const reload = useCallback(async () => {
        try {
            const [p, e, v] = await Promise.all([db.people(), db.peopleEntries(), db.peoplePriv(pin)]);
            const m: Record<string, PersonPriv> = {};
            v.forEach((x) => { m[x.person_id] = x; });
            setPeople(p); setEntries(e); setPriv(m); setError(''); setReady(true);
        } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
        try { const [g, gm] = await Promise.all([db.groups(pin), db.groupMembers(pin)]); setGroups(g); setMembers(gm); } catch { /* no groups tables yet: groups stay empty */ }
    }, [pin]);
    useEffect(() => { void reload(); }, [reload]);
    return { people, entries, priv, groups, members, ready, error, reload };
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

function PeopleList(props: { ppl: PeopleData; pin: string; onChanged: () => void }) {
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
    const [nFirst, setNFirst] = useState('');
    const [nLast, setNLast] = useState('');
    const [nGender, setNGender] = useState('');
    const [nYear, setNYear] = useState('');
    const [nClub, setNClub] = useState('');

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
    const createFull = () => {
        const y = nYear.trim() ? parseInt(nYear, 10) : null;
        if (y !== null && (y < 1940 || y > 2030)) { setMsg({ kind: 'error', text: 'Birth year looks wrong. Use four digits, like 2012.' }); return; }
        const label = joinName(nFirst, nLast);
        void act('Added ' + label + '.', async () => {
            const made = await db.createPerson(nFirst, nLast, pin);
            if (made[0] && (nGender || y || nClub.trim())) await db.savePriv({ person_id: made[0].id, gender: nGender || null, birth_year: y, club: nClub.trim() || null }, pin);
            setNFirst(''); setNLast(''); setNGender(''); setNYear(''); setNClub('');
        });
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
                    <input className="bc-input" placeholder="First name" aria-label="New person first name" value={nFirst} onChange={(e) => setNFirst(e.target.value)} />
                    <input className="bc-input" placeholder="Last name" aria-label="New person last name" value={nLast} onChange={(e) => setNLast(e.target.value)} />
                </div>
                <div className="bc-row bc-nowrap">
                    <select className="bc-input" aria-label="New person gender" value={nGender} onChange={(e) => setNGender(e.target.value)}>
                        <option value="">Gender</option><option value="F">F</option><option value="M">M</option>
                    </select>
                    <input className="bc-input" inputMode="numeric" maxLength={4} placeholder="Birth year" aria-label="New person birth year" value={nYear} onChange={(e) => setNYear(e.target.value.replace(/\D/g, '').slice(0, 4))} />
                </div>
                <input className="bc-input" placeholder="Club (optional)" aria-label="New person club" value={nClub} onChange={(e) => setNClub(e.target.value)} />
                <span className="bc-muted">Gender and birth year let the app put them in the right class when you fill a comp from people.</span>
                <button type="button" className="bc-btn bc-btn-primary" disabled={busy || !nFirst.trim()} onClick={createFull}>Add person</button>
            </div>
        </>
    );
}

// Groups: named lists of people. Managed here, used to fill comps in Create and Setup.
const CLASS_OPTIONS = ['U9', 'U11', 'U13', 'U15', 'U17', 'U19'].flatMap((a) => [a + ' F', a + ' M']);
const THIS_YEAR = new Date().getFullYear();

function GroupsList(props: { ppl: PeopleData; pin: string; onChanged: () => void }) {
    const { ppl, pin } = props;
    const [msg, setMsg] = useState<Msg>(null);
    const [busy, setBusy] = useState(false);
    const [open, setOpen] = useState('');
    const [gname, setGname] = useState('');
    const [addQ, setAddQ] = useState('');
    const [cls, setCls] = useState('U13 F');
    const [askDel, setAskDel] = useState(false);
    const [newName, setNewName] = useState('');
    const act = async (label: string, fn: () => Promise<unknown>) => {
        setBusy(true);
        try { await fn(); await ppl.reload(); props.onChanged(); setMsg({ kind: 'ok', text: label }); }
        catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }); }
        setBusy(false);
    };
    const membersOf = (gid: string) => ppl.members.filter((m) => m.group_id === gid).map((m) => ppl.people.find((p) => p.id === m.person_id)).filter((p): p is Person => !!p);
    const toggle = (g: Group) => { if (open === g.id) { setOpen(''); return; } setOpen(g.id); setGname(g.name); setAddQ(''); setAskDel(false); };
    const create = () => {
        const n = newName.trim(); if (!n) return;
        void act('Group “' + n + '” created.', async () => { const made = await db.createGroup(n, pin); setNewName(''); if (made[0]) { setOpen(made[0].id); setGname(made[0].name); } });
    };
    return (
        <>
            {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
            <div className="bc-card"><h3 className="bc-h">Groups ({ppl.groups.length})</h3>
                <span className="bc-muted">A group is a named list of people, for example an age class or a training group. A person can be in several groups. Groups are only visible to you. Filling a comp from groups is done in Create and in Setup.</span>
                {ppl.groups.length === 0 && <span className="bc-muted">No groups yet. Create one below.</span>}
                {ppl.groups.map((g) => {
                    const on = open === g.id; const ms = membersOf(g.id);
                    const inG = new Set(ms.map((m) => m.id));
                    const sugg = addQ.trim() ? ppl.people.filter((p) => !inG.has(p.id) && norm(p.name).includes(norm(addQ))).slice(0, 6) : [];
                    const fit = ppl.people.filter((p) => !inG.has(p.id) && fitsClass(cls, ppl.priv[p.id] && ppl.priv[p.id].gender, ppl.priv[p.id] && ppl.priv[p.id].birth_year, THIS_YEAR));
                    return (
                        <div key={g.id} className="bc-person">
                            <button type="button" className="bc-sugg" aria-expanded={on} onClick={() => toggle(g)}><span><b>{g.name}</b></span><small>{ms.length} {ms.length === 1 ? 'person' : 'people'}</small></button>
                            {on && (
                                <div className="bc-pedit">
                                    <div className="bc-row bc-nowrap">
                                        <input className="bc-input bc-grow" aria-label="Group name" value={gname} onChange={(e) => setGname(e.target.value)} />
                                        <button type="button" className="bc-btn bc-btn-act" disabled={busy || !gname.trim() || gname.trim() === g.name} onClick={() => void act('Renamed.', () => db.renameGroup(g.id, gname.trim(), pin))}>Save</button>
                                    </div>
                                    {ms.length === 0 && <span className="bc-muted">No one in this group yet.</span>}
                                    {ms.map((m, i) => (
                                        <div className="bc-list-item" key={m.id}>
                                            <span className="bc-muted">{i + 1}</span><span className="bc-list-name">{m.name}{detail(ppl.priv[m.id]) ? <small className="bc-muted"> · {detail(ppl.priv[m.id])}</small> : null}</span>
                                            <button type="button" className="bc-mini" disabled={busy} onClick={() => void act(m.name + ' removed from the group.', () => db.removeMember(g.id, m.id, pin))} aria-label={'Remove ' + m.name}>✕</button>
                                        </div>))}
                                    <input className="bc-input" placeholder="Add a person: type a name" aria-label="Add person to group" value={addQ} onChange={(e) => setAddQ(e.target.value)} />
                                    {sugg.map((p) => <button type="button" key={p.id} className="bc-sugg" disabled={busy} onClick={() => { setAddQ(''); void act(p.name + ' added.', () => db.addMembers(g.id, [p.id], pin)); }}><span><b>{p.name}</b>{detail(ppl.priv[p.id]) ? <small> · {detail(ppl.priv[p.id])}</small> : null}</span><small>Add</small></button>)}
                                    <div className="bc-row bc-nowrap">
                                        <select className="bc-input" aria-label="Class to fill from" value={cls} onChange={(e) => setCls(e.target.value)}>{CLASS_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
                                        <button type="button" className="bc-btn bc-btn-act" disabled={busy || fit.length === 0} onClick={() => void act(fit.length + ' added from ' + cls + '.', () => db.addMembers(g.id, fit.map((p) => p.id), pin))}>Add {fit.length} who fit</button>
                                    </div>
                                    <span className="bc-muted">“Who fit” uses gender and birth year ({THIS_YEAR} minus birth year). People without both are skipped.</span>
                                    <button type="button" className={'bc-btn bc-btn-end' + (askDel ? ' bc-btn-end-ask' : '')} disabled={busy} onClick={() => { if (!askDel) { setAskDel(true); setTimeout(() => setAskDel(false), 5000); return; } void act('Group deleted. The people and comps are unchanged.', async () => { await db.deleteGroup(g.id, pin); setOpen(''); }); }}>{askDel ? 'Delete group? Tap again' : 'Delete group'}</button>
                                </div>)}
                        </div>);
                })}
            </div>
            <div className="bc-card"><h3 className="bc-h">New group</h3>
                <div className="bc-row bc-nowrap">
                    <input className="bc-input bc-grow" placeholder="Group name, e.g. U13 F or Tuesday training" aria-label="New group name" value={newName} onChange={(e) => setNewName(e.target.value)} />
                    <button type="button" className="bc-btn bc-btn-act" disabled={busy || !newName.trim()} onClick={create}>Add</button>
                </div>
            </div>
        </>
    );
}

export function PeopleTab(props: { ppl: PeopleData; pin: string; onChanged: () => void }) {
    const [mode, setMode] = useState<'people' | 'groups'>('people');
    return (
        <>
            <div className="bc-seg" role="tablist" aria-label="People or groups">
                <button type="button" role="tab" aria-selected={mode === 'people'} className={'bc-chip' + (mode === 'people' ? ' bc-chip-on' : '')} onClick={() => setMode('people')}>People</button>
                <button type="button" role="tab" aria-selected={mode === 'groups'} className={'bc-chip' + (mode === 'groups' ? ' bc-chip-on' : '')} onClick={() => setMode('groups')}>Groups</button>
            </div>
            {mode === 'people' ? <PeopleList {...props} /> : <GroupsList {...props} />}
        </>
    );
}

// Fill classes from the people list: each person goes to the class that fits their gender and birth year in the comp's season year.
export type FillPlan = { perClass: { comp: Comp; people: Person[] }[]; already: Person[]; unplaced: { p: Person; why: string }[] };
export function planFill(ppl: PeopleData, classes: Comp[], season: number, only?: Set<string>): FillPlan {
    const classIds = new Set(classes.map((c) => c.id));
    const inEvent = new Set(ppl.entries.filter((e) => classIds.has(e.comp_id) && e.person_id).map((e) => e.person_id as string));
    const per: Record<string, Person[]> = {}; const already: Person[] = []; const unplaced: { p: Person; why: string }[] = [];
    for (const p of ppl.people) {
        if (only && !only.has(p.id)) continue;
        if (inEvent.has(p.id)) { already.push(p); continue; }
        const pv = ppl.priv[p.id];
        const ok = pv && pv.gender && pv.birth_year ? classes.filter((c) => fitsClass(c.category, pv.gender, pv.birth_year, season)) : [];
        const best = ok.find((c) => !/Mixed$/.test(c.category)) || ok[0];
        if (best) { (per[best.id] = per[best.id] || []).push(p); continue; }
        // Filling from everyone: people who fit no class are not listed, only people with missing details are.
        // Filling from picked groups: members are listed either way, so nothing vanishes quietly.
        if (!pv || !pv.gender || !pv.birth_year) unplaced.push({ p, why: !pv || (!pv.gender && !pv.birth_year) ? 'no gender or birth year' : !pv.gender ? 'no gender' : 'no birth year' });
        else if (only) unplaced.push({ p, why: 'no class here fits age ' + (season - (pv.birth_year as number)) + ', ' + pv.gender });
    }
    return { perClass: classes.filter((c) => per[c.id]).map((c) => ({ comp: c, people: per[c.id] })), already, unplaced };
}

// Group members as a fill source: the union of the picked groups, each person once.
export function groupMemberIds(ppl: PeopleData, groupIds: string[]): Set<string> {
    return new Set(ppl.members.filter((m) => groupIds.includes(m.group_id)).map((m) => m.person_id));
}

export function FillFromPeople(props: { ppl: PeopleData; classes: Comp[]; season: number; busy: boolean; onSeason: (y: number) => void; onApply: (plan: FillPlan) => void }) {
    const { ppl } = props;
    const [open, setOpen] = useState(false);
    const [src, setSrc] = useState<'all' | 'groups'>('all');
    const [sel, setSel] = useState<string[]>([]);
    const plan = planFill(ppl, props.classes, props.season, src === 'groups' ? groupMemberIds(ppl, sel) : undefined);
    const total = plan.perClass.reduce((n, x) => n + x.people.length, 0);
    return (
        <div className="bc-card"><h3 className="bc-h">Fill from people</h3>
            <div className="bc-row bc-nowrap" style={{ alignItems: 'center' }}>
                <span className="bc-muted bc-grow">Season year (ages are counted in this year)</span>
                <button type="button" className="bc-mini" disabled={props.busy} onClick={() => props.onSeason(props.season - 1)} aria-label="Previous year">−</button>
                <b style={{ minWidth: 48, textAlign: 'center' }}>{props.season}</b>
                <button type="button" className="bc-mini" disabled={props.busy} onClick={() => props.onSeason(props.season + 1)} aria-label="Next year">+</button>
            </div>
            {!open && <>
                <span className="bc-muted">Adds people who fit a class of this comp by gender and birth year, either everyone in the people list or only the groups you pick. You see the list first and can remove anyone afterwards.</span>
                <button type="button" className="bc-btn bc-btn-secondary" disabled={props.busy} onClick={() => setOpen(true)}>Show who fits</button>
            </>}
            {open && <>
                <div className="bc-seg" role="group" aria-label="Fill source">
                    <button type="button" className={'bc-chip' + (src === 'all' ? ' bc-chip-on' : '')} aria-pressed={src === 'all'} onClick={() => setSrc('all')}>Everyone who fits</button>
                    <button type="button" className={'bc-chip' + (src === 'groups' ? ' bc-chip-on' : '')} aria-pressed={src === 'groups'} onClick={() => setSrc('groups')}>Selected groups</button>
                </div>
                {src === 'groups' && <>
                    {ppl.groups.length === 0 && <span className="bc-muted">No groups yet. Create them in Admin, People, Groups.</span>}
                    <div className="bc-row">{ppl.groups.map((g) => { const on = sel.includes(g.id); return <button type="button" key={g.id} aria-pressed={on} className={'bc-chip' + (on ? ' bc-chip-on' : '')} onClick={() => setSel(on ? sel.filter((x) => x !== g.id) : [...sel, g.id])}>{g.name}</button>; })}</div>
                </>}
                {(src === 'all' || sel.length > 0) && <>
                    {plan.perClass.map((x) => <div key={x.comp.id} className="bc-planrow"><span><b>{x.comp.category}</b> · {x.people.length}</span><span className="bc-muted">{x.people.map((p) => p.name).join(', ')}</span></div>)}
                    {plan.already.length > 0 && <div className="bc-planrow"><span><b>Already in this comp</b> · {plan.already.length}</span><span className="bc-muted">Skipped.</span></div>}
                    {plan.unplaced.length > 0 && <div className="bc-planrow bc-planwarn"><span><b>{src === 'groups' ? 'Not placed' : 'Missing details'}</b> · {plan.unplaced.length}</span><span className="bc-muted">{plan.unplaced.map((u) => u.p.name + ' (' + u.why + ')').join(', ')}. Not added. Fix them in People, or add them by hand.</span></div>}
                    {total === 0 && <span className="bc-muted">Nobody to add.</span>}
                    <span className="bc-muted">U13 is 11 and 12, U15 is 13 and 14, and so on. Open, 15+ and Masters are never filled automatically.</span>
                </>}
                <div className="bc-row bc-nowrap">
                    <button type="button" className="bc-btn bc-btn-primary bc-grow" disabled={props.busy || total === 0 || (src === 'groups' && sel.length === 0)} onClick={() => { props.onApply(plan); setOpen(false); }}>Add {total} {total === 1 ? 'athlete' : 'athletes'}</button>
                    <button type="button" className="bc-btn bc-btn-ghost bc-grow" onClick={() => { setOpen(false); setSel([]); }}>Cancel</button>
                </div>
            </>}
        </div>
    );
}
