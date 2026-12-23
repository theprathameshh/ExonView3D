/**
 * Mol* operations. The scene holds one or more structures ("layers"): each is loaded from a file, coloured
 * by a partition (exons or domains), can be hidden, dimmed outside a focus, selected and superposed.
 */

import { Color } from '../../mol-util/color';
import { Mat4 } from '../../mol-math/linear-algebra';
import { MolScriptBuilder as MS } from '../../mol-script/language/builder';
import { Expression } from '../../mol-script/language/expression';
import { Script } from '../../mol-script/script';
import { StructureSelection } from '../../mol-model/structure/query';
import { StructureElement, StructureProperties } from '../../mol-model/structure';
import { PluginContext } from '../../mol-plugin/context';
import { MinimizeRmsd } from '../../mol-math/linear-algebra/3d/minimize-rmsd';
import { applyMatrix } from './compare';
import { StateTransforms } from '../../mol-plugin-state/transforms';
import { setSubtreeVisibility } from '../../mol-plugin/behavior/static/state';
import { Pair, Vec } from './compare';

export interface Seg { asym: string, start: number, end: number }

/** One coloured part of a structure: an exon or a domain. `tag` identifies it for dimming (exon id or domain key). */
export interface PartItem { key: string, tag: string, label: string, colour: string, opacity: number, segments: Seg[] }

const GREY = Color(0xb8b8b8);
export const DIM = 0.15;          // factor applied to the opacity of everything outside the selection

interface Rep { ref: string, tag: string | null, alpha: number }

interface Layer {
    data: string,
    key: string, label: string, root: any, structure: any, refs: string[], reps: Rep[], visible: boolean,
    transform: Mat4 | null, caCache: Map<string, Vec> | null,
}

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

export type Group = 'ligands' | 'otherChains' | 'unmapped';

export class Scene {

    private layers = new Map<string, Layer>();
    private hoverUnsub: { unsubscribe(): void } | null = null;
    private stateUnsub: { unsubscribe(): void } | null = null;
    // Components or representations the user hid in Mol*'s component panel stay hidden until the user shows them.
    private names = new Map<string, string>();         // state ref -> stable name of the component it belongs to
    private hidden = new Set<string>();
    private working = 0;
    private removedUnsub: { unsubscribe(): void } | null = null;
    /** Ligands, other chains and residues that belong to no exon start hidden; the panel can show them. */
    private groupShow: Record<Group, boolean> = { ligands: false, otherChains: false, unmapped: false };
    /** Called when a structure is deleted in the Mol* state tree, so that the panel can drop it too. */
    onRemoved: (layer: string) => void = () => { /* set by the panel */ };
    /** Called when the visibility of a structure changes in the Mol* state tree. */
    onVisible: (layer: string, visible: boolean) => void = () => { /* set by the panel */ };
    onHover: (layer: string | null, asym: string | null, seq: number | null) => void = () => { /* set by the panel */ };

    constructor(private plugin: PluginContext) {
        this.softenMarking();
        this.removedUnsub = plugin.state.data.events.cell.removed.subscribe(e => {
            for (const layer of Array.from(this.layers.values())) {
                if (e.ref === layer.root.ref || e.ref === layer.structure.ref) {
                    this.layers.delete(layer.key);
                    this.forget(layer);
                    this.onRemoved(layer.key);
                    // only the transform node was deleted: remove the rest of the structure too
                    if (this.exists(layer.data)) {
                        setTimeout(() => {
                            if (!this.exists(layer.data)) return;
                            const u = this.plugin.state.data.build();
                            u.delete(layer.data);
                            u.commit().catch(() => { /* already gone */ });
                        }, 0);
                    }
                    return;
                }
            }
            // a component or representation deleted by the user in the state tree
            this.names.delete(e.ref);
            this.layers.forEach(l => {
                l.refs = l.refs.filter(r => r !== e.ref);
                l.reps = l.reps.filter(r => r.ref !== e.ref);
            });
        });
        this.stateUnsub = plugin.state.data.events.cell.stateUpdated.subscribe(e => {
            for (const layer of this.layers.values()) {
                if (e.ref === layer.root.ref) {
                    const visible = !e.cell.state.isHidden;
                    if (visible !== layer.visible) { layer.visible = visible; this.onVisible(layer.key, visible); }
                }
            }
            const name = this.names.get(e.ref);
            if (!name) return;
            const layer = this.layers.get(name.slice(0, name.lastIndexOf('|')));
            if (layer && this.plugin.state.data.cells.get(layer.root.ref)?.state.isHidden) return;    // whole structure hidden
            const isHidden = !!e.cell.state.isHidden;
            if (isHidden) this.hidden.add(name);
            else if (!this.working) this.hidden.delete(name);        // the user showed it again
            if (!this.working) this.syncGroup(name.slice(name.lastIndexOf('|') + 1));
        });
        this.hoverUnsub = plugin.behaviors.interaction.hover.subscribe(({ current }) => {
            const loci = current && current.loci;
            if (loci && StructureElement.Loci.is(loci) && !StructureElement.Loci.isEmpty(loci)) {
                const layer = this.layerOf(loci.structure);
                const loc = StructureElement.Loci.getFirstLocation(loci);
                if (layer && loc) {
                    this.onHover(layer.key, StructureProperties.chain.label_asym_id(loc), StructureProperties.residue.label_seq_id(loc));
                    return;
                }
            }
            this.onHover(null, null, null);
        });
    }

