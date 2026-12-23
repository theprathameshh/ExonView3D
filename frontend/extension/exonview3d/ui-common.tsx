import * as React from 'react';
import {
    ExonEvaluation, ExonRecord, GeneMapping, IsoformDetail, IsoformRow, Structures,
} from './types';

const { useState, useRef, useMemo, useEffect } = React;

export const CW = 7;

export function ranges(segments: number[][]): string {
    return segments.map(s => (s[0] === s[1] ? `${s[0]}` : `${s[0]}-${s[1]}`)).join(', ');
}

export const OPACITY = { complete: 1, partial: 0.85, missing: 0.1 } as const;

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
    const [open, setOpen] = useState(props.open === true);      // every section starts closed
    return <div className='ev3d-section'>
        <div className='ev3d-section-head' onClick={() => setOpen(!open)}>
            <span><i className={'ev3d-chev' + (open ? ' ev3d-chev-open' : '')} />{props.title}</span>
            <span onClick={e => e.stopPropagation()}>{props.right}</span>
        </div>
        {open && <div className='ev3d-section-body'>{props.children}</div>}
    </div>;
}

const methodShort = (m?: string | null) => m === 'X-ray diffraction' ? 'X-ray' : m === 'Electron microscopy' ? 'EM' : m === 'NMR' ? 'NMR' : (m || '');

/** Best UniProt match of an isoform: 100 / 100 when there is one, otherwise the closest and the next closest. */
function uniprotText(row: IsoformRow): { text: string, kind: Kind, title: string } {
    const s = row.step1, b = s.best;
    if (!b) return { text: 'no UniProt entry', kind: 'bad', title: s.message };
    const own = `${b.accession} (${pct(b.identity)} / ${pct(b.coverage)} %)`;
    if (s.status === 'pass') return { text: own, kind: 'ok', title: 'Identical to this UniProt isoform' };
    const n = s.next;
    return { text: own, kind: 'warn', title: s.message + (n ? ` Next: ${n.accession} (${pct(n.identity)} / ${pct(n.coverage)} %).` : '') };
}

function structureText(row: IsoformRow): { text: string, kind: Kind, title: string } {
    const s2 = row.step2, s3 = row.step3;
    if (s2.status === 'available' && s2.best) {
        return { text: `${s2.best.pdb_id}:${s2.best.chain_id} ${methodShort(s2.best.method)}`, kind: 'ok', title: s2.message };
    }
    if (s3.status === 'available' && s3.best) return { text: `AlphaFold ${s3.best.model_id}`, kind: 'ok', title: s3.message };
    if (s3.status === 'approximate' && s3.best) return { text: `AlphaFold ${s3.best.model_id} (approx.)`, kind: 'warn', title: s3.message };
    return { text: 'none', kind: 'muted', title: row.structure.message };
}

/* ------------------------------------------------------------------ */
/* Isoform picker: one chip per RefSeq isoform                          */
/* ------------------------------------------------------------------ */

export function IsoformPicker(props: {
    mapping: GeneMapping, loaded: string[], current: string | null, busy: boolean, onPick: (tid: string) => void,
}) {
    return <div className='ev3d-picker'>
        {props.mapping.isoforms.map(r => {
            const st = structureText(r), up = uniprotText(r);
            const loaded = props.loaded.includes(r.transcript_id);
            const cls = 'ev3d-pick' + (r.transcript_id === props.current ? ' ev3d-pick-on' : '') + (loaded ? ' ev3d-pick-loaded' : '')
                + (!r.structure.source ? ' ev3d-pick-none' : '');
            return <button key={r.transcript_id} className={cls} disabled={props.busy}
                title={`${r.transcript_id}, ${r.protein_length} aa, ${r.number_of_exons} exons. UniProt: ${up.text}. Structure: ${st.text}.`}
                onClick={() => props.onPick(r.transcript_id)}>
                <span className='ev3d-pick-id'>{r.transcript_id}</span>
                <span className='ev3d-pick-meta'>{r.protein_length} aa{r.structure.source ? ', ' + (r.structure.source === 'pdb' ? 'PDB' : 'AFDB') : ', no structure'}</span>
            </button>;
        })}
    </div>;
}

/* ------------------------------------------------------------------ */
/* Mapping table: one line per isoform, best mapping only               */
/* ------------------------------------------------------------------ */

