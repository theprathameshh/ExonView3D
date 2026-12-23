import * as React from 'react';
import { api } from './api';
import { EnactExport } from './types';
import { Chip } from './ui-common';

const TABLES = ['gene', 'domain_codes', 'transcripts', 'transcript_exon_regions', 'exons',
    'exon_sequences_per_transcript', 'transcript_domains', 'transcript_secondary_structure'];

/** Everything ENACTdb gives for the gene and the isoform, with downloads (JSON and tables). */
export function EnactPanel(props: { gene: string, tid: string | null, busy: boolean }) {
    const [data, setData] = React.useState<EnactExport | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [wait, setWait] = React.useState(false);

    React.useEffect(() => { setData(null); setError(null); }, [props.gene, props.tid]);

    const load = async () => {
        setWait(true); setError(null);
        try { setData(await api.enact(props.gene, props.tid || undefined)); } catch (e: any) { setError(e.message || String(e)); }
        setWait(false);
    };

    const t = data && data.transcripts[0];
    return <>
        <div className='ev3d-note'>
            The complete ENACTdb record, decoded and not reduced: every field of the gene, the transcript and each exon (EUID blocks, amino acids,
            genomic and coding coordinates, weighted inclusion frequency, domain / disorder / secondary-structure sequences per transcript, the
            transcripts each exon belongs to). <code>exonview3d enact {props.gene}</code> writes the same files from the terminal.
        </div>
        <button className='ev3d-primary' disabled={wait || props.busy} onClick={load}>{data ? 'Reload' : 'Show for this isoform'}</button>
        <div className='ev3d-subhead'>Download</div>
        <div className='ev3d-btnlist'>
            <a className='ev3d-btn' href={api.enactUrl(props.gene, props.tid, 'download=1')}>JSON, this isoform (with the raw record)</a>
            <a className='ev3d-btn' href={api.enactUrl(props.gene, null, 'download=1')}>JSON, whole gene</a>
            {TABLES.map(n => <a key={n} className='ev3d-btn' href={api.enactUrl(props.gene, props.tid, `format=tsv&table=${n}`)}>Table, {n}</a>)}
        </div>
        {error && <div className='ev3d-error'>{error}</div>}
        {data && t && <>
            <div className='ev3d-note'>
                ENACTdb checks: <Chip kind={data.checks.failed ? 'bad' : 'ok'}>{data.checks.passed} passed, {data.checks.failed} failed</Chip>
                {data.checks.items.filter(i => !i.ok).map(i => <div key={i.check} className='ev3d-warn-text'>{i.check} ({i.message})</div>)}
            </div>
            <table className='ev3d-kv'><tbody>
                {Object.entries(t.fields).filter(([k]) => k !== 'exonsRegion').map(([k, v]) =>
                    <tr key={k}><th>{k}</th><td>{String(v)}</td></tr>)}
                <tr><th>exonsRegion</th><td className='ev3d-mono'>{t.fields.exonsRegion}</td></tr>
                <tr><th>exon regions (all, incl. UTR)</th><td>{t.regions.length}</td></tr>
                <tr><th>G/A/F listed, counted</th><td>{JSON.stringify(t.exon_prevalence_counts)}, {JSON.stringify(t.exon_prevalence_counted_from_regions)}
                    {t.intron_retention_regions ? ` (+${t.intron_retention_regions} intron-retention)` : ''}</td></tr>
            </tbody></table>
            <div className='ev3d-scroll ev3d-tall'><table className='ev3d-table'>
                <thead><tr><th>Exon</th><th>Region</th><th>Flag</th><th>Extra</th><th>aa</th><th>WIF</th><th>Genomic raw</th><th>Coding</th><th>In transcripts</th></tr></thead>
                <tbody>{t.regions.map((r: any) => {
                    const e = data.exons.find((x: any) => x.exon_id === r.exon_id);
                    return <tr key={r.order} title={e ? e.amino_acids || '' : ''}>
                        <td><code>{r.exon_id}</code></td><td>{r.protein_start}-{r.protein_end}</td><td>{String(r.flag)}</td><td>{r.extra_fields.join(',')}</td>
                        <td>{e ? e.length : ''}</td><td>{e ? String(e.weighted_inclusion_frequency) : ''}</td>
                        <td>{e ? `${e.genomic.raw_start}-${e.genomic.raw_end}` : ''}</td><td>{e ? `${e.genomic.coding_start}-${e.genomic.coding_end}` : ''}</td>
                        <td>{e ? e.in_transcripts.length : ''}</td>
                    </tr>;
                })}</tbody>
            </table></div>
        </>}
    </>;
}
