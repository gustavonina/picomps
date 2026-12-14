import React from 'react';
import { Athlete, Boulder, RankRow, Result, boulderTenths, cellText, fmtClock } from './api';

export function Banner(props: { kind: 'error' | 'ok' | 'info'; children: React.ReactNode }) {
    return <div className={'bc-banner bc-banner-' + props.kind} role="status">{props.children}</div>;
}

export function LiveHeader(props: { loadedAt: Date | null; error: string; isLive?: boolean }) {
    return (
        <div className="bc-livebar">
            <span className={'bc-dot' + (props.error ? ' bc-dot-off' : '')} aria-hidden="true" />
            <span className="bc-livebar-text">
                {props.error ? 'Connection problem' : props.loadedAt ? (props.isLive === false ? 'Updated ' : 'Live · updated ') + props.loadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Connecting…'}
            </span>
        </div>
    );
}

export function RankingTable(props: { rows: RankRow[]; onAthlete?: (a: Athlete) => void; advance?: { label: string; ids: Set<string> } }) {
    return (
        <div className={"bc-table" + (props.advance ? " bc-table-adv" : "")} role="table" aria-label="Standings">
            <div className="bc-tr bc-thead" role="row">
                <span className="bc-td bc-rank">#</span>
                <span className="bc-td bc-name">Athlete</span>
                <span className="bc-td bc-num">Points</span>
                <span className="bc-td bc-num">Tops</span>
                <span className="bc-td bc-num">Zones</span>
                {props.advance && <span className="bc-td bc-num">{props.advance.label}</span>}
            </div>
            {props.rows.map((r) => (
                <div className="bc-tr" role="row" key={r.athlete.id}>
                    <span className="bc-td bc-rank">{r.athlete.format_dns ? '–' : r.rank}</span>
                    <span className="bc-td bc-name">{props.onAthlete && r.athlete.person_id ? <button type="button" className="bc-link" onClick={() => props.onAthlete!(r.athlete)}>{r.athlete.name}</button> : r.athlete.name}{r.athlete.format_dns && <small className="bc-standing-note">DNS</small>}</span>
                    <span className="bc-td bc-num bc-strong">{r.points.toFixed(1)}</span>
                    <span className="bc-td bc-num">{r.tops}</span>
                    <span className="bc-td bc-num">{r.zones}</span>
                    {props.advance && <span className="bc-td bc-num">{props.advance.ids.has(r.athlete.id) ? '✓' : ''}</span>}
                </div>
            ))}
        </div>
    );
}

export function CombinedStandings({rows,boulders,results,finished}: {
    rows: RankRow[]; boulders: Boulder[]; results: Result[]; finished: boolean;
}) {
    const marks = new Map(results.map(r=>[r.athlete_id+'|'+r.boulder_id,r]));
    return <div className="bc-combined-list" role="list" aria-label="Standings">
        {rows.map(({athlete:a,rank,points})=>{
            return <div key={a.id} className="bc-combined-athlete" role="listitem">
                <span className="bc-combined-rank" aria-label={a.format_dns?'Unranked':'Rank '+rank}>{a.format_dns?'–':rank}</span>
                <div className="bc-combined-name">{a.name}{a.format_dns && <small className="bc-standing-note">DNS</small>}</div>
                <strong className="bc-combined-total" aria-label={points.toFixed(1)+' total points'}>{a.format_dns?'–':points.toFixed(1)}</strong>
                {!a.format_dns && boulders.length>0 && <div className="bc-combined-boulders">{boulders.map((b,i)=>{
                    const r=marks.get(a.id+'|'+b.id);const label=b.name.trim()||'B'+(i+1);
                    const kind=r?.top?'top':r?.zone?'zone':r||finished?'zero':'pending';
                    const score=kind==='pending'?'·':(boulderTenths(r)/10).toFixed(1);
                    const description=!r&&finished?'0.0 points, no result recorded':({top:'Top',zone:'Zone',zero:'No Top or Zone',pending:'Not entered'}[kind])+(r?', '+score+' points':'');
                    return <div key={b.id} className={'bc-combined-boulder bc-combined-'+kind} title={label+': '+description} role="img" aria-label={label+': '+description}>
                        <span className="bc-combined-boulder-label">{label}</span><span className="bc-combined-mark" aria-hidden="true"/><span className="bc-combined-score">{score}</span>
                    </div>;
                })}</div>}
            </div>;
        })}
    </div>;
}

export function ResultsGrid(props: {
    athletes: Athlete[];
    boulders: Boulder[];
    results: Result[];
    onCell?: (athlete: Athlete, boulder: Boulder) => void;
}) {
    const find = (a: string, b: string) => props.results.find((r) => r.athlete_id === a && r.boulder_id === b);
    return (
        <div className="bc-grid-wrap">
            <div className="bc-grid" style={{ gridTemplateColumns: 'minmax(64px, 1.4fr) repeat(' + props.boulders.length + ', minmax(0, 1fr))' }}>
                <span className="bc-gc bc-ghead" />
                {props.boulders.map((b, i) => <span className="bc-gc bc-ghead bc-gbn" key={b.id} title={(b.name || '').trim() || 'B' + (i + 1)}>{(b.name || '').trim() || 'B' + (i + 1)}</span>)}
                {props.athletes.slice().sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' })).map((a) => (
                    <React.Fragment key={a.id}>
                        <span className="bc-gc bc-gname" title={a.name}>{shortName(a.name)}</span>
                        {props.boulders.map((b) => {
                            const r = find(a.id, b.id);
                            const txt = cellText(r);
                            const cls = 'bc-gc bc-gcell' + (r && r.top ? ' bc-top' : r && r.zone ? ' bc-zone' : '');
                            return props.onCell ? (
                                <button type="button" className={cls + ' bc-gbtn'} key={b.id} onClick={() => props.onCell!(a, b)} aria-label={a.name + ' on ' + b.name + ': ' + txt}>{txt}</button>
                            ) : (
                                <span className={cls} key={b.id}>{txt}</span>
                            );
                        })}
                    </React.Fragment>
                ))}
            </div>
        </div>
    );
}

