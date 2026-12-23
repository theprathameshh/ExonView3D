/** Shapes returned by the ExonView3D backend (/api/v3). */

export interface Candidate {
    accession: string, entry: string, reviewed: boolean, description?: string | null,
    length: number, identity: number, coverage: number, exact: boolean,
}

export interface Step1 {
    status: 'pass' | 'fail' | 'no_uniprot' | 'error',
    declared: { refseq_id: string, uniprot_isoform: string, entry: string } | null,
    declared_matches: boolean | null,
    best: Candidate | null, next?: Candidate | null, message: string,
}

export interface Check { check: string, ok: boolean, message: string }
export interface Checks { passed: number, failed: number, items: Check[] }

export interface PdbCandidate {
    pdb_id: string, chain_id: string, method?: string | null, method_class?: string, method_rank?: number,
    resolution?: number | null, rows_merged?: number,
    coverage?: number | null, unp_start?: number, unp_end?: number,
    evaluated?: boolean, status?: string, message?: string,
    coverage_percent?: number | null, identity_percent?: number | null,
    observed_residues?: number, counts?: Counts, pdbe_accession?: string,
}

export interface Step2 {
    status: 'available' | 'none' | 'skipped' | 'error', accession?: string, queried?: string,
    count?: number, entries?: number, by_method?: Record<string, number>,
    best?: { pdb_id: string, chain_id: string, coverage?: number, resolution?: number, method?: string },
    message: string,
}

export interface AfModel {
    model_id: string, accession: string, version?: number, length?: number, identity: number, coverage: number,
    exact: boolean, aligned?: number, identical?: number,
}

export interface Step3 {
    status: 'available' | 'approximate' | 'none' | 'skipped' | 'error', best?: AfModel, models?: AfModel[], message: string,
}

export interface IsoformRow {
    transcript_id: string, protein_length: number, number_of_exons: number,
    enact_uniprot_id?: string | null,
    step1: Step1, step2: Step2, step3: Step3,
    structure: { source: 'pdb' | 'alphafold' | null, approximate?: boolean, message: string },
}

export interface GeneMapping {
    gene: { gene_id: string, symbol: string, description: string, organism: string, taxid: number },
    uniprot_entries: { accession: string, reviewed: boolean | null, isoforms: string[] }[],
    uniprot_error?: string | null,
    isoforms: IsoformRow[],
    skipped_transcripts: { transcript_id: string, message: string }[],
    summary: { isoforms: number, uniprot_perfect: number, with_pdb: number, with_alphafold: number, with_alphafold_approximate?: number },
    checks?: Checks,
}

export interface Euid {
    kind: string, euid: string, global_scope?: string, global_scope_text?: string,
    local_scope?: string, local_scope_text?: string, prevalence?: string, prevalence_text?: string,
    ordinal?: number | string, splice_type?: string, splice_text?: string, splice_count?: number | string,
}

export interface ExonRecord {
    index: number, exon_id: string, euid: Euid, colour: string,
    protein_start: number, protein_end: number, protein_length: number, sequence: string,
    region_flag: number | null, coordinate_fields: number[],
    genomic: Record<string, number | null>,
    weighted_inclusion_frequency?: number | null, is_parent?: string | null,
    splice_site_type_code?: number | null, enact_exon_record_id?: number | null,
    domain_sequence: string, disorder_sequence: string, secondary_structure_sequence: string,
    domains: string[], domain_percent: number | null, disorder_percent: number | null,
    helix_percent: number | null, strand_percent: number | null,
}

export interface IsoformDetail {
    gene: { gene_id: string, symbol: string, description: string, organism: string, taxid: number, enact_gene_id?: number },
    transcript: {
        transcript_id: string, enact_transcript_id?: number, protein_length: number, number_of_exons: number,
        enact_uniprot_id?: string | null, has_pi?: boolean, structured_percent_disordered?: string,
        structured_percent_secondary?: string, unique_domains?: number, total_domains?: number,
        exon_scopes: Record<string, number>, exon_prevalence: Record<string, number>,
        domains: { name: string, pfam: string, colour: string, ranges: number[][] }[],
        secondary_structure: { H: number[][], E: number[][], D: number[][] },
    },
    protein: { length: number, sequence: string },
    exons: ExonRecord[],
    checks?: Checks,
}