export function MappingTable(props: {
    mapping: GeneMapping, current: string | null, onSelect: (tid: string) => void,
    structures: Record<string, Structures>, onOpen: (tid: string) => void,
    onLoad: (tid: string, source: 'pdb' | 'alphafold', id: string, chain: string | null) => void,
}) {
    const [open, setOpen] = React.useState<string | null>(null);
    const choices = (tid: string) => {
        const s = props.structures[tid];
        if (!s) return <span className='ev3d-dim'>Reading structures...</span>;
        const best = s.selected;
        const items = [
            ...s.pdb.map(p => ({ source: 'pdb' as const, id: p.pdb_id, chain: p.chain_id as string | null,
                text: `PDB ${p.pdb_id}:${p.chain_id}${p.method ? ', ' + p.method : ''}${p.resolution ? ', ' + p.resolution + ' A' : ''}` })),
            ...(s.alphafold_models.length ? s.alphafold_models : s.alphafold ? [s.alphafold] : []).map(m => ({
                source: 'alphafold' as const, id: m.model_id, chain: null as string | null, text: `AlphaFold ${m.model_id}${m.exact ? '' : ' (approximate)'}` })),
        ];
        if (!items.length) return <span className='ev3d-dim'>No structure is available.</span>;
        const isBest = (x: typeof items[number]) => !!best && x.source === best.source && x.id === best.id && (x.source !== 'pdb' || x.chain === best.chain);
        items.sort((x, y) => Number(isBest(y)) - Number(isBest(x)));
        return <select value='' onChange={e => { const x = items[Number(e.target.value)]; if (x) props.onLoad(tid, x.source, x.id, x.chain); }}>
            <option value=''>Load another structure ({items.length})</option>
            {items.map((x, i) => <option key={i} value={i}>{x.text}{isBest(x) ? ' (best, default)' : ''}</option>)}
        </select>;
    };
    return <div className='ev3d-scroll'>
        <table className='ev3d-table'>
            <thead><tr><th>Isoform</th><th>aa</th><th>Exons</th><th>Best UniProt match (identity / coverage)</th><th>Best structure</th></tr></thead>
            <tbody>
                {props.mapping.isoforms.map(r => {
                    const up = uniprotText(r), st = structureText(r);
                    return <React.Fragment key={r.transcript_id}><tr className={'ev3d-clickrow' + (r.transcript_id === props.current ? ' ev3d-current' : '')}
                        onClick={() => props.onSelect(r.transcript_id)}>
                        <td><b>{r.transcript_id}</b></td><td>{r.protein_length}</td><td>{r.number_of_exons}</td>
                        <td title={up.title}><Chip kind={up.kind}>{up.text}</Chip></td>
                        <td title={st.title}><Chip kind={st.kind}>{st.text}</Chip>{' '}
                            {r.structure.source && <button title='Other PDB and AlphaFold structures' aria-expanded={open === r.transcript_id}
                                onClick={e => { e.stopPropagation(); setOpen(open === r.transcript_id ? null : r.transcript_id); props.onOpen(r.transcript_id); }}>
                                {open === r.transcript_id ? '\u25B4' : '\u25BE'}</button>}</td>
                    </tr>
                    {open === r.transcript_id && <tr><td colSpan={5}>{choices(r.transcript_id)}</td></tr>}
                    </React.Fragment>;
                })}
            </tbody>
        </table>
    </div>;
}

/* ------------------------------------------------------------------ */
/* Best structures of the isoform                                       */
/* ------------------------------------------------------------------ */

