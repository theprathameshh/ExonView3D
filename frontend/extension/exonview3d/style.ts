export const CSS = `
#ev3d-layout{display:flex;width:100%;height:100%}
#ev3d-dock{flex:0 0 auto;width:640px;min-width:320px;max-width:85vw;height:100%;overflow:auto;background:#f6f6f8;border-right:1px solid #c9c9d1;font:12px/1.35 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#222}
#ev3d-resize{flex:0 0 5px;cursor:col-resize;background:#d5d5dc}
#ev3d-resize:hover{background:#8d8dc9}
#app{position:relative;flex:1 1 auto;min-width:0;height:100%}
.ev3d{padding:8px 10px 24px}
.ev3d *{box-sizing:border-box}
.ev3d-title{font-size:16px;font-weight:700;margin-bottom:6px}
.ev3d-dim{color:#777;font-weight:400}
.ev3d-search{display:flex;gap:4px}
.ev3d-search input{flex:1;padding:5px 6px}
.ev3d input,.ev3d select{font:inherit}
.ev3d button{font:inherit;padding:2px 7px;cursor:pointer}
.ev3d button:disabled{cursor:default;opacity:.5}
.ev3d-chips{margin:4px 0 6px;display:flex;gap:4px}
.ev3d-link{background:none;border:none;color:#2a55b8;text-decoration:underline;padding:0 4px}
.ev3d-busy,.ev3d-error,.ev3d-info{margin:6px 0;padding:6px 8px;border-radius:4px}
.ev3d-busy{background:#e8ecfa}
.ev3d-error{background:#fde8e8;color:#8a1c1c}
.ev3d-info{background:#fff6dc;color:#6b5200}
.ev3d-spin{display:inline-block;width:10px;height:10px;margin-right:6px;border:2px solid #7a8cd6;border-top-color:transparent;border-radius:50%;animation:ev3dspin .8s linear infinite}
@keyframes ev3dspin{to{transform:rotate(360deg)}}
.ev3d-section{margin:8px 0;background:#fff;border:1px solid #d6d6de;border-radius:5px}
.ev3d-section-head{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;font-weight:600;cursor:pointer;background:#ececf3;border-radius:5px 5px 0 0}
.ev3d-section-body{padding:6px 8px}
.ev3d-note{margin:4px 0;color:#444}
.ev3d-welcome{margin-top:14px}
.ev3d-warn-text{color:#8a5a00}
.ev3d-scroll{overflow:auto;max-height:330px;border:1px solid #e1e1e8}
.ev3d-tall{max-height:420px}
.ev3d-table{border-collapse:collapse;width:100%;font-size:11.5px}
.ev3d-table th{position:sticky;top:0;background:#f1f1f6;text-align:left;padding:3px 5px;border-bottom:1px solid #d6d6de;white-space:nowrap;z-index:1}
.ev3d-table td{padding:3px 5px;border-bottom:1px solid #eee;white-space:nowrap}
.ev3d-table tbody tr{cursor:pointer}
.ev3d-table tbody tr:hover,.ev3d-hover{background:#eef2ff}
.ev3d-current{background:#dfe6ff!important}
.ev3d-chip{display:inline-block;padding:0 6px;border-radius:9px;font-size:10.5px;font-weight:600}
.ev3d-ok{background:#d9f2df;color:#17602b}
.ev3d-warn{background:#ffefc7;color:#7a5200}
.ev3d-bad{background:#fbd9d9;color:#8a1c1c}
.ev3d-muted{background:#e6e6ec;color:#555}
.ev3d-filter{display:flex;gap:10px;align-items:center;margin:4px 0}
.ev3d-filter input[type=text],.ev3d-filter input:not([type]){padding:3px 5px}
.ev3d-nav button{margin-left:4px}
.ev3d-kv{border-collapse:collapse;width:100%}
.ev3d-kv th{text-align:left;vertical-align:top;padding:2px 8px 2px 0;color:#555;white-space:nowrap;font-weight:600}
.ev3d-kv td{padding:2px 0;word-break:break-word}
.ev3d-domain{display:inline-block;border-left:4px solid;margin:0 6px 2px 0;padding:0 5px;background:#f3f3f7}
.ev3d-track{display:flex;height:22px;margin:6px 0;gap:1px;align-items:stretch;position:relative}
.ev3d-track button{padding:0;border:1px solid rgba(0,0,0,.25);min-width:2px}
.ev3d-track-active{outline:2px solid #000;z-index:1}
.ev3d-track-label{position:absolute;right:2px;top:-16px;color:#777;font-size:10px}
.ev3d-seq{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;max-height:300px;overflow:auto;border:1px solid #e1e1e8;padding:4px;margin-bottom:6px}
.ev3d-seq-row{white-space:nowrap}
.ev3d-seq-num{display:inline-block;width:42px;text-align:right;color:#888;margin-right:6px}
.ev3d-aa-block{margin-right:6px}
.ev3d-aa{display:inline-block;width:1.05em;text-align:center;cursor:pointer}
.ev3d-aa-active{outline:1px solid #000}
.ev3d-aa-unobs{border-bottom:1px dotted #333}
.ev3d-swatch{display:inline-block;width:13px;height:13px;border:1px solid rgba(0,0,0,.3);vertical-align:middle}
.ev3d-exon-details{padding:4px 2px 8px}
.ev3d-mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;word-break:break-all;margin-top:3px}
.ev3d code{font-size:11px}
.ev3d-logo{height:40px;width:auto;vertical-align:middle;margin-right:8px}
.ev3d-title{display:flex;align-items:center}
.ev3d-colorby{display:flex;gap:3px;align-items:center;flex-wrap:wrap;margin:6px 0}
.ev3d-colorby button{border:1px solid #bbb;background:#fff;border-radius:3px}
.ev3d-colorby .ev3d-on{background:#2b3a55;color:#fff;border-color:#2b3a55}
.ev3d-trackinfo{margin:4px 0}
.ev3d-foot{margin:10px 0 2px;font-size:11px}
.ev3d-detail-cell{background:#fafaff;padding:4px 6px;font-size:11px;white-space:normal}
.ev3d-mini td,.ev3d-mini th{white-space:nowrap}
.ev3d-domchip{display:inline-block;margin-right:2px;padding:0 3px;border:1px solid #9aa;border-radius:3px;font-size:9px;background:#f0f4f8}
.ev3d-exonchip{display:inline-block;min-width:15px;margin:0 2px 1px 0;padding:0 3px;border-radius:3px;border:1px solid rgba(0,0,0,.3);font-size:10px;text-align:center;font-weight:700;color:#111}
.ev3d-tv{margin:6px 0 8px;border:1px solid #d6d6de;border-radius:4px;background:#fff;padding:4px 0 4px}
.ev3d-tv-bar{display:flex;gap:4px;align-items:center;flex-wrap:wrap;padding:2px 6px 4px}
.ev3d-tv-svg{display:block;user-select:none;cursor:grab;max-width:100%}
.ev3d-tv-label{font-size:10px;fill:#333}
.ev3d-tv-tick{font-size:9px;fill:#555}
.ev3d-tv-exon{font-size:10px;font-weight:700;fill:#111;pointer-events:none}
.ev3d-tv-aa{font:10px ui-monospace,Menlo,Consolas,monospace;pointer-events:none}
.ev3d-tv-dom{font-size:9px;fill:#fff;pointer-events:none;paint-order:stroke;stroke:rgba(0,0,0,.55);stroke-width:2px}
.ev3d-tv-none{font-size:9.5px;fill:#999;font-style:italic}
.ev3d-tv-info{padding:4px 8px;font-size:11px;color:#222;min-height:30px;background:#f6f7fb;border-top:1px solid #e6e6ee}
.ev3d-tv-legend{display:flex;gap:10px;flex-wrap:wrap;padding:3px 8px 0;font-size:10px;color:#444}
.ev3d-tv-legend i{display:inline-block;width:10px;height:10px;margin-right:3px;vertical-align:middle}
.ev3d-selbar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0 2px;padding:4px 6px;background:#fff7e0;border:1px solid #ecd9a0;border-radius:4px;position:sticky;top:0;z-index:3}
.ev3d-check{display:block;margin:4px 0}
.ev3d-filter a{margin-right:8px;color:#2a55b8}

/* ---- 1.0 theme ---------------------------------------------------------------------------- */
#ev3d-dock{--ink:#1f2937;--mute:#6b7280;--line:#e5e7eb;--card:#fff;--bg:#f3f4f8;--accent:#3a5bd9;--accent-soft:#e8edff;--r:10px;
  background:var(--bg);color:var(--ink);font:12.5px/1.45 Inter,-apple-system,Segoe UI,Helvetica,Arial,sans-serif;border-right:1px solid var(--line)}
#ev3d-resize{background:var(--line);flex-basis:6px}
.ev3d{padding:12px 12px 40px}
.ev3d-title{margin-bottom:10px}
.ev3d-search input{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:#fff;outline:none}
.ev3d-search input:focus,.ev3d select:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.ev3d select{padding:7px 8px;border:1px solid var(--line);border-radius:8px;background:#fff}
.ev3d button{border:1px solid #d1d5db;background:#fff;border-radius:7px;padding:3px 10px;color:var(--ink);transition:background .12s,border-color .12s}
.ev3d button:hover:not(:disabled){background:var(--accent-soft);border-color:var(--accent)}
.ev3d-link{border:none!important;background:none!important;color:var(--accent);text-decoration:none!important;padding:0 6px!important}
.ev3d-primary,.ev3d-search button[type=submit]{background:var(--accent)!important;border-color:var(--accent)!important;color:#fff!important;font-weight:600}
.ev3d-section{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:0 1px 2px rgba(16,24,40,.05);overflow:hidden;margin:10px 0}
.ev3d-section-head{background:#fff;padding:10px 12px;font-size:13px;font-weight:650;border-radius:0;border-bottom:1px solid transparent}
.ev3d-section-head:hover{background:#fafbff}
.ev3d-section-body{padding:10px 12px 12px;border-top:1px solid var(--line)}
.ev3d-chev{display:inline-block;width:7px;height:7px;margin-right:10px;border-right:2px solid var(--mute);border-bottom:2px solid var(--mute);transform:rotate(-45deg);transition:transform .15s}
.ev3d-chev-open{transform:rotate(45deg)}
.ev3d-subhead{margin:12px 0 4px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--mute)}
.ev3d-note{color:#4b5563}
.ev3d-dim{color:var(--mute)}
.ev3d-scroll{border:1px solid var(--line);border-radius:8px;max-height:300px}
.ev3d-table th{background:#f9fafb;color:#4b5563;font-weight:650;border-bottom:1px solid var(--line)}
.ev3d-table td{border-bottom:1px solid #f1f2f5;padding:4px 6px}
.ev3d-table tbody tr:nth-child(even){background:#fcfcfe}
.ev3d-table tbody tr:hover,.ev3d-hover{background:var(--accent-soft)}
.ev3d-current{background:#dbe4ff!important}
.ev3d-chip{padding:1px 8px;border-radius:999px}
.ev3d-afblock{border:1px solid #cfe0ff;background:#f5f8ff;border-radius:8px;padding:2px 10px 8px;margin-bottom:6px}
.ev3d-afblock .ev3d-subhead{margin-top:8px}
.ev3d-afblock .ev3d-table th{background:#eef3ff}
.ev3d-btnlist{display:flex;flex-direction:column;gap:6px;margin:4px 0 8px}
.ev3d-btn{display:block;padding:7px 12px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:var(--ink)!important;text-decoration:none!important;font-weight:550}
.ev3d-btn:hover{background:var(--accent-soft);border-color:var(--accent)}
.ev3d-seg{display:inline-flex;border:1px solid #d1d5db;border-radius:8px;overflow:hidden;margin:2px 0}
.ev3d-seg button,.ev3d-colorby button{border:none!important;border-radius:0!important;border-right:1px solid #e5e7eb!important}
.ev3d-seg button:last-child{border-right:none!important}
.ev3d-colorby{gap:0;display:inline-flex;border:1px solid #d1d5db;border-radius:8px;overflow:hidden;flex-wrap:wrap;margin:8px 0}
.ev3d-colorby>span,.ev3d-colorby{font-weight:550}
.ev3d-seg .ev3d-on,.ev3d-colorby .ev3d-on,.ev3d-switch .ev3d-on{background:#273a73!important;color:#fff!important}
.ev3d-legend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0 2px;color:#374151}
.ev3d-legend i,.ev3d-switch i,.ev3d-card-head i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.ev3d-cards{display:grid;gap:8px;margin:8px 0}
.ev3d-card{border:1px solid var(--line);border-radius:9px;padding:8px 10px;background:#fff}
.ev3d-card-on{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.ev3d-card-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:2px}
.ev3d-card-actions{display:flex;gap:6px;margin-top:6px}
.ev3d-switch{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:2px 0 8px}
.ev3d-switch button{display:inline-flex;align-items:center}
.ev3d-summary{border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin:4px 0 10px;background:#fcfcff}
.ev3d-summary-head{margin-bottom:6px}
.ev3d-tiles{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:6px}
.ev3d-tile{background:#fff;border:1px solid var(--line);border-radius:8px;padding:6px 4px;text-align:center}
.ev3d-tile b{display:block;font-size:16px;line-height:1.2}
.ev3d-tile span{font-size:10.5px;color:var(--mute)}
.ev3d-t-ok{color:#17602b}.ev3d-t-warn{color:#8a5a00}.ev3d-t-muted{color:#555}
.ev3d-tile.ev3d-t-ok{background:#effaf2;border-color:#cdebd5}.ev3d-tile.ev3d-t-warn{background:#fff8e6;border-color:#f3e1a8}.ev3d-tile.ev3d-t-muted{background:#f3f4f6}
.ev3d-selbar{background:#fff;border:1px solid #e6d9a8;border-radius:9px;box-shadow:0 2px 6px rgba(16,24,40,.08);padding:6px 8px;top:4px}
.ev3d-selbar b{margin-right:4px}
.ev3d-tv{border-radius:9px;border-color:var(--line)}
.ev3d-info{background:#fff8e1;border:1px solid #f3e1a8;border-radius:8px}
.ev3d-error{border:1px solid #f5c2c2;border-radius:8px}
.ev3d-busy{border:1px solid #cfd8ff;border-radius:8px}
.ev3d-colorbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ev3d-colorbar .ev3d-colorby{margin:8px 0}
.ev3d-brand{font-size:14px;font-weight:650;margin-left:8px;vertical-align:middle}
.ev3d-layerblock{border-left:4px solid var(--accent);padding:2px 0 2px 10px;margin:12px 0}
.ev3d-layerhead{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px}
.ev3d-layerhead i{display:inline-block;width:11px;height:11px;border-radius:3px}
.ev3d-clickrow{cursor:pointer}

/* ---- 1.1 layout ----------------------------------------------------------------------------- */
.ev3d-summarycard{background:#fff;border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:var(--r);padding:10px 12px;margin:10px 0;line-height:1.5;box-shadow:0 1px 2px rgba(16,24,40,.05)}
.ev3d-summarycard-title{font-size:16px;font-weight:700;margin-bottom:2px}
.ev3d-tabs{display:flex;gap:0;margin:12px 0 4px;border-bottom:2px solid var(--line)}
.ev3d-tabs button{border:none!important;border-radius:8px 8px 0 0!important;background:transparent!important;padding:8px 18px!important;font-weight:650;color:var(--mute)!important;border-bottom:3px solid transparent!important;margin-bottom:-2px}
.ev3d-tabs button:hover:not(:disabled){color:var(--ink)!important;background:var(--accent-soft)!important}
.ev3d-tabs .ev3d-tab-on{color:var(--accent)!important;border-bottom-color:var(--accent)!important}
.ev3d-picker{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}
.ev3d-pick{display:flex;flex-direction:column;align-items:flex-start;padding:5px 9px!important;border-radius:8px!important;text-align:left;line-height:1.25}
.ev3d-pick-id{font-weight:650}
.ev3d-pick-meta{font-size:10.5px;color:var(--mute)}
.ev3d-pick-loaded{background:#eef6ff!important;border-color:#9bbcf0!important}
.ev3d-pick-on{background:var(--accent)!important;border-color:var(--accent)!important;color:#fff!important}
.ev3d-pick-on .ev3d-pick-meta{color:#dbe4ff}
.ev3d-pick-none .ev3d-pick-id{color:var(--mute)}
.ev3d-loaded{display:flex;flex-direction:column;gap:4px;margin:4px 0}
.ev3d-loaded-item{display:flex;align-items:center;gap:8px;background:#fff;border:1px solid var(--line);border-radius:8px;padding:4px 8px}
.ev3d-loaded-on{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.ev3d-loaded-off{opacity:.55}
.ev3d-loaded-item i,.ev3d-swatch{display:inline-block;width:11px;height:11px;border-radius:3px;flex:none}
.ev3d-loaded-name{flex:1;text-align:left;border:none!important;background:none!important;font-weight:600;padding:2px 4px!important}
.ev3d-x{font-size:11px;padding:1px 8px!important;color:#6b7280}
.ev3d-x:hover{color:#b42318}
.ev3d-toolbar{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:6px 10px;margin:8px 0}
.ev3d-toolrow{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:3px 0}
.ev3d-toolrow>.ev3d-dim{min-width:110px}
.ev3d-toolrow label{display:inline-flex;align-items:center;gap:4px;cursor:pointer}
.ev3d-tabpane{padding-top:6px}
.ev3d-step{display:flex;align-items:center;gap:8px;font-weight:650;margin:14px 0 6px}
.ev3d-stepno{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:var(--accent);color:#fff;font-size:11px}
.ev3d-two{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ev3d-two label{display:flex;flex-direction:column;gap:3px;color:var(--mute);font-size:11.5px}
.ev3d-two select,.ev3d-addrow select{width:100%}
.ev3d-addrow{display:flex;gap:6px;margin-top:8px}
.ev3d-addrow select{flex:1}
.ev3d-options{display:flex;flex-direction:column;gap:6px}
.ev3d-option{display:flex;gap:10px;align-items:flex-start;background:#fff;border:1px solid var(--line);border-radius:9px;padding:8px 10px;cursor:pointer;transition:border-color .12s,box-shadow .12s}
.ev3d-option:hover{border-color:#b6c3f5}
.ev3d-option-on{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.ev3d-option input{margin-top:3px}
.ev3d-resultcard{background:#fff;border:1px solid var(--line);border-left:4px solid #2f9e57;border-radius:var(--r);padding:10px 12px;margin:10px 0}
.ev3d-result-head{font-weight:700;margin-bottom:6px}
.ev3d-tiles-3{grid-template-columns:repeat(3,1fr)}
.ev3d-layerblock-on{background:linear-gradient(90deg,rgba(58,91,217,.04),transparent 40%)}
.ev3d-layerhead{cursor:pointer;user-select:none}
.ev3d-layerhead .ev3d-chev{margin-right:4px}
.ev3d-error .ev3d-x,.ev3d-info .ev3d-x{float:right}
::-webkit-scrollbar{width:9px;height:9px}
::-webkit-scrollbar-thumb{background:#c7cbd6;border-radius:6px}
`;
