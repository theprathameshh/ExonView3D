import * as React from 'react';
import { SequenceView } from '../../mol-plugin-ui/sequence';
import { Sequence } from '../../mol-plugin-ui/sequence/sequence';

/** Mol*'s sequence view, but with every loaded structure listed when there is more than one. */
export class AllStructuresSequenceView extends SequenceView {
    render() {
        const { all } = this.state.structureOptions;
        if (all.length < 2) return super.render();
        const saved = this.state;
        const self = this as any;
        const blocks = all.map((structure, s) => {
            // the base class builds wrappers from this.state, so point it at each structure in turn
            self.state = { ...saved, structure, mode: 'polymers' };
            const wrappers: any[] = self.getSequenceWrappers(self.params);
            return <React.Fragment key={s}>
                {wrappers.map((w, i) => <React.Fragment key={i}>
                    <div className='msp-sequence-chain-label'>{structure.label}: {w.label}</div>
                    {typeof w.wrapper === 'string' ? <div className='msp-sequence-wrapper'>{w.wrapper}</div> : <Sequence sequenceWrapper={w.wrapper} />}
                </React.Fragment>)}
            </React.Fragment>;
        });
        self.state = saved;
        return <div className='msp-sequence'>
            <div className='msp-sequence-select'><span>Sequences of {all.length} loaded structures</span></div>
            <div className='msp-sequence-wrapper-non-empty'>{blocks}</div>
        </div>;
    }
}
