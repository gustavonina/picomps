import { useCallback, useEffect, useRef, useState } from 'react';
import { Athlete, Boulder, Comp, FormatRound, Result, db, fetchImageDataURL, isPublicComp } from './api';
import { DEMO, demoAthletes, demoBoulders, demoImages, demoResults } from './demoData';

export type CompData = {
    comps: Comp[];
    compId: string;
    athletes: Athlete[];
    boulders: Boulder[];
    results: Result[];
    error: string;
    loadedAt: Date | null;
    loading: boolean;
    refresh: () => Promise<(Pick<CompData, 'compId' | 'athletes' | 'boulders' | 'results'> & { judgingOpen: boolean }) | undefined>;
    noteWrite: () => void;
};

export function useCompData(pollMs: number, pick: string | null, publicOnly = false): CompData {
    const [comps, setComps] = useState<Comp[]>([]);
    const [compId, setCompId] = useState('');
    const pickRef = useRef<string | null>(pick);
    pickRef.current = pick;
    const [athletes, setAthletes] = useState<Athlete[]>(DEMO ? demoAthletes : []);
    const [boulders, setBoulders] = useState<Boulder[]>(DEMO ? demoBoulders : []);
    const [results, setResults] = useState<Result[]>(DEMO ? (demoResults as Result[]) : []);
    const [error, setError] = useState('');
    const [loadedAt, setLoadedAt] = useState<Date | null>(DEMO ? new Date() : null);
    const [loading, setLoading] = useState(!DEMO);
    const busyUntil = useRef(0);
    const lastApplied = useRef(0);
    const requestId = useRef(0);

    const refresh = useCallback(async () => {
        if (DEMO) return;
        const request = ++requestId.current;
        try {
            const cs = await db.comps();
            const visible = publicOnly ? cs.filter(isPublicComp) : cs;
            const auto = visible.find((c) => c.is_active) || visible[visible.length - 1];
            const fallback = publicOnly && auto?.event_id && !(auto.n_athletes || 0)
                ? visible.find((c) => c.event_id === auto.event_id && (c.n_athletes || 0) > 0) || auto : auto;
            const chosen = visible.find((c) => c.id === pickRef.current) || fallback;
            const [a, b, r] = chosen ? await Promise.all([db.athletes(chosen.id), db.boulders(chosen.id, chosen.event_id), db.results(chosen.id)]) : [[], [], []];
            if (request < lastApplied.current) return;
            lastApplied.current = request;
            setComps(cs);
            setCompId(chosen?.id || '');
            setAthletes(a);
            setBoulders(b);
            setResults(r);
            setError('');
            setLoadedAt(new Date());
            return { compId: chosen?.id || '', athletes: a, boulders: b, results: r, judgingOpen: !!chosen?.is_active };
        } catch (e) {
            if (request < lastApplied.current) return;
            lastApplied.current = request;
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (request === lastApplied.current) setLoading(false);
        }
    }, [publicOnly]);

    useEffect(() => {
        void refresh();
    }, [pick, refresh]);

    useEffect(() => {
        const t = setInterval(() => {
            if (Date.now() < busyUntil.current) return;
            void refresh();
        }, pollMs);
        return () => clearInterval(t);
    }, [refresh, pollMs]);

    const noteWrite = useCallback(() => {
        busyUntil.current = Date.now() + 4000;
    }, []);

    return { comps, compId, athletes, boulders, results, error, loadedAt, loading, refresh, noteWrite };
}

export function useFormatRounds(signal: Date | null, pin?: string) {
    const [formats, setFormats] = useState<FormatRound[]>([]);
    const [formatError, setFormatError] = useState('');
    const refreshFormats = useCallback(async () => {
        try { setFormats(await db.formatRounds(pin)); setFormatError(''); }
        catch (e) { setFormatError(e instanceof Error ? e.message : 'Could not load formats.'); }
    }, [pin]);
    useEffect(() => { if (signal) void refreshFormats(); }, [signal, refreshFormats]);
    return { formats, formatError, refreshFormats };
}

