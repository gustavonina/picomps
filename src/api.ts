// Supabase REST access, types, ranking math, image helpers.
export const SB = 'https://uqoccydllazmnehpgasg.supabase.co';
const KEY = 'sb_publishable_KAR5EUyvbk7rZRCO1Y1l7Q_IQmf5IIV';
const BUCKET = 'boulder-images';
export const APP_URL = 'https://files.instinct.com/d3fsf2jvdjsi-boulder-comp-simulator';

export type Athlete = { id: string; name: string; order_index: number; person_id?: string | null; bib?: number | null; comp_id?: string; format_dns?: boolean; format_prior_rank?: number | null };
export type DeleteCompetitionPlan = {status: 'preview' | 'stale' | 'deleted'; token?: string; name: string; live: boolean; rounds: string[]; classes: number; entries: number; boulders: number; scores: number};
export type BibResetPlan = { status: 'preview' | 'stale'; name: string; round: string; token: string; rows: { id: string; name: string; category: string; old_bib: number | null; new_bib: number }[] };
export type BibResetResult = BibResetPlan | { status: 'blocked'; reason: string } | { status: 'applied'; changed: number; total: number };
export type FormatRound = { event_id: string; series_id: string; position: number; advance_to: number | null; separate_groups: boolean; locked: boolean; roster_locked: boolean };
export type FormatStage = { advance_to: number | null; classes: { category: string; count: number }[] };
export type AdvanceRow = { id: string; category: string; name: string; rank: number; points: number; bib: number | null; chosen: boolean; has_score: boolean; was_in: boolean };
export type AdvanceExisting = { source_id: string | null; category: string; name: string; bib: number | null; dns: boolean; entry_id: string };
export type AdvancePreview = { status: 'preview' | 'stale'; token: string; cutoff: number; target: string; rows: AdvanceRow[]; existing: AdvanceExisting[] };
export type AdvanceResult = AdvancePreview | { status: 'blocked'; reason: string } | { status: 'applied'; count: number; target: string };
export type Person = { id: string; name: string; first_name: string; last_name: string };
export const splitName = (full: string) => { const w = full.trim().split(/\s+/).filter(Boolean); if (w.length < 2) return { first_name: w[0] || '', last_name: '' }; return { first_name: w.slice(0, -1).join(' '), last_name: w[w.length - 1] }; };
export const joinName = (f: string, l: string) => (f.trim() + ' ' + l.trim()).trim();
export type PersonPriv = { person_id: string; gender: string | null; birth_year: number | null; club: string | null };
// Age class rule: age = season year minus birth year. U9 = 8 and under, U11 = 9-10, U13 = 11-12, U15 = 13-14, U17 = 15-16, U19 = 17-18.
export const classBand = (cat: string) => { const m = /^U(\d+) (M|F|Mixed)$/.exec(cat); if (!m) return null; const n = parseInt(m[1], 10); return { lo: n === 9 ? 0 : n - 2, hi: n - 1, g: m[2] }; };
export const fitsClass = (cat: string, gender: string | null | undefined, year: number | null | undefined, season: number) => {
    const b = classBand(cat); if (!b || !gender || !year) return false;
    const age = season - year; return age >= b.lo && age <= b.hi && (b.g === 'Mixed' || b.g === gender);
};
export type Entry = { id: string; person_id: string | null; comp_id: string; comps?: { name: string; category: string; created_at: string } | null };
export type Group = { id: string; name: string };
export type GroupMember = { group_id: string; person_id: string };
export const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export type Boulder = { id: string; name: string; image_path: string | null; order_index: number };
export type Comp = { id: string; name: string; category: string; round: string; is_active: boolean; created_at: string; round_seconds: number; event_id?: string | null; hidden?: boolean; n_athletes?: number; ev_status?: string; ev_hidden?: boolean; ev_season?: number | null; ev_date?: string | null };
// Results and competition history never show setup or hidden entries.
export const isPublicComp = (c: Comp) => !c.hidden && !c.ev_hidden && (!c.event_id || c.ev_status === 'live' || c.ev_status === 'past');
export const seasonOf = (c: { ev_season?: number | null; created_at: string }) => c.ev_season || new Date(c.created_at).getFullYear();
export type Result = {
    id?: string;
    comp_id?: string;
    athlete_id: string;
    boulder_id: string;
    zone: boolean;
    top: boolean;
    attempts_to_zone: number;
    attempts_to_top: number;
    updated_at?: string;
};

