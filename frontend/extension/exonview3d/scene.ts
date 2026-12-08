/** Mol* operations: load a structure, one component per exon, highlight/select/focus. */

import { Color } from '../../mol-util/color';
import { MolScriptBuilder as MS } from '../../mol-script/language/builder';
import { Expression } from '../../mol-script/language/expression';
import { Script } from '../../mol-script/script';
import { StructureSelection } from '../../mol-model/structure/query';
import { StructureElement, StructureProperties } from '../../mol-model/structure';
import { PluginContext } from '../../mol-plugin/context';
import { Evaluation, ExonRecord } from './types';

type Loci = ReturnType<typeof StructureSelection.toLociWithSourceUnits>;

const GREY = Color(0xb8b8b8);

function segmentExpression(asym: string, start: number, end: number): Expression {
    return MS.struct.generator.atomGroups({
        'chain-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_asym_id(), asym]),
        'residue-test': MS.core.rel.inRange([MS.struct.atomProperty.macromolecular.label_seq_id(), start, end]),
    });
}

function merge(expressions: Expression[]): Expression | null {
    if (!expressions.length) return null;
    return expressions.length === 1 ? expressions[0] : MS.struct.combinator.merge(expressions);
}

export class Scene {

    private structure: any = null;
    private loci = new Map<number, Loci>();
    private expressions = new Map<number, Expression>();
    private lookup = new Map<string, [number, number, number][]>();
    private hoverUnsub: { unsubscribe(): void } | null = null;
    onHover: (exonIndex: number | null) => void = () => { /* set by the panel */ };

    constructor(private plugin: PluginContext) {
        this.hoverUnsub = plugin.behaviors.interaction.hover.subscribe(({ current }) => {
            this.onHover(this.exonAt(current && current.loci));
        });
    }

    dispose() { this.hoverUnsub?.unsubscribe(); }

    private exonAt(loci: any): number | null {
        if (!this.structure || !loci || !StructureElement.Loci.is(loci) || StructureElement.Loci.isEmpty(loci)) return null;
        const loc = StructureElement.Loci.getFirstLocation(loci);
        if (!loc) return null;
        const asym = StructureProperties.chain.label_asym_id(loc);
        const seq = StructureProperties.residue.label_seq_id(loc);
        const hit = (this.lookup.get(asym) || []).find(([a, b]) => seq >= a && seq <= b);
        return hit ? hit[2] : null;
    }

    async clear() {
        await this.plugin.clear();
        this.structure = null;
        this.loci.clear();
        this.expressions.clear();
        this.lookup.clear();
    }

    /**
     * Load the structure and build one cartoon component per exon.
     * Opacity follows the exon status: complete 100 %, partial 60 %, missing 10 %
     * (a missing exon has no residues in the structure, so nothing is drawn for it).
     */
    async load(evaluation: Evaluation, exons: ExonRecord[]) {

        await this.clear();

        const plugin = this.plugin;
        const builders = plugin.builders;
        const data = await builders.data.download(
            { url: evaluation.url!, isBinary: false, label: `${evaluation.source} ${evaluation.id}` },
            { state: { isGhost: true } });
        const trajectory = await builders.structure.parseTrajectory(data, 'mmcif');
        const model = await builders.structure.createModel(trajectory);
        const structure = await builders.structure.createStructure(model);
        this.structure = structure;

        const byId = new Map(exons.map(e => [e.exon_id, e]));
        const covered: Expression[] = [];
        const chains = new Set<string>();

        await plugin.dataTransaction(async () => {

            for (const ev of evaluation.exons || []) {
                const exon = byId.get(ev.exon_id);
                if (!exon || !ev.segments.length) continue;

                const expression = merge(ev.segments.map(s => segmentExpression(s.label_asym_id, s.start, s.end)))!;
                this.expressions.set(exon.index, expression);
                covered.push(expression);

                for (const s of ev.segments) {
                    chains.add(s.label_asym_id);
                    if (!this.lookup.has(s.label_asym_id)) this.lookup.set(s.label_asym_id, []);
                    this.lookup.get(s.label_asym_id)!.push([s.start, s.end, exon.index]);
                }

                const component = await builders.structure.tryCreateComponentFromExpression(
                    structure, expression, `exon-${exon.index}`,
                    { label: `Exon ${exon.euid.ordinal ?? exon.index + 1} ${exon.exon_id} (${ev.status})` });
                if (!component) continue;

                await builders.structure.representation.addRepresentation(component, {
                    type: 'cartoon',
                    typeParams: { alpha: ev.opacity },
                    color: 'uniform',
                    colorParams: { value: Color.fromHexStyle(exon.colour) },
                });
            }

            // Residues of the analysed chain(s) not assigned to any exon (tags, linkers, ...)
            const chainExpr = merge(Array.from(chains).map(asym => MS.struct.generator.atomGroups({
                'chain-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_asym_id(), asym]),
                'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
            })));
            const coveredExpr = merge(covered);

            if (chainExpr && coveredExpr) {
                const unassigned = await builders.structure.tryCreateComponentFromExpression(
                    structure, MS.struct.modifier.exceptBy({ 0: chainExpr, by: coveredExpr }),
                    'unassigned', { label: 'Residues outside the exons' });
                if (unassigned) {
                    await builders.structure.representation.addRepresentation(unassigned, {
                        type: 'cartoon', typeParams: { alpha: 0.35 }, color: 'uniform', colorParams: { value: GREY },
                    });
                }
            }

            // Everything else in the file (other chains) as a faint context
            if (chainExpr) {
                const rest = await builders.structure.tryCreateComponentFromExpression(
                    structure,
                    MS.struct.modifier.exceptBy({
                        0: MS.struct.generator.atomGroups({
                            'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
                        }),
                        by: chainExpr,
                    }),
                    'other-chains', { label: 'Other chains' });
                if (rest) {
                    await builders.structure.representation.addRepresentation(rest, {
                        type: 'cartoon', typeParams: { alpha: 0.2 }, color: 'uniform', colorParams: { value: GREY },
                    });
                }
            }

            const ligands = await builders.structure.tryCreateComponentStatic(structure, 'ligand', { label: 'Ligands' });
            if (ligands) await builders.structure.representation.addRepresentation(ligands, { type: 'ball-and-stick' });
        });

        plugin.managers.camera.reset();
    }

    private exonLoci(index: number): Loci | null {
        if (!this.structure) return null;
        if (!this.loci.has(index)) {
            const expression = this.expressions.get(index);
            const data = this.structure.data;
            if (!expression || !data) return null;
            this.loci.set(index, StructureSelection.toLociWithSourceUnits(Script.getStructureSelection(expression, data)));
        }
        return this.loci.get(index) || null;
    }

    highlight(index: number | null) {
        const manager = this.plugin.managers.interactivity.lociHighlights;
        if (index === null) { manager.clearHighlights(); return; }
        const loci = this.exonLoci(index);
        if (loci) manager.highlightOnly({ loci });
    }

    /** Select an exon in the 3D view; returns false when it has no residues in the structure. */
    select(index: number, focus: boolean): boolean {
        const loci = this.exonLoci(index);
        if (!loci) return false;
        this.plugin.managers.interactivity.lociSelects.selectOnly({ loci });
        if (focus) this.plugin.managers.camera.focusLoci(loci);
        return true;
    }

    deselect() {
        this.plugin.managers.interactivity.lociSelects.deselectAll();
        this.plugin.managers.camera.reset();
    }
}
