// Demo data used only for offline visual checks. DEMO must be false in the published build.
export const DEMO = false;

export const demoAthletes = [
    { id: 'da1', name: 'Afonso', order_index: 0 },
    { id: 'da2', name: 'Martim', order_index: 1 },
    { id: 'da3', name: 'Leonor', order_index: 2 },
    { id: 'da4', name: 'Beatriz', order_index: 3 },
    { id: 'da5', name: 'Santiago', order_index: 4 },
];

export const demoBoulders = [
    { id: 'db1', name: 'Boulder 1', image_path: 'demo-red', order_index: 0 },
    { id: 'db2', name: 'Boulder 2', image_path: null as string | null, order_index: 1 },
    { id: 'db3', name: 'Boulder 3', image_path: 'demo-blue', order_index: 2 },
    { id: 'db4', name: 'Boulder 4', image_path: null as string | null, order_index: 3 },
];

export const demoResults = [
    { athlete_id: 'da1', boulder_id: 'db1', zone: true, top: true, attempts_to_zone: 1, attempts_to_top: 2 },
    { athlete_id: 'da1', boulder_id: 'db2', zone: true, top: true, attempts_to_zone: 2, attempts_to_top: 3 },
    { athlete_id: 'da1', boulder_id: 'db3', zone: true, top: false, attempts_to_zone: 4, attempts_to_top: 0 },
    { athlete_id: 'da2', boulder_id: 'db1', zone: true, top: true, attempts_to_zone: 1, attempts_to_top: 1 },
    { athlete_id: 'da2', boulder_id: 'db2', zone: true, top: true, attempts_to_zone: 1, attempts_to_top: 2 },
    { athlete_id: 'da2', boulder_id: 'db3', zone: true, top: true, attempts_to_zone: 3, attempts_to_top: 5 },
    { athlete_id: 'da2', boulder_id: 'db4', zone: true, top: false, attempts_to_zone: 2, attempts_to_top: 0 },
    { athlete_id: 'da3', boulder_id: 'db1', zone: true, top: true, attempts_to_zone: 2, attempts_to_top: 4 },
    { athlete_id: 'da3', boulder_id: 'db2', zone: true, top: false, attempts_to_zone: 1, attempts_to_top: 0 },
    { athlete_id: 'da3', boulder_id: 'db4', zone: true, top: true, attempts_to_zone: 3, attempts_to_top: 3 },
    { athlete_id: 'da4', boulder_id: 'db1', zone: true, top: false, attempts_to_zone: 5, attempts_to_top: 0 },
    { athlete_id: 'da4', boulder_id: 'db3', zone: true, top: false, attempts_to_zone: 2, attempts_to_top: 0 },
    { athlete_id: 'da5', boulder_id: 'db2', zone: true, top: false, attempts_to_zone: 6, attempts_to_top: 0 },
];

const ph = (c1: string, c2: string) =>
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="400" cy="270" r="95" fill="rgba(255,255,255,0.20)"/><circle cx="245" cy="400" r="52" fill="rgba(255,255,255,0.14)"/><circle cx="565" cy="415" r="64" fill="rgba(0,0,0,0.18)"/><circle cx="390" cy="480" r="34" fill="rgba(255,255,255,0.10)"/></svg>`,
    );

export const demoImages: Record<string, string> = {
    'demo-red': ph('#b3402e', '#5c1d13'),
    'demo-blue': ph('#2e5cb3', '#132a5c'),
};
