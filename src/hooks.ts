import { useCallback, useEffect, useRef, useState } from 'react';
import { Athlete, Boulder, Comp, Result, db, fetchImageDataURL } from './api';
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
    refresh: () => Promise<void>;
    noteWrite: () => void;
};

export function useCompData(pollMs: number, pick: string | null): CompData {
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

    const refresh = useCallback(async () => {
        if (DEMO) return;
        try {
            const cs = await db.comps();
            const chosen = (pickRef.current && cs.find((c) => c.id === pickRef.current)) || cs.find((c) => c.is_active) || cs[cs.length - 1];
            setComps(cs);
            if (!chosen) { setCompId(''); setAthletes([]); setBoulders([]); setResults([]); setError(''); setLoadedAt(new Date()); setLoading(false); return; }
            const [a, b, r] = await Promise.all([db.athletes(chosen.id), db.boulders(chosen.id), db.results(chosen.id)]);
            setCompId(chosen.id);
            setAthletes(a);
            setBoulders(b);
            setResults(r);
            setError('');
            setLoadedAt(new Date());
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        setLoading(false);
    }, []);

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

export function useBeep() {
    const ctxRef = useRef<AudioContext | null>(null);
    return useCallback((times: number) => {
        try {
            const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (!Ctor) return;
            if (!ctxRef.current) ctxRef.current = new Ctor();
            const ctx = ctxRef.current;
            if (ctx.state === 'suspended') void ctx.resume();
            for (let i = 0; i < times; i++) {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                o.frequency.value = 880;
                o.type = 'sine';
                const t0 = ctx.currentTime + i * 0.22;
                g.gain.setValueAtTime(0.0001, t0);
                g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
                o.connect(g);
                g.connect(ctx.destination);
                o.start(t0);
                o.stop(t0 + 0.2);
            }
        } catch { /* sound is optional */ }
    }, []);
}

export function useTimer(beep: (times: number) => void) {
    const [duration, setDuration] = useState(240);
    const [endAt, setEndAt] = useState<number | null>(null);
    const [left, setLeft] = useState(240);
    const warned = useRef(false);

    useEffect(() => {
        if (endAt === null) return;
        const t = setInterval(() => {
            const remain = (endAt - Date.now()) / 1000;
            if (remain <= 0) {
                setLeft(0);
                setEndAt(null);
                beep(3);
            } else {
                setLeft(remain);
                if (remain <= 60 && !warned.current) {
                    warned.current = true;
                    beep(2);
                }
            }
        }, 200);
        return () => clearInterval(t);
    }, [endAt, beep]);

    const start = useCallback(() => {
        warned.current = left <= 60 ? true : false;
        setEndAt(Date.now() + left * 1000);
        beep(1);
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
