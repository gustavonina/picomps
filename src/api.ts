// Supabase REST access, types, ranking math, image helpers.
export const SB = 'https://uqoccydllazmnehpgasg.supabase.co';
const KEY = 'sb_publishable_KAR5EUyvbk7rZRCO1Y1l7Q_IQmf5IIV';
const BUCKET = 'boulder-images';
export const APP_URL = 'https://files.instinct.com/d3fsf2jvdjsi-boulder-comp-simulator';

export type Athlete = { id: string; name: string; order_index: number };
export type Boulder = { id: string; name: string; image_path: string | null; order_index: number };
export type Comp = { id: string; name: string; category: string; round: string; is_active: boolean; created_at: string; round_seconds: number; event_id?: string | null; hidden?: boolean; n_athletes?: number; ev_status?: string; ev_hidden?: boolean };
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
        try {
            const rows = (await request('comps?select=id,name,category,round,is_active,created_at,round_seconds,event_id,hidden,athletes(count),events(status,hidden)&order=created_at.asc')) as (Comp & { athletes?: { count: number }[]; events?: { status?: string; hidden?: boolean } | null })[];
            return rows.map((r) => { const { athletes, events, ...c } = r; return { ...c, n_athletes: athletes && athletes[0] ? athletes[0].count : 0, ev_status: events ? events.status : undefined, ev_hidden: events ? !!events.hidden : false } as Comp; });
        } catch {
            try {
                const rows = (await request('comps?select=id,name,category,round,is_active,created_at,round_seconds,event_id,hidden,athletes(count)&order=created_at.asc')) as (Comp & { athletes?: { count: number }[] })[];
                return rows.map((r) => { const { athletes, ...c } = r; return { ...c, n_athletes: athletes && athletes[0] ? athletes[0].count : 0 } as Comp; });
            } catch {
                return (await request('comps?select=id,name,category,round,is_active,created_at,round_seconds&order=created_at.asc')) as Comp[];
            }
        }
    },
    athletes: (compId: string) => request('athletes?select=id,name,order_index&order=order_index.asc' + cf(compId)) as Promise<Athlete[]>,
    boulders: async (compId: string, eventId?: string | null) => {
        if (eventId) {
            const rows = (await request('class_boulders?select=boulders(id,name,image_path,order_index)&comp_id=eq.' + encodeURIComponent(compId))) as { boulders: Boulder | null }[];
            return rows.map((r) => r.boulders).filter((b): b is Boulder => !!b).sort((x, y) => x.order_index - y.order_index);
        }
        return (await request('boulders?select=id,name,image_path,order_index&order=order_index.asc' + cf(compId))) as Boulder[];
    },
    createEvent: (e: { name: string; round: string; round_seconds: number }, pin: string) =>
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
                const ath = (await request('athletes?select=name,order_index&order=order_index.asc&comp_id=eq.' + encodeURIComponent(c.id))) as Athlete[];
                if (ath.length) await request('athletes', { method: 'POST', body: ath.map((t) => ({ name: t.name, order_index: t.order_index, comp_id: n.id })), pin });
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
    updateEvent: async (eventId: string, e: { name: string; round: string; round_seconds: number }, pin: string) => {
        await request('events?id=eq.' + eventId, { method: 'PATCH', body: e, pin });
        await request('comps?event_id=eq.' + eventId, { method: 'PATCH', body: e, pin });
    },
    deleteEventRows: async (eventId: string, pin: string) => {
        await request('boulders?event_id=eq.' + eventId, { method: 'DELETE', pin });
        await request('events?id=eq.' + eventId, { method: 'DELETE', pin });
    },
    results: (compId: string) => request('results?select=id,comp_id,athlete_id,boulder_id,zone,top,attempts_to_zone,attempts_to_top,updated_at' + cf(compId)) as Promise<Result[]>,
    checkPin: (pin: string) => request('rpc/coach_ok', { method: 'POST', body: {}, pin }) as Promise<boolean>,
    addAthletes: (compId: string, names: string[], startIndex: number, pin: string) =>
        request('athletes', { method: 'POST', body: names.map((name, i) => ({ name, order_index: startIndex + i, comp_id: compId })), pin }),
    addBoulder: (compId: string, name: string, imagePath: string | null, orderIndex: number, pin: string) =>
        request('boulders', { method: 'POST', body: { name, image_path: imagePath, order_index: orderIndex, comp_id: compId }, pin, prefer: 'return=representation' }) as Promise<Boulder[]>,
    patch: (table: string, id: string, body: unknown, pin: string) => request(`${table}?id=eq.${id}`, { method: 'PATCH', body, pin }),
    remove: (table: string, id: string, pin: string) => request(`${table}?id=eq.${id}`, { method: 'DELETE', pin }),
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
    saveResult: (r: Result, auth: { pin: string; judge: boolean }) =>
        request('results?on_conflict=athlete_id,boulder_id', {
            method: 'POST',
            body: { ...r, updated_at: new Date().toISOString() },
            pin: auth.judge ? undefined : auth.pin,
            jpin: auth.judge ? auth.pin : undefined,
            prefer: 'resolution=merge-duplicates',
        }),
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
    // Ties: fewer attempts on tops, then fewer attempts to zones (countback to a previous round is not applied yet).
    rows.sort((x, y) => y.tenths - x.tenths || x.attTop - y.attTop || x.attZone - y.attZone || x.athlete.order_index - y.athlete.order_index);
    let rank = 0;
    let prev = '';
    rows.forEach((r, i) => {
        const key = `${r.tenths}|${r.attTop}|${r.attZone}`;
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