async function request(path: string, opts: { method?: string; body?: unknown; pin?: string; jpin?: string; prefer?: string } = {}) {
    const headers: Record<string, string> = { apikey: KEY, Authorization: 'Bearer ' + KEY };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.pin) headers['x-coach-pin'] = opts.pin;
    if (opts.jpin) headers['x-judge-pin'] = opts.jpin;
    if (opts.prefer) headers['Prefer'] = opts.prefer;
    let r: Response;
    try {
        r = await fetch(`${SB}/rest/v1/${path}`, {
            method: opts.method || 'GET',
            headers,
            body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
    } catch {
        throw new Error('No connection. Check your internet and try again.');
    }
    if (!r.ok) {
        let msg = 'Request failed (' + r.status + ').';
        try {
            const j = await r.json();
            if (j && j.message) msg = String(j.message);
        } catch { /* keep default */ }
        if (r.status === 401 || r.status === 403) msg = 'Refused by the database: ' + msg + ' Check the edit code.';
        throw new Error(msg);
    }
    const text = await r.text();
    return text ? JSON.parse(text) : null;
}

const cf = (compId: string) => '&comp_id=eq.' + encodeURIComponent(compId);

export const db = {
    comps: async () => {
        // event_date is optional (005-event-date.sql). Asking for it first, then without it, keeps the app
        // working whether or not the column has been added yet.
        const sel = 'comps?select=id,name,category,round,is_active,created_at,round_seconds,event_id,hidden,athletes(count),events(status,hidden,season_year';
        const map = (rows: (Comp & { athletes?: { count: number }[]; events?: { status?: string; hidden?: boolean; season_year?: number | null; event_date?: string | null } | null })[]) =>
            rows.map((r) => { const { athletes, events, ...c } = r; return { ...c, n_athletes: athletes && athletes[0] ? athletes[0].count : 0, ev_status: events ? events.status : undefined, ev_hidden: events ? !!events.hidden : false, ev_season: events ? events.season_year || null : null, ev_date: events ? events.event_date || null : undefined } as Comp; });
        try {
            try {
                return map(await request(sel + ',event_date)&order=created_at.asc') as (Comp & { athletes?: { count: number }[]; events?: { status?: string; hidden?: boolean; season_year?: number | null; event_date?: string | null } | null })[]);
            } catch {
                return map(await request(sel + ')&order=created_at.asc') as (Comp & { athletes?: { count: number }[]; events?: { status?: string; hidden?: boolean; season_year?: number | null; event_date?: string | null } | null })[]);
            }
        } catch {
            try {
                const rows = (await request('comps?select=id,name,category,round,is_active,created_at,round_seconds,event_id,hidden,athletes(count)&order=created_at.asc')) as (Comp & { athletes?: { count: number }[] })[];
                return rows.map((r) => { const { athletes, ...c } = r; return { ...c, n_athletes: athletes && athletes[0] ? athletes[0].count : 0 } as Comp; });
            } catch {
                return (await request('comps?select=id,name,category,round,is_active,created_at,round_seconds&order=created_at.asc')) as Comp[];
            }
        }
    },
    athletes: async (compId: string) => {
        try {
            return (await request('athletes?select=id,name,order_index,person_id,bib,format_dns,format_prior_rank&order=order_index.asc' + cf(compId))) as Athlete[];
        } catch {
            try { return (await request('athletes?select=id,name,order_index,person_id,bib&order=order_index.asc' + cf(compId))) as Athlete[]; }
            catch { return (await request('athletes?select=id,name,order_index,person_id&order=order_index.asc' + cf(compId))) as Athlete[]; }
        }
    },
    eventAthletes: async (compIds: string[]) => {
        if (!compIds.length) return [] as Athlete[];
        try {
            return (await request('athletes?select=id,name,order_index,person_id,bib,comp_id&order=order_index.asc&comp_id=in.(' + compIds.join(',') + ')')) as Athlete[];
        } catch {
            return [] as Athlete[];
        }
    },
    formatRounds: (pin?: string) => request('comp_format_rounds?select=event_id,series_id,position,advance_to,separate_groups,locked,roster_locked&order=position.asc', { pin }) as Promise<FormatRound[]>,
    createFormat: (p_name: string, p_year: number, p_stages: FormatStage[], p_hidden: boolean, pin: string) => request('rpc/admin_create_comp_format', { method: 'POST', body: { p_name,p_year,p_stages,p_hidden },pin }) as Promise<{ first_id: string; series_id: string }>,
    setFormatRules: (p_event: string, p_advance: number, p_separate_groups: boolean, pin: string) => request('rpc/admin_set_comp_format_rules', { method: 'POST', body: { p_event,p_advance,p_separate_groups },pin }),
    advanceFormat: (p_event: string, pin: string, p_expected: string | null = null, p_selected: string[] | null = null) => request('rpc/admin_comp_format_advance', { method: 'POST', body: { p_event,p_expected,p_selected },pin }) as Promise<AdvanceResult>,
    editLinkedFormat: (p_event: string,p_want_semi: boolean,pin: string) => request('rpc/admin_edit_comp_format',{method:'POST',body:{p_event,p_want_semi},pin}),
    linkedState: (p_event: string,p_state: string,pin: string) => request('rpc/admin_set_linked_round_state',{method:'POST',body:{p_event,p_state},pin}),
    linkedClassOpen: (p_class: string,p_open: boolean,pin: string) => request('rpc/admin_set_linked_class_open',{method:'POST',body:{p_class,p_open},pin}),
    formatDns: (p_athlete: string, p_dns: boolean, pin: string) => request('rpc/admin_set_format_dns', { method: 'POST', body: { p_athlete,p_dns },pin }),
    publicAdvanced: (p_class: string) => request('rpc/comp_format_advanced', { method: 'POST', body: { p_class } }) as Promise<{ entry_id: string; next_round: string }[]>,
    resetBibs: (event: string, pin: string, expected: string | null = null) => request('rpc/admin_reset_bibs', { method: 'POST', body: { p_event: event, p_expected: expected }, pin }) as Promise<BibResetResult>,
    assignBibs: async (updates: { id: string; bib: number }[], pin: string) => {
        for (const u of updates) await request('athletes?id=eq.' + u.id, { method: 'PATCH', body: { bib: u.bib }, pin });
    },
    people: () => request('people?select=id,name,first_name,last_name&order=name.asc') as Promise<Person[]>,
    peopleEntries: () => request('athletes?select=id,person_id,comp_id,comps(name,category,created_at)&order=created_at.asc') as Promise<Entry[]>,
    entriesFor: (personId: string) => request('athletes?select=id,person_id,comp_id&person_id=eq.' + personId) as Promise<Entry[]>,
    person: (id: string) => request('people?select=id,name,first_name,last_name&id=eq.' + id) as Promise<Person[]>,
    setSeasonYear: (eventId: string, year: number, pin: string) => request('events?id=eq.' + eventId, { method: 'PATCH', body: { season_year: year }, pin }),
    createPerson: (first: string, last: string, pin: string) => request('people', { method: 'POST', body: { name: joinName(first, last), first_name: first.trim(), last_name: last.trim() }, pin, prefer: 'return=representation' }) as Promise<Person[]>,
    peoplePriv: (pin: string) => request('people_private?select=person_id,gender,birth_year,club', { pin }) as Promise<PersonPriv[]>,
    bibDetails: async (ids: string[], pin: string) => {
        const out: Pick<PersonPriv, 'person_id' | 'birth_year' | 'club'>[] = [];
        for (let i = 0; i < ids.length; i += 75) {
            const filter = ids.slice(i, i + 75).map(encodeURIComponent).join(',');
            out.push(...await request('people_private?select=person_id,birth_year,club&person_id=in.(' + filter + ')', { pin }) as typeof out);
        }
        return out;
    },
    groups: (pin: string) => request('groups?select=id,name&order=name.asc', { pin }) as Promise<Group[]>,
    groupMembers: (pin: string) => request('group_members?select=group_id,person_id', { pin }) as Promise<GroupMember[]>,
    createGroup: (name: string, pin: string) => request('groups', { method: 'POST', body: { name }, pin, prefer: 'return=representation' }) as Promise<Group[]>,
    renameGroup: (id: string, name: string, pin: string) => request('groups?id=eq.' + id, { method: 'PATCH', body: { name }, pin }),
    deleteGroup: (id: string, pin: string) => request('groups?id=eq.' + id, { method: 'DELETE', pin }),
    addMembers: (gid: string, pids: string[], pin: string) => request('group_members?on_conflict=group_id,person_id', { method: 'POST', body: pids.map((person_id) => ({ group_id: gid, person_id })), pin, prefer: 'resolution=ignore-duplicates' }),
    removeMember: (gid: string, pid: string, pin: string) => request('group_members?group_id=eq.' + gid + '&person_id=eq.' + pid, { method: 'DELETE', pin }),
    createPeople: (names: string[], pin: string) => request('people', { method: 'POST', body: names.map((n) => ({ name: n.trim(), ...splitName(n) })), pin, prefer: 'return=representation' }) as Promise<Person[]>,
    addEntries: (compId: string, items: { name: string; person_id: string; bib?: number | null }[], startIndex: number, pin: string) =>
        request('athletes', { method: 'POST', body: items.map((it, i) => ({ name: it.name, person_id: it.person_id, order_index: startIndex + i, comp_id: compId, bib: it.bib == null ? null : it.bib })), pin }),
    renamePerson: async (id: string, first_name: string, last_name: string, pin: string) => {
        const name = joinName(first_name, last_name);
        await request('people?id=eq.' + id, { method: 'PATCH', body: { name, first_name: first_name.trim(), last_name: last_name.trim() }, pin });
        await request('athletes?person_id=eq.' + id, { method: 'PATCH', body: { name }, pin });
    },
    savePriv: (p: PersonPriv, pin: string) => request('people_private?on_conflict=person_id', { method: 'POST', body: p, pin, prefer: 'resolution=merge-duplicates' }),
    mergePeople: async (fromId: string, to: Person, pin: string) => {
        await request('athletes?person_id=eq.' + fromId, { method: 'PATCH', body: { person_id: to.id, name: to.name }, pin });
        const [a, b] = await Promise.all([
            request('people_private?select=person_id,gender,birth_year,club&person_id=eq.' + fromId, { pin }) as Promise<PersonPriv[]>,
            request('people_private?select=person_id&person_id=eq.' + to.id, { pin }) as Promise<{ person_id: string }[]>]);
        if (a[0] && !b[0]) await request('people_private?on_conflict=person_id', { method: 'POST', body: { ...a[0], person_id: to.id }, pin, prefer: 'resolution=merge-duplicates' });
        const gm = (await request('group_members?select=group_id&person_id=eq.' + fromId, { pin })) as { group_id: string }[];
        if (gm.length) await request('group_members?on_conflict=group_id,person_id', { method: 'POST', body: gm.map((x) => ({ group_id: x.group_id, person_id: to.id })), pin, prefer: 'resolution=ignore-duplicates' });
        await request('people?id=eq.' + fromId, { method: 'DELETE', pin });
    },
    deletePerson: (id: string, pin: string) => request('people?id=eq.' + id, { method: 'DELETE', pin }),
    boulders: async (compId: string, eventId?: string | null) => {
        if (eventId) {
            const rows = (await request('class_boulders?select=boulders(id,name,image_path,order_index)&comp_id=eq.' + encodeURIComponent(compId))) as { boulders: Boulder | null }[];
            return rows.map((r) => r.boulders).filter((b): b is Boulder => !!b).sort((x, y) => x.order_index - y.order_index);
        }
        return (await request('boulders?select=id,name,image_path,order_index&order=order_index.asc' + cf(compId))) as Boulder[];
    },
    createEvent: (e: { name: string; round: string; round_seconds: number; season_year?: number; hidden?: boolean; event_date?: string | null }, pin: string) =>
        request('events', { method: 'POST', body: e, pin, prefer: 'return=representation' }) as Promise<{ id: string }[]>,
    createClasses: (eventId: string, e: { name: string; round: string; round_seconds: number }, cats: string[], pin: string) =>
        request('comps', { method: 'POST', body: cats.map((category) => ({ ...e, category, is_active: false, event_id: eventId })), pin, prefer: 'return=representation' }) as Promise<Comp[]>,
    duplicateEvent: async (src: { eid: string; round: string; round_seconds: number; classes: Comp[] }, name: string, withAthletes: boolean, withBoulders: boolean, pin: string): Promise<string> => {
        const ev = (await request('events', { method: 'POST', body: { name, round: src.round, round_seconds: src.round_seconds }, pin, prefer: 'return=representation' })) as { id: string }[];
        const eid = ev && ev[0] ? ev[0].id : '';
        if (!eid) throw new Error('The copy was not created.');
        const made = (await request('comps', { method: 'POST', body: src.classes.map((c) => ({ name, category: c.category, round: src.round, round_seconds: src.round_seconds, is_active: false, event_id: eid })), pin, prefer: 'return=representation' })) as Comp[];
        const newOf = (c: Comp) => made.find((m) => m.category === c.category);
        if (withBoulders) {
            const wall = (await request('boulders?select=id,name,image_path,order_index&order=order_index.asc&event_id=eq.' + encodeURIComponent(src.eid))) as Boulder[];
            if (wall.length) {
                const nb = (await request('boulders', { method: 'POST', body: wall.map((b) => ({ name: b.name, image_path: b.image_path, order_index: b.order_index, event_id: eid })), pin, prefer: 'return=representation' })) as Boulder[];
                const map: Record<string, string> = {};
                wall.forEach((b, i) => { if (nb[i]) map[b.id] = nb[i].id; });
                for (const c of src.classes) {
                    const n = newOf(c); if (!n) continue;
                    const ids = ((await request('class_boulders?select=boulder_id&comp_id=eq.' + encodeURIComponent(c.id))) as { boulder_id: string }[]).map((l) => map[l.boulder_id]).filter((v) => !!v);
                    if (ids.length) await request('class_boulders?on_conflict=comp_id,boulder_id', { method: 'POST', body: ids.map((boulder_id) => ({ comp_id: n.id, boulder_id })), pin, prefer: 'resolution=ignore-duplicates' });
                }
            }
        }
        if (withAthletes) {
            for (const c of src.classes) {
                const n = newOf(c); if (!n) continue;
                const ath = (await request('athletes?select=name,order_index,person_id&order=order_index.asc&comp_id=eq.' + encodeURIComponent(c.id))) as Athlete[];
                if (ath.length) await request('athletes', { method: 'POST', body: ath.map((t) => ({ name: t.name, order_index: t.order_index, comp_id: n.id, person_id: t.person_id || null })), pin });
            }
        }
        return made[0] ? made[0].id : '';
    },
    wallBoulders: (eventId: string) => request('boulders?select=id,name,image_path,order_index&order=order_index.asc&event_id=eq.' + encodeURIComponent(eventId)) as Promise<Boulder[]>,
    addWallBoulder: (eventId: string, name: string, orderIndex: number, pin: string) =>
        request('boulders', { method: 'POST', body: { name, image_path: null, order_index: orderIndex, event_id: eventId }, pin, prefer: 'return=representation' }) as Promise<Boulder[]>,
    classLinks: async (compId: string) => ((await request('class_boulders?select=boulder_id&comp_id=eq.' + encodeURIComponent(compId))) as { boulder_id: string }[]).map((x) => x.boulder_id),
    linkBoulders: (compId: string, ids: string[], pin: string) =>
        request('class_boulders?on_conflict=comp_id,boulder_id', { method: 'POST', body: ids.map((boulder_id) => ({ comp_id: compId, boulder_id })), pin, prefer: 'resolution=ignore-duplicates' }),
    unlinkBoulder: async (compId: string, boulderId: string, pin: string) => {
        await request('results?comp_id=eq.' + compId + '&boulder_id=eq.' + boulderId, { method: 'DELETE', pin });
        await request('class_boulders?comp_id=eq.' + compId + '&boulder_id=eq.' + boulderId, { method: 'DELETE', pin });
    },
    boulderHasResults: async (boulderId: string) => {
        const r = await request('results?select=id&limit=1&boulder_id=eq.' + boulderId);
        return Array.isArray(r) && r.length > 0;
    },
    setEventLive: (ids: string[], on: boolean, pin: string) => request('comps?id=in.(' + ids.join(',') + ')', { method: 'PATCH', body: { is_active: on }, pin }),
    setEventStatus: (eventId: string, status: string, pin: string) => request('events?id=eq.' + eventId, { method: 'PATCH', body: { status }, pin }),
    setEventHidden: (eventId: string, hidden: boolean, pin: string) => request('events?id=eq.' + eventId, { method: 'PATCH', body: { hidden }, pin }),
    setEventDate: (eventId: string, date: string, pin: string) => request('events?id=eq.' + eventId, { method: 'PATCH', body: { event_date: date }, pin }),
    updateEvent: async (eventId: string, e: { name: string; round: string; round_seconds: number }, pin: string) => {
        await request('events?id=eq.' + eventId, { method: 'PATCH', body: e, pin });
        await request('comps?event_id=eq.' + eventId, { method: 'PATCH', body: e, pin });
    },
    deleteCompetition: (id: string, legacy: boolean, pin: string, expected: string | null = null, name: string | null = null) => request('rpc/admin_delete_competition',{method:'POST',pin,body:{p_id:id,p_legacy:legacy,p_expected:expected,p_name:name}}) as Promise<DeleteCompetitionPlan>,
    results: (compId: string) => request('results?select=id,comp_id,athlete_id,boulder_id,zone,top,attempts_to_zone,attempts_to_top,updated_at' + cf(compId)) as Promise<Result[]>,
    checkPin: (pin: string) => request('rpc/coach_ok', { method: 'POST', body: {}, pin }) as Promise<boolean>,
    addBoulder: (compId: string, name: string, imagePath: string | null, orderIndex: number, pin: string) =>
        request('boulders', { method: 'POST', body: { name, image_path: imagePath, order_index: orderIndex, comp_id: compId }, pin, prefer: 'return=representation' }) as Promise<Boulder[]>,
    patch: (table: string, id: string, body: unknown, pin: string) => request(`${table}?id=eq.${id}`, { method: 'PATCH', body, pin }),
    remove: (table: string, id: string, pin: string) => request(`${table}?id=eq.${id}`, { method: 'DELETE', pin }),
    removeAthlete: async (compId: string, athleteId: string, pin: string) => {
        const removed = await request('athletes?select=id&id=eq.' + encodeURIComponent(athleteId) + cf(compId), { method: 'DELETE', pin, prefer: 'return=representation' });
        if (!Array.isArray(removed) || removed[0]?.id !== athleteId) throw new Error('The database did not remove this athlete. Refresh the roster and try again.');
    },
    createComp: (c: { name: string; category: string; round: string; round_seconds: number }, pin: string) =>
        request('comps', { method: 'POST', body: { ...c, is_active: false }, pin, prefer: 'return=representation' }) as Promise<Comp[]>,
    setLive: (id: string, on: boolean, pin: string) => request(`comps?id=eq.${id}`, { method: 'PATCH', body: { is_active: on }, pin }),
    imageUsers: (path: string) => request('boulders?select=id&image_path=eq.' + encodeURIComponent(path)) as Promise<{ id: string }[]>,
    deleteComp: async (id: string, pin: string) => {
        await request('results?comp_id=eq.' + id, { method: 'DELETE', pin });
        await request('boulders?comp_id=eq.' + id, { method: 'DELETE', pin });
        await request('athletes?comp_id=eq.' + id, { method: 'DELETE', pin });
        await request('comps?id=eq.' + id, { method: 'DELETE', pin });
    },
    saveJudgeScore: async (r: Result, pin: string, baseline?: Result) => {
        const conflict = 'This score changed elsewhere. Check the latest score before entering it again.';
        let saved: unknown;
        const body = { ...r, updated_at: new Date().toISOString() };
        if (baseline) {
            const route = 'results?select=id' + cf(r.comp_id || '') + '&athlete_id=eq.' + encodeURIComponent(r.athlete_id)
                + '&boulder_id=eq.' + encodeURIComponent(r.boulder_id)
                + (baseline.id ? '&id=eq.' + encodeURIComponent(baseline.id) : '')
                + '&updated_at=' + (baseline.updated_at ? 'eq.' + encodeURIComponent(baseline.updated_at) : 'is.null');
            saved = await request(route, { method: 'PATCH', body, jpin: pin, prefer: 'return=representation' });
        } else {
            try { saved = await request('results?select=id', { method: 'POST', body, jpin: pin, prefer: 'return=representation' }); }
            catch (error) {
                if (error instanceof Error && /duplicate key/i.test(error.message)) throw new Error(conflict);
                throw error;
            }
        }
        if (!Array.isArray(saved) || saved.length !== 1) throw new Error(conflict);
    },
    judgeEvents: (code: string) => request('rpc/judge_events_for_code', { method: 'POST', body: { code_in: code } }) as Promise<string[]>,
    getEventJudgeCode: (eid: string, pin: string) => request('rpc/get_event_judge_code', { method: 'POST', body: { eid }, pin }) as Promise<string | null>,
    getShowTimer: () => request('app_settings?select=value&key=eq.show_judge_timer').then((r) => !(Array.isArray(r) && r[0] && r[0].value === 'false')).catch(() => true) as Promise<boolean>,
    setShowTimer: (show: boolean, pin: string) => request('rpc/set_judge_timer', { method: 'POST', body: { show }, pin }),
    setEventJudgeCode: (eid: string, code: string, pin: string) => request('rpc/set_event_judge_code', { method: 'POST', body: { eid, new_code: code }, pin }),
};

export function compLabel(c: Comp): string {
    return [c.name, c.category, c.round].filter((s) => s && s.trim()).join(' · ');
}

export async function uploadImage(blob: Blob, pin: string): Promise<string> {
    const path = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2)) + '.jpg';
    let r: Response;
    try {
        r = await fetch(`${SB}/storage/v1/object/${BUCKET}/${path}`, {
            method: 'POST',
            headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'x-coach-pin': pin, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' },
            body: blob,
        });
    } catch {
        throw new Error('No connection. Photo was not uploaded.');
    }
    if (!r.ok) {
        let msg = 'upload failed (' + r.status + ')';
        try { const j = await r.json(); if (j && j.message) msg = String(j.message); } catch { /* keep */ }
        throw new Error('Photo upload refused: ' + msg);
    }
    return path;
}

