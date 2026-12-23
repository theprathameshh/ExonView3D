import { AllStructuresSequenceView } from './ui-sequence';
/**
 * ExonView3D: gene search, stepwise RefSeq -> UniProt -> PDBe/AlphaFold mapping and
 * exon-resolved colouring, docked next to the full Mol* viewer.
 *
 * The panel is mounted into <div id="ev3d-dock"> of the page (index.html); if the page has
 * no such element the dock is created and placed to the left of the viewer.
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { PluginBehavior } from '../../mol-plugin/behavior/behavior';
import { Panel } from './panel';
import { CSS } from './style';

function ensureDock(): HTMLElement | null {
    let dock = document.getElementById('ev3d-dock');
    if (dock) return dock;

    const app = document.getElementById('app');
    if (!app || !app.parentElement) return null;

    const layout = document.createElement('div');
    layout.id = 'ev3d-layout';
    app.parentElement.insertBefore(layout, app);
    dock = document.createElement('div');
    dock.id = 'ev3d-dock';
    const handle = document.createElement('div');
    handle.id = 'ev3d-resize';
    layout.append(dock, handle, app);
    return dock;
}

function enableResize(dock: HTMLElement) {
    const handle = document.getElementById('ev3d-resize');
    if (!handle) return;
    handle.addEventListener('mousedown', (down) => {
        down.preventDefault();
        const move = (e: MouseEvent) => {
            dock.style.width = Math.max(320, Math.min(window.innerWidth * 0.85, e.clientX)) + 'px';
            window.dispatchEvent(new Event('resize'));
        };
        const up = () => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
    });
}

export const ExonView3D = PluginBehavior.create<{}>({
    name: 'extension-exonview3d',
    category: 'misc',
    display: { name: 'ExonView3D' },
    ctor: class extends PluginBehavior.Handler<{}> {
        private root: ReturnType<typeof createRoot> | null = null;

        register(): void {
            const spec = this.ctx.spec as any;    // components belongs to the UI spec
            spec.components = { ...spec.components, sequenceViewer: { ...spec.components?.sequenceViewer, view: AllStructuresSequenceView } };
            const mount = () => {
                const dock = ensureDock();
                if (!dock) return false;
                if (!document.getElementById('ev3d-style')) {
                    const style = document.createElement('style');
                    style.id = 'ev3d-style';
                    style.textContent = CSS;
                    document.head.appendChild(style);
                }
                enableResize(dock);
                this.root = createRoot(dock);
                this.root.render(React.createElement(Panel, { plugin: this.ctx }));
                window.dispatchEvent(new Event('resize'));
                return true;
            };
            if (!mount()) window.addEventListener('DOMContentLoaded', mount, { once: true });
        }

        update() { return false; }

        unregister(): void {
            this.root?.unmount();
            this.root = null;
        }
    },
    params: () => ({})
});