    /** Selection / highlight outline: lighter and mostly transparent instead of the default dark green. */
    private softenMarking() {
        const canvas = this.plugin.canvas3d;
        if (!canvas) return;
        canvas.setProps({
            marking: {
                selectEdgeColor: Color(0x9ad89a), highlightEdgeColor: Color(0xf0a0c0),
                selectEdgeStrength: 0.35, highlightEdgeStrength: 0.3, ghostEdgeStrength: 0.12, edgeScale: 1,
            },
            renderer: { selectStrength: 0.12, highlightStrength: 0.15 },
        });
    }

    dispose() { this.hoverUnsub?.unsubscribe(); this.stateUnsub?.unsubscribe(); this.removedUnsub?.unsubscribe(); }

    private forget(layer: Layer) {
        layer.refs.forEach(r => this.names.delete(r));
        layer.reps.forEach(r => this.names.delete(r.ref));
        Array.from(this.hidden).forEach(n => { if (n.startsWith(layer.key + '|')) this.hidden.delete(n); });
    }

    private exists(ref: string) { return !!ref && this.plugin.state.data.cells.has(ref); }

    /** Show or hide ligands, other chains or the residues of the analysed chain that belong to no exon (all layers). */
    onGroup: (group: Group, visible: boolean) => void = () => { };

    /** A box is ticked when any loaded structure shows that component. */
    private syncGroup(part: string) {
        const group: Group | null = part === 'ligands' ? 'ligands' : part === 'other-chains' ? 'otherChains' : part === 'unassigned' ? 'unmapped' : null;
        if (!group) return;
        let visible = false;
        this.names.forEach((name, ref) => {
            const cell = this.plugin.state.data.cells.get(ref);
            if (name.endsWith('|' + part) && cell && !cell.state.isHidden) visible = true;
        });
        this.groupShow[group] = visible;
        this.onGroup(group, visible);
    }

    async setGroupVisible(group: Group, visible: boolean) {
        this.groupShow[group] = visible;
        const suffix = group === 'ligands' ? '|ligands' : group === 'otherChains' ? '|other-chains' : '|unassigned';
        await this.guarded(async () => {
            const state = this.plugin.state.data;
            this.names.forEach((name, ref) => {
                if (!name.endsWith(suffix) || !this.exists(ref)) return;
                if (visible) this.hidden.delete(name); else this.hidden.add(name);
                const cell = state.cells.get(ref);
                if (!cell || !!cell.state.isHidden === !visible) return;
                setSubtreeVisibility(state, ref, !visible);
            });
        });
    }

    groupShown(group: Group) { return this.groupShow[group]; }

    /** Run a scene operation without letting Mol* show again what the user hid. */
    private async guarded<T>(fn: () => Promise<T>): Promise<T> {
        this.working++;
        try { return await fn(); } finally {
            this.working--;
            if (!this.working) await this.restoreHidden();
        }
    }