export async function deleteStored(path: string, pin: string): Promise<void> {
    try {
        await fetch(`${SB}/storage/v1/object/${BUCKET}/${path}`, {
            method: 'DELETE',
            headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'x-coach-pin': pin },
        });
    } catch { /* best effort */ }
}

export function fetchImageDataURL(path: string): Promise<string> {
    return fetch(`${SB}/storage/v1/object/public/${BUCKET}/${path}`, { headers: { apikey: KEY } })
        .then((r) => {
            if (!r.ok) throw new Error('image ' + r.status);
            return r.blob();
        })
        .then(
            (blob) =>
                new Promise<string>((res, rej) => {
                    const fr = new FileReader();
                    fr.onload = () => res(String(fr.result));
                    fr.onerror = () => rej(new Error('read failed'));
                    fr.readAsDataURL(blob);
                }),
        );
}

export function resizeImage(file: File): Promise<Blob> {
    return new Promise((res, rej) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            const max = 1280;
            const scale = Math.min(1, max / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * scale));
            c.height = Math.max(1, Math.round(img.height * scale));
            const ctx = c.getContext('2d');
            if (!ctx) { rej(new Error('Canvas unavailable')); return; }
            ctx.drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(url);
            c.toBlob((b) => (b ? res(b) : rej(new Error('Could not read that photo'))), 'image/jpeg', 0.82);
        };
        img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a photo')); };
        img.src = url;
    });
}