export function StructureTable(props: {
    structures: Structures, busy: boolean, shown: string[],
    onLoad: (source: 'pdb' | 'alphafold', id: string, chain: string) => void,
}) {
    const s = props.structures;
    const counts = s.pdb_counts;
    const button = (source: 'pdb' | 'alphafold', id: string, chain: string, key: string) => props.shown.includes(key)
        ? <span className='ev3d-dim'>in scene</span>
        : <button disabled={props.busy} onClick={() => props.onLoad(source, id, chain)}>Add to scene</button>;
    const models = s.alphafold_models || [];
    return <>
        {counts && counts.chains > 0 && <div className='ev3d-note ev3d-dim'>
            PDBe lists {counts.chains} chains in {counts.entries} entries for this isoform; the best usable one is shown
            (X-ray first, then electron microscopy, then NMR).
        </div>}
        <div className='ev3d-scroll'>
            <table className='ev3d-table'>
                <thead><tr><th>Source</th><th>Structure</th><th>Method</th><th>Resolution</th><th>Obs. coverage %</th><th>Identity %</th><th>Exons C / P / M</th><th></th></tr></thead>
                <tbody>
                    {s.pdb.map(c => <tr key={c.pdb_id + c.chain_id}>
                        <td>PDB</td><td><b>{c.pdb_id}</b>, chain {c.chain_id}</td><td>{methodShort(c.method)}</td>
                        <td>{c.resolution ? pct(c.resolution) + ' A' : '-'}</td><td>{pct(c.coverage_percent)}</td><td>{pct(c.identity_percent)}</td>
                        <td>{c.counts ? `${c.counts.complete} / ${c.counts.partial} / ${c.counts.missing}` : '-'}</td>
                        <td>{button('pdb', c.pdb_id, c.chain_id, `pdb:${c.pdb_id}:${c.chain_id}`)}</td>
                    </tr>)}
                    {models.map(m => <tr key={m.model_id}>
                        <td>AlphaFold DB</td><td><b>{m.model_id}</b></td><td>{m.exact ? 'prediction' : 'prediction, differs from isoform'}</td>
                        <td>-</td><td>{pct(m.coverage)}</td><td>{pct(m.identity)}</td><td>{m.exact ? 'all complete' : 'by alignment'}</td>
                        <td>{button('alphafold', m.model_id, 'A', `alphafold:${m.model_id}:A`)}</td>
                    </tr>)}
                    {!s.pdb.length && !models.length && <tr><td colSpan={8} className='ev3d-dim'>No structure is available for this isoform.</td></tr>}
                </tbody>
            </table>
        </div>
    </>;
}

/* ------------------------------------------------------------------ */
/* Sequence                                                            */
/* ------------------------------------------------------------------ */

export function SequenceView(props: {
    detail: IsoformDetail, evalByExon: Map<string, ExonEvaluation>, selected: number[],
    hover: number | null, onSelect: (i: number) => void, onHover: (i: number | null) => void,
}) {
    const { detail } = props;
    const chosen = new Set(props.selected);
    const dimmed = chosen.size > 0;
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
                const base = hasEval ? (ev ? OPACITY[ev.status] : 0.1) : 1;
                const active = idx >= 0 && (chosen.has(idx) || idx === props.hover);
                const alpha = dimmed && !chosen.has(idx) ? base * 0.15 : base;
                const unobserved = hasEval && !observed.has(p + 1);
                cells.push(<span key={p}
                    className={'ev3d-aa' + (active ? ' ev3d-aa-active' : '') + (unobserved ? ' ev3d-aa-unobs' : '')}
                    style={{ background: exon ? rgba(exon.colour, alpha) : 'transparent' }}
                    title={`${seq[p]}${p + 1}` + (exon ? `, exon ${exon.exon_id}` : '') + (ev ? `, ${ev.status}` : '')
                        + (unobserved ? ', not observed in the structure' : '')}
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
                <tr><th>Block I, global scope</th><td>{u.global_scope}, {u.global_scope_text}</td></tr>
                <tr><th>Block I, local scope</th><td>{u.local_scope}, {u.local_scope_text}</td></tr>
                <tr><th>Block II, prevalence</th><td>{u.prevalence}, {u.prevalence_text}</td></tr>
                <tr><th>Block II, ordinal position</th><td>{u.ordinal}</td></tr>
                <tr><th>Block III, splice-site variant</th><td>{u.splice_type}, {u.splice_text}</td></tr>
                <tr><th>Block III, variant count</th><td>{u.splice_count}</td></tr>
            </>}
            <tr><th>Protein range</th><td>{e.protein_start}-{e.protein_end} ({e.protein_length} aa)</td></tr>
            <tr><th>Genomic / coding coordinates</th><td>{Object.entries(e.genomic).map(([k, v]) => `${k} ${v}`).join(', ')}</td></tr>
            <tr><th>Region record (start, end, flag...)</th><td>{e.coordinate_fields.join(', ')}</td></tr>
            <tr><th>Weighted inclusion frequency</th><td>{pct(e.weighted_inclusion_frequency)}</td></tr>
            <tr><th>Splice-site type code, parent</th><td>{String(e.splice_site_type_code)}, {String(e.is_parent)}</td></tr>
            <tr><th>Domains</th><td>{e.domains.length ? e.domains.join(', ') : 'none'} ({pct(e.domain_percent)} % of exon)</td></tr>
            <tr><th>Disordered, helix, strand</th><td>{pct(e.disorder_percent)} %, {pct(e.helix_percent)} %, {pct(e.strand_percent)} %</td></tr>
            {ev && <tr><th>Structure</th><td>{ev.status}, observed {ev.observed_residues}/{ev.length}, identical {ev.identical_residues}
                {ev.segments.length ? ', ' + ev.segments.map(s => `${s.label_asym_id}:${s.start}-${s.end}`).join(', ') : ''}</td></tr>}
        </tbody></table>
        <div className='ev3d-mono'>{e.sequence}</div>
        {e.disorder_sequence && <div className='ev3d-mono ev3d-dim' title='D = disordered (IUPred3)'>{e.disorder_sequence}</div>}
        {e.secondary_structure_sequence && <div className='ev3d-mono ev3d-dim' title='secondary structure (PSIPred)'>{e.secondary_structure_sequence}</div>}
        {e.domain_sequence && <div className='ev3d-mono ev3d-dim' title='domain (Pfam)'>{e.domain_sequence}</div>}
    </div>;
}