export type ExonStatus = 'complete' | 'partial' | 'missing';

export interface Counts { complete: number, partial: number, missing: number }

export interface Segment {
    label_asym_id: string, auth_asym_id: string, start: number, end: number,
    protein_start: number, protein_end: number,
}

export interface ExonEvaluation {
    exon_id: string, status: ExonStatus, opacity: number, length: number,
    observed_residues: number, identical_residues: number,
    coverage_percent: number, identity_percent: number | null, segments: Segment[],
}

export interface Run {
    asym: string, auth_asym: string, protein_start: number, protein_end: number,
    label_start: number, label_end: number,
}

export interface AlignmentInfo {
    source: string, sifts_release?: string, built?: string, rows?: number, observed?: number,
    identical?: number, tsv_sha256?: string, file?: string | null,
}

export interface Evaluation {
    status: string, message?: string, source: 'pdb' | 'alphafold', id: string, chain: string | null,
    approximate?: boolean, model_identity?: number, model_coverage?: number, method?: string | null, method_class?: string,
    checks?: Checks, accession?: string, pdbe_accession?: string, resolution?: number | null,
    coverage_percent?: number, identity_percent?: number | null, observed_residues?: number,
    counts?: Counts, exons?: ExonEvaluation[], url?: string, runs?: Run[], alignment?: AlignmentInfo,
}

export interface Structures {
    transcript_id: string, pdb: PdbCandidate[], alphafold: AfModel | null, alphafold_models: AfModel[],
    evaluated: number, selected: { source: 'pdb' | 'alphafold', id: string, chain: string, method?: string, approximate?: boolean } | null,
    pdb_counts: { chains: number, entries: number, by_method: Record<string, number> }, checks?: Checks, best_only?: boolean,
}

export type TrackName = 'ECOD' | 'TED' | 'Pfam';

export interface Domain {
    id: string, label: string, source: TrackName, colour: string, segments: number[][], length: number,
    info: Record<string, any>, observed_residues?: number, observed_percent?: number,
}

export interface Track {
    source: TrackName, origin: string, status: 'ok' | 'none' | 'error' | 'not_applicable', message: string,
    domains: Domain[], approximate?: boolean,
}

export interface DomainExonPart {
    exon_id: string, overlap: number, exon_percent: number, domain_percent: number, whole_exon: boolean,
}

export interface PrevalenceClass { count: number, frequency: number | null }
export interface Prevalence { total: number, other: number, G: PrevalenceClass, A: PrevalenceClass, F: PrevalenceClass }

export interface DomainRelation {
    source: TrackName, id: string, label: string, colour: string, segments: number[][], length: number,
    relation: string, exons: DomainExonPart[], observed_residues?: number | null, observed_percent?: number | null,
    prevalence: Prevalence,
}

export interface DomainResult {
    transcript_id: string, accession: string | null, approximate?: string | null,
    structure: { source: string, id: string, chain: string | null } | null,
    tracks: Record<TrackName, Track>, domains: DomainRelation[],
    per_exon: Record<string, { source: TrackName, id: string, label: string, overlap: number, domain_percent: number }[]>,
    checks?: Checks,
}

export interface SiftsResult {
    meta: { pdb_id: string, accession: string, chain: string | null, source: string, built: string,
        sifts_release?: string, rows: number, observed: number, identical: number, tsv_sha256: string,
        source_urls: string[], note: string },
    file: string | null, columns: string[], rows: (string | number)[][],
}

/** The complete ENACTdb record as returned by /api/v3/gene/<id>/enact (decoded; `raw` is the untouched record). */
export interface EnactExport {
    source: string, gene: Record<string, any>, domain_codes: any[], transcripts: any[], exons: any[], raw?: any,
    checks: Checks,
}

/** Global alignment of two isoforms (/api/v3/align): aligned position pairs (1-based, isoform A then isoform B). */
export interface AlignResult {
    pairs: number[][], aligned: number, identical: number, identity: number, length_a: number, length_b: number,
    method: string, transcript_a: string, transcript_b: string,
}