function shortName(n: string) {
    const p = n.trim().split(/\s+/);
    return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0];
}

export function BoulderPhotos(props: { boulders: Boulder[]; images: Record<string, string> }) {
    const withImg = props.boulders;
    if (withImg.length === 0) return null;
    return (
        <div className="bc-photos">
            {withImg.map((b, i) => (
                <figure className="bc-photo" key={b.id}>
                    {b.image_path && props.images[b.image_path] ? (
                        <img src={props.images[b.image_path]} alt={b.name} />
                    ) : (
                        <div className="bc-photo-empty" aria-hidden="true">B{i + 1}</div>
                    )}
                    <figcaption>{b.name}</figcaption>
                </figure>
            ))}
        </div>
    );
}

export function TimerCard(props: { left: number; running: boolean; onStart: () => void; onPause: () => void; onReset: (secs?: number) => void }) {
    const danger = props.left <= 60 && props.left > 0;
    return (
        <div className="bc-timer">
            <div className="bc-timer-main">
                <div className={'bc-clock' + (danger ? ' bc-clock-warn' : '') + (props.left === 0 ? ' bc-clock-done' : '')}>{fmtClock(props.left)}</div>
                <div className="bc-timer-btns">
                    {props.running ? (
                        <button type="button" className="bc-btn bc-btn-secondary" onClick={props.onPause}>Pause</button>
                    ) : (
                        <button type="button" className="bc-btn bc-btn-primary" onClick={props.onStart}>{props.left === 0 ? 'Again' : 'Start'}</button>
                    )}
                    <button type="button" className="bc-btn bc-btn-ghost" onClick={() => props.onReset()}>Reset</button>
                </div>
            </div>
        </div>
    );
}

export function MarkControl(props: {
    label: string;
    achieved: boolean;
    attempts: number;
    accent: 'zone' | 'top';
    onSet: (achieved: boolean, attempts: number) => void;
    disabled?: boolean;
}) {
    const { label, achieved, attempts, accent } = props;
    return (
        <div className={'bc-mark bc-mark-' + accent + (achieved ? ' bc-mark-on' : '')}>
            <div className="bc-mark-label">{label}</div>
            {achieved ? (
                <div className="bc-mark-row">
                    <span className="bc-mark-att">attempt</span>
                    <button type="button" className="bc-step" disabled={props.disabled || attempts <= 1} onClick={() => props.onSet(true, attempts - 1)} aria-label="Fewer attempts">−</button>
                    <span className="bc-mark-n">{attempts}</span>
                    <button type="button" className="bc-step" disabled={props.disabled || attempts >= 30} onClick={() => props.onSet(true, attempts + 1)} aria-label="More attempts">+</button>
                    <button type="button" className="bc-clear" disabled={props.disabled} onClick={() => props.onSet(false, 0)}>Clear</button>
                </div>
            ) : (
                <button type="button" className="bc-btn bc-btn-secondary bc-mark-btn" disabled={props.disabled} onClick={() => props.onSet(true, 1)}>
                    Mark {label.toLowerCase()}
                </button>
            )}
        </div>
    );
}
