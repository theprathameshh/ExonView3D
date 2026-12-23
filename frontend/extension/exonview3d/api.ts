import { AlignResult, DomainResult, EnactExport, Evaluation, GeneMapping, IsoformDetail, SiftsResult, Structures } from './types';

declare const window: any;

function base(): string {
    return (typeof window !== 'undefined' && window.EV3D_API_BASE) || '';
}

async function get<T>(path: string): Promise<T> {
    let response: Response;
    try {
        response = await fetch(base() + path);
    } catch (e: any) {
        throw new Error('The ExonView3D server could not be reached. Is it still running?');
    }
    let body: any = null;
    try { body = await response.json(); } catch { /* not JSON */ }
    if (!response.ok) {
        const err = body && body.error;
        throw new Error(err ? [err.message, err.hint].filter(Boolean).join(' ') : `Server error ${response.status}`);
    }
    return body as T;
}

const q = encodeURIComponent;

export const api = {
    organisms: () => get<{ organisms: { name: string, taxid: number }[] }>('/api/v3/organisms'),
    gene: (query: string, organism: string) =>
        get<GeneMapping>(`/api/v3/gene?q=${q(query)}&organism=${q(organism)}`),
    isoform: (gene: string, tid: string) =>
        get<IsoformDetail>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}`),
    allStructures: (gene: string, tid: string) =>
        get<Structures>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/structures?full=1`),
    structures: (gene: string, tid: string, evaluate?: string) =>
        get<Structures>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/structures` + (evaluate ? `?evaluate=${q(evaluate)}` : '')),
    domains: (gene: string, tid: string, source: string, id: string | null, chain: string | null) =>
        get<DomainResult>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/domains?source=${q(source)}`
            + (id ? `&id=${q(id)}` : '') + (chain ? `&chain=${q(chain)}` : '')),
    sifts: (gene: string, tid: string, id: string, chain: string | null, source: string) =>
        get<SiftsResult>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/sifts?id=${q(id)}&source=${q(source)}`
            + (chain ? `&chain=${q(chain)}` : '')),
    siftsUrl: (gene: string, tid: string, id: string, chain: string | null, source: string) =>
        `${base()}/api/v3/gene/${q(gene)}/isoform/${q(tid)}/sifts?id=${q(id)}&source=${q(source)}&format=tsv`
            + (chain ? `&chain=${q(chain)}` : ''),
    align: (geneA: string, tidA: string, geneB: string, tidB: string) =>
        get<AlignResult>(`/api/v3/align?gene_a=${q(geneA)}&tid_a=${q(tidA)}&gene_b=${q(geneB)}&tid_b=${q(tidB)}`),
    enact: (gene: string, tid?: string) =>
        get<EnactExport>(`/api/v3/gene/${q(gene)}/` + (tid ? `isoform/${q(tid)}/` : '') + 'enact?raw=0'),
    enactUrl: (gene: string, tid: string | null, query: string) =>
        `${base()}/api/v3/gene/${q(gene)}/` + (tid ? `isoform/${q(tid)}/` : '') + `enact?${query}`,
    info: () => get<{ version: string, data_dir: string }>('/api/v3/info'),
    evaluate: (gene: string, tid: string, source: string, id: string, chain: string | null) =>
        get<Evaluation>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/evaluate?source=${q(source)}&id=${q(id)}`
            + (chain ? `&chain=${q(chain)}` : '')),
};
