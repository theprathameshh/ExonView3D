import * as React from 'react';
import {
    DomainRelation, DomainResult, ExonEvaluation, IsoformDetail, Run, TrackName,
} from './types';

const { useState, useRef, useEffect, useMemo, useLayoutEffect } = React;

const OPACITY: Record<string, number> = { complete: 1, partial: 0.6, missing: 0.1 };
const TRACKS: TrackName[] = ['ECOD', 'TED', 'Pfam'];
const LABEL = 78;           // width of the row labels (px)
const PAD = 12;
const HELIX = '#e0399a', STRAND = '#f2b705', DISORDER = '#6b6b6b';

export interface Sel { exons: number[], domain: string | null }
export const domainKey = (source: string, id: string) => `${source}:${id}`;

function rgba(hex: string, alpha: number): string {
    const n = parseInt(hex.replace('#', ''), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function niceStep(minPixels: number, scale: number): number {
    for (const base of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]) {
        if (base * scale >= minPixels) return base;
    }
    return 10000;
}

function helixPath(x0: number, x1: number, mid: number, amp: number): string {
    const pts: string[] = [];
    for (let x = x0; x <= x1; x += 1.5) {
        pts.push(`${x.toFixed(1)},${(mid + amp * Math.sin(((x - x0) / 5.2) * Math.PI * 2)).toFixed(1)}`);
    }
    return 'M' + pts.join(' L');
}

export function TrackViewer(props: {
    detail: IsoformDetail, evalByExon: Map<string, ExonEvaluation>, domains: DomainResult | null,
    runs: Run[] | null, structureLabel: string | null, selected: Sel, hover: Sel,
    onSelectExon: (i: number) => void, onSelectDomain: (key: string) => void,
    onHoverExon: (i: number | null) => void, onHoverDomain: (key: string | null) => void,
}) {
    const { detail } = props;
    const L = detail.protein.length;
    const seq = detail.protein.sequence;
    const host = useRef<HTMLDivElement | null>(null);
    const [width, setWidth] = useState(600);
    const [view, setView] = useState({ s: 1, e: L + 1 });
    const drag = useRef<{ x: number, s: number, e: number, moved: boolean } | null>(null);
    const nav = useRef<boolean>(false);

    useEffect(() => setView({ s: 1, e: L + 1 }), [detail]);

    useLayoutEffect(() => {
        const el = host.current;
        if (!el) return;
        setWidth(el.clientWidth || 600);
        if (typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => setWidth(el.clientWidth || 600));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const trackW = Math.max(120, width - LABEL - PAD);
    const span = view.e - view.s;
    const scale = trackW / span;
    const x = (p: number) => LABEL + (p - view.s) * scale;       // left edge of residue p
    const showSeq = scale >= 6;

    const clamp = (s: number, e: number) => {
        const w = Math.min(Math.max(e - s, 8), L);
        let a = s, b = s + w;
        if (a < 1) { a = 1; b = 1 + w; }
        if (b > L + 1) { b = L + 1; a = b - w; }
        return { s: a, e: b };
    };
    const zoomBy = (factor: number, center?: number) => {
        const c = center ?? (view.s + view.e) / 2;
        const w = span * factor;
        setView(clamp(c - (c - view.s) * factor, c - (c - view.s) * factor + w));
    };
    const centreOn = (a: number, b: number, minSpan: number) => {
        const w = Math.max((b - a + 1) * 1.4, minSpan);
        const c = (a + b + 1) / 2;
        setView(clamp(c - w / 2, c + w / 2));
    };

    // hovering shows one exon; otherwise every selected exon is active (multiple selection)
    const activeExons = props.hover.exons.length ? props.hover.exons : props.selected.exons;
    const activeSet = new Set(activeExons);
    const activeDomainKey = props.hover.domain ?? props.selected.domain;
    const activeRecs = activeExons.map(i => detail.exons[i]).filter(Boolean);
    const activeExonRec = activeRecs.length ? activeRecs[0] : null;
    const relations = props.domains ? props.domains.domains : [];
    const activeDomain: DomainRelation | undefined = activeDomainKey
        ? relations.find(d => domainKey(d.source, d.id) === activeDomainKey) : undefined;

    const exonsOfActiveDomain = useMemo(() => {
        const s = new Set<string>();
        if (activeDomain) activeDomain.exons.forEach(p => s.add(p.exon_id));
        return s;
    }, [activeDomain]);
    const domainsOfActiveExon = useMemo(() => {
        const s = new Set<string>();
        if (props.domains) activeRecs.forEach(r => (props.domains!.per_exon[r.exon_id] || []).forEach(d => s.add(domainKey(d.source, d.id))));
        return s;
    }, [activeExons.join(','), props.domains]);

    // ---- rows -------------------------------------------------------------------------
    const rows: { key: string, label: string, h: number }[] = [
        { key: 'exons', label: 'Exons', h: 24 },
        ...(showSeq ? [{ key: 'seq', label: 'Sequence', h: 17 }] : []),
        ...TRACKS.map(t => ({ key: t, label: t, h: 17 })),
        { key: 'ss', label: 'Sec. struct.', h: 18 },
        { key: 'dis', label: 'Disorder', h: 12 },
        ...(props.runs ? [{ key: 'pdb', label: props.structureLabel || 'Structure', h: 12 }] : []),
    ];
    const NAV_H = 16, RULER_H = 22;
    let y = NAV_H + RULER_H + 4;
    const ypos: Record<string, number> = {};
    rows.forEach(r => { ypos[r.key] = y; y += r.h + 4; });
    const H = y + 2;
    const top = NAV_H + RULER_H + 2;

    // ---- interaction ----------------------------------------------------------------
    const onDown = (e: React.MouseEvent) => { drag.current = { x: e.clientX, s: view.s, e: view.e, moved: false }; };
    const onMove = (e: React.MouseEvent) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (Math.abs(dx) > 3) d.moved = true;
        if (d.moved) { const shift = -dx / scale; setView(clamp(d.s + shift, d.e + shift)); }
    };
    const onUp = () => { setTimeout(() => { drag.current = null; }, 0); };
    const guard = (fn: () => void) => () => { if (!drag.current || !drag.current.moved) fn(); };

    useEffect(() => {
        const el = host.current;
        if (!el) return;
        const handler = (ev: WheelEvent) => {
            if (!ev.ctrlKey && !ev.metaKey) return;
            ev.preventDefault();
            const rect = el.getBoundingClientRect();
            const p = view.s + (ev.clientX - rect.left - LABEL) / scale;
            const f = ev.deltaY < 0 ? 0.8 : 1.25;
            const s = p - (p - view.s) * f, e = p + (view.e - p) * f;
            setView(clamp(s, e));
        };
        el.addEventListener('wheel', handler, { passive: false });
        return () => el.removeEventListener('wheel', handler);
    });

    const navX = (p: number) => LABEL + ((p - 1) / L) * trackW;
    const navSet = (clientX: number) => {
        const el = host.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const p = 1 + ((clientX - rect.left - LABEL) / trackW) * L;
        setView(clamp(p - span / 2, p + span / 2));
    };

    // ---- ruler ----------------------------------------------------------------------
    const step = niceStep(46, scale);
    const ticks: number[] = [];
    for (let p = Math.ceil(view.s / step) * step; p < view.e; p += step) if (p >= 1) ticks.push(p);

    const first = Math.max(1, Math.floor(view.s)), last = Math.min(L, Math.ceil(view.e));
    const visible = (a: number, b: number) => b >= view.s && a <= view.e;
    const clipX = (a: number, b: number): [number, number] => [Math.max(LABEL, x(a)), Math.min(LABEL + trackW, x(b + 1))];

    const exonAlpha = (idx: number) => {
        if (!props.evalByExon.size) return 1;
        const ev = props.evalByExon.get(detail.exons[idx].exon_id);
        return ev ? OPACITY[ev.status] : 0.1;
    };

    // ---- info line ----------------------------------------------------------------------
    const info = (() => {
        if (activeDomain) {
            const parts = activeDomain.exons.map(p => {
                const ex = detail.exons.find(e => e.exon_id === p.exon_id);
                return `${ex ? ex.euid.ordinal : '?'}${p.whole_exon ? '' : '*'} (${p.overlap} aa)`;
            }).join(', ');
            return `${activeDomain.source} ${activeDomain.label}: residues ${activeDomain.segments.map(s => s.join('-')).join(', ')} (${activeDomain.length} aa), ${activeDomain.relation}. Exons: ${parts || 'none'}.`
                + (activeDomain.observed_percent !== null && activeDomain.observed_percent !== undefined ? ` ${activeDomain.observed_percent} % observed in the structure.` : '');
        }
        if (activeRecs.length > 1) {
            return `${activeRecs.length} exons selected: ` + activeRecs.map(r => `${r.euid.ordinal} (${r.protein_start}-${r.protein_end})`).join(', ')
                + '. Click an exon to add or remove it; Shift+click selects a range.';
        }
        if (activeExonRec) {
            const list = (props.domains && props.domains.per_exon[activeExonRec.exon_id]) || [];
            return `Exon ${activeExonRec.euid.ordinal} (${activeExonRec.exon_id}), residues ${activeExonRec.protein_start}-${activeExonRec.protein_end}: `
                + (list.length ? list.map(d => `${d.source} ${d.label} (${d.overlap} aa)`).join(', ') : 'in no domain') + '.';
        }
        return 'Hover or click an exon or a domain: guides and bands show how they overlap. Drag to pan, Ctrl+wheel to zoom.';
    })();

    const band = (a: number, b: number, fill: string, k: string) => {
        if (!visible(a, b + 1)) return null;
        const [x0, x1] = clipX(a, b);
        return <rect key={k} x={x0} y={top} width={Math.max(1, x1 - x0)} height={H - top - 2} fill={fill} pointerEvents='none' />;
    };

    return <div className='ev3d-tv' ref={host}>
        <div className='ev3d-tv-bar'>
            <button onClick={() => setView({ s: 1, e: L + 1 })}>Zoom out</button>
            <button onClick={() => zoomBy(2)}>-</button>
            <button onClick={() => zoomBy(0.5)}>+</button>
            <button onClick={() => { const c = (view.s + view.e) / 2; const w = trackW / 9; setView(clamp(c - w / 2, c + w / 2)); }}>Zoom to sequence</button>
            <button disabled={activeExonRec === null && !activeDomain}
                onClick={() => {
                    if (activeDomain) centreOn(activeDomain.segments[0][0], activeDomain.segments[activeDomain.segments.length - 1][1], 30);
                    else if (activeRecs.length) centreOn(Math.min(...activeRecs.map(r => r.protein_start)), Math.max(...activeRecs.map(r => r.protein_end)), 30);
                }}>Zoom to selection</button>
            <span className='ev3d-dim'>{Math.round(view.s)}-{Math.min(L, Math.round(view.e - 1))} of {L}</span>
        </div>
        <svg width={width} height={H} className='ev3d-tv-svg'
            onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}>

            {/* navigator: whole protein with the visible window */}
            <g onMouseDown={e => { nav.current = true; navSet(e.clientX); e.stopPropagation(); }}
                onMouseMove={e => { if (nav.current) navSet(e.clientX); }} onMouseUp={() => { nav.current = false; }}
                onMouseLeave={() => { nav.current = false; }} style={{ cursor: 'pointer' }}>
                <text x={LABEL - 6} y={11} textAnchor='end' className='ev3d-tv-label'>overview</text>
                <rect x={LABEL} y={2} width={trackW} height={NAV_H - 4} fill='#eceef3' />
                {detail.exons.map(e => <rect key={e.index} x={navX(e.protein_start)} y={3} width={Math.max(1, navX(e.protein_end + 1) - navX(e.protein_start))}
                    height={NAV_H - 6} fill={rgba(e.colour, 0.75)} />)}
                <rect x={navX(view.s)} y={1} width={Math.max(4, navX(view.e) - navX(view.s))} height={NAV_H - 2}
                    fill='rgba(30,60,160,.12)' stroke='#1e3ca0' strokeWidth={1.2} />
            </g>

            {/* ruler */}
            <line x1={LABEL} x2={LABEL + trackW} y1={NAV_H + RULER_H - 2} y2={NAV_H + RULER_H - 2} stroke='#999' />
            {ticks.map(p => <g key={p}>
                <line x1={x(p) + (showSeq ? scale / 2 : 0)} x2={x(p) + (showSeq ? scale / 2 : 0)} y1={NAV_H + RULER_H - 7} y2={NAV_H + RULER_H - 2} stroke='#777' />
                <text x={x(p) + (showSeq ? scale / 2 : 0)} y={NAV_H + 10} textAnchor='middle' className='ev3d-tv-tick'>{p}</text>
            </g>)}

            {/* row labels and stripes */}
            {rows.map(r => <g key={r.key}>
                <rect x={LABEL} y={ypos[r.key] - 1} width={trackW} height={r.h + 2} fill='#fafafc' />
                <text x={LABEL - 6} y={ypos[r.key] + r.h / 2 + 4} textAnchor='end' className='ev3d-tv-label'>{r.label}</text>
            </g>)}

            {/* exon boundary guides through every track */}
            {detail.exons.map(e => visible(e.protein_start, e.protein_start) && e.protein_start > 1 ?
                <line key={'g' + e.index} x1={x(e.protein_start)} x2={x(e.protein_start)} y1={top} y2={H - 2}
                    stroke='rgba(0,0,0,.28)' strokeDasharray='2 3' pointerEvents='none' /> : null)}

            {/* highlight bands */}
            {activeRecs.map(r => band(r.protein_start, r.protein_end, 'rgba(255,196,0,.22)', 'bx' + r.index))}
            {activeDomain && activeDomain.segments.map((s, i) => band(s[0], s[1], 'rgba(40,110,255,.17)', 'bd' + i))}

            {/* exons */}
            {detail.exons.map(e => {
                if (!visible(e.protein_start, e.protein_end + 1)) return null;
                const [x0, x1] = clipX(e.protein_start, e.protein_end);
                const w = x1 - x0;
                const act = activeSet.has(e.index), rel = exonsOfActiveDomain.has(e.exon_id);
                return <g key={e.index} style={{ cursor: 'pointer' }} onClick={guard(() => props.onSelectExon(e.index))}
                    onMouseEnter={() => props.onHoverExon(e.index)} onMouseLeave={() => props.onHoverExon(null)}>
                    <title>{`Exon ${e.euid.ordinal}, ${e.exon_id}, ${e.protein_start}-${e.protein_end} (${e.protein_length} aa)`}</title>
                    <rect x={x0} y={ypos.exons} width={Math.max(1, w - 1)} height={24} rx={2}
                        fill={rgba(e.colour, exonAlpha(e.index))} stroke={act || rel ? '#000' : 'rgba(0,0,0,.35)'} strokeWidth={act || rel ? 2 : 0.6} />
                    {w >= 16 && <text x={(x0 + x1) / 2} y={ypos.exons + 16} textAnchor='middle' className='ev3d-tv-exon'>
                        {w >= 80 ? `${e.euid.ordinal}, ${e.exon_id}` : String(e.euid.ordinal)}</text>}
                </g>;
            })}

            {/* residues */}
            {showSeq && Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i).map(p => {
                const ex = detail.exons.find(e => p >= e.protein_start && p <= e.protein_end);
                const observed = props.runs ? props.runs.some(r => p >= r.protein_start && p <= r.protein_end) : true;
                return <g key={p}>
                    {ex && <rect x={x(p)} y={ypos.seq} width={scale} height={17} fill={rgba(ex.colour, exonAlpha(ex.index) * 0.8)} />}
                    <text x={x(p) + scale / 2} y={ypos.seq + 13} textAnchor='middle' className='ev3d-tv-aa'
                        fill={observed ? '#111' : '#999'}>{seq[p - 1]}</text>
                    {!observed && <line x1={x(p) + 1} x2={x(p) + scale - 1} y1={ypos.seq + 16} y2={ypos.seq + 16} stroke='#555' strokeDasharray='1 1' />}
                </g>;
            })}

            {/* domain tracks */}
            {TRACKS.map(t => {
                const track = props.domains ? props.domains.tracks[t] : null;
                const yy = ypos[t];
                if (!track || !track.domains.length) {
                    const text = !props.domains ? '...' : track && track.status === 'error' ? `error: ${track.message}`
                        : track && track.status === 'not_applicable' ? track.message : 'no domains';
                    return <text key={t} x={LABEL + 6} y={yy + 12} className='ev3d-tv-none'><title>{track?.message || ''}</title>{text.slice(0, 90)}</text>;
                }
                return <g key={t}>
                    <title>{track.origin}</title>
                    {track.domains.map(d => {
                        const key = domainKey(t, d.id);
                        const act = key === activeDomainKey, rel = domainsOfActiveExon.has(key);
                        const rel2 = relations.find(r => domainKey(r.source, r.id) === key);
                        const tip = `${t} ${d.label}, ${d.segments.map(s => s.join('-')).join(', ')} (${d.length} aa)` +
                            (rel2 ? `, ${rel2.relation}: exons ${rel2.exons.map(p => {
                                const ex = detail.exons.find(e => e.exon_id === p.exon_id); return `${ex ? ex.euid.ordinal : '?'}${p.whole_exon ? '' : '*'}`;
                            }).join(' ')}` : '');
                        const segs = d.segments;
                        return <g key={d.id} style={{ cursor: 'pointer' }} onClick={guard(() => props.onSelectDomain(key))}
                            onMouseEnter={() => props.onHoverDomain(key)} onMouseLeave={() => props.onHoverDomain(null)}>
                            <title>{tip}</title>
                            {segs.length > 1 && visible(segs[0][0], segs[segs.length - 1][1]) &&
                                <line x1={clipX(segs[0][1], segs[0][1])[1]} x2={clipX(segs[segs.length - 1][0], segs[segs.length - 1][0])[0]}
                                    y1={yy + 8.5} y2={yy + 8.5} stroke={d.colour} strokeWidth={1.5} />}
                            {segs.map((s, i) => {
                                if (!visible(s[0], s[1] + 1)) return null;
                                const [x0, x1] = clipX(s[0], s[1]);
                                const w = Math.max(2, x1 - x0);
                                return <g key={i}>
                                    <rect x={x0} y={yy + 1} width={w} height={15} rx={5} fill={d.colour}
                                        stroke={act || rel ? '#000' : 'rgba(0,0,0,.25)'} strokeWidth={act || rel ? 2 : 0.6} />
                                    {w > 34 && i === 0 && <text x={x0 + 5} y={yy + 12} className='ev3d-tv-dom'>{d.label.slice(0, Math.floor((w - 8) / 5.2))}</text>}
                                </g>;
                            })}
                        </g>;
                    })}
                </g>;
            })}

            {/* secondary structure */}
            <g pointerEvents='none'>
                {detail.transcript.secondary_structure.H.map((s, i) => visible(s[0], s[1] + 1) ? (() => {
                    const [x0, x1] = clipX(s[0], s[1]);
                    return x1 - x0 < 5 ? <rect key={'h' + i} x={x0} y={ypos.ss + 3} width={Math.max(1, x1 - x0)} height={12} fill={HELIX} />
                        : <path key={'h' + i} d={helixPath(x0, x1, ypos.ss + 9, 5)} fill='none' stroke={HELIX} strokeWidth={1.6} />;
                })() : null)}
                {detail.transcript.secondary_structure.E.map((s, i) => visible(s[0], s[1] + 1) ? (() => {
                    const [x0, x1] = clipX(s[0], s[1]);
                    const w = Math.max(2, x1 - x0), head = Math.min(7, w);
                    return <polygon key={'e' + i} fill={STRAND}
                        points={`${x0},${ypos.ss + 6} ${x0 + w - head},${ypos.ss + 6} ${x0 + w - head},${ypos.ss + 2} ${x0 + w},${ypos.ss + 9} ${x0 + w - head},${ypos.ss + 16} ${x0 + w - head},${ypos.ss + 12} ${x0},${ypos.ss + 12}`} />;
                })() : null)}
            </g>

            {/* disorder */}
            <g pointerEvents='none'>
                {detail.transcript.secondary_structure.D.map((s, i) => {
                    if (!visible(s[0], s[1] + 1)) return null;
                    const [x0, x1] = clipX(s[0], s[1]);
                    return <rect key={i} x={x0} y={ypos.dis + 1} width={Math.max(1, x1 - x0)} height={10} fill={DISORDER} />;
                })}
            </g>

            {/* residues present in the shown structure */}
            {props.runs && <g pointerEvents='none'>
                {props.runs.map((r, i) => {
                    if (!visible(r.protein_start, r.protein_end + 1)) return null;
                    const [x0, x1] = clipX(r.protein_start, r.protein_end);
                    return <rect key={i} x={x0} y={ypos.pdb + 1} width={Math.max(1, x1 - x0)} height={10} fill='#2a8f4c' />;
                })}
            </g>}
        </svg>
        <div className='ev3d-tv-info'>{info}</div>
        <div className='ev3d-tv-legend'>
            <span><i style={{ background: HELIX }} /> helix</span><span><i style={{ background: STRAND }} /> strand</span>
            <span><i style={{ background: DISORDER }} /> disorder (IUPred3)</span>
            {props.runs && <span><i style={{ background: '#2a8f4c' }} /> observed in structure</span>}
            <span className='ev3d-dim'>dashed lines: exon boundaries, * = exon only partly in the domain</span>
        </div>
    </div>;
}