    private async restoreHidden() {
        if (!this.hidden.size) return;
        const state = this.plugin.state.data;
        this.working++;
        try {
            this.names.forEach((name, ref) => {
                if (!this.hidden.has(name)) return;
                const cell = state.cells.get(ref);
                if (cell && !cell.state.isHidden) setSubtreeVisibility(state, ref, true);
            });
        } finally { this.working--; }
    }

    get loaded() { return this.layers.size > 0; }
    has(key: string) { return this.layers.has(key); }
    keys() { return Array.from(this.layers.keys()); }

    private layerOf(structure: any): Layer | null {
        for (const l of this.layers.values()) {
            const data = l.structure && l.structure.data;
            if (data && structure && data.model === structure.model) return l;
        }
        return null;
    }

    async clear() {
        const layers = Array.from(this.layers.values());
        this.layers.clear();
        layers.forEach(l => this.forget(l));
        await this.plugin.clear();
    }

    /** Add a structure file as a new layer (existing layers stay). */
    async add(key: string, url: string, label: string) {
        this.softenMarking();
        if (this.layers.has(key)) await this.remove(key);
        const builders = this.plugin.builders;
        const data = await builders.data.download({ url, isBinary: false, label }, { state: { isGhost: true } });
        const trajectory = await builders.structure.parseTrajectory(data, 'mmcif');
        const model = await builders.structure.createModel(trajectory);
        const root = await builders.structure.createStructure(model);
        // Every component hangs below this transform node, so moving the node moves the whole structure,
        // including components that are created later (same mechanism as Mol*'s Superposition tool).
        const update = this.plugin.state.data.build();
        const node = update.to(root).apply(StateTransforms.Model.TransformStructureConformation, {
            transform: { name: 'matrix' as const, params: { data: Mat4.identity(), transpose: false } },
        }, { tags: 'ExonView3DSuperposition' });
        await update.commit();
        const structure = node.selector;
        this.layers.set(key, { key, label, data: data.ref, root, structure, refs: [], reps: [], visible: true, transform: null, caCache: null });
    }

    /** Replace the scene by one structure. */
    async load(key: string, url: string, label: string) {
        await this.clear();
        await this.add(key, url, label);
    }

    async remove(key: string) {
        const layer = this.layers.get(key);
        if (!layer) return;
        this.layers.delete(key);
        this.forget(layer);
        this.onRemoved(key);
        if (this.exists(layer.data)) {
            const update = this.plugin.state.data.build();
            update.delete(layer.data);
            await update.commit();
        }
    }

    /**
     * Colour a layer by a partition. Each item is one cartoon component with its own colour and opacity;
     * residues of the analysed chains that belong to no item are grey, other chains faint grey.
     */
    async setPartition(key: string, items: PartItem[], chains: string[], resetCamera = false) {
        return this.guarded(() => this.partition(key, items, chains, resetCamera));
    }