export function ExonTable(props: {
    detail: IsoformDetail, evalByExon: Map<string, ExonEvaluation>, selected: number[], hover: number | null,
    onSelect: (i: number) => void, onHover: (i: number | null) => void,
}) {
    const chosen = new Set(props.selected);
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
                    const cls = (chosen.has(e.index) ? 'ev3d-current ' : '') + (e.index === props.hover ? 'ev3d-hover' : '');
                    return <React.Fragment key={e.index}>
                        <tr ref={el => { if (el) refs.current.set(e.index, el); }} className={cls}
                            onClick={() => props.onSelect(e.index)}
                            onMouseEnter={() => props.onHover(e.index)} onMouseLeave={() => props.onHover(null)}>
                            <td><span className='ev3d-swatch' style={{ background: rgba(e.colour, alpha) }} /></td>
                            <td><b>{e.euid.ordinal ?? e.index + 1}</b> <code>{e.exon_id}</code></td>
                            <td>{e.protein_start}-{e.protein_end}</td><td>{e.protein_length}</td>
                            {hasEval && <>
                                <td>{ev ? <Chip kind={ev.status === 'complete' ? 'ok' : ev.status === 'partial' ? 'warn' : 'muted'}>{ev.status}</Chip> : '-'}</td>
                                <td>{ev ? pct(ev.coverage_percent) : '-'}</td><td>{ev ? pct(ev.identity_percent) : '-'}</td>
                            </>}
                            <td title={e.euid.prevalence_text}>{e.euid.prevalence ?? '-'}</td>
                            <td>{pct(e.weighted_inclusion_frequency)}</td><td>{pct(e.disorder_percent)}</td>
                            <td>{e.domains.join(', ') || '-'}</td>
                            <td><button onClick={ev2 => { ev2.stopPropagation(); setOpen(open === e.index ? null : e.index); }}>
                                {open === e.index ? '-' : 'info'}</button></td>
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
        <tr><th>RefSeq isoform</th><td>{t.transcript_id}, {t.protein_length} aa, {t.number_of_exons} coding exons (ENACTdb id {t.enact_transcript_id})</td></tr>
        <tr><th>UniProt (this pipeline)</th><td>{r?.step1.best ? `${r.step1.best.accession}, identity ${pct(r.step1.best.identity)} %, coverage ${pct(r.step1.best.coverage)} %` : 'none'}</td></tr>
        <tr><th>UniProt (listed by ENACTdb)</th><td>{t.enact_uniprot_id || 'none'}</td></tr>
        <tr><th>Exon scopes (T/U/D/M/R)</th><td>{Object.entries(t.exon_scopes).map(([k, v]) => `${k}:${v}`).join('  ')}</td></tr>
        <tr><th>Exon prevalence (G/A/F)</th><td>{Object.entries(t.exon_prevalence).map(([k, v]) => `${k}:${v}`).join('  ')}</td></tr>
        <tr><th>Structured: disorder, secondary</th><td>{t.structured_percent_disordered} %, {t.structured_percent_secondary} %</td></tr>
        <tr><th>Pfam domains</th><td>{t.domains.length ? t.domains.map(d => <span key={d.pfam} className='ev3d-domain' style={{ borderColor: d.colour }}>
            {d.name} <span className='ev3d-dim'>{d.pfam}, {d.ranges.map(x => `${x[0]}-${x[1]}`).join(', ')}</span></span>) : 'none'}</td></tr>
        <tr><th>Secondary structure (PSIPred)</th><td>H {t.secondary_structure.H.length} segments, E {t.secondary_structure.E.length} segments</td></tr>
        <tr><th>Disordered regions (IUPred3)</th><td>{t.secondary_structure.D.length ? t.secondary_structure.D.map(x => `${x[0]}-${x[1]}`).join(', ') : 'none'}</td></tr>
    </tbody></table>;
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

