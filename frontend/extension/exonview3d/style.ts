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
`;