    private async partition(key: string, items: PartItem[], chains: string[], resetCamera: boolean) {

        const layer = this.layers.get(key);
        if (!layer || !this.exists(layer.structure.ref)) return;
        const plugin = this.plugin;
        const builders = plugin.builders;
        const structure = layer.structure;

        if (layer.refs.length) {
            const update = plugin.state.data.build();
            layer.refs.filter(ref => this.exists(ref)).forEach(ref => update.delete(ref));
            layer.reps.forEach(r => this.names.delete(r.ref));
            layer.refs.forEach(ref => this.names.delete(ref));
            await update.commit();
            layer.refs = []; layer.reps = [];
        }

        const covered: Expression[] = [];

        await plugin.dataTransaction(async () => {

            const add = async (expression: Expression, name: string, label: string, tag: string | null,
                alpha: number, colour: Color, type: 'cartoon' | 'ball-and-stick' = 'cartoon', group?: Group) => {
                const component = await builders.structure.tryCreateComponentFromExpression(structure, expression, `${key}-${name}`, { label });
                if (!component) return;
                layer.refs.push(component.ref);
                this.names.set(component.ref, `${key}|${name}`);
                if (group) { if (this.groupShow[group]) this.hidden.delete(`${key}|${name}`); else this.hidden.add(`${key}|${name}`); }
                const repr = await builders.structure.representation.addRepresentation(component, {
                    type, typeParams: { alpha },
                    color: 'uniform', colorParams: { value: colour },
                } as any);
                layer.reps.push({ ref: repr.ref, tag, alpha });
                this.names.set(repr.ref, `${key}|${name}`);
            };

            for (const item of items) {
                const expression = merge(item.segments.map(segmentExpression));
                if (!expression) continue;
                covered.push(expression);
                await add(expression, `part-${item.key}`, item.label, item.tag, item.opacity, Color.fromHexStyle(item.colour));
            }

            const chainExpr = merge(chains.map(asym => MS.struct.generator.atomGroups({
                'chain-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_asym_id(), asym]),
                'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
            })));
            const coveredExpr = merge(covered);

            if (chainExpr) {
                await add(coveredExpr ? MS.struct.modifier.exceptBy({ 0: chainExpr, by: coveredExpr }) : chainExpr,
                    'unassigned', 'Residues outside the coloured parts', null, 0.6, GREY, 'cartoon', 'unmapped');
                await add(MS.struct.modifier.exceptBy({
                    0: MS.struct.generator.atomGroups({
                        'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
                    }),
                    by: chainExpr,
                }), 'other-chains', 'Other chains', null, 0.35, GREY, 'cartoon', 'otherChains');
            }

            const ligands = await builders.structure.tryCreateComponentStatic(structure, 'ligand', { label: 'Ligands' });
            if (ligands) {
                layer.refs.push(ligands.ref);
                this.names.set(ligands.ref, `${key}|ligands`);
                if (this.groupShow.ligands) this.hidden.delete(`${key}|ligands`); else this.hidden.add(`${key}|ligands`);
                const repr = await builders.structure.representation.addRepresentation(ligands, { type: 'ball-and-stick' });
                layer.reps.push({ ref: repr.ref, tag: null, alpha: 1 });
                this.names.set(repr.ref, `${key}|ligands`);
            }
        });

        if (resetCamera) plugin.managers.camera.reset();
    }

    /**
     * Lower the opacity of everything that is not in `focus` (tags of exons or domains). null / empty restores
     * the normal opacities. Parts without a tag (grey residues, other chains, ligands) are always dimmed.
     */
    async setFocus(focus: Set<string> | null) {
        return this.guarded(() => this.applyFocus(focus));
    }

    private async applyFocus(focus: Set<string> | null) {
        const active = !!focus && focus.size > 0;
        const update = this.plugin.state.data.build();
        let changed = false;
        this.layers.forEach(layer => {
            layer.reps.filter(rep => this.exists(rep.ref)).forEach(rep => {
                const alpha = active && !(rep.tag && focus!.has(rep.tag)) ? Math.max(0.03, rep.alpha * DIM) : rep.alpha;
                update.to(rep.ref).update((old: any) => {
                    if (old && old.type && old.type.params) old.type.params.alpha = alpha;
                });
                changed = true;
            });
        });
        if (changed) await update.commit();
    }

    // ---- selection / highlight ----------------------------------------------------------------

    private loci(layerKey: string, segments: Seg[]) {
        const layer = this.layers.get(layerKey);
        const expression = merge(segments.map(segmentExpression));
        const data = layer && layer.structure && layer.structure.data;
        if (!expression || !data) return null;
        const loci = StructureSelection.toLociWithSourceUnits(Script.getStructureSelection(expression, data));
        return StructureElement.Loci.isEmpty(loci) ? null : loci;
    }

    highlight(selections: { layer: string, segments: Seg[] }[] | null) {
        const manager = this.plugin.managers.interactivity.lociHighlights;
        manager.clearHighlights();
        for (const s of selections || []) {
            const loci = s.segments.length ? this.loci(s.layer, s.segments) : null;
            if (loci) manager.highlight({ loci }, false);
        }
    }

    /** Select residues of one or more layers (replaces the previous selection). Returns whether anything was selected. */
    select(selections: { layer: string, segments: Seg[] }[], focus: boolean): boolean {
        const selects = this.plugin.managers.interactivity.lociSelects;
        selects.deselectAll();
        const all = [];
        for (const s of selections) {
            const loci = s.segments.length ? this.loci(s.layer, s.segments) : null;
            if (loci) { selects.select({ loci }); all.push(loci); }
        }
        if (!all.length) return false;
        if (focus) this.plugin.managers.camera.focusLoci(all);
        return true;
    }

