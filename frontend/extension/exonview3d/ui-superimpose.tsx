import * as React from 'react';
import { CompareColour, ExonRmsd, LayerData, Presence, SuperMethod, UNIQUE_COLOUR, presenceMatrix } from './compare';
import { AlignResult, IsoformRow } from './types';
import { download, pct, rgba } from './ui-common';

export interface LayerView extends LayerData { visible: boolean, colour: string }

export interface SuperResult {
    method: SuperMethod, aKey: string, bKey: string,
    fit: { rmsd: number, n: number } | null,          // residues used and their RMSD
    exonsUsed: string[], alignment: AlignResult | null,
    total: ExonRmsd, byExon: Map<string, ExonRmsd>,   // all residues the two structures share by exon, after the fit
    message: string | null,
}

const CODE: Record<Presence, string> = { complete: 'C', partial: 'P', missing: 'M', absent: '-' };
const TITLE: Record<Presence, string> = {
    complete: 'complete: every residue observed and identical', partial: 'partial', missing: 'in the isoform, not observed in the structure',
    absent: 'not in this isoform',
};

/** The structures that are in the scene: visibility, removal, and which one the sections describe. */
export function LoadedStrip(props: {
    layers: LayerView[], activeKey: string | null, onActive: (key: string) => void,
    onVisible: (key: string, v: boolean) => void, onRemove: (key: string) => void,
}) {
    if (!props.layers.length) return <div className='ev3d-note ev3d-dim'>No structure is loaded.</div>;
    return <div className='ev3d-loaded'>
        {props.layers.map(l => <div key={l.key} className={'ev3d-loaded-item' + (l.key === props.activeKey ? ' ev3d-loaded-on' : '') + (l.visible ? '' : ' ev3d-loaded-off')}>
            <input type='checkbox' checked={l.visible} title='Show or hide this structure' onChange={e => props.onVisible(l.key, e.target.checked)} />
            <i style={{ background: l.colour }} />
            <button className='ev3d-loaded-name' title='Describe this structure in the sections below' onClick={() => props.onActive(l.key)}>{l.label}</button>
            <button className='ev3d-x' title='Remove this structure from the scene' onClick={() => props.onRemove(l.key)}>Remove</button>
        </div>)}
    </div>;
}

