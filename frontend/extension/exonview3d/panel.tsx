import * as React from 'react';
import { PluginContext } from '../../mol-plugin/context';
import { api } from './api';
import { PartItem, Scene, Seg } from './scene';
import {
    DomainResult, Evaluation, ExonEvaluation, GeneMapping, IsoformDetail, SiftsResult, Structures, TrackName,
} from './types';
import {
    Chip, download, ExonTable, IsoformInfo, MappingTable, OPACITY, pct, Section, SequenceView, StructureTable,
} from './ui-common';
import { DomainTable, SiftsView, TRACK_ORDER } from './ui-domains';
import { domainKey, Sel, TrackViewer } from './ui-tracks';

const { useState, useRef, useMemo, useEffect } = React;

type ColorBy = 'exon' | TrackName;
const NONE: Sel = { exon: null, domain: null };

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
    const [domains, setDomains] = useState<DomainResult | null>(null);
    const [selected, setSelected] = useState<Sel>(NONE);
    const [hover, setHover] = useState<Sel>(NONE);
    const [colorBy, setColorBy] = useState<ColorBy>('exon');
    const [filter, setFilter] = useState('');
    const [onlyStructure, setOnlyStructure] = useState(false);
    const [sceneKey, setSceneKey] = useState<string | null>(null);
    const [sifts, setSifts] = useState<SiftsResult | null>(null);
    const [siftsSource, setSiftsSource] = useState('auto');
    const [about, setAbout] = useState<{ version: string, data_dir: string } | null>(null);

    const scene = useRef<Scene | null>(null);
    const token = useRef(0);
    if (!scene.current) scene.current = new Scene(plugin);

    // ---- derived data ------------------------------------------------------------------
    const ok = !!evaluation && evaluation.status === 'ok';
    const runs = ok ? (evaluation!.runs || []) : [];

    const evalByExon = useMemo(() => {
        const m = new Map<string, ExonEvaluation>();
        if (ok) (evaluation!.exons || []).forEach(e => m.set(e.exon_id, e));
        return m;
    }, [evaluation]);

    const owner = useMemo(() => {
        const a = new Int32Array(detail ? detail.protein.length : 0).fill(-1);
        if (detail) detail.exons.forEach(e => { for (let p = e.protein_start; p <= e.protein_end; p++) a[p - 1] = e.index; });
        return a;
    }, [detail]);

    const toSegs = (rs: number[][]): Seg[] => {
        const out: Seg[] = [];
        for (const [s, e] of rs) for (const r of runs) {
            const a = Math.max(s, r.protein_start), b = Math.min(e, r.protein_end);
            if (a <= b) out.push({ asym: r.asym, start: r.label_start + (a - r.protein_start), end: r.label_start + (b - r.protein_start) });
        }
        return out;
    };

    const exonSegs = (i: number): Seg[] => {
        const ex = detail && evalByExon.get(detail.exons[i].exon_id);
        return ex ? ex.segments.map(s => ({ asym: s.label_asym_id, start: s.start, end: s.end })) : [];
    };

    const domainByKey = useMemo(() => {
        const m = new Map<string, { segments: number[][] }>();
        if (domains) domains.domains.forEach(d => m.set(domainKey(d.source, d.id), d));
        return m;
    }, [domains]);

    const partition: PartItem[] = useMemo(() => {
        if (!detail || !ok) return [];
        if (colorBy === 'exon') {
            return detail.exons.flatMap(exon => {
                const ev = evalByExon.get(exon.exon_id);
                if (!ev || !ev.segments.length) return [];
                return [{
                    key: `e${exon.index}`, label: `Exon ${exon.euid.ordinal ?? exon.index + 1} ${exon.exon_id} (${ev.status})`,
                    colour: exon.colour, opacity: ev.opacity,
                    segments: ev.segments.map(s => ({ asym: s.label_asym_id, start: s.start, end: s.end })),
                }];
            });
        }
        if (!domains) return [];
        return domains.tracks[colorBy].domains.flatMap((d, i) => {
            const segments = toSegs(d.segments);
            return segments.length ? [{ key: `d${i}`, label: `${colorBy} ${d.label}`, colour: d.colour, opacity: 1, segments }] : [];
        });
    }, [detail, evaluation, colorBy, colorBy === 'exon' ? null : domains]);

    const chains = useMemo(() => Array.from(new Set(runs.map(r => r.asym))), [evaluation]);

    // ---- effects -------------------------------------------------------------------------
    useEffect(() => {
        if (sceneKey && scene.current!.loaded) scene.current!.setPartition(partition, chains);
    }, [sceneKey, partition]);

    const latest = useRef<any>({});
    latest.current = { runs, owner, domains, colorBy, detail };

    useEffect(() => {
        scene.current!.onHover = (asym, seq) => {
            const { runs: rs, owner: own, domains: dom, colorBy: cb } = latest.current;
            if (asym === null || seq === null) { setHover(NONE); return; }
            const run = rs.find((r: any) => r.asym === asym && seq >= r.label_start && seq <= r.label_end);
            if (!run) { setHover(NONE); return; }
            const p = run.protein_start + (seq - run.label_start);
            const exon = own[p - 1] >= 0 ? own[p - 1] : null;
            let domain: string | null = null;
            if (dom && cb !== 'exon') {
                const d = dom.tracks[cb as TrackName].domains.find((x: any) => x.segments.some((s: number[]) => p >= s[0] && p <= s[1]));
                if (d) domain = domainKey(cb, d.id);
            }
            setHover({ exon, domain });
        };
        api.organisms().then(r => setOrganisms(r.organisms)).catch(() => { /* default list */ });
        api.info().then(setAbout).catch(() => { /* optional */ });
        const params = new URLSearchParams(location.search);
        const gene = params.get('gene');
        if (gene) { setQuery(gene); search(gene, params.get('isoform') || params.get('transcript')); }
        return () => scene.current?.dispose();
    }, []);

    // ---- actions -----------------------------------------------------------------------------
    const run = async (message: string, fn: () => Promise<void>) => {
        setError(null); setInfo(null); setBusy(message);
        try { await fn(); } catch (e: any) { setError(e.message || String(e)); } finally { setBusy(null); }
    };

    const fetchDomains = async (d: IsoformDetail, source: string, id: string | null, chain: string | null, my: number) => {
        try {
            const r = await api.domains(d.gene.gene_id, d.transcript.transcript_id, source, id, chain);
            if (my === token.current) setDomains(r);
        } catch (e: any) {
            if (my === token.current) setInfo('Domain annotation: ' + (e.message || e));
        }
    };

    const loadStructure = async (d: IsoformDetail, source: 'pdb' | 'alphafold', id: string, chain: string | null, my: number) => {
        const ev = await api.evaluate(d.gene.gene_id, d.transcript.transcript_id, source, id, chain);
        if (my !== token.current) return;
        setEvaluation(ev); setSifts(null); setSelected(NONE);
        if (ev.status === 'ok') {
            await Promise.all([
                scene.current!.load(ev.url!, `${source} ${id}`).then(() => { if (my === token.current) setSceneKey(`${ev.url}#${my}`); }),
                fetchDomains(d, source, id, chain, my),
            ]);
        } else {
            await scene.current!.clear(); setSceneKey(null);
            setInfo(`${id}: ${ev.message || ev.status}`);
            await fetchDomains(d, 'none', null, null, my);
        }
    };

    const selectIsoform = async (m: GeneMapping, id: string) => {
        const my = ++token.current;
        setTid(id); setDetail(null); setStructures(null); setEvaluation(null); setDomains(null);
        setSelected(NONE); setHover(NONE); setSifts(null); setSceneKey(null);
        await scene.current!.clear();
        const gene = m.gene.gene_id;
        const d = await api.isoform(gene, id);
        if (my !== token.current) return;
        setDetail(d);
        const row = m.isoforms.find(r => r.transcript_id === id);
        if (!row || !row.structure.source) {
            setInfo(row ? row.structure.message : null);
            await fetchDomains(d, 'none', null, null, my);
            return;
        }
        setBusy('Evaluating structures for ' + id + '…');
        const s = await api.structures(gene, id);
        if (my !== token.current) return;
        setStructures(s);
        if (s.selected) await loadStructure(d, s.selected.source, s.selected.id, s.selected.chain, my);
        else { setInfo('No usable structure was found for this isoform.'); await fetchDomains(d, 'none', null, null, my); }
    };

    const search = (q: string, preferred?: string | null) => run(
        'Mapping isoforms (ENACTdb, UniProt, PDBe, AlphaFold DB)…', async () => {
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

    const onEvaluateAll = () => detail && run('Evaluating all PDB chains (downloads each entry)…', async () => {
        setStructures(await api.structures(detail.gene.gene_id, detail.transcript.transcript_id, 'all'));
    });

    const selectExon = (i: number) => {
        setSelected({ exon: i, domain: null });
        if (!scene.current!.select(exonSegs(i), true) && ok) {
            setInfo(`Exon ${detail?.exons[i].euid.ordinal} has no residues in this structure.`);
        }
    };
    const selectDomain = (key: string) => {
        setSelected({ exon: null, domain: key });
        const d = domainByKey.get(key);
        if (d && !scene.current!.select(toSegs(d.segments), true) && ok) setInfo('This domain has no residues in the structure.');
    };
    const hoverExon = (i: number | null) => { setHover({ exon: i, domain: null }); scene.current!.highlight(i === null ? null : exonSegs(i)); };
    const hoverDomain = (key: string | null) => {
        setHover({ exon: null, domain: key });
        const d = key ? domainByKey.get(key) : null;
        scene.current!.highlight(d ? toSegs(d.segments) : null);
    };

    const loadSifts = () => evaluation && evaluation.source === 'pdb' && detail && run('Reading the SIFTS alignment…', async () => {
        setSifts(await api.sifts(detail.gene.gene_id, detail.transcript.transcript_id, evaluation.id, evaluation.chain, siftsSource));
    });

    // ---- export --------------------------------------------------------------------------------
    const exportMapping = () => {
        if (!mapping) return;
        const lines = [['refseq', 'aa', 'exons', 'enactdb_uniprot', 'uniprot_declared', 'uniprot_best', 'step1_identity',
            'step1_coverage', 'step1', 'pdb_chains', 'best_pdb', 'step2', 'af_model', 'af_identity', 'af_coverage', 'step3'].join('\t')];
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
        const lines = [['exon_id', 'ordinal', 'protein_start', 'protein_end', 'length', 'status', 'coverage_percent',
            'identity_percent', 'wef', 'disorder_percent', 'domains'].join('\t')];
        detail.exons.forEach(e => {
            const ev = evalByExon.get(e.exon_id);
            const inDomains = (domains?.per_exon[e.exon_id] || []).map(d => `${d.source}:${d.label}`).join(';');
            lines.push([e.exon_id, e.euid.ordinal ?? '', e.protein_start, e.protein_end, e.protein_length, ev?.status ?? '',
                ev?.coverage_percent ?? '', ev?.identity_percent ?? '', e.weighted_inclusion_frequency ?? '',
                e.disorder_percent ?? '', inDomains].join('\t'));
        });
        download(`${detail.gene.symbol}_${detail.transcript.transcript_id}_exons.tsv`, lines.join('\n'));
    };
    const exportDomains = () => {
        if (!domains || !detail) return;
        const lines = [['track', 'domain', 'name', 'residues', 'length', 'relation', 'exons(overlap_aa)', 'observed_percent'].join('\t')];
        domains.domains.forEach(d => lines.push([d.source, d.id, d.label, d.segments.map(s => s.join('-')).join(','), d.length,
            d.relation, d.exons.map(x => `${x.exon_id}(${x.overlap})`).join(';'), d.observed_percent ?? ''].join('\t')));
        download(`${detail.gene.symbol}_${detail.transcript.transcript_id}_domains.tsv`, lines.join('\n'));
    };

    // ---- view ------------------------------------------------------------------------------------
    const availableTracks = TRACK_ORDER.filter(t => domains && domains.tracks[t].domains.length);
    const pdbShown = ok && evaluation!.source === 'pdb';
    const row = mapping?.isoforms.find(r => r.transcript_id === tid);
    const structureLabel = ok ? `${evaluation!.source === 'pdb' ? '' : 'AF '}${evaluation!.id}${evaluation!.chain && evaluation!.source === 'pdb' ? ':' + evaluation!.chain : ''}` : null;

    return <div className='ev3d'>
        <div className='ev3d-title'><img className='ev3d-logo' src='logo.png' alt='ExonView3D' />
            <span className='ev3d-dim'>exon-resolved structures · ENACTdb</span></div>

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
            right={<button onClick={exportMapping}>TSV</button>}>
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
            right={<span><button onClick={exportExons}>exons TSV</button> <button disabled={!domains} onClick={exportDomains}>domains TSV</button></span>}>
            {ok && evaluation!.counts && <div className='ev3d-note'>
                <b>{evaluation!.source === 'pdb' ? 'PDB' : 'AlphaFold DB'} {evaluation!.id}</b>
                {evaluation!.chain ? ` chain ${evaluation!.chain}` : ''}
                {evaluation!.pdbe_accession ? ` · UniProt ${evaluation!.pdbe_accession}` : ''}
                {' '}· observed coverage {pct(evaluation!.coverage_percent)} % · identity {pct(evaluation!.identity_percent)} % ·{' '}
                <Chip kind='ok'>{evaluation!.counts.complete} complete</Chip>{' '}
                <Chip kind='warn'>{evaluation!.counts.partial} partial</Chip>{' '}
                <Chip kind='muted'>{evaluation!.counts.missing} missing</Chip>
                <div className='ev3d-dim'>Colour opacity: complete {OPACITY.complete * 100} %, partial {OPACITY.partial * 100} %, missing {OPACITY.missing * 100} %. Dotted residues are not observed in the structure.</div>
            </div>}

            {domains && <div className='ev3d-trackinfo'>
                {TRACK_ORDER.map(t => {
                    const tr = domains.tracks[t];
                    return <span key={t} title={tr.origin || tr.message}>
                        <Chip kind={tr.status === 'ok' ? (tr.approximate ? 'warn' : 'ok') : tr.status === 'error' ? 'bad' : 'muted'}>
                            {t} {tr.status === 'ok' ? tr.domains.length : tr.status === 'none' ? '0' : tr.status === 'error' ? 'error' : 'n/a'}{tr.approximate ? ' ≈' : ''}</Chip>{' '}</span>;
                })}
                {domains.approximate && <span className='ev3d-warn-text'> ≈ projected from the {domains.approximate}</span>}
            </div>}

            <TrackViewer detail={detail} evalByExon={evalByExon} domains={domains}
                runs={ok ? runs : null} structureLabel={structureLabel} selected={selected} hover={hover}
                onSelectExon={selectExon} onSelectDomain={selectDomain} onHoverExon={hoverExon} onHoverDomain={hoverDomain} />

            {ok && <div className='ev3d-colorby'>Colour the 3D structure by
                <button className={colorBy === 'exon' ? 'ev3d-on' : ''} onClick={() => setColorBy('exon')}>Exons</button>
                {TRACK_ORDER.map(t => <button key={t} className={colorBy === t ? 'ev3d-on' : ''}
                    disabled={!availableTracks.includes(t)} onClick={() => setColorBy(t)}
                    title={domains ? domains.tracks[t].origin || domains.tracks[t].message : ''}>{t}</button>)}
            </div>}

            <SequenceView detail={detail} evalByExon={evalByExon} selected={selected.exon} hover={hover.exon}
                onSelect={selectExon} onHover={hoverExon} />
            <ExonTable detail={detail} evalByExon={evalByExon} selected={selected.exon} hover={hover.exon}
                onSelect={selectExon} onHover={hoverExon} />
            <button onClick={() => { setSelected(NONE); scene.current!.deselect(); }}>Clear selection / reset view</button>
        </Section>}

        {detail && domains && domains.domains.length > 0 && <Section title={`Domains and the exons that form them (${domains.domains.length})`} open={false}>
            <div className='ev3d-note ev3d-dim'>Numbers are exon ordinals; * means only part of that exon lies in the domain. Click a row to select the domain in 3D.</div>
            <DomainTable detail={detail} domains={domains} selected={selected} hover={hover}
                onSelectDomain={selectDomain} onHoverDomain={hoverDomain} onSelectExon={selectExon} />
        </Section>}

        {detail && <Section title='UniProt ↔ PDB alignment (SIFTS)' open={false}>
            {pdbShown ? <>
                {evaluation!.alignment && <div className='ev3d-note'>Alignment used for the exon status: source {evaluation!.alignment.source},
                    {' '}{evaluation!.alignment.rows} residues, {evaluation!.alignment.observed} observed. It is fixed in <code>{evaluation!.alignment.file}</code>.</div>}
                <SiftsView result={sifts} busy={!!busy} source={siftsSource} onSource={setSiftsSource} onLoad={loadSifts}
                    downloadUrl={detail && evaluation ? api.siftsUrl(detail.gene.gene_id, detail.transcript.transcript_id, evaluation.id, evaluation.chain, siftsSource) : null} />
            </> : <div className='ev3d-note'>SIFTS alignments exist for PDB entries; show a PDB structure to see its alignment.</div>}
        </Section>}

        {about && <div className='ev3d-foot ev3d-dim'>ExonView3D {about.version} · data kept in {about.data_dir}</div>}

        {!mapping && !busy && <div className='ev3d-note ev3d-welcome'>
            Search a gene to map its RefSeq isoforms to UniProt isoforms and PDB entries, then colour the 3D structure by exon or
            domain. The track view shows exons, residues, ECOD, TED and Pfam domains, secondary structure and disorder on one axis.
            All other Mol* tools (components, measurements, representations) stay available on the structure.
        </div>}
    </div>;
}
