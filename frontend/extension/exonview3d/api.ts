import { Evaluation, GeneMapping, IsoformDetail, Structures } from './types';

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
    structures: (gene: string, tid: string, evaluate?: string) =>
        get<Structures>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/structures` + (evaluate ? `?evaluate=${q(evaluate)}` : '')),
    evaluate: (gene: string, tid: string, source: string, id: string, chain: string | null) =>
        get<Evaluation>(`/api/v3/gene/${q(gene)}/isoform/${q(tid)}/evaluate?source=${q(source)}&id=${q(id)}`
            + (chain ? `&chain=${q(chain)}` : '')),
};
