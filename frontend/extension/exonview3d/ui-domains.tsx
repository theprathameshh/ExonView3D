import * as React from 'react';
import { DomainRelation, DomainResult, IsoformDetail, SiftsResult, TrackName } from './types';
import { pct, ranges, rgba } from './ui-common';
import { domainKey, Sel } from './ui-tracks';

const { useState } = React;

export const TRACK_ORDER: TrackName[] = ['ECOD', 'TED', 'Pfam'];

/* ------------------------------------------------------------------ */
/* Domain table: which exons form a domain                             */
/* ------------------------------------------------------------------ */

const freq = (v: number | null) => (v === null ? '-' : v.toFixed(3));

export function DomainTable(props: {
    detail: IsoformDetail, domains: DomainResult, selected: Sel, hover: Sel,
    onSelectDomain: (key: string) => void, onHoverDomain: (key: string | null) => void,
    onSelectExon: (i: number) => void,
}) {
    const exonByid = new Map(props.detail.exons.map(e => [e.exon_id, e]));
    const rows: DomainRelation[] = props.domains.domains;
    if (!rows.length) return <div className='ev3d-note'>No domain annotation for this isoform.</div>;
    return <div className='ev3d-scroll ev3d-tall'>
        <table className='ev3d-table'>
            <thead><tr>
                <th>Track</th><th>Domain</th><th>Residues</th><th title='exons that contribute residues; * = only part of the exon'>Exons</th>
                <th title='number of exons with at least one residue in the domain (denominator of the frequencies)'>Exons total</th>
                <th title='constitutive exons in the domain'>G</th><th title='alternate exons in the domain'>A</th>
                <th title='facultative exons in the domain'>F</th>
                <th title='G count / total exons'>G freq.</th><th title='A count / total exons'>A freq.</th>
                <th title='F count / total exons'>F freq.</th>
                <th title='observed in the structure'>Obs. %</th>
            </tr></thead>
            <tbody>
                {rows.map(d => {
                    const key = domainKey(d.source, d.id);
                    const cls = (key === props.selected.domain ? 'ev3d-current ' : '') + (key === props.hover.domain ? 'ev3d-hover' : '');
                    return <tr key={key} className={cls} onClick={() => props.onSelectDomain(key)}
                        onMouseEnter={() => props.onHoverDomain(key)} onMouseLeave={() => props.onHoverDomain(null)}
                        title={`${d.relation}, ${d.length} aa`}>
                        <td><span className='ev3d-swatch' style={{ background: d.colour }} /> {d.source}</td>
                        <td>{d.label}<div className='ev3d-dim'>{d.relation}</div></td>
                        <td>{ranges(d.segments)} <span className='ev3d-dim'>{d.length}</span></td>
                        <td>{d.exons.map(x => {
                            const exon = exonByid.get(x.exon_id);
                            return <span key={x.exon_id} className='ev3d-exonchip'
                                style={{ background: exon ? rgba(exon.colour, x.whole_exon ? 1 : 0.55) : '#ccc' }}
                                title={`${x.overlap} aa = ${x.exon_percent} % of the exon, ${x.domain_percent} % of the domain`}
                                onClick={e2 => { e2.stopPropagation(); exon && props.onSelectExon(exon.index); }}>
                                {exon ? String(exon.euid.ordinal) : '?'}{x.whole_exon ? '' : '*'}</span>;
                        })}</td>
                        <td>{d.prevalence.total}</td>
                        <td>{d.prevalence.G.count}</td><td>{d.prevalence.A.count}</td><td>{d.prevalence.F.count}</td>
                        <td>{freq(d.prevalence.G.frequency)}</td><td>{freq(d.prevalence.A.frequency)}</td><td>{freq(d.prevalence.F.frequency)}</td>
                        <td>{d.observed_percent === null || d.observed_percent === undefined ? '-' : pct(d.observed_percent)}</td>
                    </tr>;
                })}
            </tbody>
        </table>
    </div>;
}

/* ------------------------------------------------------------------ */
/* SIFTS alignment                                                     */
/* ------------------------------------------------------------------ */

export function SiftsView(props: {
    result: SiftsResult | null, busy: boolean, source: string, downloadUrl: string | null,
    onSource: (s: string) => void, onLoad: () => void,
}) {
    const [all, setAll] = useState(false);
    const r = props.result;
    return <>
        <div className='ev3d-filter'>
            <select value={props.source} onChange={e => props.onSource(e.target.value)}>
                <option value='auto'>source: auto</option><option value='xml'>source: SIFTS XML</option>
                <option value='api'>source: PDBe API</option>
            </select>
            <button disabled={props.busy} onClick={props.onLoad}>{r ? 'reload' : 'show alignment'}</button>
            {props.downloadUrl && <a href={props.downloadUrl}>download TSV</a>}
        </div>
        {r && <>
            <div className='ev3d-note'>
                {r.meta.pdb_id} chain {r.meta.chain || 'all'} - UniProt {r.meta.accession}, source {r.meta.source}
                {r.meta.sifts_release ? ` (SIFTS ${r.meta.sifts_release})` : ''}, {r.meta.rows} residues, {r.meta.observed} observed,
                {' '}{r.meta.identical} identical.<br />
                <span className='ev3d-dim'>Fixed: saved as {r.file} and reused unchanged ({r.meta.built}). Use --refresh to rebuild.</span>
            </div>
            <div className='ev3d-scroll ev3d-tall'>
                <table className='ev3d-table ev3d-mini'>
                    <thead><tr>{['UniProt', 'aa', 'chain', 'asym', 'label', 'author', 'aa', 'obs', 'same'].map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
                    <tbody>
                        {(all ? r.rows : r.rows.slice(0, 200)).map((row, i) => <tr key={i} className={row[10] === 0 ? 'ev3d-dim' : ''}>
                            <td>{row[1]}</td><td>{row[2]}</td><td>{row[4]}</td><td>{row[5]}</td><td>{row[6]}</td>
                            <td>{row[7]}{row[8]}</td><td>{row[9]}</td><td>{row[10] ? 'yes' : '-'}</td><td>{row[11] ? 'yes' : 'no'}</td>
                        </tr>)}
                    </tbody>
                </table>
            </div>
            {r.rows.length > 200 && !all && <button onClick={() => setAll(true)}>show all {r.rows.length} rows</button>}
        </>}
    </>;
}
