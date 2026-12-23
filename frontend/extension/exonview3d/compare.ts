/**
 * Exon-aware comparison of loaded structures (pure functions, no Mol* imports).
 *
 * Residues of two structures correspond when they are the same residue of the same exon: ENACTdb gives
 * an exon (EUID) one amino-acid sequence wherever it occurs, so residue k of exon E in isoform A is
 * residue k of exon E in isoform B. Only residues observed in both structures are paired.
 */

import { Evaluation, ExonStatus, IsoformDetail } from './types';

/** One colour per loaded structure (the first is the reference), and the accent for exons that are not in every structure. */
export const LAYER_COLOURS = ['#3a6ea5', '#e07b39', '#2a9d8f', '#8e5ea2', '#b08900', '#c2547a'];
export const UNIQUE_COLOUR = '#d62839';
export type CompareColour = 'structure' | 'shared' | 'exon';

export type Vec = [number, number, number];
export type Matrix = ArrayLike<number>;           // 4x4, column-major (Mol* Mat4)

export interface LayerData { key: string, label: string, detail: IsoformDetail, evaluation: Evaluation }

/** exon id -> residue offset inside the exon -> structure residue (label_asym_id:label_seq_id) */
export type ExonResidues = Map<string, Map<number, string>>;

export const residueKey = (asym: string, seq: number) => `${asym}:${seq}`;

export function exonResidues(detail: IsoformDetail, evaluation: Evaluation): ExonResidues {
    const out: ExonResidues = new Map();
    const start = new Map(detail.exons.map(e => [e.exon_id, e.protein_start]));
    for (const ev of evaluation.exons || []) {
        const first = start.get(ev.exon_id);
        if (first === undefined) continue;
        const m = new Map<number, string>();
        for (const s of ev.segments) {
            for (let p = s.protein_start; p <= s.protein_end; p++) {
                m.set(p - first, residueKey(s.label_asym_id, s.start + (p - s.protein_start)));
            }
        }
        out.set(ev.exon_id, m);
    }
    return out;
}

export interface Pair { exon_id: string, offset: number, ref: string, other: string }

/** Residue pairs of two structures; `only` restricts them to some exons (by exon id). */
export function pairResidues(ref: ExonResidues, other: ExonResidues, only?: Set<string> | null): Pair[] {
    const pairs: Pair[] = [];
    ref.forEach((refMap, exon_id) => {
        if (only && !only.has(exon_id)) return;
        const otherMap = other.get(exon_id);
        if (!otherMap) return;
        refMap.forEach((refKey, offset) => {
            const otherKey = otherMap.get(offset);
            if (otherKey !== undefined) pairs.push({ exon_id, offset, ref: refKey, other: otherKey });
        });
    });
    return pairs;
}

export function applyMatrix(m: Matrix, p: Vec): Vec {
    return [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ];
}

export const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export interface ExonRmsd { n: number, rmsd: number | null }

/** RMSD of the paired C-alpha atoms per exon (and overall) after moving `other` by `matrix`. */
export function rmsdByExon(
    pairs: Pair[], refCa: Map<string, Vec>, otherCa: Map<string, Vec>, matrix: Matrix,
): { total: ExonRmsd, byExon: Map<string, ExonRmsd> } {
    const sums = new Map<string, { n: number, sq: number }>();
    let n = 0, sq = 0;
    for (const pr of pairs) {
        const a = refCa.get(pr.ref), b = otherCa.get(pr.other);
        if (!a || !b) continue;
        const t = applyMatrix(matrix, b);
        const d = (a[0] - t[0]) ** 2 + (a[1] - t[1]) ** 2 + (a[2] - t[2]) ** 2;
        const e = sums.get(pr.exon_id) || { n: 0, sq: 0 };
        e.n++; e.sq += d; sums.set(pr.exon_id, e);
        n++; sq += d;
    }
    const byExon = new Map<string, ExonRmsd>();
    sums.forEach((v, k) => byExon.set(k, { n: v.n, rmsd: Math.sqrt(v.sq / v.n) }));
    return { total: { n, rmsd: n ? Math.sqrt(sq / n) : null }, byExon };
}