export type RankRow = { athlete: Athlete; points: number; tops: number; zones: number; attTop: number; attZone: number; rank: number };

// World Climbing boulder scoring (Event Regulations Annex C 5.1): top 25, zone 10, minus 0.1 per
// earlier attempt, best of the two, never below 0. Works in tenths to avoid rounding errors.
export function boulderTenths(r: Result | undefined): number {
    if (!r) return 0;
    const top = r.top ? 250 - Math.max(0, r.attempts_to_top - 1) : 0;
    const zoneAtt = r.zone ? r.attempts_to_zone : r.top ? r.attempts_to_top : 0;
    const zone = r.zone || r.top ? 100 - Math.max(0, zoneAtt - 1) : 0;
    return Math.max(0, top, zone);
}

export function computeRanking(athletes: Athlete[], results: Result[]): RankRow[] {
    const rows = athletes.map((athlete) => {
        let tenths = 0, tops = 0, zones = 0, attTop = 0, attZone = 0;
        for (const r of results) {
            if (r.athlete_id !== athlete.id) continue;
            tenths += boulderTenths(r);
            if (r.top) { tops++; attTop += r.attempts_to_top; }
            if (r.zone || r.top) { zones++; attZone += r.zone ? r.attempts_to_zone : r.attempts_to_top; }
        }
        return { athlete, points: tenths / 10, tenths, tops, zones, attTop, attZone, rank: 0 };
    });
    const prior = (a: Athlete) => a.format_prior_rank ?? Number.MAX_SAFE_INTEGER;
    rows.sort((x, y) => Number(!!x.athlete.format_dns) - Number(!!y.athlete.format_dns) || y.tenths - x.tenths || prior(x.athlete) - prior(y.athlete) || x.attTop - y.attTop || x.attZone - y.attZone || x.athlete.order_index - y.athlete.order_index);
    let rank = 0;
    let prev = '';
    rows.forEach((r, i) => {
        if (r.athlete.format_dns) return;
        const key = `${r.tenths}|${prior(r.athlete)}|${r.attTop}|${r.attZone}`;
        if (key !== prev) rank = i + 1;
        prev = key;
        r.rank = rank;
    });
    return rows;
}

export function cellText(r: Result | undefined): string {
    if (!r || (!r.zone && !r.top)) return '·';
    return (boulderTenths(r) / 10).toFixed(1);
}

export function fmtClock(totalSeconds: number): string {
    const s = Math.max(0, Math.ceil(totalSeconds));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
