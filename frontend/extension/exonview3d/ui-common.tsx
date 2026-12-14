import * as React from 'react';
import {
    Evaluation, ExonEvaluation, ExonRecord, GeneMapping, IsoformDetail, IsoformRow, Structures,
} from './types';

const { useState, useRef, useMemo, useEffect } = React;

export const CW = 7;

export function ranges(segments: number[][]): string {
    return segments.map(s => (s[0] === s[1] ? `${s[0]}` : `${s[0]}-${s[1]}`)).join(', ');
}

export const OPACITY = { complete: 1, partial: 0.6, missing: 0.1 } as const;

export function rgba(hex: string, alpha: number): string {
    const n = parseInt(hex.replace('#', ''), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export function pct(v: number | null | undefined): string {
    return v === null || v === undefined ? '-' : `${Math.round(v * 100) / 100}`;
}

export function download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/tab-separated-values' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Kind = 'ok' | 'warn' | 'bad' | 'muted';

export function Chip(props: { kind: Kind, children: React.ReactNode, title?: string }) {
    return <span className={`ev3d-chip ev3d-${props.kind}`} title={props.title}>{props.children}</span>;
}

export function Section(props: { title: string, open?: boolean, right?: React.ReactNode, children: React.ReactNode }) {
    const [open, setOpen] = useState(props.open !== false);
    return <div className='ev3d-section'>
        <div className='ev3d-section-head' onClick={() => setOpen(!open)}>
            <span>{open ? '▾' : '▸'} {props.title}</span>
            <span onClick={e => e.stopPropagation()}>{props.right}</span>
        </div>
        {open && <div className='ev3d-section-body'>{props.children}</div>}
    </div>;
}

function stepChip(row: IsoformRow, step: 1 | 2 | 3) {
    if (step === 1) {
        const s = row.step1;
        const b = s.best;
        const text = s.status === 'pass' ? 'PASS' : s.status === 'fail' ? 'FAIL'
            : s.status === 'no_uniprot' ? 'NO ENTRY' : 'ERROR';
        return <><Chip kind={s.status === 'pass' ? 'ok' : s.status === 'fail' ? 'warn' : 'bad'} title={s.message}>{text}</Chip>
            {b && <span className='ev3d-dim'> {pct(b.identity)}/{pct(b.coverage)}</span>}</>;
    }
    if (step === 2) {
        const s = row.step2;
        const kind: Kind = s.status === 'available' ? 'ok' : s.status === 'none' ? 'warn' : s.status === 'error' ? 'bad' : 'muted';
        return <><Chip kind={kind} title={s.message}>{s.status === 'available' ? `${s.count} chains` : s.status.toUpperCase()}</Chip></>;
    }
    const s = row.step3;
    const kind: Kind = s.status === 'available' ? 'ok' : s.status === 'mismatch' ? 'warn' : s.status === 'error' ? 'bad' : 'muted';
    return <><Chip kind={kind} title={s.message}>{s.status === 'mismatch' ? 'NOT EXACT' : s.status.toUpperCase()}</Chip>
        {s.best && <span className='ev3d-dim'> {pct(s.best.identity)}/{pct(s.best.coverage)}</span>}</>;
}

/* ------------------------------------------------------------------ */
/* Mapping table                                                       */
/* ------------------------------------------------------------------ */

export function MappingTable(props: {
    mapping: GeneMapping, current: string | null, filter: string, onlyStructure: boolean,
    onSelect: (tid: string) => void,
}) {
    const rows = props.mapping.isoforms.filter(r =>
        (!props.filter || r.transcript_id.toLowerCase().includes(props.filter.toLowerCase())) &&
        (!props.onlyStructure || r.structure.source));
    return <div className='ev3d-scroll'>
        <table className='ev3d-table'>
            <thead>
                <tr>
                    <th rowSpan={2}>RefSeq isoform</th><th rowSpan={2}>aa</th><th rowSpan={2}>exons</th>
                    <th colSpan={3}>1 · RefSeq → UniProt (alignment)</th>
                    <th>2 · UniProt → PDBe</th><th>3 · AlphaFold DB</th><th rowSpan={2}>3D</th>
                </tr>
                <tr>
                    <th>UniProt isoform</th><th>declared by UniProt</th><th>status · id/cov %</th>
                    <th>status</th><th>status · id/cov %</th>
                </tr>
            </thead>
            <tbody>
                {rows.map(r => {
                    const best = r.step1.best;
                    return <tr key={r.transcript_id} className={r.transcript_id === props.current ? 'ev3d-current' : ''}
                        onClick={() => props.onSelect(r.transcript_id)}>
                        <td><b>{r.transcript_id}</b></td><td>{r.protein_length}</td><td>{r.number_of_exons}</td>
                        <td>{best ? best.accession : '-'}{r.enact_uniprot_id ? <span className='ev3d-dim' title='UniProt id listed by ENACTdb'> · ENACT: {r.enact_uniprot_id}</span> : null}</td>
                        <td>{r.step1.declared
                            ? <span title={`${r.step1.declared.refseq_id} in entry ${r.step1.declared.entry}`}>{r.step1.declared.uniprot_isoform}{r.step1.declared_matches === false ? ' ≠' : ''}</span>
                            : <span className='ev3d-dim'>none</span>}</td>
                        <td>{stepChip(r, 1)}</td>
                        <td>{stepChip(r, 2)}</td>
                        <td>{stepChip(r, 3)}</td>
                        <td>{r.structure.source ? <Chip kind='ok'>{r.structure.source === 'pdb' ? 'PDB' : 'AFDB'}</Chip> : <Chip kind='muted'>none</Chip>}</td>
                    </tr>;
                })}
            </tbody>
        </table>
    </div>;
}

/* ------------------------------------------------------------------ */
/* Structure candidates                                                */
/* ------------------------------------------------------------------ */

export function StructureTable(props: {
    structures: Structures, evaluation: Evaluation | null, busy: boolean,
    onLoad: (source: 'pdb' | 'alphafold', id: string, chain: string) => void, onEvaluateAll: () => void,
}) {
    const s = props.structures;
    const cur = props.evaluation;
    return <>
        <div className='ev3d-scroll'>
            <table className='ev3d-table'>
                <thead><tr>
                    <th>Source</th><th>Entry : chain</th><th>Method</th><th>Res (Å)</th><th>PDBe cov.</th>
                    <th>Evaluation</th><th>Observed cov. %</th><th>Identity %</th>
                    <th>complete / partial / missing</th><th></th>
                </tr></thead>
                <tbody>
                    {s.pdb.map(c => {
                        const active = cur && cur.source === 'pdb' && cur.id === c.pdb_id && cur.chain === c.chain_id;
                        return <tr key={`${c.pdb_id}:${c.chain_id}`} className={active ? 'ev3d-current' : ''}>
                            <td>PDB</td><td><b>{c.pdb_id}</b> : {c.chain_id}</td><td>{c.method || '-'}</td>
                            <td>{pct(c.resolution)}</td><td>{c.coverage !== undefined && c.coverage !== null ? pct(c.coverage) : '-'}</td>
                            <td>{c.evaluated
                                ? <Chip kind={c.status === 'ok' ? 'ok' : 'warn'} title={c.message}>{c.status}</Chip>
                                : <Chip kind='muted'>not evaluated</Chip>}</td>
                            <td>{pct(c.coverage_percent)}</td><td>{pct(c.identity_percent)}</td>
                            <td>{c.counts ? `${c.counts.complete} / ${c.counts.partial} / ${c.counts.missing}` : '-'}</td>
                            <td><button disabled={props.busy || (c.evaluated && c.status !== 'ok')}
                                onClick={() => props.onLoad('pdb', c.pdb_id, c.chain_id)}>{active ? 'shown' : 'show'}</button></td>
                        </tr>;
                    })}
                    {s.alphafold && <tr className={cur && cur.source === 'alphafold' ? 'ev3d-current' : ''}>
                        <td>AFDB</td><td><b>{s.alphafold.model_id}</b></td><td>prediction</td><td>-</td><td>-</td>
                        <td><Chip kind='ok'>exact match</Chip></td><td>100</td><td>100</td><td>all complete</td>
                        <td><button disabled={props.busy} onClick={() => props.onLoad('alphafold', s.alphafold!.model_id, 'A')}>show</button></td>
                    </tr>}
                </tbody>
            </table>
        </div>
        <div className='ev3d-note'>
            {s.pdb.length ? `${s.evaluated} of ${s.pdb.length} PDB chains evaluated (ranked by PDBe coverage, then resolution). ` : 'No PDB entry mapped by PDBe. '}
            {s.pdb.length > s.evaluated && <button disabled={props.busy} onClick={props.onEvaluateAll}>evaluate all</button>}
        </div>
    </>;
}

/* ------------------------------------------------------------------ */
/* Sequence                                                            */
/* ------------------------------------------------------------------ */

export function SequenceView(props: {
    detail: IsoformDetail, evalByExon: Map<string, ExonEvaluation>, selected: number | null,
    hover: number | null, onSelect: (i: number) => void, onHover: (i: number | null) => void,
}) {
    const { detail } = props;
    const seq = detail.protein.sequence;
    const owner = useMemo(() => {
        const a = new Int32Array(seq.length).fill(-1);
        detail.exons.forEach(e => { for (let p = e.protein_start; p <= e.protein_end; p++) a[p - 1] = e.index; });
        return a;
    }, [detail]);
    const observed = useMemo(() => {
        const set = new Set<number>();
        props.evalByExon.forEach(ev => ev.segments.forEach(s => { for (let p = s.protein_start; p <= s.protein_end; p++) set.add(p); }));
        return set;
    }, [props.evalByExon]);
    const hasEval = props.evalByExon.size > 0;

    const rows: React.ReactNode[] = [];
    for (let start = 0; start < seq.length; start += 50) {
        const blocks: React.ReactNode[] = [];
        for (let b = start; b < Math.min(start + 50, seq.length); b += 10) {
            const cells: React.ReactNode[] = [];
            for (let p = b; p < Math.min(b + 10, seq.length); p++) {
                const idx = owner[p];
                const exon = idx >= 0 ? detail.exons[idx] : null;
                const ev = exon ? props.evalByExon.get(exon.exon_id) : undefined;
                const alpha = hasEval ? (ev ? OPACITY[ev.status] : 0.1) : 1;
                const active = idx >= 0 && (idx === props.selected || idx === props.hover);
                const unobserved = hasEval && !observed.has(p + 1);
                cells.push(<span key={p}
                    className={'ev3d-aa' + (active ? ' ev3d-aa-active' : '') + (unobserved ? ' ev3d-aa-unobs' : '')}
                    style={{ background: exon ? rgba(exon.colour, alpha) : 'transparent' }}
                    title={`${seq[p]}${p + 1}` + (exon ? ` · exon ${exon.exon_id}` : '') + (ev ? ` · ${ev.status}` : '')
                        + (unobserved ? ' · not observed in the structure' : '')}
                    onClick={() => idx >= 0 && props.onSelect(idx)}
                    onMouseEnter={() => idx >= 0 && props.onHover(idx)}
                    onMouseLeave={() => props.onHover(null)}>{seq[p]}</span>);
            }
            blocks.push(<span key={b} className='ev3d-aa-block'>{cells}</span>);
        }
        rows.push(<div key={start} className='ev3d-seq-row'><span className='ev3d-seq-num'>{start + 1}</span>{blocks}</div>);
    }
    return <div className='ev3d-seq'>{rows}</div>;
}

export function ExonDetails(props: { exon: ExonRecord, ev?: ExonEvaluation }) {
    const { exon: e, ev } = props;
    const u = e.euid;
    return <div className='ev3d-exon-details'>
        <table className='ev3d-kv'><tbody>
            <tr><th>EUID</th><td><code>{e.exon_id}</code></td></tr>
            {u.kind === 'exon' && <>
                <tr><th>Block I · global scope</th><td>{u.global_scope} · {u.global_scope_text}</td></tr>
                <tr><th>Block I · local scope</th><td>{u.local_scope} · {u.local_scope_text}</td></tr>
                <tr><th>Block II · prevalence</th><td>{u.prevalence} · {u.prevalence_text}</td></tr>
                <tr><th>Block II · ordinal position</th><td>{u.ordinal}</td></tr>
                <tr><th>Block III · splice-site variant</th><td>{u.splice_type} · {u.splice_text}</td></tr>
                <tr><th>Block III · variant count</th><td>{u.splice_count}</td></tr>
            </>}
            <tr><th>Protein range</th><td>{e.protein_start}–{e.protein_end} ({e.protein_length} aa)</td></tr>
            <tr><th>Genomic / coding coordinates</th><td>{Object.entries(e.genomic).map(([k, v]) => `${k} ${v}`).join(' · ')}</td></tr>
            <tr><th>Region record (start, end, flag…)</th><td>{e.coordinate_fields.join(', ')}</td></tr>
            <tr><th>Weighted inclusion frequency</th><td>{pct(e.weighted_inclusion_frequency)}</td></tr>
            <tr><th>Splice-site type code · parent</th><td>{String(e.splice_site_type_code)} · {String(e.is_parent)}</td></tr>
            <tr><th>Domains</th><td>{e.domains.length ? e.domains.join(', ') : 'none'} ({pct(e.domain_percent)} % of exon)</td></tr>
            <tr><th>Disordered · helix · strand</th><td>{pct(e.disorder_percent)} % · {pct(e.helix_percent)} % · {pct(e.strand_percent)} %</td></tr>
            {ev && <tr><th>Structure</th><td>{ev.status} · observed {ev.observed_residues}/{ev.length} · identical {ev.identical_residues}
                {ev.segments.length ? ' · ' + ev.segments.map(s => `${s.label_asym_id}:${s.start}-${s.end}`).join(', ') : ''}</td></tr>}
        </tbody></table>
        <div className='ev3d-mono'>{e.sequence}</div>
        {e.disorder_sequence && <div className='ev3d-mono ev3d-dim' title='D = disordered (IUPred3)'>{e.disorder_sequence}</div>}
        {e.secondary_structure_sequence && <div className='ev3d-mono ev3d-dim' title='secondary structure (PSIPred)'>{e.secondary_structure_sequence}</div>}
        {e.domain_sequence && <div className='ev3d-mono ev3d-dim' title='domain (Pfam)'>{e.domain_sequence}</div>}
    </div>;
}

export function ExonTable(props: {
    detail: IsoformDetail, evalByExon: Map<string, ExonEvaluation>, selected: number | null, hover: number | null,
    onSelect: (i: number) => void, onHover: (i: number | null) => void,
}) {
    const [open, setOpen] = useState<number | null>(null);
    const refs = useRef(new Map<number, HTMLTableRowElement>());
    useEffect(() => {
        if (props.hover !== null) refs.current.get(props.hover)?.scrollIntoView({ block: 'nearest' });
    }, [props.hover]);
    const hasEval = props.evalByExon.size > 0;
    return <div className='ev3d-scroll ev3d-tall'>
        <table className='ev3d-table'>
            <thead><tr>
                <th></th><th>Exon (EUID)</th><th>Protein</th><th>aa</th>
                {hasEval && <><th>Status</th><th>Cov. %</th><th>Id. %</th></>}
                <th>Prev.</th><th>WIF</th><th>Dis. %</th><th>Domains</th><th></th>
            </tr></thead>
            <tbody>
                {props.detail.exons.map(e => {
                    const ev = props.evalByExon.get(e.exon_id);
                    const alpha = hasEval ? (ev ? OPACITY[ev.status] : 0.1) : 1;
                    const cls = (e.index === props.selected ? 'ev3d-current ' : '') + (e.index === props.hover ? 'ev3d-hover' : '');
                    return <React.Fragment key={e.index}>
                        <tr ref={el => { if (el) refs.current.set(e.index, el); }} className={cls}
                            onClick={() => props.onSelect(e.index)}
                            onMouseEnter={() => props.onHover(e.index)} onMouseLeave={() => props.onHover(null)}>
                            <td><span className='ev3d-swatch' style={{ background: rgba(e.colour, alpha) }} /></td>
                            <td><b>{e.euid.ordinal ?? e.index + 1}</b> <code>{e.exon_id}</code></td>
                            <td>{e.protein_start}–{e.protein_end}</td><td>{e.protein_length}</td>
                            {hasEval && <>
                                <td>{ev ? <Chip kind={ev.status === 'complete' ? 'ok' : ev.status === 'partial' ? 'warn' : 'muted'}>{ev.status}</Chip> : '-'}</td>
                                <td>{ev ? pct(ev.coverage_percent) : '-'}</td><td>{ev ? pct(ev.identity_percent) : '-'}</td>
                            </>}
                            <td title={e.euid.prevalence_text}>{e.euid.prevalence ?? '-'}</td>
                            <td>{pct(e.weighted_inclusion_frequency)}</td><td>{pct(e.disorder_percent)}</td>
                            <td>{e.domains.join(', ') || '-'}</td>
                            <td><button onClick={ev2 => { ev2.stopPropagation(); setOpen(open === e.index ? null : e.index); }}>
                                {open === e.index ? '−' : 'info'}</button></td>
                        </tr>
                        {open === e.index && <tr><td colSpan={hasEval ? 12 : 9}><ExonDetails exon={e} ev={ev} /></td></tr>}
                    </React.Fragment>;
                })}
            </tbody>
        </table>
    </div>;
}

/* ------------------------------------------------------------------ */
/* Isoform information                                                 */
/* ------------------------------------------------------------------ */

export function IsoformInfo(props: { detail: IsoformDetail, row: IsoformRow | undefined }) {
    const t = props.detail.transcript;
    const r = props.row;
    return <table className='ev3d-kv'><tbody>
        <tr><th>RefSeq isoform</th><td>{t.transcript_id} · {t.protein_length} aa · {t.number_of_exons} coding exons (ENACTdb id {t.enact_transcript_id})</td></tr>
        <tr><th>UniProt (this pipeline)</th><td>{r?.step1.best ? `${r.step1.best.accession} · identity ${pct(r.step1.best.identity)} % · coverage ${pct(r.step1.best.coverage)} %` : 'none'}</td></tr>
        <tr><th>UniProt (listed by ENACTdb)</th><td>{t.enact_uniprot_id || 'none'}</td></tr>
        <tr><th>Exon scopes (T/U/D/M/R)</th><td>{Object.entries(t.exon_scopes).map(([k, v]) => `${k}:${v}`).join('  ')}</td></tr>
        <tr><th>Exon prevalence (G/A/F)</th><td>{Object.entries(t.exon_prevalence).map(([k, v]) => `${k}:${v}`).join('  ')}</td></tr>
        <tr><th>Structured: disorder · secondary</th><td>{t.structured_percent_disordered} % · {t.structured_percent_secondary} %</td></tr>
        <tr><th>Pfam domains</th><td>{t.domains.length ? t.domains.map(d => <span key={d.pfam} className='ev3d-domain' style={{ borderColor: d.colour }}>
            {d.name} <span className='ev3d-dim'>{d.pfam} · {d.ranges.map(x => `${x[0]}–${x[1]}`).join(', ')}</span></span>) : 'none'}</td></tr>
        <tr><th>Secondary structure (PSIPred)</th><td>H {t.secondary_structure.H.length} segments · E {t.secondary_structure.E.length} segments</td></tr>
        <tr><th>Disordered regions (IUPred3)</th><td>{t.secondary_structure.D.length ? t.secondary_structure.D.map(x => `${x[0]}–${x[1]}`).join(', ') : 'none'}</td></tr>
    </tbody></table>;
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