/** Per exon of the union of all layers: 'absent' when the isoform of a layer does not contain the exon. */
export type Presence = ExonStatus | 'absent';

export interface MatrixRow { exon_id: string, ordinal: string, prevalence: string, presence: Presence[], lengths: (number | null)[] }

export function presenceMatrix(layers: LayerData[]): MatrixRow[] {
    const all = new Map<string, { exon_id: string, ordinal: string, prevalence: string }>();
    for (const l of layers) {
        for (const e of l.detail.exons) {
            if (!all.has(e.exon_id)) all.set(e.exon_id, {
                exon_id: e.exon_id, ordinal: String(e.euid.ordinal ?? ''), prevalence: e.euid.prevalence ?? '',
            });
        }
    }
    const rows: MatrixRow[] = [];
    all.forEach(info => {
        rows.push({
            ...info,
            presence: layers.map(l => {
                const e = l.detail.exons.find(x => x.exon_id === info.exon_id);
                if (!e) return 'absent';
                const ev = (l.evaluation.exons || []).find(x => x.exon_id === info.exon_id);
                return ev ? ev.status : 'missing';
            }),
            lengths: layers.map(l => l.detail.exons.find(x => x.exon_id === info.exon_id)?.protein_length ?? null),
        });
    });
    const num = (s: string) => (Number.isFinite(parseInt(s)) ? parseInt(s) : 1e6);
    rows.sort((a, b) => num(a.ordinal) - num(b.ordinal) || a.exon_id.localeCompare(b.exon_id));
    return rows;
}


// ---- the two superposition methods ------------------------------------------------------------

export type SuperMethod = 'end-to-end' | 'constitutive';

export const CONSTITUTIVE_CLASSES = ['G', 'F'];     // constitutive and facultative exons; alternate (A) exons are left out

/** Exons that both isoforms contain with the same exon id (so the same amino-acid sequence) and that are G or F in ENACT. */
export function constitutiveExonIds(a: LayerData, b: LayerData): Set<string> {
    const inB = new Map(b.detail.exons.map(e => [e.exon_id, e]));
    const out = new Set<string>();
    for (const e of a.detail.exons) {
        const other = inB.get(e.exon_id);
        if (!other) continue;
        if (CONSTITUTIVE_CLASSES.includes(String(e.euid.prevalence)) && CONSTITUTIVE_CLASSES.includes(String(other.euid.prevalence))) out.add(e.exon_id);
    }
    return out;
}

/** Observed residue of each isoform position: protein position -> label_asym_id:label_seq_id. */
export function positionKeys(evaluation: Evaluation): Map<number, string> {
    const out = new Map<number, string>();
    for (const ev of evaluation.exons || []) {
        for (const s of ev.segments) {
            for (let p = s.protein_start; p <= s.protein_end; p++) out.set(p, residueKey(s.label_asym_id, s.start + (p - s.protein_start)));
        }
    }
    return out;
}

/** Residue pairs from an end-to-end alignment of the two isoforms (positions i of A and j of B). Only residues observed in both. */
export function alignedPairs(a: LayerData, b: LayerData, alignment: number[][]): Pair[] {
    const ka = positionKeys(a.evaluation), kb = positionKeys(b.evaluation);
    const owner = new Map<number, { id: string, start: number }>();
    for (const e of a.detail.exons) for (let p = e.protein_start; p <= e.protein_end; p++) owner.set(p, { id: e.exon_id, start: e.protein_start });
    const pairs: Pair[] = [];
    for (const [i, j] of alignment) {
        const x = ka.get(i), y = kb.get(j), o = owner.get(i);
        if (x && y && o) pairs.push({ exon_id: o.id, offset: i - o.start, ref: x, other: y });
    }
    return pairs;
}