export function SuperimposeTab(props: {
    layers: LayerView[], isoforms: IsoformRow[], aKey: string | null, bKey: string | null,
    onA: (k: string) => void, onB: (k: string) => void,
    method: SuperMethod, onMethod: (m: SuperMethod) => void,
    compareColour: CompareColour, onCompareColour: (m: CompareColour) => void,
    busy: boolean, result: SuperResult | null, onSuperpose: () => void, onReset: () => void,
    selectedIds: Set<string>, onToggleExon: (id: string) => void, onHoverExon: (id: string | null) => void,
    onAddIsoform: (tid: string) => void,
}) {
    const { layers, result } = props;
    const a = layers.find(l => l.key === props.aKey) || null;
    const b = layers.find(l => l.key === props.bKey) || null;
    const [pick, setPick] = React.useState('');
    const loadedTids = new Set(layers.map(l => l.detail.transcript.transcript_id));
    const addable = props.isoforms.filter(r => r.structure.source && !loadedTids.has(r.transcript_id));
    const sameIsoform = !!a && !!b && a.detail.transcript.transcript_id === b.detail.transcript.transcript_id;
    const ready = !!a && !!b && a.key !== b.key;

    const pair = a && b ? [a, b] : layers;
    const matrix = React.useMemo(() => presenceMatrix(pair), [a, b, layers]);

    const exportTsv = () => {
        const head = ['exon', 'ordinal', 'prevalence'];
        pair.forEach(l => head.push(`${l.label}: status`, `${l.label}: length`));
        head.push('paired_residues', 'rmsd_A');
        const lines = [head.join('\t')];
        matrix.forEach(row => {
            const r = result?.byExon.get(row.exon_id);
            const cells: (string | number)[] = [row.exon_id, row.ordinal, row.prevalence];
            pair.forEach((_, i) => cells.push(row.presence[i], row.lengths[i] ?? ''));
            cells.push(r ? r.n : '', r && r.rmsd !== null ? r.rmsd.toFixed(3) : '');
            lines.push(cells.join('\t'));
        });
        download('exonview3d_superposition.tsv', lines.join('\n'));
    };

    const option = (m: SuperMethod, title: string, text: string) => <label className={'ev3d-option' + (props.method === m ? ' ev3d-option-on' : '')}>
        <input type='radio' name='ev3d-method' checked={props.method === m} onChange={() => props.onMethod(m)} />
        <span><b>{title}</b><br /><span className='ev3d-dim'>{text}</span></span>
    </label>;

    return <div className='ev3d-tabpane'>
        <div className='ev3d-step'><span className='ev3d-stepno'>1</span>Choose two structures</div>
        <div className='ev3d-two'>
            <label>Reference (stays in place)
                <select value={props.aKey || ''} onChange={e => props.onA(e.target.value)}>
                    <option value=''>select</option>
                    {layers.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
                </select></label>
            <label>Moves onto the reference
                <select value={props.bKey || ''} onChange={e => props.onB(e.target.value)}>
                    <option value=''>select</option>
                    {layers.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
                </select></label>
        </div>
        <div className='ev3d-addrow'>
            <select value={pick} onChange={e => setPick(e.target.value)}>
                <option value=''>Load the best structure of another isoform</option>
                {addable.map(r => <option key={r.transcript_id} value={r.transcript_id}>{r.transcript_id} ({r.protein_length} aa)</option>)}
            </select>
            <button disabled={!pick || props.busy} onClick={() => { props.onAddIsoform(pick); setPick(''); }}>Load</button>
        </div>
        {sameIsoform && <div className='ev3d-note ev3d-warn-text'>Both structures belong to the same isoform. Choose structures of two different RefSeq isoforms to compare isoforms.</div>}

        <div className='ev3d-step'><span className='ev3d-stepno'>2</span>Choose the superposition</div>
        <div className='ev3d-options'>
            {option('end-to-end', 'End to end',
                'Align the two full protein sequences (Needleman-Wunsch, global), then fit every aligned residue that is observed in both structures.')}
            {option('constitutive', 'Constitutive exons only',
                'Fit only residues of exons that both isoforms contain with the same exon identifier and that are constitutive (G) or facultative (F). Alternate (A) exons are not used.')}
        </div>

        <div className='ev3d-step'><span className='ev3d-stepno'>3</span>Superpose</div>
        <div className='ev3d-filter'>
            <button className='ev3d-primary' disabled={!ready || props.busy} onClick={props.onSuperpose}>Superpose</button>
            <button disabled={props.busy || !layers.length} onClick={props.onReset}>Reset positions</button>
        </div>

        {result && <div className='ev3d-resultcard'>
            <div className='ev3d-result-head'>{result.method === 'end-to-end' ? 'End to end (Needleman-Wunsch)' : 'Constitutive exons only (G and F)'}</div>
            {result.message && <div className='ev3d-warn-text'>{result.message}</div>}
            {result.fit && <div className='ev3d-tiles ev3d-tiles-3'>
                <div className='ev3d-tile'><b>{result.fit.rmsd.toFixed(2)} A</b><span>RMSD of the fit</span></div>
                <div className='ev3d-tile'><b>{result.fit.n}</b><span>C-alpha pairs used</span></div>
                <div className='ev3d-tile'><b>{result.exonsUsed.length}</b><span>exons used</span></div>
            </div>}
            {result.fit && result.total.rmsd !== null && <div className='ev3d-note'>
                Over all {result.total.n} residues the two structures share by exon, the RMSD is {result.total.rmsd.toFixed(2)} A.
                {result.alignment && <> The sequence alignment has {pct(result.alignment.identity)} % identity over {result.alignment.aligned} aligned residues.</>}
            </div>}
            {result.alignment && <div className='ev3d-note ev3d-dim'>{result.alignment.method}.</div>}
        </div>}

        {layers.length > 1 && <div className='ev3d-subhead'>Colours</div>}
        {layers.length > 1 && <>
            <div className='ev3d-seg'>
                {([['structure', 'By structure'], ['shared', 'Shared or not shared'], ['exon', 'By exon']] as [CompareColour, string][]).map(([k, t]) =>
                    <button key={k} className={props.compareColour === k ? 'ev3d-on' : ''} onClick={() => props.onCompareColour(k)}>{t}</button>)}
            </div>
            <div className='ev3d-legend'>
                {layers.map(l => <span key={l.key}><i style={{ background: l.colour }} />{l.label}</span>)}
                {props.compareColour === 'shared' && <span><i style={{ background: UNIQUE_COLOUR }} />exon missing from another structure</span>}
            </div>
        </>}

        {matrix.length > 0 && layers.length > 1 && <>
            <div className='ev3d-subhead'>Exons in the two structures</div>
            <div className='ev3d-note ev3d-dim'>Click a row to select that exon in every structure. C complete, P partial, M not observed, - not in the isoform.
                Numbers are the RMSD of the exon after the fit.
                <button style={{ float: 'right' }} onClick={exportTsv}>Save table</button></div>
            <div className='ev3d-scroll ev3d-tall'><table className='ev3d-table'>
                <thead><tr><th>Exon</th><th>Class</th>{pair.map(l => <th key={l.key} title={l.label}>{l.label.length > 18 ? l.label.slice(0, 17) + '...' : l.label}</th>)}<th>Used in fit</th></tr></thead>
                <tbody>
                    {matrix.map(row => {
                        const r = result?.byExon.get(row.exon_id);
                        const used = !!result && result.exonsUsed.includes(row.exon_id);
                        return <tr key={row.exon_id} className={'ev3d-clickrow' + (props.selectedIds.has(row.exon_id) ? ' ev3d-current' : '')}
                            onClick={() => props.onToggleExon(row.exon_id)} onMouseEnter={() => props.onHoverExon(row.exon_id)} onMouseLeave={() => props.onHoverExon(null)}>
                            <td><b>{row.ordinal}</b> <code>{row.exon_id}</code></td><td>{row.prevalence}</td>
                            {pair.map((l, i) => {
                                const e = l.detail.exons.find(x => x.exon_id === row.exon_id);
                                const p = row.presence[i];
                                return <td key={l.key} title={TITLE[p]}
                                    style={{ background: e ? rgba(e.colour, p === 'complete' ? 0.5 : p === 'partial' ? 0.3 : 0.1) : 'transparent' }}>
                                    {CODE[p]}{i > 0 && r && r.rmsd !== null ? ` ${r.rmsd.toFixed(2)}` : ''}
                                </td>;
                            })}
                            <td>{result ? (used ? 'yes' : 'no') : ''}</td>
                        </tr>;
                    })}
                </tbody>
            </table></div>
        </>}
    </div>;
}
