// Static assets of the review UI (inlined so the package needs no asset copy step). The app script is
// dist/ui/app.js, built by tsdown from src/ui/app/main.ts.

export const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>eyeshine review</title>
<link rel="stylesheet" href="/assets/ui.css">
<script type="module" src="/assets/app.js"></script>
</head>
<body>
<header class="topbar">
<a class="brand" href="#/runs">eyeshine</a>
<span class="spacer"></span>
<button type="button" class="reviewer" data-action="reviewer" title="Change the reviewer name"></button>
</header>
<main id="app" aria-live="polite"><p class="empty">Loading…</p></main>
<div id="toast" role="status" hidden></div>
</body>
</html>
`;

export const UI_CSS = `:root{--fg:#1f2328;--muted:#57606a;--border:#d0d7de;--bg:#fff;--soft:#f6f8fa;--accent:#0969da;
--ok:#1e7e34;--bad:#c62828;--warn:#b26a00;--rescued:#8250df;--new:#0969da;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--fg:#e6edf3;--muted:#8d96a0;--border:#30363d;--bg:#0d1117;--soft:#161b22;--accent:#4493f8}}
*{box-sizing:border-box}
body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);background:var(--bg)}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
button{font:inherit;cursor:pointer;border:1px solid var(--border);background:var(--soft);color:var(--fg);border-radius:6px;padding:5px 12px}
button:hover{border-color:var(--accent)}button:disabled{opacity:.5;cursor:default}
input{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:5px 9px}
.topbar{display:flex;align-items:center;gap:12px;padding:10px 20px;border-bottom:1px solid var(--border);position:sticky;top:0;background:var(--bg);z-index:5}
.brand{font-weight:700;font-size:16px;color:var(--fg)}.spacer{flex:1}
main{padding:20px;max-width:1500px;margin:0 auto}
h1{font-size:20px;margin:0;word-break:break-all}
.empty{color:var(--muted);padding:24px 0}
.badge,.count{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;color:#fff;background:var(--muted);white-space:nowrap}
/* Status colours apply to badges and counters only: rows carry the same class names. */
:is(.badge,.count).status-passed{background:var(--ok)}
:is(.badge,.count):is(.status-failed,.status-error,.status-ai-rejected){background:var(--bad)}
:is(.badge,.count).status-ai-rescued{background:var(--rescued)}:is(.badge,.count).status-new{background:var(--new)}
.count.pending{background:var(--warn)}
.runs,.checks{list-style:none;margin:0;padding:0;border:1px solid var(--border);border-radius:8px;overflow:hidden}
.run a,.check-row a{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 14px;color:var(--fg)}
.run+.run,.check-row+.check-row{border-top:1px solid var(--border)}
.run a:hover,.check-row a:hover,.check-row a:focus{background:var(--soft);text-decoration:none}
.run-id{font-family:ui-monospace,monospace;font-weight:600}.run-meta{color:var(--muted);flex:1}
.check-title{flex:1}.check-name{color:var(--muted);font-family:ui-monospace,monospace;font-size:12px}
.warning,.check-header .message.warning{color:var(--warn)}
.check-row.pending{box-shadow:inset 3px 0 var(--warn)}
.run-header,.check-header{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:14px}
.run-header h1{flex:1}.back{white-space:nowrap}
.check-header .message{flex-basis:100%;margin:0;color:var(--muted)}.nav{margin-left:auto}.nav+.nav{margin-left:0}
.filters,.modes{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.filter,.mode{padding:4px 10px;border:1px solid var(--border);border-radius:999px;color:var(--fg)}
.filter.active,.mode.active{border-color:var(--accent);background:var(--soft);font-weight:600}
.filter span{color:var(--muted)}
input[type=search]{width:100%;max-width:420px;margin-bottom:12px}
.compare{margin:8px 0 16px}
.compare-side-by-side,.compare-diff{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;align-items:start}
figure{margin:0;border:1px solid var(--border);border-radius:8px;padding:8px;background:var(--soft)}
figure img,.slider img,.overlay img{display:block;max-width:100%;height:auto;image-rendering:pixelated}
figcaption{color:var(--muted);font-size:12px;margin-top:6px}
.slider,.overlay{position:relative;display:inline-block;max-width:100%;border:1px solid var(--border)}
.slider-top{position:absolute;inset:0;clip-path:inset(0 0 0 var(--split))}
.overlay-top{position:absolute;inset:0;opacity:var(--opacity)}
.slider input,.overlay input{display:block;width:100%;margin:8px 0 0}
.decide{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px;border:1px solid var(--border);border-radius:8px;margin:12px 0}
.decide input{flex:1;min-width:220px}.decide .hint{flex-basis:100%;margin:0}
.decide button:is([value=update],[value=approve]){border-color:var(--ok)}.decide button[value=reject]{border-color:var(--bad)}
.verdicts h3{margin:12px 0 6px;font-size:15px}.verdicts ol{margin:0;padding-left:20px}
.verdict{margin:6px 0;padding:6px 10px;border-radius:6px;background:var(--soft)}
.verdict span{display:inline-block;margin-right:8px;font-size:12px}.verdict-target{font-weight:700}
.verdict-decision{padding:0 8px;border-radius:999px;color:#fff;background:var(--muted)}
.verdict-equivalent .verdict-decision{background:var(--ok)}.verdict-different .verdict-decision{background:var(--bad)}
.verdict-error .verdict-decision{background:var(--warn)}.verdict p{margin:4px 0}.verdict-meta{color:var(--muted);font-size:12px}
.review{margin:8px 0;padding:6px 10px;border-radius:6px;border:1px solid var(--warn)}
.review-approve,.review-update{border-color:var(--ok)}.review-reject{border-color:var(--bad)}
#toast{position:fixed;bottom:20px;right:20px;max-width:480px;padding:10px 14px;border-radius:8px;background:var(--fg);color:var(--bg);white-space:pre-line;z-index:10}
#toast.error{background:var(--bad);color:#fff}
kbd{font-family:ui-monospace,monospace;font-size:11px;border:1px solid var(--border);border-radius:4px;padding:0 4px}
.hint{color:var(--muted);font-size:12px;margin-top:16px}
.edit-regions{margin-left:auto;padding:4px 10px;border:1px dashed var(--accent);border-radius:999px}
.file{color:var(--muted);font-size:12px}
.toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px}
.toolbar [aria-pressed=true]{border-color:var(--accent);background:var(--accent);color:#fff}
.toolbar [data-action=save]:not(:disabled){border-color:var(--ok);font-weight:600}
.coverage{color:var(--muted);margin:0 0 10px}
.regions-layout{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:16px;align-items:start}
@media (max-width:900px){.regions-layout{grid-template-columns:1fr}}
.editor-canvas{position:relative;border:1px solid var(--border);user-select:none;touch-action:none;cursor:crosshair;line-height:0}
.editor-canvas img{display:block;width:100%;height:auto;pointer-events:none}
.editor-canvas>div{position:absolute;box-sizing:border-box}
.run-region{border:1px dashed var(--muted);pointer-events:none}
.cluster{pointer-events:none;outline:2px solid var(--bad);outline-offset:1px;background:rgb(198 40 40/.12)}
.cluster-covered{outline-color:var(--ok);background:rgb(30 126 52/.1)}
.cluster-partial{outline-color:var(--warn);background:rgb(178 106 0/.12)}
.region{border:2px solid var(--c);background:color-mix(in srgb,var(--c) 18%,transparent);cursor:move;--c:var(--muted)}
.region-ignore{--c:#57606a}.region-tolerance{--c:#0969da}.region-displacement{--c:#bf8700}.region-ai{--c:#8250df}
.reach{border:1px dashed var(--c);pointer-events:none}
.region.selected{box-shadow:0 0 0 2px var(--bg),0 0 0 4px var(--c);z-index:2}
.region-label{position:absolute;left:-2px;top:-20px;padding:1px 6px;border-radius:4px 4px 0 0;background:var(--c);color:#fff;font-size:11px;line-height:17px;white-space:nowrap}
.handle{position:absolute;width:10px;height:10px;margin:-6px 0 0 -6px;border:1px solid var(--c);background:var(--bg)}
.handle-nw{left:0;top:0;cursor:nwse-resize}.handle-n{left:50%;top:0;cursor:ns-resize}.handle-ne{left:100%;top:0;cursor:nesw-resize}
.handle-e{left:100%;top:50%;cursor:ew-resize}.handle-se{left:100%;top:100%;cursor:nwse-resize}.handle-s{left:50%;top:100%;cursor:ns-resize}
.handle-sw{left:0;top:100%;cursor:nesw-resize}.handle-w{left:0;top:50%;cursor:ew-resize}
.drawing{border:2px dashed var(--accent);background:rgb(9 105 218/.12);pointer-events:none}
.regions-panel{border:1px solid var(--border);border-radius:8px;padding:12px;position:sticky;top:64px}
.regions-panel h2{margin:0 0 8px;font-size:15px}
.region-list{margin:0 0 10px;padding:0;list-style:none}
.region-item{display:flex;align-items:center;gap:6px;margin:2px 0}
.region-item button{flex:1;text-align:left;border-color:transparent;background:none}
.region-item.selected button{border-color:var(--accent);background:var(--soft)}
.type{font-size:11px;color:var(--muted)}
.rule{display:grid;gap:8px;border-top:1px solid var(--border);padding-top:10px}
.more summary{cursor:pointer;font-size:12px;color:var(--muted)}.more label{margin-top:8px}
.rule label{display:grid;gap:4px;font-size:12px;color:var(--muted)}
.rule input,.rule select,.rule textarea{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:5px 8px}
.rule textarea{resize:vertical}.target{margin:0;font-size:12px}
.issue{margin:0;color:var(--bad);font-size:12px}
.rule-actions{display:flex;gap:6px}.rule-actions [data-action=remove]{margin-left:auto;border-color:var(--bad)}
.note{color:var(--muted);font-size:12px;margin:12px 0 0}
.try{display:grid;gap:6px;justify-items:start}
.try-hint,.try-running,.try-meta{margin:0;color:var(--muted);font-size:12px}
.try-result{margin:0;padding:6px 8px;border-radius:6px;border-left:3px solid var(--muted);background:var(--soft)}
.try-result strong{margin-right:4px}
.try-accepted{border-color:var(--ok)}.try-accepted strong{color:var(--ok)}
.try-rejected,.try-error{border-color:var(--bad)}:is(.try-rejected,.try-error) strong{color:var(--bad)}
.try-unsure{border-color:var(--warn)}.try-unsure strong{color:var(--warn)}
.try-no-change{border-color:var(--accent)}.try-no-change strong{color:var(--accent)}
.try-prompt{font-size:12px;width:100%}.try-prompt summary{cursor:pointer;color:var(--muted)}
.try-prompt pre{white-space:pre-wrap;font-size:11px;max-height:220px;overflow:auto;background:var(--soft);padding:6px;border-radius:6px;margin:4px 0 0}
`;
