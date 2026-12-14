// Styles for the WikiCheck badge and panel (rendered inside a shadow root so Wikipedia's CSS can't clash).
globalThis.WIKICHECK_CSS = `
:host { all: initial; display: inline-block; position: relative; vertical-align: middle; margin-left: 12px;
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --bg: #fff; --fg: #202122; --muted: #54595d; --line: #dadde3; --soft: #f6f7f9;
  --good: #14866d; --goodbg: #d5fdf4; --mid: #a66200; --midbg: #fef6e7; --bad: #bf3c2c; --badbg: #fee7e6; }
:host(.dark) { --bg: #1f2023; --fg: #eaecf0; --muted: #a2a9b1; --line: #3a3d42; --soft: #2a2c30;
  --good: #3ec4a0; --goodbg: #123d33; --mid: #e8a33a; --midbg: #3f3018; --bad: #ff8173; --badbg: #4a1f1b; }
:host([data-pos=corner]) { position: fixed; top: 64px; right: 16px; z-index: 2147483000; margin: 0; }
.badge { display: inline-flex; gap: 6px; align-items: center; padding: 0; border: 0; border-radius: 999px;
  background: none; color: var(--fg); cursor: pointer; font: inherit; font-size: 12px; }
/* Floating over the article, each chip gets its own shadow (there is no outline around them). */
.badge.corner > :not([hidden]) { box-shadow: 0 2px 8px rgba(0,0,0,.2); }
.badge.corner > :not([hidden]):hover { box-shadow: inset 0 0 0 1px currentColor, 0 2px 8px rgba(0,0,0,.2); }
/* When the badge runs out of room it wraps between chips, never inside one ("Many reverts" stays on one line). */
.badge { flex-wrap: wrap; row-gap: 4px; }
.badge > * { white-space: nowrap; }
/* Each chip opens the panel, so the one under the pointer gets the hover ring, not the whole badge. */
.badge > * { transition: box-shadow .12s; }
.badge > :hover { box-shadow: inset 0 0 0 1px currentColor; }
.chip:hover { box-shadow: inset 0 0 0 1px var(--muted); }
.badge.loading { opacity: .7; }
.badge.loading .chip b { animation: pulse 1s infinite; }
@keyframes pulse { 50% { opacity: .3; } }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; background: var(--soft); }
.chip b { font-weight: 700; min-width: 1.4em; text-align: right; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.chip.good { background: var(--goodbg); } .chip.good .dot { background: var(--good); } .chip.good b { color: var(--good); }
.chip.mid { background: var(--midbg); } .chip.mid .dot { background: var(--mid); } .chip.mid b { color: var(--mid); }
.chip.bad { background: var(--badbg); } .chip.bad .dot { background: var(--bad); } .chip.bad b { color: var(--bad); }
.alert { padding: 1px 8px; border-radius: 999px; font-weight: 600; }
.alert.bad, .alert.err { background: var(--bad); color: #fff; }
.relchip { padding: 1px 8px; border-radius: 999px; font-weight: 600; background: var(--midbg); color: var(--mid); white-space: nowrap; }
.srcchip { padding: 1px 8px; border-radius: 999px; font-weight: 600; background: var(--badbg); color: var(--bad); }
.alert.warn { background: var(--midbg); color: var(--mid); }
.alert.ok { background: var(--soft); color: var(--muted); }
.sumchip { padding: 1px 8px; border-radius: 999px; font-weight: 600; background: var(--soft); color: var(--muted); }
.sumchip.good { background: var(--goodbg); color: var(--good); } .sumchip.mid { background: var(--midbg); color: var(--mid); } .sumchip.bad { background: var(--soft); color: var(--fg); }
.panel { position: absolute; left: 0; top: calc(100% + 6px); width: 380px; max-height: 70vh; overflow: auto; z-index: 2147483000;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px;
  box-shadow: 0 8px 28px rgba(0,0,0,.22); font-size: 13px; text-align: left; }
.panel.corner { left: auto; right: 0; }
/* An open panel stays where it is on screen while the article scrolls (jumping to a highlight scrolls it). */
.panel.pinned { position: fixed; }
.jump { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
.jump button { font: inherit; font-size: 12px; padding: 1px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--fg); cursor: pointer; }
.jump button:disabled { opacity: .4; cursor: default; }
:focus-visible { outline: 2px solid #36c; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .badge.loading .chip b { animation: none; opacity: .5; } .badge > * { transition: none; } }
.hd { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; margin-bottom: 8px; }
.muted { color: var(--muted); } .small { font-size: 12px; }
.status { padding: 6px 10px; border-radius: 6px; font-weight: 600; margin-bottom: 10px; }
.status.ok { background: var(--goodbg); color: var(--good); }
.status.warn, .status.info { background: var(--midbg); color: var(--mid); }
.status.bad { background: var(--badbg); color: var(--bad); }
.scores { display: flex; gap: 10px; margin-bottom: 8px; }
.score { flex: 1; text-align: center; padding: 8px; border-radius: 8px; background: var(--soft); }
.score .num { font-size: 28px; font-weight: 800; line-height: 1.1; }
.score.good .num { color: var(--good); } .score.mid .num { color: var(--mid); } .score.bad .num { color: var(--bad); }
.note { font-size: 12px; color: var(--mid); margin: 4px 0; }

.legend { border-top: 1px solid var(--line); padding: 8px 0 6px; }
.toggle { display: flex; gap: 6px; align-items: center; font-weight: 600; cursor: pointer; }
.keys { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 4px; }
.key { display: inline-flex; align-items: center; gap: 5px; font: inherit; font-size: 12px; padding: 2px 8px; border-radius: 999px;
  border: 1px solid var(--line); background: var(--bg); color: var(--fg); cursor: pointer; }
.key:disabled { opacity: .5; cursor: default; }
.key b { font-weight: 700; }
.sw { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
.key.sus .sw { background: rgba(255,70,70,.45); box-shadow: inset 0 -2px 0 #d33; }
.key.recent .sw { background: rgba(255,213,0,.55); box-shadow: inset 0 -2px 0 rgba(214,163,0,.9); }
.key.src .sw { background: #d33; border-radius: 2px; }
.lastgood { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin-bottom: 10px; background: var(--soft); }
.lg-btns { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.lg-btns .btn { margin: 0; text-decoration: none; display: inline-block; }
.btn.primary { background: #36c; border-color: #36c; color: #fff; }
:host(.dark) .btn.primary { background: #4b77d6; border-color: #4b77d6; }
:host(.dark) a.btn { color: var(--fg); } :host(.dark) a.btn.primary { color: #fff; }
.chart-title { font-size: 12px; font-weight: 600; margin: 4px 0 2px; }
.chart { position: relative; }
.chart svg { display: block; overflow: visible; }
.chart .bar { fill: #3366cc; }
.chart .bar.partial { fill: #9fb4e3; }
:host(.dark) .chart .bar { fill: #7c9ef0; }
:host(.dark) .chart .bar.partial { fill: #4a5d8a; }
.chart .empty { fill: var(--line); }
.chart .grid { stroke: var(--line); stroke-width: 1; stroke-dasharray: 2 3; }
.chart .base { stroke: var(--muted); stroke-width: 1; }
.chart .ax { font-size: 9px; fill: var(--muted); }
.chart .hit { fill: transparent; cursor: default; }
.chart .hit.on { fill: rgba(51,102,204,.08); }
.ctip { position: absolute; top: -6px; width: 120px; padding: 5px 7px; font-size: 11px; line-height: 1.35; border-radius: 6px;
  background: var(--fg); color: var(--bg); pointer-events: none; transform: translateY(-100%); }
.key.flag .sw { background: rgba(255,140,0,.45); border-radius: 2px; }
details { border-top: 1px solid var(--line); padding: 6px 0; }
summary { cursor: pointer; font-weight: 600; }
.q { font-weight: 400; font-size: 11px; color: var(--muted); margin-left: 4px; }
.explain { font-size: 12px; color: var(--muted); margin: 6px 0; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
td { padding: 3px 4px; border-bottom: 1px solid var(--line); vertical-align: top; }
td.v { color: var(--muted); } td.s { text-align: right; width: 34px; }
.pill { display: inline-block; min-width: 26px; text-align: center; border-radius: 999px; padding: 0 5px; font-weight: 700; }
.pill.good { background: var(--goodbg); color: var(--good); } .pill.mid { background: var(--midbg); color: var(--mid); }
.pill.bad { background: var(--badbg); color: var(--bad); }
.edits { list-style: none; padding: 0; margin: 4px 0; }
.edits li { padding: 6px 8px; border-radius: 6px; background: var(--soft); margin-bottom: 4px; }
.edits li.sus { background: var(--badbg); }
.edits li.watch { background: var(--midbg); }
.alert.info { background: var(--soft); color: var(--muted); }
.tag { font-size: 10px; padding: 0 5px; border-radius: 4px; background: var(--line); }
.badtxt { color: var(--bad); }
a { color: #36c; } :host(.dark) a { color: #88a3e8; }
.ft { display: flex; gap: 12px; align-items: center; border-top: 1px solid var(--line); padding-top: 8px; margin-top: 4px; font-size: 12px; }
.btn { margin-left: auto; font: inherit; font-size: 12px; padding: 3px 10px; border-radius: 6px; border: 1px solid var(--line);
  background: var(--soft); color: var(--fg); cursor: pointer; }

.dispchip { margin-left: 2px; }
.research ul { margin: 4px 0 6px; padding-left: 18px; }
.research li { margin: 2px 0; }
.disp li.strong { color: var(--bad); font-weight: 600; }
.talk { margin: 4px 0 6px; padding-left: 18px; }
.talk li.fact a { font-weight: 700; }
.typebar { display: flex; height: 10px; border-radius: 5px; overflow: hidden; margin: 6px 0 4px; gap: 2px; }
.typekeys { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 12px; margin-bottom: 4px; }
.tk { display: inline-flex; align-items: center; gap: 4px; }
.tk .sw { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
.t-journal { background: #14866d; } .t-book { background: #36c; } .t-news { background: #8a4fd8; }
.t-web { background: #a2a9b1; } .t-other { background: #c8ccd1; } .t-none { background: #e07b00; }
table.ages { width: 100%; border-collapse: collapse; font-size: 12px; margin: 4px 0; }
table.ages th { text-align: left; font-weight: 600; color: var(--muted, #54595d); }
table.ages td.v, table.ages th:not(:first-child) { text-align: right; }
table.ages tr.old td { color: var(--bad); font-weight: 600; }

.mapbtn { margin-left: 6px; padding: 3px 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--bg); color: var(--fg);
  cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.06); vertical-align: middle; }
.mapbtn:hover { border-color: var(--muted); }
:host([data-pos=corner]) .mapbtn { display: inline-block; margin: 6px 0 0 6px; }
.modebtn.research { background: #36c; color: #fff; border-color: #36c; }

.modes { display: flex; gap: 0; margin: 6px 0 8px; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.mode { flex: 1; border: 0; background: var(--bg); color: var(--fg); font: inherit; font-size: 12px; font-weight: 600; padding: 5px 0; cursor: pointer; }
.mode + .mode { border-left: 1px solid var(--line); }
.mode.on { background: #36c; color: #fff; }
.ver { margin-top: 6px; text-align: right; }

.checkall .btn { margin-left: 0; }
.checkall { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 4px; }
.vb { display: inline-block; min-width: 1.1em; text-align: center; color: #fff; border-radius: 3px; padding: 0 3px; font-size: 10px; }
.vb.g { background: #14866d; } .vb.m { background: #c27c0e; } .vb.b { background: #72777d; } .vb.u { background: #a2a9b1; }
`;