export function useImages(boulders: Boulder[]): Record<string, string> {
    const [urls, setUrls] = useState<Record<string, string>>(DEMO ? demoImages : {});
    const cache = useRef<Record<string, string>>(DEMO ? demoImages : {});
    useEffect(() => {
        if (DEMO) return;
        let dead = false;
        for (const b of boulders) {
            if (!b.image_path || cache.current[b.image_path]) continue;
            const p = b.image_path;
            fetchImageDataURL(p)
                .then((u) => {
                    if (dead) return;
                    cache.current[p] = u;
                    setUrls((s) => ({ ...s, [p]: u }));
                })
                .catch(() => { /* photo stays as placeholder */ });
        }
        return () => { dead = true; };
    }, [boulders]);
    return urls;
}

type Tone = { f: number; d: number; at: number; vol?: number };

export function useBeep() {
    const ctxRef = useRef<AudioContext | null>(null);
    return useCallback((tones: Tone[]) => {
        try {
            const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (!Ctor) return;
            if (!ctxRef.current) ctxRef.current = new Ctor();
            const ctx = ctxRef.current;
            if (ctx.state === 'suspended') void ctx.resume();
            for (const tn of tones) {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                o.frequency.value = tn.f;
                o.type = 'square';
                const t0 = ctx.currentTime + tn.at;
                const vol = tn.vol ?? 0.25;
                g.gain.setValueAtTime(0.0001, t0);
                g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
                g.gain.setValueAtTime(vol, t0 + tn.d - 0.04);
                g.gain.exponentialRampToValueAtTime(0.0001, t0 + tn.d);
                o.connect(g);
                g.connect(ctx.destination);
                o.start(t0);
                o.stop(t0 + tn.d + 0.02);
            }
        } catch { /* sound is optional */ }
    }, []);
}

const BEEP_START: Tone[] = [{ f: 880, d: 0.4, at: 0 }];
const BEEP_MINUTE: Tone[] = [{ f: 1175, d: 0.25, at: 0 }, { f: 1175, d: 0.25, at: 0.35 }];
const BEEP_TICK: Tone[] = [{ f: 988, d: 0.15, at: 0 }];
const BEEP_END: Tone[] = [{ f: 1480, d: 1.0, at: 0, vol: 0.35 }];

export function useTimer(beep: (tones: Tone[]) => void) {
    const [duration, setDuration] = useState(240);
    const [endAt, setEndAt] = useState<number | null>(null);
    const [left, setLeft] = useState(240);
    const warned = useRef(false);
    const lastTick = useRef(999);

    useEffect(() => {
        if (endAt === null) return;
        const t = setInterval(() => {
            const remain = (endAt - Date.now()) / 1000;
            if (remain <= 0) {
                setLeft(0);
                setEndAt(null);
                beep(BEEP_END);
            } else {
                setLeft(remain);
                const c = Math.ceil(remain);
                if (c !== lastTick.current) {
                    lastTick.current = c;
                    if (c <= 5) beep(BEEP_TICK);
                    else if (c <= 60 && !warned.current) { warned.current = true; beep(BEEP_MINUTE); }
                }
                if (remain <= 60) warned.current = true;
            }
        }, 100);
        return () => clearInterval(t);
    }, [endAt, beep]);

    const start = useCallback(() => {
        warned.current = left <= 60 ? true : false;
        lastTick.current = Math.ceil(left);
        setEndAt(Date.now() + left * 1000);
        beep(BEEP_START);
    }, [left, beep]);
    const pause = useCallback(() => setEndAt(null), []);
    const reset = useCallback((secs?: number) => {
        setEndAt(null);
        warned.current = false;
        setLeft(secs ?? duration);
        if (secs !== undefined) setDuration(secs);
    }, [duration]);

    return { left, running: endAt !== null, start, pause, reset, duration };
}
