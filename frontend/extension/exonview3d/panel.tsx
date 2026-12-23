import * as React from 'react';
import { PluginContext } from '../../mol-plugin/context';
import { api } from './api';
import {
    alignedPairs, CompareColour, constitutiveExonIds, exonResidues, LAYER_COLOURS, pairResidues, rmsdByExon, SuperMethod, UNIQUE_COLOUR,
} from './compare';
import { Group, PartItem, Scene, Seg } from './scene';
import {
    Checks, DomainResult, Evaluation, ExonEvaluation, GeneMapping, IsoformDetail, IsoformRow, SiftsResult, Structures, TrackName,
} from './types';
import {
    Chip, download, ExonTable, IsoformInfo, IsoformPicker, MappingTable, pct, Section, SequenceView, StructureTable,
} from './ui-common';
import { DomainTable, SiftsView, TRACK_ORDER } from './ui-domains';
import { EnactPanel } from './ui-enact';
import { LayerView, LoadedStrip, SuperimposeTab, SuperResult } from './ui-superimpose';
import { domainKey, Sel, TrackViewer } from './ui-tracks';

const { useState, useRef, useMemo, useEffect } = React;

type ColorBy = 'exon' | TrackName;
type Tab = 'explore' | 'superimpose';

const layerKey = (tid: string, ev: Evaluation) => `${tid}|${ev.source}:${ev.id}:${ev.chain || 'A'}`;

function ChecksLine(props: { checks?: Checks, label: string }) {
    const c = props.checks;
    if (!c) return null;
    return <div className='ev3d-note ev3d-dim'>{props.label}: <Chip kind={c.failed ? 'bad' : 'ok'}>{c.passed} passed{c.failed ? `, ${c.failed} failed` : ''}</Chip>
        {c.items.filter(i => !i.ok).map(i => <div key={i.check} className='ev3d-warn-text'>{i.check} ({i.message})</div>)}</div>;
}

/** Heading of the block of one structure inside a section (only when several structures are loaded). */
function Block(props: {
    multi: boolean, children: React.ReactNode, collapsed: boolean, onToggle: () => void, active: boolean,
    c: { colour: string | null, label: string, detail: IsoformDetail },
}) {
    if (!props.multi) return <>{props.children}</>;
    const c = props.c;
    return <div className={'ev3d-layerblock' + (props.active ? ' ev3d-layerblock-on' : '')} style={{ borderLeftColor: c.colour || undefined }}>
        <div className='ev3d-layerhead' onClick={props.onToggle}>
            <i className={'ev3d-chev' + (props.collapsed ? '' : ' ev3d-chev-open')} />
            <i className='ev3d-swatch' style={{ background: c.colour || undefined }} /><b>{c.label}</b>
            <span className='ev3d-dim'>isoform {c.detail.transcript.transcript_id}</span>
        </div>
        {!props.collapsed && props.children}
    </div>;
}

interface Ctx {
    key: string | null, label: string, colour: string | null, active: boolean, detail: IsoformDetail,
    evaluation: Evaluation | null, domains: DomainResult | null, ok: boolean, runs: any[], evalByExon: Map<string, ExonEvaluation>,
}

function summaryText(m: GeneMapping): string[] {
    const iso = m.isoforms, n = iso.length;
    const np = iso.filter(r => r.transcript_id.startsWith('NP_')).length;
    const lens = iso.map(r => r.protein_length);
    const methods: Record<string, number> = {};
    iso.forEach(r => { const b = r.step2.best; if (r.step2.status === 'available' && b) { const k = b.method === 'X-ray diffraction' ? 'X-ray' : b.method === 'Electron microscopy' ? 'EM' : b.method === 'NMR' ? 'NMR' : 'other'; methods[k] = (methods[k] || 0) + 1; } });
    const methodText = Object.entries(methods).map(([k, v]) => `${k} ${v}`).join(', ');
    const s = m.summary;
    return [
        `${m.gene.symbol}${m.gene.description ? ': ' + m.gene.description : ''}. ${m.gene.organism}, NCBI Gene ${m.gene.gene_id}.`,
        `ENACTdb lists ${n} RefSeq isoform${n === 1 ? '' : 's'} (${np} NP_, ${n - np} other), ${n ? Math.min(...lens) : 0} to ${n ? Math.max(...lens) : 0} amino acids, ${n ? Math.min(...iso.map(r => r.number_of_exons)) : 0} to ${n ? Math.max(...iso.map(r => r.number_of_exons)) : 0} coding exons.`,
        `${s.uniprot_perfect} of ${n} match a UniProt isoform at 100 % identity and coverage. ${s.with_pdb} have a PDB structure${methodText ? ' (best entries: ' + methodText + ')' : ''}; ${s.with_alphafold} have an identical AlphaFold model${s.with_alphafold_approximate ? ' and ' + s.with_alphafold_approximate + ' a close one' : ''}.`,
    ];
}

