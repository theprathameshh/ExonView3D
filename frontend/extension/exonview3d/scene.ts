/** Mol* operations: load a structure, colour it by a partition (exons or domains), highlight and select. */

import { Color } from '../../mol-util/color';
import { MolScriptBuilder as MS } from '../../mol-script/language/builder';
import { Expression } from '../../mol-script/language/expression';
import { Script } from '../../mol-script/script';
import { StructureSelection } from '../../mol-model/structure/query';
import { StructureElement, StructureProperties } from '../../mol-model/structure';
import { PluginContext } from '../../mol-plugin/context';

export interface Seg { asym: string, start: number, end: number }

/** One coloured part of the structure: an exon or a domain. */
export interface PartItem { key: string, label: string, colour: string, opacity: number, segments: Seg[] }

const GREY = Color(0xb8b8b8);

function segmentExpression(s: Seg): Expression {
    return MS.struct.generator.atomGroups({
        'chain-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_asym_id(), s.asym]),
        'residue-test': MS.core.rel.inRange([MS.struct.atomProperty.macromolecular.label_seq_id(), s.start, s.end]),
    });
}

function merge(expressions: Expression[]): Expression | null {
    if (!expressions.length) return null;
    return expressions.length === 1 ? expressions[0] : MS.struct.combinator.merge(expressions);
}

export class Scene {

    private structure: any = null;
    private refs: string[] = [];
    private hoverUnsub: { unsubscribe(): void } | null = null;
    onHover: (asym: string | null, seq: number | null) => void = () => { /* set by the panel */ };

    constructor(private plugin: PluginContext) {
        this.hoverUnsub = plugin.behaviors.interaction.hover.subscribe(({ current }) => {
            const loci = current && current.loci;
            if (this.structure && loci && StructureElement.Loci.is(loci) && !StructureElement.Loci.isEmpty(loci)) {
                const loc = StructureElement.Loci.getFirstLocation(loci);
                if (loc) {
                    this.onHover(StructureProperties.chain.label_asym_id(loc), StructureProperties.residue.label_seq_id(loc));
                    return;
                }
            }
            this.onHover(null, null);
        });
    }

    dispose() { this.hoverUnsub?.unsubscribe(); }

    get loaded() { return !!this.structure; }

    async clear() {
        await this.plugin.clear();
        this.structure = null;
        this.refs = [];
    }

    /** Replace the scene by one structure file (no representations yet; see setPartition). */
    async load(url: string, label: string) {
        await this.clear();
        const builders = this.plugin.builders;
        const data = await builders.data.download({ url, isBinary: false, label }, { state: { isGhost: true } });
        const trajectory = await builders.structure.parseTrajectory(data, 'mmcif');
        const model = await builders.structure.createModel(trajectory);
        this.structure = await builders.structure.createStructure(model);
    }

    /**
     * Colour the structure by a partition. Each item is one cartoon component with its own colour and
     * opacity; residues of the analysed chains that belong to no item are grey, other chains faint grey.
     */
    async setPartition(items: PartItem[], chains: string[]) {

        if (!this.structure) return;
        const plugin = this.plugin;
        const builders = plugin.builders;
        const structure = this.structure;

        if (this.refs.length) {
            const update = plugin.state.data.build();
            this.refs.forEach(ref => update.delete(ref));
            await update.commit();
            this.refs = [];
        }

        const covered: Expression[] = [];

        await plugin.dataTransaction(async () => {

            for (const item of items) {
                const expression = merge(item.segments.map(segmentExpression));
                if (!expression) continue;
                covered.push(expression);
                const component = await builders.structure.tryCreateComponentFromExpression(
                    structure, expression, `part-${item.key}`, { label: item.label });
                if (!component) continue;
                this.refs.push(component.ref);
                await builders.structure.representation.addRepresentation(component, {
                    type: 'cartoon', typeParams: { alpha: item.opacity },
                    color: 'uniform', colorParams: { value: Color.fromHexStyle(item.colour) },
                });
            }

            const chainExpr = merge(chains.map(asym => MS.struct.generator.atomGroups({
                'chain-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_asym_id(), asym]),
                'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
            })));
            const coveredExpr = merge(covered);

            const addGrey = async (expression: Expression, key: string, label: string, alpha: number) => {
                const component = await builders.structure.tryCreateComponentFromExpression(
                    structure, expression, key, { label });
                if (!component) return;
                this.refs.push(component.ref);
                await builders.structure.representation.addRepresentation(component, {
                    type: 'cartoon', typeParams: { alpha }, color: 'uniform', colorParams: { value: GREY },
                });
            };

            if (chainExpr) {
                await addGrey(coveredExpr ? MS.struct.modifier.exceptBy({ 0: chainExpr, by: coveredExpr }) : chainExpr,
                    'unassigned', 'Residues outside the coloured parts', 0.35);
                await addGrey(MS.struct.modifier.exceptBy({
                    0: MS.struct.generator.atomGroups({
                        'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
                    }),
                    by: chainExpr,
                }), 'other-chains', 'Other chains', 0.2);
            }

            const ligands = await builders.structure.tryCreateComponentStatic(structure, 'ligand', { label: 'Ligands' });
            if (ligands) {
                this.refs.push(ligands.ref);
                await builders.structure.representation.addRepresentation(ligands, { type: 'ball-and-stick' });
            }
        });

        plugin.managers.camera.reset();
    }

    private loci(segments: Seg[]) {
        const expression = merge(segments.map(segmentExpression));
        const data = this.structure && this.structure.data;
        if (!expression || !data) return null;
        return StructureSelection.toLociWithSourceUnits(Script.getStructureSelection(expression, data));
    }

    highlight(segments: Seg[] | null) {
        const manager = this.plugin.managers.interactivity.lociHighlights;
        if (!segments || !segments.length) { manager.clearHighlights(); return; }
        const loci = this.loci(segments);
        if (loci) manager.highlightOnly({ loci });
    }

    select(segments: Seg[], focus: boolean): boolean {
        const loci = segments.length ? this.loci(segments) : null;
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
