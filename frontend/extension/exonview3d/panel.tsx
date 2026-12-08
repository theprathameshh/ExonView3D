import * as React from 'react';
import { PluginContext } from '../../mol-plugin/context';
import { api } from './api';
import { Scene } from './scene';
import {
    Evaluation, ExonEvaluation, ExonRecord, GeneMapping, IsoformDetail, IsoformRow, Structures,
} from './types';

const { useState, useRef, useMemo, useEffect, useCallback } = React;

const OPACITY = { complete: 1, partial: 0.6, missing: 0.1 } as const;

function rgba(hex: string, alpha: number): string {
    const n = parseInt(hex.replace('#', ''), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function pct(v: number | null | undefined): string {
    return v === null || v === undefined ? '-' : `${Math.round(v * 100) / 100}`;
}

function download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/tab-separated-values' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Kind = 'ok' | 'warn' | 'bad' | 'muted';

function Chip(props: { kind: Kind, children: React.ReactNode, title?: string }) {
    return <span className={`ev3d-chip ev3d-${props.kind}`} title={props.title}>{props.children}</span>;
}

function Section(props: { title: string, open?: boolean, right?: React.ReactNode, children: React.ReactNode }) {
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

function MappingTable(props: {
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

function StructureTable(props: {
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

function SequenceView(props: {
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

function ExonTrack(props: {
    detail: IsoformDetail, evalByExon: Map<string, ExonEvaluation>, selected: number | null, hover: number | null,
    onSelect: (i: number) => void,
}) {
    const total = props.detail.protein.length;
    return <div className='ev3d-track'>
        {props.detail.exons.map(e => {
            const ev = props.evalByExon.get(e.exon_id);
            const alpha = props.evalByExon.size ? (ev ? OPACITY[ev.status] : 0.1) : 1;
            const active = e.index === props.selected || e.index === props.hover;
            return <button key={e.index} className={active ? 'ev3d-track-active' : ''}
                style={{ flex: `${e.protein_length} 0 0`, background: rgba(e.colour, alpha) }}
                title={`${e.exon_id} · ${e.protein_start}-${e.protein_end}` + (ev ? ` · ${ev.status}` : '')}
                onClick={() => props.onSelect(e.index)} />;
        })}
        <span className='ev3d-track-label'>{total} aa</span>
    </div>;
}

/* ------------------------------------------------------------------ */
/* Exon table                                                          */
/* ------------------------------------------------------------------ */

function ExonDetails(props: { exon: ExonRecord, ev?: ExonEvaluation }) {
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

function ExonTable(props: {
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

function IsoformInfo(props: { detail: IsoformDetail, row: IsoformRow | undefined }) {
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

export function Panel({ plugin }: { plugin: PluginContext }) {

    const [organisms, setOrganisms] = useState([{ name: 'Homo sapiens', taxid: 9606 }]);
    const [organism, setOrganism] = useState('Homo sapiens');
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [info, setInfo] = useState<string | null>(null);
    const [mapping, setMapping] = useState<GeneMapping | null>(null);
    const [tid, setTid] = useState<string | null>(null);
    const [detail, setDetail] = useState<IsoformDetail | null>(null);
    const [structures, setStructures] = useState<Structures | null>(null);
    const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
    const [selected, setSelected] = useState<number | null>(null);
    const [hover, setHover] = useState<number | null>(null);
    const [filter, setFilter] = useState('');
    const [onlyStructure, setOnlyStructure] = useState(false);

    const scene = useRef<Scene | null>(null);
    const token = useRef(0);
    if (!scene.current) scene.current = new Scene(plugin);

    useEffect(() => {
        scene.current!.onHover = setHover;
        api.organisms().then(r => setOrganisms(r.organisms)).catch(() => { /* default list */ });
        const params = new URLSearchParams(location.search);
        const gene = params.get('gene');
        if (gene) { setQuery(gene); search(gene, params.get('isoform') || params.get('transcript')); }
        return () => scene.current?.dispose();
    }, []);

    const evalByExon = useMemo(() => {
        const m = new Map<string, ExonEvaluation>();
        if (evaluation && evaluation.status === 'ok') (evaluation.exons || []).forEach(e => m.set(e.exon_id, e));
        return m;
    }, [evaluation]);

    const run = async (message: string, fn: () => Promise<void>) => {
        setError(null); setInfo(null); setBusy(message);
        try { await fn(); } catch (e: any) { setError(e.message || String(e)); } finally { setBusy(null); }
    };

    const loadStructure = async (d: IsoformDetail, source: 'pdb' | 'alphafold', id: string, chain: string | null, my: number) => {
        const ev = await api.evaluate(d.gene.gene_id, d.transcript.transcript_id, source, id, chain);
        if (my !== token.current) return;
        setEvaluation(ev);
        if (ev.status === 'ok') {
            await scene.current!.load(ev, d.exons);
        } else {
            await scene.current!.clear();
            setInfo(`${id}: ${ev.message || ev.status}`);
        }
    };

    const selectIsoform = async (m: GeneMapping, id: string) => {
        const my = ++token.current;
        setTid(id); setDetail(null); setStructures(null); setEvaluation(null); setSelected(null);
        await scene.current!.clear();
        const gene = m.gene.gene_id;
        const d = await api.isoform(gene, id);
        if (my !== token.current) return;
        setDetail(d);
        const row = m.isoforms.find(r => r.transcript_id === id);
        if (!row || !row.structure.source) {
            setInfo(row ? row.structure.message : null);
            return;
        }
        setBusy('Evaluating structures for ' + id + '…');
        const s = await api.structures(gene, id);
        if (my !== token.current) return;
        setStructures(s);
        if (s.selected) await loadStructure(d, s.selected.source, s.selected.id, s.selected.chain, my);
        else setInfo('No usable structure was found for this isoform.');
    };

    const search = (q: string, preferred?: string | null) => run(
        'Resolving the gene and mapping every isoform (ENACTdb, UniProt, PDBe, AlphaFold DB)…', async () => {
            const m = await api.gene(q.trim(), organism);
            setMapping(m);
            const first = (preferred && m.isoforms.find(r => r.transcript_id === preferred))
                || m.isoforms.find(r => r.structure.source) || m.isoforms[0];
            if (first) await selectIsoform(m, first.transcript_id);
        });

    const onSelectIsoform = (id: string) => mapping && run('Loading ' + id + '…', () => selectIsoform(mapping, id));

    const step = (delta: number) => {
        if (!mapping || !tid) return;
        const list = mapping.isoforms.filter(r => !onlyStructure || r.structure.source);
        const i = list.findIndex(r => r.transcript_id === tid);
        const next = list[(i + delta + list.length) % list.length];
        if (next) onSelectIsoform(next.transcript_id);
    };

    const onLoad = (source: 'pdb' | 'alphafold', id: string, chain: string) => detail && run(
        'Loading ' + id + '…', async () => { await loadStructure(detail, source, id, chain, token.current); });

    const onEvaluateAll = () => detail && mapping && run('Evaluating all PDB chains (downloads each entry)…', async () => {
        const s = await api.structures(detail.gene.gene_id, detail.transcript.transcript_id, 'all');
        setStructures(s);
    });

    const onSelectExon = (i: number) => {
        setSelected(i);
        if (!scene.current!.select(i, true) && evaluation) {
            setInfo(`Exon ${detail?.exons[i].exon_id} has no residues in this structure (${evalByExon.get(detail!.exons[i].exon_id)?.status ?? 'missing'}).`);
        }
    };

    const onHover = useCallback((i: number | null) => { setHover(i); scene.current!.highlight(i); }, []);

    const row = mapping?.isoforms.find(r => r.transcript_id === tid);

    const exportTsv = () => {
        if (!mapping) return;
        const head = ['refseq', 'aa', 'exons', 'enactdb_uniprot', 'uniprot_declared', 'uniprot_best', 'step1_identity',
            'step1_coverage', 'step1', 'pdb_chains', 'best_pdb', 'step2', 'af_model', 'af_identity', 'af_coverage', 'step3'];
        const lines = [head.join('\t')];
        mapping.isoforms.forEach(r => {
            const b1 = r.step1.best, b2 = r.step2.best, b3 = r.step3.best;
            lines.push([r.transcript_id, r.protein_length, r.number_of_exons, r.enact_uniprot_id || '',
                r.step1.declared?.uniprot_isoform || '', b1?.accession || '', b1?.identity ?? '', b1?.coverage ?? '', r.step1.status,
                r.step2.count ?? '', b2 ? `${b2.pdb_id}:${b2.chain_id}` : '', r.step2.status,
                b3?.model_id || '', b3?.identity ?? '', b3?.coverage ?? '', r.step3.status].join('\t'));
        });
        download(`${mapping.gene.symbol}_isoform_mapping.tsv`, lines.join('\n'));
    };

    const exportExons = () => {
        if (!detail) return;
        const head = ['exon_id', 'ordinal', 'protein_start', 'protein_end', 'length', 'status', 'coverage_percent',
            'identity_percent', 'wef', 'disorder_percent', 'domains'];
        const lines = [head.join('\t')];
        detail.exons.forEach(e => {
            const ev = evalByExon.get(e.exon_id);
            lines.push([e.exon_id, e.euid.ordinal ?? '', e.protein_start, e.protein_end, e.protein_length, ev?.status ?? '',
                ev?.coverage_percent ?? '', ev?.identity_percent ?? '', e.weighted_inclusion_frequency ?? '',
                e.disorder_percent ?? '', e.domains.join(',')].join('\t'));
        });
        download(`${detail.gene.symbol}_${detail.transcript.transcript_id}_exons.tsv`, lines.join('\n'));
    };

    return <div className='ev3d'>
        <div className='ev3d-title'>ExonView3D <span className='ev3d-dim'>exon-resolved structures · ENACTdb</span></div>

        <form className='ev3d-search' onSubmit={e => { e.preventDefault(); if (query.trim()) search(query); }}>
            <input value={query} placeholder='Gene name or NCBI Gene ID (e.g. TP53, 7157)' onChange={e => setQuery(e.target.value)} />
            <select value={organism} onChange={e => setOrganism(e.target.value)}>
                {organisms.map(o => <option key={o.name} value={o.name}>{o.name}</option>)}
            </select>
            <button type='submit' disabled={!!busy || !query.trim()}>Search</button>
        </form>
        <div className='ev3d-chips'>
            {['TP53', 'BRCA1', 'EGFR', '7175'].map(g => <button key={g} className='ev3d-link' disabled={!!busy}
                onClick={() => { setQuery(g); search(g); }}>{g}</button>)}
        </div>

        {busy && <div className='ev3d-busy'><span className='ev3d-spin' />{busy}</div>}
        {error && <div className='ev3d-error'>{error}</div>}
        {info && !error && <div className='ev3d-info'>{info}</div>}

        {mapping && <Section title={`${mapping.gene.symbol} · ${mapping.gene.description}`}
            right={<button onClick={exportTsv}>TSV</button>}>
            <div className='ev3d-note'>
                NCBI Gene {mapping.gene.gene_id} · {mapping.gene.organism} · {mapping.summary.isoforms} RefSeq isoforms ·
                {' '}{mapping.summary.uniprot_perfect} identical to a UniProt isoform · {mapping.summary.with_pdb} with PDB entries ·
                {' '}{mapping.summary.with_alphafold} with an exact AlphaFold model.
                {mapping.uniprot_entries.length > 0 && <> UniProt entries: {mapping.uniprot_entries.map(e => `${e.accession}${e.reviewed ? ' (reviewed)' : ''}`).join(', ')}.</>}
                {mapping.uniprot_error && <span className='ev3d-warn-text'> UniProt: {mapping.uniprot_error}</span>}
            </div>
            <div className='ev3d-filter'>
                <input placeholder='Filter isoforms' value={filter} onChange={e => setFilter(e.target.value)} />
                <label><input type='checkbox' checked={onlyStructure} onChange={e => setOnlyStructure(e.target.checked)} /> with a structure only</label>
            </div>
            <MappingTable mapping={mapping} current={tid} filter={filter} onlyStructure={onlyStructure} onSelect={onSelectIsoform} />
            <div className='ev3d-note'>Exon colouring needs 100 % identity and 100 % coverage between the RefSeq protein and a UniProt isoform (step 1). Click a row to open the isoform.</div>
            {mapping.skipped_transcripts.map(s => <div key={s.transcript_id} className='ev3d-warn-text'>Skipped {s.transcript_id}: {s.message}</div>)}
        </Section>}

        {detail && <Section title={`Isoform ${detail.transcript.transcript_id}`}
            right={<span className='ev3d-nav'>
                <button disabled={!!busy} onClick={() => step(-1)}>◀ prev</button>
                <button disabled={!!busy} onClick={() => step(1)}>next ▶</button>
            </span>}>
            <IsoformInfo detail={detail} row={row} />
        </Section>}

        {structures && detail && <Section title='Structures (PDBe mapping, AlphaFold DB fallback)'>
            <StructureTable structures={structures} evaluation={evaluation} busy={!!busy} onLoad={onLoad} onEvaluateAll={onEvaluateAll} />
        </Section>}

        {detail && <Section title='Sequence and exons'
            right={<button onClick={exportExons}>TSV</button>}>
            {evaluation && evaluation.status === 'ok' && evaluation.counts && <div className='ev3d-note'>
                <b>{evaluation.source === 'pdb' ? 'PDB' : 'AlphaFold DB'} {evaluation.id}</b>
                {evaluation.chain ? ` chain ${evaluation.chain}` : ''}
                {evaluation.pdbe_accession ? ` · UniProt ${evaluation.pdbe_accession}` : ''}
                {' '}· observed coverage {pct(evaluation.coverage_percent)} % · identity {pct(evaluation.identity_percent)} % ·{' '}
                <Chip kind='ok'>{evaluation.counts.complete} complete</Chip>{' '}
                <Chip kind='warn'>{evaluation.counts.partial} partial</Chip>{' '}
                <Chip kind='muted'>{evaluation.counts.missing} missing</Chip>
                <div className='ev3d-dim'>Colour opacity: complete 100 %, partial 60 %, missing 10 %. Dotted residues are not observed in the structure.</div>
            </div>}
            <ExonTrack detail={detail} evalByExon={evalByExon} selected={selected} hover={hover} onSelect={onSelectExon} />
            <SequenceView detail={detail} evalByExon={evalByExon} selected={selected} hover={hover}
                onSelect={onSelectExon} onHover={onHover} />
            <ExonTable detail={detail} evalByExon={evalByExon} selected={selected} hover={hover}
                onSelect={onSelectExon} onHover={onHover} />
            <button onClick={() => { setSelected(null); scene.current!.deselect(); }}>Clear selection / reset view</button>
        </Section>}

        {!mapping && !busy && <div className='ev3d-note ev3d-welcome'>
            Search a gene to map its RefSeq isoforms to UniProt isoforms and PDB entries, then colour the 3D structure by exon.
            All other Mol* tools (components, measurements, representations) stay available on the structure.
        </div>}
    </div>;
}