export function Panel({ plugin }: { plugin: PluginContext }) {

    const [organisms, setOrganisms] = useState([{ name: 'Homo sapiens', taxid: 9606 }]);
    const [organism, setOrganism] = useState('Homo sapiens');
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [info, setInfo] = useState<string | null>(null);
    const [mapping, setMapping] = useState<GeneMapping | null>(null);
    const [tab, setTab] = useState<Tab>('explore');
    // everything that is loaded: structures with the information of their isoform
    const [layers, setLayers] = useState<LayerView[]>([]);
    const [layerDomains, setLayerDomains] = useState<Record<string, DomainResult>>({});
    const [allStructuresOf, setAllStructuresOf] = useState<Record<string, Structures>>({});
    const [structuresOf, setStructuresOf] = useState<Record<string, Structures>>({});
    const [activeKey, setActiveKey] = useState<string | null>(null);
    const [bare, setBare] = useState<{ detail: IsoformDetail, domains: DomainResult | null } | null>(null);   // isoform without a structure
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
    // selection (exon ids) and hover
    const [selIds, setSelIds] = useState<string[]>([]);
    const [selDomain, setSelDomain] = useState<string | null>(null);
    const [hoverId, setHoverId] = useState<string | null>(null);
    const [hoverDomainKey, setHoverDomainKey] = useState<string | null>(null);
    // display
    const [colorBy, setColorBy] = useState<ColorBy>('exon');
    const [compareColour, setCompareColour] = useState<CompareColour>('exon');
    const [groups, setGroups] = useState<Record<Group, boolean>>({ ligands: false, otherChains: false, unmapped: false });
    const [sifts, setSifts] = useState<SiftsResult | null>(null);
    const [siftsSource, setSiftsSource] = useState('auto');
    const [about, setAbout] = useState<{ version: string, data_dir: string } | null>(null);
    // superimposition tab
    const [aKey, setAKey] = useState<string | null>(null);
    const [bKey, setBKey] = useState<string | null>(null);
    const [method, setMethod] = useState<SuperMethod>('end-to-end');
    const [result, setResult] = useState<SuperResult | null>(null);

    const scene = useRef<Scene | null>(null);
    const painted = useRef(new Map<string, string>());
    const queue = useRef<Promise<void>>(Promise.resolve());
    const lastClicked = useRef<string | null>(null);
    const shiftDown = useRef(false);
    if (!scene.current) scene.current = new Scene(plugin);

    const latest = useRef<any>({});
    latest.current = { layers, activeKey, mapping, selIds };

    // ---- the active structure and what is derived from it --------------------------------------
    const activeLayer = layers.find(l => l.key === activeKey) || null;
    const detail = activeLayer ? activeLayer.detail : bare ? bare.detail : null;
    const evaluation = activeLayer ? activeLayer.evaluation : null;
    const domains = activeLayer ? (layerDomains[activeLayer.key] || null) : bare ? bare.domains : null;
    const ok = !!evaluation && evaluation.status === 'ok';
    const tid = detail ? detail.transcript.transcript_id : null;
    const idSet = useMemo(() => new Set(selIds), [selIds]);

    const exonSelections = (ids: string[]) => layers.map(l => ({
        layer: l.key,
        segments: (l.evaluation.exons || []).filter(e => ids.includes(e.exon_id))
            .flatMap(e => e.segments.map(sg => ({ asym: sg.label_asym_id, start: sg.start, end: sg.end }))),
    })).filter(x => x.segments.length);

    const partitionFor = (l: LayerView): { items: PartItem[], sig: string } => {
        const active = l.key === activeKey;
        const by: ColorBy = active ? colorBy : 'exon';
        const dom = layerDomains[l.key] || null;
        const ev = l.evaluation.exons || [];
        if (by === 'exon' || !dom) {
            const multi = layers.length > 1;
            const mode: CompareColour = multi ? compareColour : 'exon';
            const others = layers.filter(x => x.key !== l.key);
            const inAll = (id: string) => others.every(o => o.detail.exons.some(x => x.exon_id === id));
            return {
                sig: `${mode}|${multi ? l.colour : ''}|${multi ? layers.map(x => x.key).join(',') : ''}|${l.evaluation.id}|${l.evaluation.chain}|${l.detail.transcript.transcript_id}`,
                items: l.detail.exons.flatMap(exon => {
                    const e = ev.find(x => x.exon_id === exon.exon_id);
                    if (!e || !e.segments.length) return [];
                    return [{
                        key: `e-${exon.exon_id}`, tag: exon.exon_id,
                        label: `Exon ${exon.euid.ordinal ?? exon.index + 1} ${exon.exon_id} (${e.status})`,
                        colour: mode === 'exon' ? exon.colour : (mode === 'shared' && !inAll(exon.exon_id)) ? UNIQUE_COLOUR : l.colour,
                        opacity: e.opacity,
                        segments: e.segments.map(sg => ({ asym: sg.label_asym_id, start: sg.start, end: sg.end })),
                    }];
                }),
            };
        }
        const lruns = l.evaluation.runs || [];
        const segsOf = (rs: number[][]): Seg[] => {
            const out: Seg[] = [];
            for (const [a0, b0] of rs) for (const r of lruns) {
                const a = Math.max(a0, r.protein_start), b = Math.min(b0, r.protein_end);
                if (a <= b) out.push({ asym: r.asym, start: r.label_start + (a - r.protein_start), end: r.label_start + (b - r.protein_start) });
            }
            return out;
        };
        return {
            sig: `${by}|${l.evaluation.id}|${l.evaluation.chain}|${dom.tracks[by].domains.length}`,
            items: dom.tracks[by].domains.flatMap((d, i) => {
                const segments = segsOf(d.segments);
                return segments.length ? [{ key: `d${i}`, tag: domainKey(by, d.id), label: `${by} ${d.label}`, colour: d.colour, opacity: 1, segments }] : [];
            }),
        };
    };

    const focusTags = (): Set<string> | null => {
        if (colorBy === 'exon' || !domains) return selIds.length ? new Set(selIds) : null;
        if (selDomain && selDomain.startsWith(colorBy + ':')) return new Set([selDomain]);
        if (!selIds.length) return null;
        const keys = new Set<string>();
        selIds.forEach(id => (domains.per_exon[id] || []).forEach(d => { if (d.source === colorBy) keys.add(domainKey(d.source, d.id)); }));
        return keys;
    };

    // colouring and dimming, one run after the other
    useEffect(() => {
        const sc = scene.current!;
        const run = async () => {
            for (const l of layers) {
                if (!sc.has(l.key)) continue;
                const { items, sig } = partitionFor(l);
                if (painted.current.get(l.key) === sig) continue;
                const chains = Array.from(new Set((l.evaluation.runs || []).map(r => r.asym)));
                await sc.setPartition(l.key, items, chains, !painted.current.has(l.key));    // frame every newly added structure
                painted.current.set(l.key, sig);
            }
            await sc.setFocus(focusTags());
        };
        queue.current = queue.current.then(run).catch(e => setError('3D view: ' + (e && e.message || e)));
    }, [layers, activeKey, colorBy, layerDomains, selIds, selDomain, compareColour]);

    // ---- keep the panel and the Mol* state tree in step ---------------------------------------------
    useEffect(() => {
        const sc = scene.current!;
        sc.onRemoved = key => {
            painted.current.delete(key);
            const rest = (latest.current.layers as LayerView[]).filter(l => l.key !== key);
            setLayers(rest);
            setLayerDomains(prev => { const n = { ...prev }; delete n[key]; return n; });
            setActiveKey(prev => (prev === key ? (rest[0] ? rest[0].key : null) : prev));
            setAKey(prev => (prev === key ? null : prev));
            setBKey(prev => (prev === key ? null : prev));
            setResult(prev => (prev && (prev.aKey === key || prev.bKey === key) ? null : prev));
            if (!rest.length) { setSelIds([]); setSelDomain(null); }
        };
        sc.onGroup = (g, v) => setGroups(prev => (prev[g] === v ? prev : { ...prev, [g]: v }));
        sc.onVisible = (key, visible) => setLayers(prev => prev.map(l => (l.key === key ? { ...l, visible } : l)));
        sc.onHover = (layerKeyHit, asym, seq) => {
            const layer = (latest.current.layers as LayerView[]).find(l => l.key === layerKeyHit);
            const run = layer && asym !== null && seq !== null
                ? (layer.evaluation.runs || []).find(r => r.asym === asym && seq >= r.label_start && seq <= r.label_end) : null;
            if (!layer || !run || seq === null) { setHoverId(null); setHoverDomainKey(null); return; }
            const p = run.protein_start + (seq - run.label_start);
            const rec = layer.detail.exons.find(e => p >= e.protein_start && p <= e.protein_end);
            setHoverId(rec ? rec.exon_id : null);
        };
        api.organisms().then(r => setOrganisms(r.organisms)).catch(() => { /* default list */ });
        api.info().then(setAbout).catch(() => { /* optional */ });
        const onKey = (ev: KeyboardEvent) => {
            shiftDown.current = ev.shiftKey;
            const t = ev.target as HTMLElement | null;
            if (ev.type === 'keydown' && ev.key === 'Escape' && !(t && /input|select|textarea/i.test(t.tagName))) clearSelection();
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onKey);
        const params = new URLSearchParams(location.search);
        const gene = params.get('gene');
        if (gene) { setQuery(gene); search(gene, params.get('isoform') || params.get('transcript')); }
        return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); sc.dispose(); };
    }, []);

    // ---- loading ------------------------------------------------------------------------------------
    const run = async (message: string, fn: () => Promise<void>) => {
        setError(null); setInfo(null); setBusy(message);
        try { await fn(); } catch (e: any) { setError(e.message || String(e)); } finally { setBusy(null); }
    };

    const geneOf = (m: GeneMapping | null, d?: IsoformDetail | null) => (d ? d.gene.gene_id : m ? m.gene.gene_id : '');

    const addStructure = async (d: IsoformDetail, source: 'pdb' | 'alphafold', id: string, chain: string | null) => {
        const ev = await api.evaluate(d.gene.gene_id, d.transcript.transcript_id, source, id, chain);
        if (ev.status !== 'ok') { setInfo(`${id}: ${ev.message || ev.status}`); return; }
        const key = layerKey(d.transcript.transcript_id, ev);
        if ((latest.current.layers as LayerView[]).some(l => l.key === key)) { setActiveKey(key); setBare(null); return; }
        const label = `${d.transcript.transcript_id}, ${source === 'pdb' ? id + (chain ? ':' + chain : '') : 'AlphaFold ' + id}`;
        await scene.current!.add(key, ev.url!, label);
        painted.current.delete(key);
        setLayers(prev => {
            const colour = LAYER_COLOURS.find(c => !prev.some(l => l.colour === c)) || LAYER_COLOURS[prev.length % LAYER_COLOURS.length];
            return [...prev, { key, label, detail: d, evaluation: ev, visible: true, colour }];
        });
        setActiveKey(key); setBare(null); setColorBy('exon'); setSifts(null);
        api.domains(d.gene.gene_id, d.transcript.transcript_id, source, id, chain)
            .then(r => setLayerDomains(prev => ({ ...prev, [key]: r })))
            .catch(e => setInfo('Domain annotation: ' + (e.message || e)));
        if (ev.approximate) setInfo(ev.message || 'This AlphaFold model differs from the isoform; exons are coloured through an alignment.');
    };

    /** Load the best structure of an isoform and keep everything that is already loaded. */
    const loadIsoform = async (m: GeneMapping, id: string) => {
        const existing = (latest.current.layers as LayerView[]).find(l => l.detail.transcript.transcript_id === id);
        if (existing) { setActiveKey(existing.key); setBare(null); return; }
        const gene = m.gene.gene_id;
        const d = await api.isoform(gene, id);
        const row = m.isoforms.find(r => r.transcript_id === id);
        if (!row || !row.structure.source) {
            setActiveKey(null);
            setBare({ detail: d, domains: null });
            setInfo(`${id}: ${row ? row.structure.message : 'no structure'}`);
            api.domains(gene, id, 'none', null, null).then(r => setBare(prev => (prev && prev.detail === d ? { detail: d, domains: r } : prev))).catch(() => { /* optional */ });
            return;
        }
        setBusy('Evaluating structures of ' + id + '...');
        const st = await api.structures(gene, id);
        setStructuresOf(prev => ({ ...prev, [id]: st }));
        if (st.selected) await addStructure(d, st.selected.source, st.selected.id, st.selected.chain);
        else setInfo('No usable structure was found for ' + id + '.');
    };

    const search = (q: string, preferred?: string | null) => run('Mapping isoforms...', async () => {
        const m = await api.gene(q.trim(), organism);
        setMapping(m);
        const first = (preferred && m.isoforms.find(r => r.transcript_id === preferred)) || m.isoforms.find(r => r.structure.source) || m.isoforms[0];
        if (first) await loadIsoform(m, first.transcript_id);
    });

    const pick = (id: string) => mapping && run('Loading ' + id + '...', () => loadIsoform(mapping, id));

    const activate = (key: string) => { setActiveKey(key); setBare(null); setColorBy('exon'); setSifts(null); };

    const removeLayer = (key: string) => run('Removing the structure...', async () => { await scene.current!.remove(key); });

    const setVisible = async (key: string, visible: boolean) => {
        setLayers(prev => prev.map(l => (l.key === key ? { ...l, visible } : l)));
        await scene.current!.setVisible(key, visible);
    };

    const setGroup = async (g: Group, v: boolean) => {
        setGroups(prev => ({ ...prev, [g]: v }));
        await scene.current!.setGroupVisible(g, v);
    };

    const onLoadStructure = (source: 'pdb' | 'alphafold', id: string, chain: string) => detail && run('Loading ' + id + '...', () => addStructure(detail, source, id, chain));

    const listStructures = async (tid: string) => {
        if (!mapping || allStructuresOf[tid]) return;
        try {
            const st = await api.allStructures(mapping.gene.gene_id, tid);
            setAllStructuresOf(prev => ({ ...prev, [tid]: st }));
        } catch (e: any) { setError(e.message || String(e)); }
    };
    const loadFor = (tid: string, source: 'pdb' | 'alphafold', id: string, chain: string | null) => mapping && run('Loading ' + id + '...', async () => {
        await addStructure(await api.isoform(mapping.gene.gene_id, tid), source, id, chain);
    });

    // ---- selection (exon ids) -----------------------------------------------------------------------
    const show3d = (ids: string[], focus = true) => {
        if (!ids.length) { scene.current!.select([], false); return; }
        const sel = exonSelections(ids);
        if (!sel.length) { scene.current!.select([], false); setInfo('The selected exon' + (ids.length > 1 ? 's have' : ' has') + ' no residues in the loaded structures.'); return; }
        scene.current!.select(sel, focus);
    };
    const commit = (ids: string[], focus = true) => { setSelIds(ids); setSelDomain(null); show3d(ids, focus); };
    const toggleExon = (id: string, order: IsoformDetail | null, range = shiftDown.current) => {
        let next: string[];
        if (range && lastClicked.current && order) {
            const ids = order.exons.map(e => e.exon_id);
            const a = ids.indexOf(lastClicked.current), b = ids.indexOf(id);
            next = a >= 0 && b >= 0 ? Array.from(new Set([...selIds, ...ids.slice(Math.min(a, b), Math.max(a, b) + 1)])) : selIds;
        } else {
            next = selIds.includes(id) ? selIds.filter(x => x !== id) : [...selIds, id];
        }
        lastClicked.current = id;
        commit(next);
    };
    const clearSelection = () => { setSelIds([]); setSelDomain(null); lastClicked.current = null; scene.current!.select([], false); };
    const selectAll = () => detail && commit(detail.exons.map(e => e.exon_id), false);
    const invert = () => detail && commit(detail.exons.map(e => e.exon_id).filter(id => !selIds.includes(id)), false);
    const zoomSelection = () => { if (selIds.length) scene.current!.focusSelection(exonSelections(selIds)); };
    const hoverExonId = (id: string | null) => { setHoverId(id); scene.current!.highlight(id ? exonSelections([id]) : null); };

    // ---- superimposition ----------------------------------------------------------------------------
    const superpose = () => run('Superposing...', async () => {
        const a = layers.find(l => l.key === aKey), b = layers.find(l => l.key === bKey);
        if (!a || !b || a === b) return;
        const sc = scene.current!;
        await sc.setTransform(a.key, null);
        const refRes = exonResidues(a.detail, a.evaluation), otherRes = exonResidues(b.detail, b.evaluation);
        let pairs, alignment = null;
        let message: string | null = null;
        if (method === 'end-to-end') {
            alignment = await api.align(a.detail.gene.gene_id, a.detail.transcript.transcript_id, b.detail.gene.gene_id, b.detail.transcript.transcript_id);
            pairs = alignedPairs(a, b, alignment.pairs);
            if (pairs.length < 3) message = 'Fewer than three aligned residues are observed in both structures.';
        } else {
            const ids = constitutiveExonIds(a, b);
            pairs = pairResidues(refRes, otherRes, ids);
            if (!ids.size) message = 'The two isoforms share no constitutive (G) or facultative (F) exon with the same exon identifier.';
            else if (pairs.length < 3) message = 'Fewer than three residues of the shared constitutive exons are observed in both structures.';
        }
        const fit = message ? null : sc.fit(a.key, b.key, pairs, method === 'end-to-end');
        if (!fit) {
            await sc.setTransform(b.key, null);
            setResult({ method, aKey: a.key, bKey: b.key, fit: null, exonsUsed: [], alignment, total: { n: 0, rmsd: null }, byExon: new Map(), message: message || 'The fit failed.' });
            return;
        }
        await sc.setTransform(b.key, fit.matrix);
        const all = pairResidues(refRes, otherRes, null);
        const r = rmsdByExon(all, sc.caCoordinates(a.key), sc.caCoordinates(b.key), fit.matrix);
        setResult({
            method, aKey: a.key, bKey: b.key, fit: { rmsd: fit.rmsd, n: fit.n }, exonsUsed: Array.from(new Set(pairs.map(p => p.exon_id))),
            alignment, total: r.total, byExon: r.byExon, message: null,
        });
        sc.resetCamera();
    });

    const resetPositions = () => run('Resetting positions...', async () => {
        for (const l of layers) await scene.current!.setTransform(l.key, null);
        setResult(null);
        scene.current!.resetCamera();
    });

    const loadSifts = () => evaluation && evaluation.source === 'pdb' && detail && run('Reading the SIFTS alignment...', async () => {
        setSifts(await api.sifts(detail.gene.gene_id, detail.transcript.transcript_id, evaluation.id, evaluation.chain, siftsSource));
    });

    // ---- export -------------------------------------------------------------------------------------
    const exportMapping = () => {
        if (!mapping) return;
        const lines = [['refseq', 'aa', 'exons', 'uniprot_best', 'identity', 'coverage', 'uniprot_status', 'best_structure', 'method', 'alphafold_model'].join('\t')];
        mapping.isoforms.forEach(r => {
            const b1 = r.step1.best, b2 = r.step2.best, b3 = r.step3.best;
            lines.push([r.transcript_id, r.protein_length, r.number_of_exons, b1?.accession || '', b1?.identity ?? '', b1?.coverage ?? '', r.step1.status,
                b2 ? `${b2.pdb_id}:${b2.chain_id}` : '', b2?.method ?? '', b3?.model_id || ''].join('\t'));
        });
        download(`${mapping.gene.symbol}_isoform_mapping.tsv`, lines.join('\n'));
    };
    const exportExons = () => {
        if (!detail) return;
        const byExon = new Map<string, ExonEvaluation>();
        (evaluation?.exons || []).forEach(e => byExon.set(e.exon_id, e));
        const lines = [['exon_id', 'prevalence', 'ordinal', 'protein_start', 'protein_end', 'length', 'status', 'coverage_percent',
            'identity_percent', 'wef', 'disorder_percent', 'domains'].join('\t')];
        detail.exons.forEach(e => {
            const ev = byExon.get(e.exon_id);
            const inDomains = (domains?.per_exon[e.exon_id] || []).map(d => `${d.source}:${d.label}`).join(';');
            lines.push([e.exon_id, e.euid.prevalence ?? '', e.euid.ordinal ?? '', e.protein_start, e.protein_end, e.protein_length, ev?.status ?? '',
                ev?.coverage_percent ?? '', ev?.identity_percent ?? '', e.weighted_inclusion_frequency ?? '', e.disorder_percent ?? '', inDomains].join('\t'));
        });
        download(`${detail.gene.symbol}_${detail.transcript.transcript_id}_exons.tsv`, lines.join('\n'));
    };
    const exportDomains = () => {
        if (!domains || !detail) return;
        const lines = [['track', 'domain', 'name', 'residues', 'length', 'relation', 'exons(overlap_aa)', 'observed_percent',
            'exons_total', 'G_count', 'A_count', 'F_count', 'other_count', 'G_frequency', 'A_frequency', 'F_frequency'].join('\t')];
        domains.domains.forEach(d => lines.push([d.source, d.id, d.label, d.segments.map(s => s.join('-')).join(','), d.length,
            d.relation, d.exons.map(x => `${x.exon_id}(${x.overlap})`).join(';'), d.observed_percent ?? '',
            d.prevalence.total, d.prevalence.G.count, d.prevalence.A.count, d.prevalence.F.count, d.prevalence.other,
            d.prevalence.G.frequency ?? '', d.prevalence.A.frequency ?? '', d.prevalence.F.frequency ?? ''].join('\t')));
        download(`${detail.gene.symbol}_${detail.transcript.transcript_id}_domains.tsv`, lines.join('\n'));
    };

    // ---- one block per loaded structure in every section ------------------------------------------------
    const mkCtx = (l: LayerView): Ctx => {
        const map = new Map<string, ExonEvaluation>();
        (l.evaluation.exons || []).forEach(e => map.set(e.exon_id, e));
        return {
            key: l.key, label: l.label, colour: l.colour, active: l.key === activeKey, detail: l.detail, evaluation: l.evaluation,
            domains: layerDomains[l.key] || null, ok: l.evaluation.status === 'ok', runs: l.evaluation.runs || [], evalByExon: map,
        };
    };
    const multi = layers.length > 1;
    const contexts: Ctx[] = [
        ...layers.map(mkCtx),
        ...(bare ? [{ key: null, label: bare.detail.transcript.transcript_id + ', no structure', colour: null, active: !activeLayer, detail: bare.detail,
            evaluation: null, domains: bare.domains, ok: false, runs: [], evalByExon: new Map() } as Ctx] : []),
    ];
    const showBlocks = multi || (bare && layers.length > 0);
    const selFor = (c: Ctx): Sel => ({ exons: c.detail.exons.filter(e => idSet.has(e.exon_id)).map(e => e.index), domain: c.active ? selDomain : null });
    const hoverFor = (c: Ctx): Sel => ({
        exons: hoverId ? c.detail.exons.filter(e => e.exon_id === hoverId).map(e => e.index) : [], domain: c.active ? hoverDomainKey : null,
    });
    const onSel = (c: Ctx) => (i: number) => toggleExon(c.detail.exons[i].exon_id, c.detail);
    const onHov = (c: Ctx) => (i: number | null) => hoverExonId(i === null ? null : c.detail.exons[i].exon_id);
    const selectDomainIn = (c: Ctx, key: string) => {
        const d = c.domains?.domains.find(x => domainKey(x.source, x.id) === key);
        if (!d || !c.key) return;
        const segments: Seg[] = [];
        for (const [a0, b0] of d.segments) for (const r of c.runs) {
            const a = Math.max(a0, r.protein_start), b = Math.min(b0, r.protein_end);
            if (a <= b) segments.push({ asym: r.asym, start: r.label_start + (a - r.protein_start), end: r.label_start + (b - r.protein_start) });
        }
        setSelIds([]); setSelDomain(key);
        if (!scene.current!.select([{ layer: c.key, segments }], true)) setInfo('This domain has no residues in the structure.');
    };
    const hoverDomain = (key: string | null) => {
        setHoverDomainKey(key);
        const d = key && domains ? domains.domains.find(x => domainKey(x.source, x.id) === key) : null;
        const l = activeLayer;
        if (!d || !l) { scene.current!.highlight(null); return; }
        const segments: Seg[] = [];
        for (const [a0, b0] of d.segments) for (const r of l.evaluation.runs || []) {
            const a = Math.max(a0, r.protein_start), b = Math.min(b0, r.protein_end);
            if (a <= b) segments.push({ asym: r.asym, start: r.label_start + (a - r.protein_start), end: r.label_start + (b - r.protein_start) });
        }
        scene.current!.highlight([{ layer: l.key, segments }]);
    };
    const blockProps = (c: Ctx) => ({
        multi: !!showBlocks, c, active: c.active, collapsed: !!collapsed[(c.key || 'bare')],
        onToggle: () => setCollapsed(prev => ({ ...prev, [c.key || 'bare']: !prev[c.key || 'bare'] })),
    });
    const summaryTiles = (c: Ctx) => c.ok && c.evaluation && c.evaluation.counts ? <div className='ev3d-summary'>
        <div className='ev3d-summary-head'>
            <b>{c.evaluation.source === 'pdb' ? 'PDB' : 'AlphaFold DB'} {c.evaluation.id}</b>
            {c.evaluation.chain ? `, chain ${c.evaluation.chain}` : ''}{c.evaluation.method ? `, ${c.evaluation.method}` : ''}
            {c.evaluation.approximate ? ', differs from the isoform (aligned)' : ''}{c.evaluation.pdbe_accession ? `, UniProt ${c.evaluation.pdbe_accession}` : ''}
        </div>
        <div className='ev3d-tiles'>
            <div className='ev3d-tile'><b>{pct(c.evaluation.coverage_percent)}%</b><span>observed coverage</span></div>
            <div className='ev3d-tile'><b>{pct(c.evaluation.identity_percent)}%</b><span>identity</span></div>
            <div className='ev3d-tile ev3d-t-ok'><b>{c.evaluation.counts.complete}</b><span>complete</span></div>
            <div className='ev3d-tile ev3d-t-warn'><b>{c.evaluation.counts.partial}</b><span>partial</span></div>
            <div className='ev3d-tile ev3d-t-muted'><b>{c.evaluation.counts.missing}</b><span>missing</span></div>
        </div>
        <ChecksLine checks={c.evaluation.checks} label='Evaluation checks' />
    </div> : null;

    const availableTracks = TRACK_ORDER.filter(t => domains && domains.tracks[t].domains.length);
    const pdbShown = ok && evaluation!.source === 'pdb';
    const rowOf = (id: string): IsoformRow | undefined => mapping?.isoforms.find(r => r.transcript_id === id);
    const activeStructures = tid ? structuresOf[tid] : null;
    const shownKeys = layers.filter(l => l.detail.transcript.transcript_id === tid).map(l => `${l.evaluation.source}:${l.evaluation.id}:${l.evaluation.chain || 'A'}`);

    // ---- view ---------------------------------------------------------------------------------------
    return <div className='ev3d'>
        <div className='ev3d-title'><img className='ev3d-logo' src='logo.png' alt='ExonView3D' />
            <span className='ev3d-brand'>ExonView3D <span className='ev3d-dim'>-</span> Exon resolved structures</span></div>

        <form className='ev3d-search' onSubmit={e => { e.preventDefault(); if (query.trim()) search(query); }}>
            <input value={query} placeholder='Gene name or NCBI Gene ID (e.g. TP53, 7157)' onChange={e => setQuery(e.target.value)} />
            <select value={organism} onChange={e => setOrganism(e.target.value)}>
                {organisms.map(o => <option key={o.name} value={o.name}>{o.name}</option>)}
            </select>
            <button type='submit' className='ev3d-primary' disabled={!!busy || !query.trim()}>Search</button>
        </form>
        <div className='ev3d-chips'>
            {['TP53', 'BRCA1', 'EGFR', '7175'].map(g => <button key={g} className='ev3d-link' disabled={!!busy}
                onClick={() => { setQuery(g); search(g); }}>{g}</button>)}
        </div>

        {busy && <div className='ev3d-busy'><span className='ev3d-spin' />{busy}</div>}
        {error && <div className='ev3d-error'>{error}<button className='ev3d-x' onClick={() => setError(null)}>Dismiss</button></div>}
        {info && !error && <div className='ev3d-info'>{info}<button className='ev3d-x' onClick={() => setInfo(null)}>Dismiss</button></div>}

        {mapping && <div className='ev3d-summarycard'>
            <div className='ev3d-summarycard-title'>{mapping.gene.symbol}</div>
            {summaryText(mapping).map((t, i) => <div key={i}>{t}</div>)}
            {mapping.uniprot_error && <div className='ev3d-warn-text'>UniProt: {mapping.uniprot_error}</div>}
        </div>}

        {mapping && <div className='ev3d-tabs'>
            <button className={tab === 'explore' ? 'ev3d-tab-on' : ''} onClick={() => setTab('explore')}>Explore</button>
            <button className={tab === 'superimpose' ? 'ev3d-tab-on' : ''} onClick={() => setTab('superimpose')}>
                Superimpose{layers.length > 1 ? ` (${layers.length})` : ''}</button>
        </div>}

        {mapping && tab === 'explore' && <>
            <div className='ev3d-subhead'>RefSeq isoforms</div>
            <IsoformPicker mapping={mapping} loaded={layers.map(l => l.detail.transcript.transcript_id)} current={tid} busy={!!busy} onPick={pick} />
            <div className='ev3d-note ev3d-dim'>Click an isoform to load its best structure. Structures that are already loaded stay in the scene.</div>

            <div className='ev3d-subhead'>Loaded structures</div>
            <LoadedStrip layers={layers} activeKey={activeKey} onActive={activate} onVisible={setVisible} onRemove={removeLayer} />

            {layers.length > 0 && <div className='ev3d-toolbar'>
                <div className='ev3d-toolrow'><span className='ev3d-dim'>Show</span>
                    <label><input type='checkbox' checked={groups.ligands} onChange={e => setGroup('ligands', e.target.checked)} />Ligands</label>
                    <label><input type='checkbox' checked={groups.otherChains} onChange={e => setGroup('otherChains', e.target.checked)} />Other chains</label>
                    <label><input type='checkbox' checked={groups.unmapped} onChange={e => setGroup('unmapped', e.target.checked)} />Residues outside the exons</label>
                </div>
                {multi && <div className='ev3d-toolrow'><span className='ev3d-dim'>Colour structures</span>
                    <div className='ev3d-seg'>
                        {([['structure', 'By structure'], ['shared', 'Shared or not'], ['exon', 'By exon']] as [CompareColour, string][]).map(([k, t]) =>
                            <button key={k} className={compareColour === k ? 'ev3d-on' : ''} onClick={() => setCompareColour(k)}>{t}</button>)}
                    </div></div>}
                {ok && <div className='ev3d-toolrow'><span className='ev3d-dim'>{multi ? 'Active structure' : 'Colour'} by</span>
                    <div className='ev3d-seg'>
                        <button className={colorBy === 'exon' ? 'ev3d-on' : ''} onClick={() => setColorBy('exon')}>Exons</button>
                        {TRACK_ORDER.map(t => <button key={t} className={colorBy === t ? 'ev3d-on' : ''} disabled={!availableTracks.includes(t)}
                            onClick={() => setColorBy(t)} title={domains ? domains.tracks[t].origin || domains.tracks[t].message : ''}>{t}</button>)}
                    </div></div>}
            </div>}

            {layers.length > 0 && <div className='ev3d-selbar'>
                <b>Selection</b>
                <span>{selIds.length ? `${selIds.length} exon${selIds.length === 1 ? '' : 's'}: ${selIds.map(id => id.split('.')[3]).join(', ')}`
                    : selDomain ? 'a domain' : 'nothing selected'}</span>
                <button disabled={!selIds.length && !selDomain} onClick={clearSelection}>Clear selection</button>
                <button onClick={selectAll}>Select all</button>
                <button disabled={!selIds.length} onClick={invert}>Invert</button>
                <button disabled={!selIds.length} onClick={zoomSelection}>Zoom to selection</button>
                <button onClick={() => { clearSelection(); scene.current!.resetCamera(); }}>Reset view</button>
            </div>}
            {layers.length > 0 && <div className='ev3d-note ev3d-dim'>Click an exon in a track, the sequence or a table to select it; click again to deselect; Shift and click selects a range; Esc clears.
                Everything else in the 3D view fades.</div>}

            <Section title='Isoform mappings' right={<button onClick={exportMapping}>Save table</button>}>
                <div className='ev3d-note ev3d-dim'>One line per isoform: the best UniProt match (100 % identity and coverage when there is one, otherwise the closest) and the best structure.</div>
                <MappingTable mapping={mapping} current={tid} onSelect={pick} structures={allStructuresOf} onOpen={listStructures} onLoad={loadFor} />
                {mapping.skipped_transcripts.map(s => <div key={s.transcript_id} className='ev3d-warn-text'>Skipped {s.transcript_id}: {s.message}</div>)}
                <ChecksLine checks={mapping.checks} label='Number checks' />
            </Section>

            {detail && <Section title='Isoform information'>
                {contexts.map(c => <Block key={c.key || 'bare'} {...blockProps(c)}>
                    <IsoformInfo detail={c.detail} row={rowOf(c.detail.transcript.transcript_id)} />
                    <ChecksLine checks={c.detail.checks} label='Isoform checks' />
                </Block>)}
            </Section>}

            {activeStructures && <Section title='Structures'>
                <StructureTable structures={activeStructures} busy={!!busy} shown={shownKeys} onLoad={onLoadStructure} />
                <ChecksLine checks={activeStructures.checks} label='Structure checks' />
            </Section>}

            {detail && <Section title='Sequence and exons'
                right={<span><button onClick={exportExons}>Save exons</button> <button disabled={!domains} onClick={exportDomains}>Save domains</button></span>}>
                {contexts.map(c => <Block key={c.key || 'bare'} {...blockProps(c)}>
                    {summaryTiles(c)}
                    {c.domains && <div className='ev3d-trackinfo'>
                        {TRACK_ORDER.map(t => {
                            const tr = c.domains!.tracks[t];
                            return <span key={t} title={tr.origin || tr.message}>
                                <Chip kind={tr.status === 'ok' ? (tr.approximate ? 'warn' : 'ok') : tr.status === 'error' ? 'bad' : 'muted'}>
                                    {t} {tr.status === 'ok' ? tr.domains.length : tr.status === 'none' ? '0' : tr.status === 'error' ? 'error' : 'n/a'}{tr.approximate ? ' (projected)' : ''}</Chip>{' '}</span>;
                        })}
                    </div>}
                    <TrackViewer detail={c.detail} evalByExon={c.evalByExon} domains={c.domains}
                        runs={c.ok ? c.runs : null} structureLabel={c.label} selected={selFor(c)} hover={hoverFor(c)}
                        onSelectExon={onSel(c)} onSelectDomain={k => selectDomainIn(c, k)} onHoverExon={onHov(c)}
                        onHoverDomain={k => { if (c.active) hoverDomain(k); }} />
                    <SequenceView detail={c.detail} evalByExon={c.evalByExon} selected={selFor(c).exons} hover={hoverFor(c).exons[0] ?? null}
                        onSelect={onSel(c)} onHover={onHov(c)} />
                    <ExonTable detail={c.detail} evalByExon={c.evalByExon} selected={selFor(c).exons} hover={hoverFor(c).exons[0] ?? null}
                        onSelect={onSel(c)} onHover={onHov(c)} />
                </Block>)}
            </Section>}

            {contexts.some(c => c.domains && c.domains.domains.length > 0) && <Section title='Domains and the exons that form them'>
                <div className='ev3d-note ev3d-dim'>Numbers are exon ordinals; * means only part of that exon lies in the domain. G, A and F are constitutive, alternate and facultative exons (EUID block II).
                    Exons total is the number of exons with at least one residue in the domain and is the denominator of the frequencies (count / total). Click a row to select the domain in 3D.</div>
                {contexts.filter(c => c.domains && c.domains.domains.length > 0).map(c => <Block key={c.key || 'bare'} {...blockProps(c)}>
                    <DomainTable detail={c.detail} domains={c.domains!} selected={selFor(c)} hover={hoverFor(c)}
                        onSelectDomain={k => selectDomainIn(c, k)} onHoverDomain={k => { if (c.active) hoverDomain(k); }} onSelectExon={onSel(c)} />
                    <ChecksLine checks={c.domains!.checks} label='Domain checks' />
                </Block>)}
            </Section>}

            {detail && <Section title='UniProt to PDB alignment (SIFTS)'>
                {pdbShown ? <>
                    {evaluation!.alignment && <div className='ev3d-note'>Alignment used for the exon status: source {evaluation!.alignment.source},
                        {' '}{evaluation!.alignment.rows} residues, {evaluation!.alignment.observed} observed. It is fixed in <code>{evaluation!.alignment.file}</code>.</div>}
                    <SiftsView result={sifts} busy={!!busy} source={siftsSource} onSource={setSiftsSource} onLoad={loadSifts}
                        downloadUrl={detail && evaluation ? api.siftsUrl(detail.gene.gene_id, detail.transcript.transcript_id, evaluation.id, evaluation.chain, siftsSource) : null} />
                </> : <div className='ev3d-note'>SIFTS alignments exist for PDB entries. Make a PDB structure the active one to see its alignment.</div>}
            </Section>}

            {detail && <Section title='ENACTdb records'>
                <EnactPanel gene={geneOf(mapping, detail)} tid={tid} busy={!!busy} />
            </Section>}
        </>}

        {mapping && tab === 'superimpose' && <>
            <LoadedStrip layers={layers} activeKey={activeKey} onActive={activate} onVisible={setVisible} onRemove={removeLayer} />
            <SuperimposeTab layers={layers} isoforms={mapping.isoforms} aKey={aKey} bKey={bKey} onA={setAKey} onB={setBKey}
                method={method} onMethod={setMethod} compareColour={compareColour} onCompareColour={setCompareColour}
                busy={!!busy} result={result} onSuperpose={superpose} onReset={resetPositions}
                selectedIds={idSet} onToggleExon={id => toggleExon(id, null, false)} onHoverExon={hoverExonId}
                onAddIsoform={id => run('Loading ' + id + '...', () => loadIsoform(mapping, id))} />
        </>}

        {about && <div className='ev3d-foot ev3d-dim'>ExonView3D {about.version}. Data are kept in {about.data_dir}</div>}

        {!mapping && !busy && <div className='ev3d-note ev3d-welcome'>
            Search a gene to map its RefSeq isoforms to UniProt isoforms and PDB entries, then colour the 3D structure by exon or domain.
            Structures of different isoforms can be loaded together and superimposed in the Superimpose tab.
            All other Mol* tools stay available on the structures.
        </div>}
    </div>;
}