    focusSelection(selections: { layer: string, segments: Seg[] }[]) {
        const all = selections.map(s => (s.segments.length ? this.loci(s.layer, s.segments) : null)).filter(Boolean) as any[];
        if (all.length) this.plugin.managers.camera.focusLoci(all);
    }

    deselect() {
        this.plugin.managers.interactivity.lociSelects.deselectAll();
        this.plugin.managers.camera.reset();
    }

    // ---- layers: visibility, superposition ------------------------------------------------------

    async setVisible(key: string, visible: boolean) {
        const layer = this.layers.get(key);
        if (!layer || !this.exists(layer.root.ref)) return;
        layer.visible = visible;
        const state = this.plugin.state.data;
        if (!!state.cells.get(layer.root.ref)?.state.isHidden === !visible) return;
        await this.guarded(async () => { setSubtreeVisibility(state, layer.root.ref, !visible); });
    }

    /** C-alpha coordinates of a layer as loaded from the file (before any superposition), key label_asym_id:label_seq_id. */
    caCoordinates(key: string): Map<string, Vec> {
        const layer = this.layers.get(key);
        if (!layer) return new Map();
        if (layer.caCache) return layer.caCache;
        const out = new Map<string, Vec>();
        const structure = layer.root.data;
        if (structure) {
            const loc = StructureElement.Location.create(structure);
            for (const unit of structure.units) {
                if (!unit.model || unit.kind !== 0 /* atomic */) continue;
                loc.unit = unit;
                const { elements, conformation: c } = unit;
                for (let i = 0; i < elements.length; i++) {
                    loc.element = elements[i];
                    if (StructureProperties.atom.label_atom_id(loc) !== 'CA') continue;
                    const k = `${StructureProperties.chain.label_asym_id(loc)}:${StructureProperties.residue.label_seq_id(loc)}`;
                    if (!out.has(k)) out.set(k, [c.x(elements[i]), c.y(elements[i]), c.z(elements[i])]);
                }
            }
        }
        layer.caCache = out;
        return out;
    }

    /**
     * Least-squares fit of `other` onto `ref` on the C-alpha atoms of the given residue pairs. One atom per
     * residue, in pair order (alternate locations and assembly copies cannot shift the pairing). With
     * `reject`, pairs farther apart than max(2 A, 2 x RMSD) are dropped and the fit repeated, so flexible
     * tails and hinge movements do not dominate.
     */
    fit(refKey: string, otherKey: string, pairs: Pair[], reject = false): { matrix: Mat4, rmsd: number, n: number } | null {
        const a = this.caCoordinates(refKey), b = this.caCoordinates(otherKey);
        let used = pairs.filter(p => a.has(p.ref) && b.has(p.other));
        const table = (c: Map<string, Vec>, keys: string[]) => ({
            x: keys.map(k => c.get(k)![0]), y: keys.map(k => c.get(k)![1]), z: keys.map(k => c.get(k)![2]),
        });
        for (let cycle = 0; used.length >= 3; cycle++) {
            const r = MinimizeRmsd.compute({ a: table(a, used.map(p => p.ref)), b: table(b, used.map(p => p.other)) });
            const out = { matrix: Mat4.clone(r.bTransform), rmsd: r.rmsd, n: used.length };
            if (!reject || cycle >= 20) return out;
            const cutoff = Math.max(2, 2 * r.rmsd);
            const kept = used.filter(p => {
                const x = a.get(p.ref)!, y = applyMatrix(out.matrix, b.get(p.other)!);
                return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) <= cutoff;
            });
            if (kept.length === used.length || kept.length < Math.max(3, pairs.length * 0.3)) return out;
            used = kept;
        }
        return null;
    }

    /** Move a layer by a matrix (null restores the original position). Same state update as Mol*'s Superposition tool. */
    async setTransform(key: string, matrix: Mat4 | null) {
        const layer = this.layers.get(key);
        if (!layer || !this.exists(layer.structure.ref)) return;
        await this.guarded(async () => {
            const state = this.plugin.state.data;
            const params = {
                transform: { name: 'matrix' as const, params: { data: matrix || Mat4.identity(), transpose: false } },
            };
            await this.plugin.runTask(state.updateTree(state.build().to(layer.structure.ref).update(params)));
            layer.transform = matrix;
        });
    }

    resetCamera() { this.plugin.managers.camera.reset(); }
}
