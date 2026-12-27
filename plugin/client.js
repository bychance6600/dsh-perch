window.__ModuleLoader__.load({
  id: 'dsh-perch',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    const STAR_CSS = `
.perch-app.star-page{width:100%;height:100%;padding:0;overflow:hidden;overscroll-behavior:contain;background:#071727;color:#f2e8d6;container:perchstar / inline-size;font-family:"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;font-size:16px;line-height:1.6;--star-gold:#edce9b;--star-mint:#bce6dd;--star-line:#29434d;--star-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif} .perch-app.star-page *{box-sizing:border-box} .perch-app.star-page .star-shell{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:#071727;isolation:isolate}
.perch-app .star-top{position:relative;z-index:20;flex:0 0 98px;height:98px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:0 4.25cqw;border-bottom:1px solid #233a4533;font-size:clamp(15px,1.34cqw,19px);letter-spacing:.08em} .perch-app .star-brand{appearance:none;border:0;background:none;padding:0;margin:0;cursor:pointer;justify-self:start;display:flex;align-items:center;min-height:44px} .perch-app .star-logo{display:block;width:clamp(116px,11.4cqw,190px);height:auto} .perch-app .star-nav{display:flex;align-items:center;justify-content:center;gap:clamp(22px,3.65cqw,84px);color:#c1d6e1} .perch-app .star-nav button{appearance:none;border:0;background:transparent;color:inherit;font:inherit;letter-spacing:inherit;cursor:pointer;height:48px;position:relative;padding:0 4px;white-space:nowrap} .perch-app .star-nav button:hover,.perch-app .star-nav button[aria-current=page]{color:#FFF3DC} .perch-app .star-nav button[aria-current=page]{color:#edce9b} .perch-app .star-nav button[aria-current=page]:after{content:"";position:absolute;inset:auto 0 0;margin:auto;width:38px;height:8px;background:#FFDA9E;clip-path:polygon(0 45%,37% 45%,37% 55%,0 55%,0 45%,43% 45%,48% 35%,50% 0,53% 35%,59% 45%,100% 45%,100% 55%,59% 55%,53% 65%,50% 100%,48% 65%,43% 55%,43% 45%)} .perch-app .star-nav button:focus-visible,.perch-app .star-menu:focus-visible,.perch-app .star-brand:focus-visible{outline:2px solid #FFE1AF;outline-offset:3px;border-radius:6px} .perch-app .star-menu{display:none;appearance:none;border:0;background:transparent;color:#c1d6e1;width:44px;height:44px;justify-self:end;cursor:pointer;padding:0;align-items:center;justify-content:center} .perch-app .star-menu svg{width:24px;height:24px;stroke:currentColor;stroke-width:1.5;fill:none;stroke-linecap:round}
.perch-app .star-main{position:relative;flex:1 1 0%;min-height:0;display:flex;flex-direction:column;padding:0 4.4cqw} .perch-app .star-stage{position:relative;flex:1 1 0%;min-height:260px;overflow:hidden} .perch-app .star-stage .perch-star-canvas{position:absolute;inset:0;display:block;width:100%;height:100%;touch-action:none;cursor:grab} .perch-app .star-stage .perch-star-canvas:active{cursor:grabbing} .perch-app .star-stage .perch-star-canvas:focus-visible{outline:2px solid #ffe1af;outline-offset:-2px} .perch-app .star-stage .perch-star-canvas-off{display:none} .perch-app .star-note{position:absolute;left:0;right:0;top:46%;text-align:center;margin:0;color:#b6d7d1;font-size:14px;z-index:3}
.perch-app .star-head{position:absolute;left:0;top:clamp(16px,3.6cqh,34px);z-index:2;pointer-events:none;max-width:54%} .perch-app .star-head h1{font-family:var(--star-serif);font-weight:500;font-size:clamp(34px,3.6cqw,60px);line-height:1.15;letter-spacing:.12em;color:#f2e8d6;margin:0 0 8px} .perch-app .star-stats{font-size:clamp(12px,.95cqw,15px);letter-spacing:.04em;color:#b6d7d1;font-variant-numeric:tabular-nums} .perch-app .star-stats span{margin-right:clamp(8px,1.1cqw,18px);white-space:nowrap}
.perch-app .star-hint{position:absolute;left:50%;top:22px;transform:translateX(-50%);z-index:2;max-width:56%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#d8e5dd;background:#0a2030cc;border:1px solid #29434d;border-radius:20px;padding:7px 14px;font-size:12px;line-height:1.5;pointer-events:none}
.perch-app .star-actions{position:absolute;right:0;top:24px;z-index:4;display:flex;gap:10px} .perch-app .star-btn{appearance:none;border:1px solid #2c4650;border-radius:24px;background:#0a1c2bcc;color:#c1d6e1;font:inherit;font-size:15px;line-height:1.35;padding:11px 20px;cursor:pointer;transition:border-color .2s,color .2s,background-color .2s;white-space:nowrap} .perch-app .star-btn:hover{border-color:#6d9995;color:#fff4df;background:#10293a} .perch-app .star-btn:focus-visible{outline:2px solid #ffe1af;outline-offset:3px} .perch-app .star-btn[aria-pressed=true]{border-color:#bce6dd;color:#f2e8d6}
.perch-app .star-help{position:absolute;right:0;bottom:122px;z-index:6;max-width:min(490px,70cqw);border:1px solid #35515a;border-radius:16px;background:#0b2030ed;padding:16px 18px;color:#c1d6e1;font-size:14px;line-height:1.7;box-shadow:0 18px 45px #0005} .perch-app .star-help[hidden],.perch-app .star-list[hidden]{display:none}
.perch-app .star-key{position:absolute;left:0;bottom:26px;z-index:2;display:flex;gap:18px;color:#d5c7ad;font-size:13px;pointer-events:none} .perch-app .star-key span{display:flex;align-items:center;gap:7px} .perch-app .star-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#f3e8d5;box-shadow:0 0 9px #f3e8d5aa} .perch-app .star-dot.person{background:#bce6dd;box-shadow:0 0 9px #bce6ddaa} .perch-app .star-dot.entity{background:#d4c3e9;box-shadow:0 0 9px #d4c3e9aa}
.perch-app .star-zoom{position:absolute;right:0;bottom:22px;z-index:3;display:flex;gap:8px} .perch-app .star-zoom .star-btn{width:42px;height:42px;padding:0;border-radius:50%;font-size:22px;line-height:1;display:inline-flex;align-items:center;justify-content:center} .perch-app .star-zoom .star-spin-icon{display:none} .perch-app .star-spin-icon svg{width:16px;height:16px;fill:currentColor;stroke:none}
.perch-app .star-waitbox{position:absolute;inset:0;z-index:3;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px} .perch-app .star-waitbox .perch-note{margin:0;color:#b6d7d1;font-size:15px} .perch-app .star-waitbox .perch-error{color:#FFDA9E}
.perch-app .star-time{flex:0 0 auto;min-width:0;border-top:1px solid #30454d;padding:17px 0 0} .perch-app .star-when{display:flex;align-items:center;gap:20px;min-height:30px;color:#edce9b;font-size:15px;flex-wrap:wrap} .perch-app .star-when-count{color:#edce9b} .perch-app .star-milestone{margin-left:auto;color:#f1d69f} .perch-app .star-scrub{display:grid;grid-template-columns:130px minmax(0,1fr);align-items:center;gap:24px;margin-top:13px} .perch-app .star-play{appearance:none;border:0;border-radius:24px;background:#bce6dd;color:#102d34;font:inherit;font-size:15px;line-height:1.4;padding:13px 23px;cursor:pointer;white-space:nowrap} .perch-app .star-play:hover{background:#d9f4ec} .perch-app .star-play:focus-visible{outline:2px solid #ffe1af;outline-offset:3px} .perch-app .star-rangebox{min-width:0} .perch-app .star-rangebox input{display:block;width:100%;height:22px;margin:0;cursor:pointer;accent-color:#f0d09b} .perch-app .star-ends{display:flex;justify-content:space-between;gap:8px;color:#aabfc1;font-size:13px;margin-top:3px}
.perch-app .star-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0 2px;color:#8fa7b5;font-size:12px;line-height:1.6} .perch-app .star-foot-note{min-width:0} .perch-app .star-list-btn{appearance:none;flex:none;border:1px solid #2c4650;border-radius:20px;background:#0a1c2bcc;color:#c1d6e1;font:inherit;font-size:12px;line-height:1.4;padding:6px 14px;cursor:pointer;white-space:nowrap} .perch-app .star-list-btn:hover{border-color:#6d9995;color:#fff4df} .perch-app .star-list-btn:focus-visible{outline:2px solid #ffe1af;outline-offset:3px}
.perch-app .star-list{position:absolute;z-index:8;left:4.4cqw;right:4.4cqw;top:clamp(130px,18%,180px);bottom:clamp(140px,24%,200px);overflow:auto;overscroll-behavior:contain;background:#0a1c2bee;border:1px solid #35515a;border-radius:16px;padding:12px 18px;box-shadow:0 18px 45px #0007} .perch-app .star-list .perch-graph-h{margin:4px 0 6px;color:#edce9b;font-size:16px} .perch-app .star-list .perch-graph-item{border-color:#ffffff1f;color:#f2e8d6} .perch-app .star-list .perch-graph-edge{border-left-color:#edce9b;background:#ffffff08;color:#c1d6e1} .perch-app .star-list .perch-graph-edge-kind{color:#edce9b} .perch-app .star-stage.perch-star-off{flex:0 0 auto;min-height:0;height:auto;overflow:visible} .perch-app .star-stage.perch-star-off .star-head{position:static;max-width:none;padding-top:6px} .perch-app .star-stage.perch-star-off .star-head h1{font-size:30px;margin-bottom:2px} .perch-app .star-stage.perch-star-off .star-note{position:static;top:auto;left:auto;right:auto;text-align:left;margin:8px 0 0;padding:0} .perch-app .star-stage.perch-star-off .star-hint,.perch-app .star-stage.perch-star-off .star-key{display:none} .perch-app .star-list-degrade{position:static;left:auto;right:auto;top:auto;bottom:auto;flex:1 1 0%;min-height:0;margin:10px 0 8px;box-shadow:none}
.perch-app .star-peek{position:absolute;z-index:7;box-sizing:border-box;width:min(298px,calc(50% - 22px));max-height:43%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#55747b transparent;padding:15px 18px 16px;border:1px solid #527173;border-radius:12px;background:#0b2233f7;color:#e9eee8;box-shadow:0 10px 40px #020c1680;overflow-wrap:anywhere;font-size:14px;line-height:1.65}
.perch-app .star-peek-title{color:#f3dbb3;font-size:15px;font-weight:600;letter-spacing:.04em}
.perch-app .star-peek time,.perch-app .star-peek small{display:block;color:#a5c6c7;font-size:12px}
.perch-app .star-peek p{margin:9px 0 0;white-space:pre-wrap;color:#edf1eb;font-size:14px;line-height:1.7}
.perch-app .star-detail{position:absolute;z-index:12;left:50%;top:50%;transform:translate(-50%,-50%);width:min(390px,86%);display:flex;flex-direction:column;max-height:82%;overflow:hidden;border:1px solid #4b6261;border-radius:18px;background:#0b2030f2;padding:20px 22px;box-shadow:0 20px 60px #0008;color:#c1d6e1} .perch-app .star-detail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex:0 0 auto;margin:0 0 12px} .perch-app .star-detail-title{font-family:var(--star-serif);font-weight:500;font-size:24px;letter-spacing:.08em;line-height:1.4;color:#f2e8d6;margin:0;min-width:0} .perch-app .star-detail-scroll{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;min-height:0;padding-right:2px;scrollbar-gutter:stable} .perch-app .star-detail-x{appearance:none;flex:0 0 auto;width:32px;height:32px;padding:0;border:1px solid #4b6261;border-radius:50%;background:#0b2030;color:#f2e8d6;font:inherit;font-size:20px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer} .perch-app .star-detail-x:hover{border-color:#6d9995;color:#fff4df} .perch-app .star-detail-x:focus-visible{outline:2px solid #ffe1af;outline-offset:2px} .perch-app .star-detail .perch-graph-detail{margin:0;padding:0;border:0;background:none;border-radius:0} .perch-app .star-detail .perch-graph-field{display:block;color:#c1d6e1;font-size:13px;line-height:1.75;overflow-wrap:anywhere} .perch-app .star-detail .perch-graph-body{color:#f4ead9;font-size:15px;line-height:1.8;overflow-wrap:anywhere;white-space:pre-wrap} .perch-app .star-detail .perch-rel-label{color:#edce9b;font-size:12px;margin:10px 0 2px} .perch-app .star-detail .perch-note{color:#c1d6e1;font-size:12px;margin:8px 0 0} .perch-app .star-detail .perch-graph-close{appearance:none;margin-top:16px;border:1px solid #4b6261;border-radius:20px;background:transparent;color:#c1d6e1;font:inherit;font-size:13px;padding:7px 14px;cursor:pointer} .perch-app .star-detail .perch-graph-close:hover{border-color:#6d9995;color:#fff4df}
@container perchstar (max-width:980px){
.perch-app .star-hint{left:0;top:100px;transform:none;max-width:82%;white-space:normal;text-align:left;line-height:1.45;font-size:12px;padding:7px 14px}
}
@container perchstar (max-width:760px){
.perch-app .star-top{flex-basis:72px;height:72px;grid-template-columns:1fr auto;padding:0 5.5cqw} .perch-app .star-nav{display:none} .perch-app .star-nav.star-nav-open{display:flex;flex-direction:column;align-items:stretch;gap:0;position:absolute;left:5.5cqw;right:5.5cqw;top:66px;padding:6px 18px;background:#0c2135;border:1px solid #375365;border-radius:18px;box-shadow:0 18px 50px #030c1999;z-index:30} .perch-app .star-nav.star-nav-open button{height:46px;padding:0;text-align:left} .perch-app .star-nav.star-nav-open button[aria-current=page]:after{left:0;right:auto;bottom:6px;margin:0} .perch-app .star-menu{display:inline-flex} .perch-app .star-main{padding:0 5.5cqw}
.perch-app .star-head{top:20px;max-width:60%} .perch-app .star-head h1{font-size:42px;margin-bottom:6px} .perch-app .star-stats{font-size:12px} .perch-app .star-stats span{margin-right:8px} .perch-app .star-actions{top:20px;gap:6px} .perch-app .star-actions .star-btn{padding:9px 12px;font-size:12px} .perch-app .star-actions .star-spin-btn{display:none} .perch-app .star-key{bottom:15px;gap:12px;font-size:12px} .perch-app .star-zoom{bottom:10px} .perch-app .star-zoom .star-btn{width:36px;height:36px;font-size:19px} .perch-app .star-zoom .star-spin-icon{display:inline-flex} .perch-app .star-help{right:0;bottom:110px;max-width:90cqw;font-size:13px;padding:14px 16px}
.perch-app .star-when{gap:9px;font-size:13px} .perch-app .star-scrub{grid-template-columns:104px minmax(0,1fr);gap:12px;margin-top:10px} .perch-app .star-play{padding:12px 13px;font-size:13px} .perch-app .star-ends{font-size:12px} .perch-app .star-foot{font-size:12px;padding-top:6px} .perch-app .star-list{left:5.5cqw;right:5.5cqw;top:clamp(130px,19%,170px);bottom:clamp(140px,24%,180px);padding:10px 12px}
}
@container perchstar (max-width:480px){
.perch-app .star-head{top:14px} .perch-app .star-head h1{font-size:34px;margin-bottom:3px} .perch-app .star-stats{font-size:12px} .perch-app .star-actions{top:12px;gap:5px} .perch-app .star-actions .star-btn{padding:8px 10px} .perch-app .star-hint{top:74px;left:0;right:auto;transform:none;max-width:82%;white-space:normal;text-align:left;line-height:1.45;font-size:12px} .perch-app .star-when{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:6px 8px} .perch-app .star-when-date{white-space:nowrap} .perch-app .star-milestone{grid-column:1/-1;margin-left:0;justify-self:end} .perch-app .star-time{padding-top:10px} .perch-app .star-list{left:5.5cqw;right:5.5cqw;top:150px;bottom:170px;padding:10px 12px}
}
@media (prefers-reduced-motion:reduce){.perch-app .star-btn,.perch-app .star-play{transition:none!important}}
`;

    const CSS = '.perch-app{box-sizing:border-box;height:100%;overflow:auto;padding:28px 24px;background:linear-gradient(165deg,#081729 0%,#071727 58%,#081729 100%);color:#FFF3DC;font-family:"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;line-height:1.78}' +
      '.perch-app .perch-title{font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-weight:500;letter-spacing:.045em;font-size:28px;margin:0 0 8px;color:#FFF3DC} .perch-app .perch-date{margin:0;color:#C1D6E1;font-size:13px} .perch-app .perch-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:22px;align-items:center} .perch-app .perch-hero-copy{min-width:0} .perch-app .perch-art{position:relative;width:100%;max-width:640px;aspect-ratio:640/360;margin:0;overflow:hidden;border-radius:12px;background:linear-gradient(165deg,#081729,#071727)} .perch-app .perch-art img{position:absolute;display:block;max-width:100%;pointer-events:none;border:0} .perch-app .perch-art-lake{left:0;top:0;width:100%;height:100%;max-width:none;object-fit:cover} .perch-app .perch-art-window{right:4%;bottom:9%;width:28%} .perch-app .perch-art-feather{left:12%;top:16%;width:17%;filter:drop-shadow(0 0 10px #BCE6DD66);animation:perch-float 6s ease-in-out infinite} .perch-app .perch-art-wordmark{left:5%;bottom:6%;width:27%}' +
      '.perch-app .perch-note{margin:8px 0;color:#C1D6E1;font-size:14px} .perch-app .perch-error{color:#FFDA9E} .perch-app .perch-btn{font:inherit;line-height:1.78;margin-top:8px;padding:8px 22px;border:0;border-radius:10px;background:#FFDA9E;color:#081729;cursor:pointer} .perch-app .perch-btn:disabled{opacity:.6;cursor:default}' +
      ' .perch-app .perch-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0} .perch-app .perch-entry{font:inherit;text-align:left;margin:8px 0;padding:14px 16px;border:1px solid #FFDA9E;border-radius:10px;background:rgba(255,218,158,.06);color:#FFF3DC;cursor:pointer} .perch-app .perch-stats{list-style:none;padding:0;margin:12px 0;display:flex;flex-wrap:wrap;gap:10px} .perch-app .perch-stat{padding:8px 14px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-stat b{margin-left:8px;color:#FFDA9E;font-weight:600}' +
      ' .perch-app .perch-nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0} .perch-app .perch-day-date{font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:20px} .perch-app .perch-day-list{list-style:none;padding:0;margin:12px 0} .perch-app .perch-day-item{margin:0 0 12px;padding:12px 14px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-day-ts{color:#C1D6E1;font-size:12px;margin-right:8px} .perch-app .perch-day-ep{color:#FFDA9E;font-size:12px} .perch-app .perch-day-body{margin:6px 0 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-warn{color:#FFDA9E}' +
      ' .perch-app .perch-rel-item{margin:0 0 14px;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-rel-title{font-size:18px;margin:0 0 6px;font-weight:500} .perch-app .perch-rel-label{margin:8px 0 2px;font-size:13px;color:#FFDA9E;font-weight:600} .perch-app .perch-rel-body{margin:4px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-rel-src{color:#C1D6E1;font-size:12px;margin:4px 0} .perch-app .perch-rel-pair{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 12px} .perch-app .perch-rel-side{flex:1 1 220px;min-width:0;padding:10px 12px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-rel-side-title{margin:0 0 4px;font-size:13px;color:#FFDA9E}' +
      ' .perch-app .perch-status-group{margin:16px 0} .perch-app .perch-status-count{margin-left:6px;color:#FFDA9E;font-size:14px;font-weight:400} .perch-app .perch-status-item{margin:0 0 12px;padding:10px 12px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-status-src-btn{margin:6px 0 0}' +
      ' .perch-app .perch-cat-sec{margin:16px 0} .perch-app .perch-cat-h{font-size:18px;margin:0 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-cat-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-cat-row{margin:0 0 10px} .perch-app .perch-cat-item{font:inherit;display:block;width:100%;text-align:left;padding:10px 12px;border:1px solid rgba(255,218,158,.35);border-radius:10px;background:transparent;color:#FFF3DC;cursor:pointer} .perch-app .perch-cat-name{color:#FFDA9E;margin-right:8px} .perch-app .perch-cat-ts{color:#C1D6E1;font-size:12px;margin-right:8px} .perch-app .perch-cat-body{display:block;white-space:pre-wrap;word-break:break-word;margin:4px 0} .perch-app .perch-cat-refs{display:block;color:#C1D6E1;font-size:12px} .perch-app .perch-cat-detail{margin:16px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-cat-field{margin:4px 0;white-space:pre-wrap;word-break:break-word}' +
      ' .perch-app .perch-graph-h{font-size:18px;margin:12px 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-graph-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-graph-row{margin:0 0 8px} .perch-app .perch-graph-item{font:inherit;display:block;width:100%;text-align:left;padding:10px 12px;border:1px solid rgba(255,218,158,.35);border-radius:10px;background:transparent;color:#FFF3DC;cursor:pointer} .perch-app .perch-graph-field{display:block;margin:2px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-graph-edge{margin:0 0 6px;padding:6px 10px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-graph-edge-kind{color:#FFDA9E;margin-left:8px;font-size:13px} .perch-app .perch-graph-detail{margin:16px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-graph-body{white-space:pre-wrap;word-break:break-word;margin:6px 0 0} .perch-app .perch-graph-date{font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:20px}' +
      ' .perch-app .perch-star{position:relative;width:100%;height:min(62vh,560px);min-height:280px;margin:12px 0;border:1px solid rgba(255,218,158,.25);border-radius:12px;overflow:hidden;background:#071727} .perch-app .perch-star-canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab} .perch-app .perch-star-canvas-off{display:none} .perch-app .perch-star-note{padding:10px 14px;margin:0} .perch-app .perch-star-off{height:auto;min-height:0}' +
      '@keyframes perch-float{0%,100%{transform:translateY(0) rotate(-4deg)}50%{transform:translateY(-8px) rotate(3deg)}}' +
      '@media (max-width:600px){.perch-app{padding:16px 14px;line-height:1.7;overflow-x:hidden} .perch-app .perch-hero{grid-template-columns:minmax(0,1fr);gap:12px} .perch-app .perch-title{font-size:24px} .perch-app .perch-nav{gap:6px;margin:6px 0} .perch-app .perch-btn{margin-top:4px;padding:7px 16px} .perch-app .perch-art{max-width:100%} .perch-app .perch-art-feather{display:none} .perch-app .perch-art-window{width:22%} .perch-app .perch-btn,.perch-app .perch-entry,.perch-app .perch-cat-item,.perch-app .perch-graph-item{max-width:100%;box-sizing:border-box;overflow-wrap:anywhere} .perch-app .perch-star{height:min(52vh,400px);min-height:220px} .perch-app .perch-rel-side{flex-basis:100%}}' +
      '.perch-app .perch-set-group{margin:14px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-set-h{font-size:18px;margin:0 0 8px;font-weight:500;color:#FFDA9E} .perch-app .perch-set-field{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:6px 0} .perch-app .perch-set-label{min-width:150px;color:#C1D6E1;font-size:13px} .perch-app .perch-set-in{font:inherit;flex:1 1 180px;min-width:0;max-width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid rgba(255,218,158,.35);border-radius:8px;background:#081729;color:#FFF3DC} .perch-app .perch-set-ro{margin:4px 0;color:#C1D6E1;font-size:13px;overflow-wrap:anywhere} .perch-app .perch-set-ok{color:#BCE6DD;font-size:13px} .perch-app .perch-set-item{margin:10px 0;padding:10px 12px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px;overflow-wrap:anywhere} .perch-app .perch-set-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-set-link{color:#FFDA9E} .perch-app .perch-set-qr{display:block;width:220px;height:220px;margin:8px 0;padding:8px;background:#fff;border-radius:8px} .perch-app .perch-set-review{margin:10px 0;padding-top:10px;border-top:1px solid rgba(255,218,158,.2)} .perch-app .perch-set-review-status{color:#BCE6DD}' +
      ' .perch-app .perch-set-tools{margin:12px 0;padding:10px 12px;border:1px solid rgba(255,218,158,.25);border-radius:10px} .perch-app .perch-set-tools-h{font-size:15px;margin:0 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-set-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0} .perch-app .perch-set-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 6px 3px 10px;border:1px solid rgba(255,218,158,.35);border-radius:14px;background:rgba(255,218,158,.08);color:#FFF3DC;font-size:13px;overflow-wrap:anywhere} .perch-app .perch-set-chip-x{font:inherit;line-height:1;padding:3px 6px;border:0;border-radius:10px;background:rgba(255,218,158,.18);color:#FFDA9E;cursor:pointer} .perch-app .perch-set-tool-list{max-height:220px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:4px 10px;padding:6px 8px;border:1px solid rgba(255,218,158,.18);border-radius:8px;background:#081729} .perch-app .perch-set-tool-row{margin:0;font-size:13px;overflow-wrap:anywhere} .perch-app .perch-set-tool-row label{display:flex;align-items:center;gap:6px;cursor:pointer;padding:4px 2px} .perch-app .perch-set-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0} .perch-app .perch-set-toolbar .perch-set-in{flex:1 1 180px} .perch-app .perch-set-pager{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0;color:#C1D6E1;font-size:13px;flex-wrap:wrap} .perch-app .perch-set-pager .perch-btn{margin-top:0;padding:5px 14px} .perch-app .perch-set-stickers{max-height:360px;overflow:auto;padding-right:2px}' +
      '@media (max-width:600px){.perch-app .perch-set-label{min-width:0;flex-basis:100%} .perch-app .perch-set-in{flex-basis:100%}}' +
      ' .perch-app .perch-notes-sec{margin:14px 0} .perch-app .perch-notes-h{font-size:18px;margin:0 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-notes-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-notes-item{margin:0 0 12px;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-notes-ts{color:#C1D6E1;font-size:12px;margin:0 0 4px} .perch-app .perch-notes-body{margin:4px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-notes-src{color:#C1D6E1;font-size:12px;margin:4px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-notes-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}' +
      '@media (max-width:600px){.perch-app .perch-notes-item{padding:10px 12px} .perch-app .perch-notes-act .perch-btn{flex:1 1 auto;margin-top:0}}' +
      ' .perch-app .perch-dm-filter{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0} .perch-app .perch-dm-field{display:flex;flex-direction:column;gap:4px;flex:1 1 160px;min-width:0;color:#C1D6E1;font-size:13px} .perch-app .perch-dm-in{font:inherit;min-width:0;max-width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid rgba(255,218,158,.35);border-radius:8px;background:#081729;color:#FFF3DC} .perch-app .perch-dm-card{margin:14px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-dm-h{font-size:18px;margin:0 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-dm-list,.perch-app .perch-dm-audit-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-dm-item,.perch-app .perch-dm-audit-item{margin:0 0 12px;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px;overflow-wrap:anywhere} .perch-app .perch-dm-meta{color:#C1D6E1;font-size:12px;margin:0 0 4px} .perch-app .perch-dm-person{color:#FFDA9E;font-size:13px;margin:0 0 4px} .perch-app .perch-dm-body{margin:4px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-dm-audit-filter,.perch-app .perch-dm-audit-count{margin:2px 0;font-size:13px;overflow-wrap:anywhere}' +
      '@media (max-width:600px){.perch-app .perch-dm-field{flex-basis:100%} .perch-app .perch-dm-item,.perch-app .perch-dm-audit-item{padding:10px 12px}}' +
      ' .perch-app .perch-about-card{margin:14px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-about-h{font-size:18px;margin:0 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-about-sys{color:#C1D6E1;font-size:12px;margin:4px 0;overflow-wrap:anywhere} .perch-app .perch-about-links{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0} .perch-app .perch-about-link{color:#FFDA9E;overflow-wrap:anywhere} .perch-app .perch-about-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-about-field{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 4px;font-size:13px;overflow-wrap:anywhere} .perch-app .perch-about-field b{color:#FFDA9E;font-weight:500} .perch-app .perch-about-meta{color:#C1D6E1;font-size:12px} .perch-app .perch-about-log{margin:6px 0;padding:10px 12px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px;white-space:pre-wrap;word-break:break-word;font-size:12px;max-height:220px;overflow:auto} .perch-app .perch-about-fb{display:flex;flex-direction:column;gap:4px;margin:8px 0;color:#C1D6E1;font-size:13px} .perch-app .perch-about-in{font:inherit;min-width:0;max-width:100%;box-sizing:border-box;padding:6px 10px;border:1px solid rgba(255,218,158,.35);border-radius:8px;background:#081729;color:#FFF3DC} .perch-app .perch-about-done{color:#BCE6DD;font-size:13px}' +
      '@media (max-width:600px){.perch-app .perch-about-card{padding:10px 12px} .perch-app .perch-about-in{width:100%} .perch-app .perch-about-field{flex-direction:column;gap:0}}' +
      '@media (prefers-reduced-motion:reduce){.perch-app .perch-art-feather{animation:none}}' +
      ' .perch-app .perch-host-warn{margin:0 0 12px;padding:10px 14px;border:1px solid #FFDA9E;border-radius:10px;background:rgba(255,218,158,.12);color:#FFDA9E;font-size:14px;overflow-wrap:anywhere}' +
      '@media (max-width:600px){.perch-app .perch-host-warn{padding:8px 10px;font-size:13px}}' + STAR_CSS;

    const STOP_TEXT = {
      'swap-incomplete': '换个地方还没收拾好', 'stale-epoch': '会话状态变了，需要刷新',
      forbidden: '现在没权限打开', 'no-host-support': '这个宿主不支持打开会话',
    };

    function deniedOf(r) { return !!(r && r.ok !== true && (r.reason === 'unauthenticated' || r.reason === 'forbidden' || r.denied === true)); }
    function readFail(data) { return deniedOf(data) ? { ok: false, denied: true } : { ok: false }; }
    async function getJson(url) {
      try {
        if (typeof fetch !== 'function') return null;
        const res = await fetch(url, { cache: 'no-store' });
        const st = res && typeof res.status === 'number' ? res.status : 200;
        if (st === 401 || st === 403) return { ok: false, denied: true };
        if (!res || res.ok === false || (typeof res.status === 'number' && res.status !== 200)) return null;
        const data = await res.json();
        return data && typeof data === 'object' ? data : null;
      } catch { return null; }
    }
    async function postJson(url, body) {
      try {
        if (typeof fetch !== 'function') return null;
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(body == null ? {} : body) });
        const data = await res.json();
        return data && typeof data === 'object' ? data : null;
      } catch { return null; }
    }
    async function fetchEntry() { const data = await getJson('/perch/api/entry'); return data && data.ok === true ? data : { ok: false }; }
    async function fetchToday(date, tz) {
      const data = await getJson('/perch/api/today?date=' + encodeURIComponent(date == null ? '' : date) + '&tz=' + encodeURIComponent(tz == null ? '' : tz));
      if (data && data.ok === true) return data;
      if (deniedOf(data)) return { ok: false, denied: true };
      return { ok: false, reason: data && typeof data.reason === 'string' ? data.reason : '' };
    }
    async function fetchGraph(date, tz) {
      const data = await getJson('/perch/api/graph?date=' + encodeURIComponent(date == null ? '' : date) + '&tz=' + encodeURIComponent(tz == null ? '' : tz));
      return data && data.ok === true ? data : readFail(data);
    }
    async function fetchOverview() {
      const data = await getJson('/perch/api/overview');
      return data && data.ok === true ? data : readFail(data);
    }
    async function searchOverview(query) {
      const data = await getJson('/perch/api/overview?q=' + encodeURIComponent(query));
      return data && data.ok === true ? data : readFail(data);
    }
    async function fetchBodies(ids) {
      const list = []; const seen = new Set();
      try {
        if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string' && id.trim() !== '' && !seen.has(id)) { seen.add(id); list.push(id); }
        const byId = {};
        for (let i = 0; i < list.length; i += 50) {
          const batch = list.slice(i, i + 50);
          const data = await getJson('/perch/api/bodies?ids=' + encodeURIComponent(batch.join(',')));
          if (!data || data.ok !== true || !Array.isArray(data.items)) return readFail(data);
          for (const item of data.items) if (item && typeof item.id === 'string') byId[item.id] = item;
        }
        return { ok: true, byId };
      } catch { return { ok: false }; }
    }
    async function fetchDiaries() {
      try {
        const data = await getJson('/perch/api/diaries');
        if (!data || data.ok !== true || !Array.isArray(data.items)) return readFail(data);
        return { ok: true, items: data.items };
      } catch { return { ok: false }; }
    }
    async function fetchRevisions() { const data = await getJson('/perch/api/revisions'); return data && data.ok === true ? data : readFail(data); }
    async function fetchMemoryStatus() { const data = await getJson('/perch/api/memory-status'); return data && data.ok === true ? data : readFail(data); }
    async function fetchCatalog() { const data = await getJson('/perch/api/catalog'); return data && data.ok === true ? data : readFail(data); }
    async function fetchCatalogRef(id) {
      const data = await getJson('/perch/api/catalog-ref?ref=' + encodeURIComponent(id == null ? '' : String(id)));
      return data && (data.ok === true || (data.kind === null && data.id === null && data.entry === null)) ? data : readFail(data);
    }
    async function fetchSources(ids) {
      const list = []; const seen = new Set();
      try { if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string' && id.trim() !== '' && !seen.has(id)) { seen.add(id); list.push(id); } } catch { return { ok: false }; }
      if (list.length === 0) return { ok: true, items: [], missing: [] };
      try {
        const items = [];
        for (let i = 0; i < list.length; i += 50) {
          const data = await getJson('/perch/api/sources?ids=' + encodeURIComponent(list.slice(i, i + 50).join(',')));
          if (!data || data.ok !== true || !Array.isArray(data.items)) return readFail(data);
          for (const item of data.items) items.push(item);
        }
        return { ok: true, items, missing: [] };
      } catch { return { ok: false }; }
    }
    async function fetchOwnerNotes() {
      try {
        const data = await getJson('/perch/api/owner-notes?limit=50');
        if (!data || data.ok !== true || !Array.isArray(data.notes)) return readFail(data);
        return { ok: true, notes: data.notes, read: Array.isArray(data.read) ? data.read.filter((x) => typeof x === 'string') : [] };
      } catch { return { ok: false }; }
    }
    async function markNoteRead(id) {
      try {
        const r = await postJson('/perch/api/owner-notes/read', { id });
        return r && r.ok === true ? { ok: true, read: Array.isArray(r.read) ? r.read.filter((x) => typeof x === 'string') : null } : readFail(r);
      } catch { return { ok: false }; }
    }
    async function dmReq(url, method, body) {
      try {
        if (typeof fetch !== 'function') return { ok: false };
        const opt = method === 'GET' ? { cache: 'no-store' } : { method, headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(body == null ? {} : body) };
        const res = await fetch(url, opt);
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        const st = res && typeof res.status === 'number' ? res.status : 200;
        if (st === 401 || st === 403 || deniedOf(data)) return { ok: false, denied: true };
        if (!res || res.ok === false || st !== 200 || !data || data.ok !== true) return { ok: false };
        return data;
      } catch { return { ok: false }; }
    }
    function dmQuery(filters, withCursor) {
      const f = filters && typeof filters === 'object' ? filters : {}, parts = [];
      for (const k of ['from', 'to', 'person', 'keyword']) {
        const v = f[k];
        if (typeof v === 'string' && v.trim() !== '') parts.push(k + '=' + encodeURIComponent(v.trim()));
      }
      if (withCursor && typeof f.cursor === 'string' && f.cursor !== '') parts.push('cursor=' + encodeURIComponent(f.cursor));
      return parts.length > 0 ? '?' + parts.join('&') : '';
    }
    async function fetchOwnerDm(filters) { return dmReq('/perch/api/owner-dm' + dmQuery(filters, true), 'GET'); }
    async function fetchOwnerDmAudit() { return dmReq('/perch/api/owner-dm/audit', 'GET'); }
    async function deleteOwnerDmAudit(payload) { return dmReq('/perch/api/owner-dm/audit', 'DELETE', payload); }

    const EP = { fact: '事实', relay: '转述', inference: '推测' };
    const FAIL_TEXT = '今天的记录没读出来，稍后再试';
    const DENY_TEXT = '现在不能看这些';
    function two(n) { return (n < 10 ? '0' : '') + n; }
    function ymd(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
    function localTz() { try { return (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC'; } catch { return 'UTC'; } }
    function moveDay(date, delta) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
      return m ? ymd(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta)) : ymd(new Date());
    }
    function rdTime(v) { if (typeof v !== 'string' || v === '') return ''; const d = new Date(v); return Number.isNaN(d.getTime()) ? v : two(d.getHours()) + ':' + two(d.getMinutes()); }
    function rdDay(v) { if (typeof v !== 'string' || v === '') return '—'; const d = new Date(v); return Number.isNaN(d.getTime()) ? v : d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
    function rdEvidence(ep) { const k = EP[ep] ? ep : ''; return k ? h('span', { className: 'evidence ' + k }, EP[k]) : null; }
    const RD_WHO = { her: '她', owner: '你', other: '别人', world: '外部', person: '某个人' };
    const RD_CH = { qq: 'QQ', web: '网页', dsh: '当前对话', tool: '工具', ledger: '账本', cli: '终端', api: '接口', 'owner-import': '主人导入', bili: 'B站' };
    function rdChannel(ch) {
      if (typeof ch !== 'string') return '';
      const v = ch.trim();
      if (v === '') return '';
      if (RD_CH[v]) return RD_CH[v];
      return /[\u4e00-\u9fff]/.test(v) ? v : '';
    }
    function rdWhen(v) { if (typeof v !== 'string' || v === '') return ''; if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return rdCalDate(v); const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : rdDay(v) + ' ' + rdTime(v); }
    function rdCalDate(v) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v)); return m ? Number(m[1]) + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : rdDay(v); }
    function rdTodayMeta(b, it) {
      const s = (b && b.source) || (it && it.source) || {};
      const kind = typeof s.kind === 'string' ? s.kind.trim() : '';
      const chRaw = typeof s.channel === 'string' ? s.channel.trim() : '';
      const raw = b && typeof b.body === 'string' ? b.body : '';
      const isSys = rdTodaySys(b, it);
      if (isSys) return '系统记录';
      // R1：后端只读布尔 diary（isDiary）= tags 含 diary + 来源 her + audience owner；普通 think / 她 保持「对话 · 她」。
      if (b && b.diary === true) return ['日记', RD_WHO[kind] || '她', rdChannel(chRaw)].filter((x) => x !== '').join(' · ');
      const ch = rdChannel(chRaw) || (kind === 'world' && /^\[(?:web_search|web_fetch|look)\]/i.test(raw) ? '网页' : '');
      if (kind === 'world') return ['看见', ch].filter((x) => x !== '').join(' · ');
      return ['对话', RD_WHO[kind] || '', ch].filter((x) => x !== '').join(' · ');
    }
    const RD_WAKE_OUT = { ok: '这次自己的时间顺利结束', interrupted: '这次自己的时间被打断了', abandoned: '这次自己的时间没有继续', timeout: '这次自己的时间等太久，先不等了' };
    const RD_LEGACY = [
      [/^sched:/, () => '排好了这一天的安排'],
      [/^wake:/, () => '到了可以自己开口的时间'],
      [/^fired:/, () => '到了可以自己开口的时间'],
      [/^looked:/, () => '她去看了个视频'],
      [/^look:/, () => '她准备去看个视频'],
      [/^watched:/, () => '她看完了一个视频'],
      [/^seen:/, () => '她看到了新内容'],
      [/^browsed?:/, () => '她翻了一些新内容'],
      [/^searched:/, (s) => '她去搜了「' + (s.length > 49 ? s.slice(9, 49) + '…' : s.slice(9)) + '」'],
      [/^rotate:/, () => '换了一段新的对话'],
      [/^diary:/, () => '写下了这一天的日记'],
      [/^letter:/, () => '留下一封信'],
      [/^surfaced:/, () => '想起了一件旧事'],
      [/^sleep:/, () => '去休息了'],
      [/^ask-ok:/, () => '同意了一件事'],
      [/^import-told:/, () => '把旧事讲给她听'],
      [/^import-mark:/, () => '导入了一段旧记录'],
      [/^quiet:/, () => '安静了一会儿'],
    ];
    function rdTodayType(b, it) {
      const bt = b && typeof b.type === 'string' ? b.type.trim() : '';
      if (bt !== '') return bt;
      return it && typeof it.type === 'string' ? it.type.trim() : '';
    }
    function rdTodaySys(b, it) {
      const s = (b && b.source) || (it && it.source) || {};
      const kind = typeof s.kind === 'string' ? s.kind.trim() : '';
      const chRaw = typeof s.channel === 'string' ? s.channel.trim() : '';
      const type = rdTodayType(b, it);
      // V18：别名索引记录是系统整理出来的一条记录（来源可能记作 owner），不当作对话展示。
      if (type === 'entity-alias-confirmed' || type === 'entity-alias-rejected' || type === 'entity-alias-proposed') return true;
      return kind === 'system' || /^(sched|schedule|scheduler|timer|heartbeat|cron)$/i.test(chRaw);
    }
    // V18：系统记录里的 JSON 是给程序看的，正文转人话；别名记录里的两个名字原样留着可对照，不把裸 JSON 摆给用户。
    function rdTodayName(v) { return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''; }
    function rdTodayJson(raw) {
      const t = typeof raw === 'string' ? raw.trim() : '';
      if (t === '' || (t[0] !== '{' && t[0] !== '[')) return null;
      try { const v = JSON.parse(t); return v !== null && typeof v === 'object' ? v : null; } catch { return null; }
    }
    function rdAliasLine(type, raw) {
      if (type !== 'entity-alias-confirmed' && type !== 'entity-alias-rejected' && type !== 'entity-alias-proposed') return null;
      const o = rdTodayJson(raw);
      const rec = o && !Array.isArray(o) ? o : {};
      const alias = rdTodayName(rec.alias), canonical = rdTodayName(rec.canonical);
      if (type === 'entity-alias-confirmed') return alias !== '' && canonical !== '' ? '把「' + alias + '」记成了「' + canonical + '」的别名' : '确认过一条别名记录';
      if (type === 'entity-alias-rejected') return alias !== '' ? '没有采用「' + alias + '」这个别名' : '没有采用一个别名';
      return alias !== '' && canonical !== '' ? '有人提议把「' + alias + '」当作「' + canonical + '」的别名' : '收到一个别名提议';
    }
    function rdTodayBody(b, it) {
      const raw = b && typeof b.body === 'string' ? b.body : '';
      if (raw === '') return '';
      if (!rdTodaySys(b, it)) return raw;
      const aliasLine = rdAliasLine(rdTodayType(b, it), raw);
      if (aliasLine !== null) return aliasLine;
      let m = /^wake-opportunity \d{4}-\d{2}-\d{2}#(\d+)$/.exec(raw);
      if (m) return '给了她一次自己开口的时间（第 ' + (Number(m[1]) + 1) + ' 次）';
      m = /^wake-outcome ([a-z]+)$/.exec(raw);
      if (m) return RD_WAKE_OUT[m[1]] || '自己的时间结束了';
      if (/^wake-context-selected\s/.test(raw)) return '为这次开口翻了翻记得的事';
      for (const [re, fn] of RD_LEGACY) if (re.test(raw)) return fn(raw);
      if (/^\s*[\[{]/.test(raw)) return '系统做了一件事'; // 解析不了（如被截断）的 JSON 残片也不直接摆给用户
      try { JSON.parse(raw); return '系统做了一件事'; } catch { /* 不是 JSON：继续按普通文本判 */ } // 合法 JSON 标量（42 / true / "x" / null）同样不直接摆
      if (/^[a-z][a-z0-9_-]*(?::|#)/.test(raw)) return '系统做了一件事';
      return raw;
    }
    function rdEmpty(msg) { return h('div', { className: 'empty rd-empty' }, pmIcon('leaf', 'rd-empty-ico'), h('h3', { className: 'rd-empty-text' }, msg)); }
    const RD_NAV = [['today', '今天', 'onToday'], ['overview', '总览', 'onOverview'], ['relations', '关系', 'onRelations'], ['status', '记忆状态', 'onStatus'], ['entities', '实体', 'onEntities']];
    function rdReader(props, active, title, body) {
      return h('div', { className: 'perch-inner rd-page' },
        h('section', { className: 'reader rd-reader' },
          h('aside', { className: 'side rd-side' },
            h('button', { type: 'button', className: 'rd-side-back', onClick: props.onBack }, '返回图谱入口'),
            h('nav', { className: 'rd-side-links', 'aria-label': '阅读页' },
              RD_NAV.map(([k, label, cb]) => h('button', { key: k, type: 'button', className: 'rd-side-link' + (k === active ? ' chosen' : ''), 'aria-current': k === active ? 'page' : undefined, onClick: props[cb] }, label))),
            h('button', { type: 'button', className: 'rd-home-link', onClick: props.onHome }, '返回首页')),
          h('div', { className: 'reading rd-reading' },
            h('h1', { className: 'perch-title rd-title' }, title),
            body)));
    }
    function TodayView(props) {
      const api = props.api || {};
      const todayStr = useLight('date');
      const [pinned, pin] = useState(null);
      const date = pinned || todayStr;
      const jump = delta => { const next = moveDay(date, delta); pin(next === todayStr ? null : next); };
      const [view, setView] = useState({ busy: true });
      const seq = useRef(0);
      useEffect(() => {
        let alive = true;
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r;
          try { r = await api.fetchToday(date, localTz()); } catch { r = { ok: false }; }
          if (!alive || seq.current !== mine) return;
          if (deniedOf(r)) { setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          const ids = [];
          for (const it of (Array.isArray(r.items) ? r.items : [])) if (it && typeof it.id === 'string' && it.id !== '' && ids.indexOf(it.id) < 0) ids.push(it.id);
          let b = { ok: true, byId: {} };
          if (ids.length > 0) {
            try { b = await api.fetchBodies(ids); } catch { b = { ok: false }; }
            if (!alive || seq.current !== mine) return;
          }
          if (deniedOf(b)) { setView({ busy: false, denied: true }); return; }
          if (!b || b.ok !== true) { setView({ busy: false, fail: true }); return; }
          setView({ busy: false, today: r, bodies: b.byId || {} });
        })();
        return () => { alive = false; };
      }, [date]);
      const t = view.today;
      const shownDate = (t && t.range && t.range.date) || date;
      const dayWord = date === todayStr ? '今天' : '这一天';
      let content;
      // 她一天只写了日记、没开口说话时，今天页仍必须显示 owner 可见的日记条目（不能被 visible-no-speech 的空态吞掉）。
      const hasDiary = !!(t && Array.isArray(t.items) && t.items.some((it) => it && typeof it.id === 'string' && view.bodies && view.bodies[it.id] && view.bodies[it.id].diary === true));
      if (view.busy) content = h('p', { className: 'perch-note rd-note' }, '正在翻' + dayWord + '的记录…');
      else if (view.denied) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, DENY_TEXT);
      else if (view.fail || !t) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, FAIL_TEXT);
      else if (t.state === 'no-visible') content = rdEmpty(dayWord + '没有可看的记录');
      else if (t.state === 'visible-no-speech' && t.coverage === 'complete' && !hasDiary) content = rdEmpty(dayWord + '有活动，但她没开口');
      else {
        const logs = [];
        for (const it of (Array.isArray(t.items) ? t.items : [])) {
          if (!it || typeof it.id !== 'string') continue;
          const b = view.bodies[it.id];
          if (!b) continue;
          const when = String(it.ts || b.ts || '');
          const ev = rdEvidence(b.epistemic);
          const meta = rdTodayMeta(b, it);
          logs.push(h('article', { key: it.id, className: 'log rd-log' },
            h('div', { className: 'logtime rd-time' }, rdTime(when), h('i', { 'aria-hidden': 'true' })),
            h('div', { className: 'rd-log-main' },
              ev || meta ? h('small', { className: 'rd-log-meta' }, ev, meta || null) : null,
              h('h3', { className: 'perch-day-body' }, rdTodayBody(b, it)),
              b.truncated === true ? h('small', { className: 'clip rd-clip' }, '仅显示部分原文') : null)));
        }
        content = logs.length > 0 ? h('div', { className: 'rd-logs' }, logs) : null;
      }
      return h('div', { className: 'perch-inner rd-page rd-today' },
        h('section', { className: 'journal rd-journal' },
          h('div', { className: 'rd-top' },
            h('button', { type: 'button', className: 'rd-toplink', onClick: props.onBack }, '返回首页'),
            h('button', { type: 'button', className: 'rd-toplink perch-map-btn', onClick: props.onMap }, '记忆图谱'),
            h('button', { type: 'button', className: 'rd-toplink perch-diary-btn', onClick: props.onDiary }, '她的日记')),
          h('div', { className: 'eyeline calendar rd-calendar' },
            h('button', { type: 'button', className: 'rd-cal-btn perch-day-prev', onClick: () => jump(-1) }, '前一天'),
            h('span', { className: 'perch-day-date rd-cal-date' }, rdCalDate(shownDate)),
            h('button', { type: 'button', className: 'rd-cal-btn perch-day-next', onClick: () => jump(1) }, '后一天')),
          h('h1', { className: 'perch-title rd-title' }, '今天'),
          t && t.coverage === 'partial' ? h('p', { className: 'notice rd-notice', role: 'status' }, '记录不完整，可能遗漏') : null,
          content,
          pinned !== null ? h('button', { type: 'button', className: 'textlink rd-today-back', onClick: () => pin(null) }, '回到今天') : null));
    }

    // R1：她的日记（只读列表）；数据只走 /perch/api/diaries（owner-only、服务端已倒序/过滤/截断）；空/拒绝/失败分开呈现。
    function DiaryView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const seq = useRef(0);
      useEffect(() => {
        let alive = true;
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r;
          try { r = typeof api.fetchDiaries === 'function' ? await api.fetchDiaries() : { ok: false }; } catch { r = { ok: false }; }
          if (!alive || seq.current !== mine) return;
          if (deniedOf(r)) { setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true || !Array.isArray(r.items)) { setView({ busy: false, fail: true }); return; }
          const items = [];
          for (const it of r.items) {
            if (!it || typeof it.id !== 'string' || it.id === '' || typeof it.body !== 'string') continue;
            items.push({ id: it.id, ts: typeof it.ts === 'string' ? it.ts : '', body: it.body, truncated: it.truncated === true });
          }
          setView({ busy: false, items });
        })();
        return () => { alive = false; };
      }, []);
      let body;
      if (view.busy) body = h('p', { className: 'perch-note rd-note', role: 'status' }, '正在翻她的日记…');
      else if (view.denied) body = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, DENY_TEXT);
      else if (view.fail) body = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, '她的日记没读出来，稍后再试');
      else if (view.items.length === 0) body = rdEmpty('还没有日记');
      else {
        body = h('div', { className: 'rd-logs rd-diaries' }, view.items.map((it) => h('article', { key: it.id, className: 'log rd-log rd-diary' },
          h('div', { className: 'logtime rd-time' }, it.ts ? h('time', { dateTime: it.ts }, rdWhen(it.ts)) : '—', h('i', { 'aria-hidden': 'true' })),
          h('div', { className: 'rd-log-main' },
            h('small', { className: 'rd-log-meta' }, h('span', { className: 'rd-diary-tag' }, '日记 · 她')),
            h('p', { className: 'rd-diary-body' }, it.body),
            it.truncated ? h('small', { className: 'clip rd-clip' }, '仅显示部分原文') : null))));
      }
      return rdReader(props, 'diary', '她的日记', h('div', { className: 'rd-diary-page' }, body));
    }

    const OV_ACTIONS = [['say', '说过'], ['see', '看见'], ['think', '想过'], ['do', '做过']];
    const OV_FAIL = '总览读不出来，稍后再试';
    const OV_EMPTY = '还没有可看的记录';
    const OV_TYPE = { utterance: '发言', heard: '听到的话', see: '看见', think: '想法', do: '行动', revise: '改口', reflect: '反思', meta: '记录', voice: '语音' };
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const tsText = (v) => (typeof v === 'string' && v !== '' ? v : '—');

    const PM_ICONS = {
      book: [['path', { d: 'M12 6c-3-2-6-3-10-3v15q5 0 10 3 5-3 10-3V3q-6 0-10 3v15' }]],
      chain: [['circle', { cx: 5, cy: 5, r: 3 }], ['circle', { cx: 19, cy: 19, r: 3 }], ['path', { d: 'M5 8v1q0 3 4 3h6q4 0 4 3v1M10 5h9v4M5 15v4h9' }]],
      leaf: [['path', { d: 'M4 18C2 7 10 6 22 2c0 12-4 17-17 18M2 22 16 8' }]],
      people: [['circle', { cx: 9, cy: 7, r: 4 }], ['path', { d: 'M1 21a8 7 0 0 1 16 0M16 3a4 4 0 0 1 0 8M18 14a7 7 0 0 1 5 6' }]],
      stars: [['path', { d: 'm4 14 5-9 11 4-5 10zM9 2v6M6 5h6M1 14h6m-3-3v6M15 16v6m-3-3h6m-1-10h6m-3-3v6' }]],
      go: [['path', { d: 'M3 12h18m-6-6 6 6-6 6' }]],
      ne: [['path', { d: 'M5 19 19 5M6 5h13v13' }]],
    };
    function pmIcon(name, cls) {
      return h('svg', { viewBox: '0 0 24 24', className: 'ico pm-ico ' + cls, 'aria-hidden': 'true', focusable: 'false', fill: 'none', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' },
        PM_ICONS[name].map(([tag, attrs], i) => h(tag, Object.assign({ key: i }, attrs))));
    }
    const PM_ROWS = [
      ['overview', '总览', '记录与时间', 'perch-map-overview', 'book'],
      ['relations', '关系', '改口与出处', 'perch-map-relations', 'chain'],
      ['status', '记忆状态', '冷、快固化与矛盾', 'perch-map-status', 'leaf'],
      ['entities', '实体', '人物、别名与印象', 'perch-map-entities', 'people'],
    ];
    function MapView(props) {
      const handlers = { overview: props.onOverview, relations: props.onRelations, status: props.onStatus, entities: props.onEntities };
      return h('section', { className: 'perch-inner pm-page' },
        h('div', { className: 'pm-frame' },
          h('div', { className: 'index pm-index' },
            h('div', { className: 'art feather pm-art', 'aria-hidden': 'true' },
              h('img', { alt: '', src: '/perch/assets?name=' + encodeURIComponent('feather.webp'), draggable: false })),
            h('h1', null, '记忆图谱'),
            h('div', { className: 'list pm-list' },
              PM_ROWS.map(([key, title, sub, hook, icon]) => h('button', { key, type: 'button', className: 'row pm-row perch-entry ' + hook, onClick: handlers[key] },
                pmIcon(icon, 'pm-ico-main'),
                h('span', { className: 'pm-title' }, title),
                h('small', { className: 'pm-sub' }, sub),
                pmIcon('go', 'pm-go')))),
            h('button', { type: 'button', className: 'cta pm-cta perch-map-graph', onClick: props.onGraph },
              pmIcon('stars', 'pm-ico-stars'),
              h('span', { className: 'pm-cta-label' }, '进入星图'),
              pmIcon('ne', 'pm-ico-ne')))));
    }

    const REL_FAIL = '关系读不出来，稍后再试';
    const REL_EMPTY = '还没有改口记录';
    const relVal = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
    function relSrcLine(src) {
      const kind = src && src.source && typeof src.source === 'object' ? src.source.kind : null;
      return '出处：kind=' + relVal(kind) + ' ts=' + relVal(src && src.ts) + ' type=' + relVal(src && src.type) + ' action=' + relVal(src && src.action);
    }
    function relSrcReadable(src) {
      if (!src || typeof src !== 'object') return '';
      const s = src.source && typeof src.source === 'object' ? src.source : {};
      const kind = typeof s.kind === 'string' ? s.kind.trim() : '';
      const parts = [];
      if (RD_WHO[kind]) parts.push('来自' + RD_WHO[kind]);
      else if (kind === 'system') parts.push('来自系统');
      const ch = rdChannel(s.channel);
      if (ch) parts.push(ch);
      const when = rdWhen(src.ts);
      if (when) parts.push(when);
      return parts.length > 0 ? '出处：' + parts.join(' · ') : '';
    }
    function relPairTitle(ba, bb) {
      const da = rdDay(ba && ba.ts), db = rdDay(bb && bb.ts);
      return da !== '—' && db !== '—' ? '矛盾：' + da + ' 与 ' + db + ' 的说法' : '矛盾：两段说法对不上';
    }
    function relFacts(id, view, o, openMap, toggle) {
      const b = view.bodies[id];
      if (!b || typeof b !== 'object') return null;
      const opt = o || {};
      const nodes = [];
      const epKey = EP[b.epistemic] ? b.epistemic : '';
      const ts = typeof b.ts === 'string' && b.ts !== '' ? b.ts : (typeof opt.when === 'string' && opt.when !== '' ? opt.when : '');
      const tsLabel = rdWhen(ts);
      if (opt.label || epKey || tsLabel) nodes.push(h('small', { key: 'meta', className: 'rd-step-meta' }, epKey ? h('span', { className: 'evidence ' + epKey }, EP[epKey]) : null, opt.label ? h('span', { className: 'rd-step-label' }, opt.label) : null, tsLabel ? h('time', { className: 'rd-when', dateTime: ts }, tsLabel) : null));
      nodes.push(h('p', { key: 'body', className: 'rd-step-body' }, typeof b.body === 'string' ? b.body : ''));
      if (b.truncated === true) nodes.push(h('small', { key: 'clip', className: 'clip rd-clip' }, '仅显示部分原文'));
      const src = view.sources[id];
      const srcLine = src ? relSrcReadable(src) : '';
      if (srcLine) {
        const open = openMap[id] === true;
        const closedLabel = opt.toggleLabel || '查看出处';
        nodes.push(h('button', { key: 'tog', type: 'button', className: 'textlink rd-src-toggle', 'aria-expanded': open ? 'true' : 'false', onClick: () => toggle(id) }, open ? '收起出处' : closedLabel));
        if (open) nodes.push(h('p', { key: 'src', className: 'rd-source' }, srcLine));
      }
      return nodes;
    }
    function RelationsView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const [openSrc, setOpenSrc] = useState({});
      const seq = useRef(0);
      function toggleSrc(id) { setOpenSrc((m) => Object.assign({}, m, { [id]: !m[id] })); }
      function load() {
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r, m;
          try { [r, m] = await Promise.all([api.fetchRevisions(), api.fetchMemoryStatus()]); } catch { r = null; m = null; }
          if (seq.current !== mine) return;
          if (deniedOf(r) || deniedOf(m)) { setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true || !m || m.ok !== true) { setView({ busy: false, fail: true }); return; }
          const revisions = Array.isArray(r.revisions) ? r.revisions : [];
          const st = m.status && typeof m.status === 'object' ? m.status : {};
          const pairs = Array.isArray(st.contradictions) ? st.contradictions : [];
          const ids = []; const seen = new Set();
          const add = (id) => { if (typeof id === 'string' && id !== '' && !seen.has(id)) { seen.add(id); ids.push(id); } };
          for (const rev of revisions) if (rev && typeof rev === 'object') { add(rev.id); for (const id of (Array.isArray(rev.refs) ? rev.refs : [])) add(id); }
          for (const p of pairs) { if (p && typeof p === 'object') { add(p.a); add(p.b); } }
          let b = { ok: true, byId: {} }, s = { ok: true, items: [] };
          if (ids.length > 0) {
            try { [b, s] = await Promise.all([api.fetchBodies(ids), api.fetchSources(ids)]); } catch { b = null; s = null; }
            if (seq.current !== mine) return;
          }
          if (deniedOf(b) || deniedOf(s)) { setView({ busy: false, denied: true }); return; }
          if (!b || b.ok !== true || !s || s.ok !== true) { setView({ busy: false, fail: true }); return; }
          const src = {};
          if (Array.isArray(s.items)) for (const item of s.items) if (item && typeof item.id === 'string') src[item.id] = item;
          setView({ busy: false, revisions, contradictions: pairs, bodies: b.byId || {}, sources: src });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; }; }, []);
      let content;
      if (view.busy) content = h('p', { className: 'perch-note rd-note' }, '正在读…');
      else if (view.denied) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, DENY_TEXT);
      else if (view.fail) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, REL_FAIL);
      else {
        const rows = [];
        for (const rev of (Array.isArray(view.revisions) ? view.revisions : [])) {
          if (!rev || typeof rev !== 'object') continue;
          const refs = Array.isArray(rev.refs) ? rev.refs : [];
          const origKids = [];
          if (refs.length === 0) origKids.push(h('p', { key: 'none', className: 'rd-step-body rd-step-none' }, '没有指向原先的记录'));
          for (const id of refs) {
            const facts = relFacts(id, view, { toggleLabel: '查看原始出处' }, openSrc, toggleSrc);
            if (facts) origKids.push(h('div', { key: 'orig-' + id, className: 'rd-orig-rec' }, facts));
          }
          const later = relFacts(rev.id, view, { label: '后来', when: rev.ts, toggleLabel: '查看改口出处' }, openSrc, toggleSrc);
          rows.push(h('article', { className: 'revision rd-revision', key: String(rev.id) },
            h('h2', { className: 'rd-revision-title' }, '原先 → 后来'),
            h('div', { className: 'rd-steps' },
              h('div', { className: 'step rd-step rd-step-orig' },
                h('small', { className: 'rd-step-meta' }, h('span', { className: 'rd-step-label' }, '原先')),
                origKids.length > 0 ? origKids : null),
              later ? h('div', { className: 'step rd-step rd-step-later' }, later) : null)));
        }
        const pairs = [];
        for (let i = 0; i < (Array.isArray(view.contradictions) ? view.contradictions.length : 0); i += 1) {
          const p = view.contradictions[i];
          if (!p || typeof p.a !== 'string' || typeof p.b !== 'string') continue;
          if (!view.bodies[p.a] || !view.bodies[p.b]) continue;
          const fa = relFacts(p.a, view, { toggleLabel: '查看出处' }, openSrc, toggleSrc);
          const fb = relFacts(p.b, view, { toggleLabel: '查看出处' }, openSrc, toggleSrc);
          pairs.push(h('article', { className: 'revision rd-revision rd-contradiction', key: 'pair-' + i },
            h('h2', { className: 'rd-revision-title' }, relPairTitle(view.bodies[p.a], view.bodies[p.b])),
            h('div', { className: 'perch-rel-pair' },
              h('div', { className: 'perch-rel-side perch-rel-a' }, h('div', { className: 'step rd-step' }, fa)),
              h('div', { className: 'perch-rel-side perch-rel-b' }, h('div', { className: 'step rd-step' }, fb)))));
        }
        content = h('div', { className: 'rd-relations' },
          rows.length > 0 ? h('div', { className: 'rd-revisions' }, rows) : rdEmpty(REL_EMPTY),
          pairs.length > 0 ? h('div', { className: 'rd-contra perch-rel-contra' }, pairs) : null);
      }
      const retry = view.busy || view.fail ? h('button', { type: 'button', className: 'perch-btn rd-retry', onClick: load }, '再试一次') : null;
      return rdReader(props, 'relations', '关系', h('div', { className: 'rd-body' }, retry, content));
    }

    const MS_FAIL = '记忆状态读不出来，稍后再试';
    const MS_EMPTY_GROUP = '这一组没有记录';
    const MS_BODIES_FAIL = '正文没取到，只看得到分组';
    const MS_SRC_FAIL = '出处没取到';
    const RD_BATCH = 20;
    function statusBlock(id, view, toggleSrc) {
      const b = view.bodies[id];
      if (!b || typeof b !== 'object') return null;
      const epKey = EP[b.epistemic] ? b.epistemic : '';
      const exp = !!view.expanded[id];
      const src = view.sourcesById[id];
      let srcNodes = null;
      if (exp) {
        if (!src) srcNodes = h('p', { className: 'rd-source' }, '正在找出处…');
        else if (src.fail) srcNodes = h('p', { className: 'rd-source' }, MS_SRC_FAIL);
        else { const lines = src.items.map((it) => relSrcReadable(it)).filter((ln) => ln !== ''); srcNodes = lines.length > 0 ? lines.map((ln, i) => h('p', { className: 'rd-source', key: 's' + i }, ln)) : null; }
      }
      const when = rdWhen(b.ts);
      return h('article', { className: 'option rd-option', key: id },
        when !== '' ? h('p', { className: 'rd-option-ts' }, when) : null,
        epKey ? h('span', { className: 'evidence ' + epKey + ' rd-option-ep' }, EP[epKey]) : null,
        h('p', { className: 'rd-option-body' }, typeof b.body === 'string' ? b.body : ''),
        b.truncated === true ? h('small', { className: 'clip rd-clip' }, '仅显示部分原文') : null,
        h('button', { type: 'button', className: 'textlink rd-source-btn perch-status-src-btn', 'aria-expanded': exp ? 'true' : 'false', onClick: () => toggleSrc(id, exp) }, '看出处'),
        srcNodes);
    }
    function MemoryStatusView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} });
      const seq = useRef(0);
      function load() {
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} });
        (async () => {
          let m;
          try { m = await api.fetchMemoryStatus(); } catch { m = null; }
          if (seq.current !== mine) return;
          if (deniedOf(m)) { setView({ busy: false, denied: true, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} }); return; }
          if (!m || m.ok !== true || !m.status || typeof m.status !== 'object') { setView({ busy: false, fail: true, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} }); return; }
          const st = m.status;
          const cold = Array.isArray(st.cold) ? st.cold : [];
          const almost = Array.isArray(st.almostSolidified) ? st.almostSolidified : [];
          const pairs = Array.isArray(st.contradictions) ? st.contradictions : [];
          const ids = []; const seen = new Set();
          const add = (id) => { if (typeof id === 'string' && id !== '' && !seen.has(id)) { seen.add(id); ids.push(id); } };
          for (const id of cold) add(id);
          for (const id of almost) add(id);
          for (const p of pairs) if (p && typeof p === 'object') { add(p.a); add(p.b); }
          let b = { ok: true, byId: {} };
          if (ids.length > 0) {
            try { b = await api.fetchBodies(ids); } catch { b = { ok: false }; }
            if (seq.current !== mine) return;
          }
          if (deniedOf(b)) { setView({ busy: false, denied: true, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} }); return; }
          const okB = !!(b && b.ok === true && b.byId && typeof b.byId === 'object');
          setView({ busy: false, status: { cold, almost, pairs }, bodies: okB ? b.byId : {}, bodiesFail: !okB, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; }; }, []);
      function toggleSrc(id, isOpen) {
        if (isOpen) { setView((v) => { const e = Object.assign({}, v.expanded); delete e[id]; return Object.assign({}, v, { expanded: e }); }); return; }
        setView((v) => Object.assign({}, v, { expanded: Object.assign({}, v.expanded, { [id]: true }) }));
        if (view.sourcesById[id]) return;
        const mine = seq.current;
        (async () => {
          let r;
          try { r = await api.fetchSources([id]); } catch { r = { ok: false }; }
          if (seq.current !== mine) return;
          if (deniedOf(r)) { seq.current += 1; setView({ busy: false, denied: true, expanded: {}, sourcesById: {}, tab: 'cold', shown: {} }); return; }
          const items = r && r.ok === true && Array.isArray(r.items) ? r.items.filter((it) => it && it.id === id) : null;
          const rec = items && items.length > 0 ? { items } : { fail: true };
          setView((v) => Object.assign({}, v, { sourcesById: Object.assign({}, v.sourcesById, { [id]: rec }) }));
        })();
      }
      let content;
      if (view.busy) content = h('p', { className: 'perch-note rd-note' }, '正在读…');
      else if (view.denied) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, DENY_TEXT);
      else if (view.fail) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, MS_FAIL);
      else {
        const st = view.status || { cold: [], almost: [], pairs: [] };
        const tab = view.tab || 'cold';
        const shownMap = view.shown || {};
        const limitOf = (k) => (typeof shownMap[k] === 'number' && shownMap[k] > 0 ? shownMap[k] : RD_BATCH);
        const more = (k) => setView((v) => Object.assign({}, v, { shown: Object.assign({}, v.shown, { [k]: limitOf(k) + RD_BATCH }) }));
        const blockOf = (id) => (typeof id === 'string' && id !== '' ? statusBlock(id, view, toggleSrc) : null);
        const grp = (key, title, cls, ids) => {
          const lim = limitOf(key);
          const rows = [];
          for (const id of ids.slice(0, lim)) { const blk = blockOf(id); if (blk) rows.push(blk); }
          return h('article', { className: 'perch-status-group rd-status-group perch-status-' + cls, key },
            h('h3', { className: 'rd-group-title' }, title, h('span', { className: 'rd-count perch-status-count' }, '（' + ids.length + '）')),
            ids.length === 0 ? h('p', { className: 'perch-note perch-status-empty' }, MS_EMPTY_GROUP) : rows.length > 0 ? h('div', { className: 'rd-list perch-status-list' }, rows) : null,
            ids.length > lim ? h('button', { type: 'button', className: 'perch-btn rd-more perch-status-more', onClick: () => more(key) }, '再看一批') : null);
        };
        const validPairs = [];
        for (let i = 0; i < st.pairs.length; i += 1) {
          const p = st.pairs[i];
          if (!p || typeof p.a !== 'string' || typeof p.b !== 'string') continue;
          const ba = blockOf(p.a), bb = blockOf(p.b);
          if (!ba || !bb) continue;
          validPairs.push([i, p, ba, bb]);
        }
        const pairCard = () => {
          const lim = limitOf('contradictions');
          const pairs = validPairs.slice(0, lim).map(([i, p, ba, bb]) => h('article', { className: 'revision rd-revision rd-contradiction rd-status-pair', key: 'pair-' + i },
            h('p', { className: 'rd-pair-title' }, relPairTitle(view.bodies[p.a], view.bodies[p.b])),
            h('div', { className: 'perch-rel-pair' },
              h('div', { className: 'perch-rel-side perch-rel-a' }, ba),
              h('div', { className: 'perch-rel-side perch-rel-b' }, bb))));
          return h('article', { className: 'perch-status-group rd-status-group perch-status-contradictions', key: 'contradictions' },
            h('h3', { className: 'rd-group-title' }, '矛盾', h('span', { className: 'rd-count perch-status-count' }, '（' + st.pairs.length + '）')),
            st.pairs.length === 0 ? h('p', { className: 'perch-note perch-status-empty' }, MS_EMPTY_GROUP) : pairs.length > 0 ? h('div', { className: 'rd-list perch-status-list' }, pairs) : null,
            st.pairs.length > lim ? h('button', { type: 'button', className: 'perch-btn rd-more perch-status-more', onClick: () => more('contradictions') }, '再看一批') : null);
        };
        const tabs = h('div', { className: 'rd-status-tabs', role: 'tablist', 'aria-label': '记忆状态分组' },
          [['cold', '冷', st.cold.length], ['almost', '快固化', st.almost.length], ['contradictions', '矛盾', st.pairs.length]].map(([k, label, n]) =>
            h('button', { key: k, type: 'button', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', className: 'rd-status-tab' + (tab === k ? ' chosen' : ''), onClick: () => setView((v) => Object.assign({}, v, { tab: k })) }, label + '（' + n + '）')));
        const selected = tab === 'almost' ? grp('almost', '快固化', 'almost-solidified', st.almost) : tab === 'contradictions' ? pairCard() : grp('cold', '冷', 'cold', st.cold);
        content = h('div', { className: 'rd-status-groups' },
          view.bodiesFail ? h('p', { className: 'perch-note perch-warn rd-note' }, MS_BODIES_FAIL) : null,
          tabs, selected);
      }
      const retry = view.busy || view.fail ? h('button', { type: 'button', className: 'perch-btn rd-retry', onClick: load }, '再试一次') : null;
      return rdReader(props, 'status', '记忆状态', h('div', { className: 'rd-body' }, retry, content));
    }

    function OverviewView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const seq = useRef(0);
      const [query, setQuery] = useState('');
      const [search, setSearch] = useState(null);
      const searchSeq = useRef(0);
      function load() {
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r;
          try { r = await api.fetchOverview(); } catch { r = { ok: false }; }
          if (seq.current !== mine) return;
          if (deniedOf(r)) { setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          setView({ busy: false, data: r.overview && typeof r.overview === 'object' ? r.overview : {} });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; }; }, []);
      function runSearch(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        const q = typeof query === 'string' ? query.trim() : '';
        const mine = searchSeq.current + 1; searchSeq.current = mine;
        if (q === '') { setSearch(null); return; }
        setSearch({ busy: true, query: q });
        (async () => {
          let r;
          try { r = await api.searchOverview(q); } catch { r = { ok: false }; }
          if (searchSeq.current !== mine) return;
          if (deniedOf(r)) { setSearch({ denied: true, query: q }); return; }
          if (!r || r.ok !== true || !Array.isArray(r.items)) { setSearch({ fail: true, query: q }); return; }
          setSearch({ query: q, items: r.items, truncated: r.truncated === true });
        })();
      }
      function clearSearch() { searchSeq.current += 1; setQuery(''); setSearch(null); }
      const o = view.data;
      let content;
      if (view.busy) content = h('p', { className: 'perch-note rd-note' }, '正在读…');
      else if (view.denied) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, DENY_TEXT);
      else if (view.fail || !o) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, OV_FAIL);
      else if (num(o.events) <= 0) content = rdEmpty(OV_EMPTY);
      else {
        const by = o.byAction && typeof o.byAction === 'object' ? o.byAction : {};
        const facts = OV_ACTIONS.map(([k, label]) => h('div', { key: k, className: 'rd-fact rd-fact-' + k, 'data-action': k },
          h('span', { className: 'rd-fact-label' }, label), h('b', null, String(num(by[k])))));
        const noAction = num(o.noAction);
        content = h('div', { className: 'rd-ov' },
          h('p', { className: 'summary rd-ov-summary' },
            h('span', { className: 'rd-ov-range' }, rdDay(o.firstTs) + ' 至 ' + rdDay(o.lastTs)),
            '，共 ', h('b', null, String(num(o.events))), ' 条事件。'),
          h('div', { className: 'facts rd-facts' }, facts),
          noAction > 0 ? h('p', { className: 'perch-note rd-ov-note' }, '另有 ' + noAction + ' 条记录未计入四类动作。') : null,
          h('form', { className: 'search rd-search', onSubmit: runSearch },
            h('label', { htmlFor: 'rd-query' }, '查找记录'),
            h('input', { id: 'rd-query', type: 'search', placeholder: '输入词语查找记录', maxLength: 60, autoComplete: 'off', spellCheck: false, value: query, onChange: (e) => setQuery(e && e.target ? e.target.value : ''), 'aria-describedby': 'rd-query-note' }),
            h('button', { type: 'submit', className: 'perch-btn rd-query-submit', disabled: !query.trim() || !!(search && search.busy) }, '搜索'),
            search ? h('button', { type: 'button', className: 'perch-btn rd-query-clear', onClick: clearSearch }, '清除') : null),
          h('p', { className: 'perch-note rd-search-note', id: 'rd-query-note', 'aria-live': 'polite' }, search && search.busy ? '正在搜索授权可见的记录…' : search && search.denied ? DENY_TEXT : search && search.fail ? '搜索没完成，稍后再试。' : search && search.items.length === 0 ? '没有找到这条记录。' : search ? '找到 ' + search.items.length + ' 条匹配记录。' + (search.truncated ? '只显示最近 20 条。' : '') : '只搜索当前有权查看的记录。'),
          search && !search.busy && !search.denied && !search.fail && search.items.length > 0 ? h('ol', { className: 'rd-search-results', 'aria-label': '搜索结果' }, search.items.map((item, i) => h('li', { key: String(item.ts) + '-' + i, className: 'rd-search-result' },
            h('time', null, rdWhen(item.ts)),
            item.type ? h('span', { className: 'rd-search-type' }, OV_TYPE[item.type] || '记录') : null,
            h('p', null, item.excerpt)))) : null);
      }
      const retry = !view.denied && (view.busy || view.fail || !o) ? h('button', { type: 'button', className: 'perch-btn rd-retry', onClick: load }, '再试一次') : null;
      return rdReader(props, 'overview', '总览', h('div', { className: 'rd-body' }, retry, content));
    }

    const ENT_FAIL = '实体目录读不出来，稍后再试';
    const ENT_OPEN_FAIL = '这条记录打不开';
    const KIND_LABEL = { person: '人物', alias: '别名', impression: '印象', statement: '陈述', boundary: '边界', milestone: '里程碑' };
    // core-233（B8）：显示名口径——别名表（entity-alias-confirmed）优先，其次读取侧派生的最近名字，
    // 都没有才「未命名人物」。people 可以是目录里 [{personId, name}] 数组，或 personId → name 映射；fallback 仅作最后的名字兜底。
    function displayName(personId, aliases, people, fallback) {
      const names = []; try { if (aliases && typeof aliases === 'object') for (const k of Object.keys(aliases)) if (k.trim() !== '' && aliases[k] === personId) names.push(k); } catch { /* keep */ }
      if (names.length > 0) return names.join('/');
      // 节点自己带回的最近名（fallback）比挂载时缓存的目录名新：先取它，缓存目录只作兜底
      if (typeof fallback === 'string' && fallback.trim() !== '') return fallback;
      try {
        if (Array.isArray(people)) {
          for (const p of people) if (p && p.personId === personId && typeof p.name === 'string' && p.name.trim() !== '') return p.name;
        } else if (people && typeof people === 'object' && typeof people[personId] === 'string' && people[personId].trim() !== '') return people[personId];
      } catch { /* keep */ }
      return '未命名人物';
    }
    function entLabel(personId, aliases, people) {
      return displayName(personId, aliases, people);
    }
    // 印象的 subject 正常是 personId；旧账或手写名字找不到人时原样显示称呼；
    // 如果它就是账本里认得的 personId（只是没有名字），仍显示「未命名人物」，不把内部 id 漏到页面上。
    function subjectLabel(subject, aliases, people) {
      const byId = displayName(subject, aliases, people);
      if (byId !== '未命名人物') return byId;
      try {
        const canon = aliases && typeof aliases === 'object' ? aliases[subject] : undefined;
        if (typeof canon === 'string' && canon.trim() !== '') {
          const byCanon = displayName(canon, aliases, people);
          if (byCanon !== '未命名人物') return byCanon;
        }
        if (Array.isArray(people)) {
          for (const p of people) if (p && p.personId === subject) return '未命名人物';
        } else if (people && typeof people === 'object' && Object.prototype.hasOwnProperty.call(people, subject)) return '未命名人物';
      } catch { /* 用 subject 兜底 */ }
      return typeof subject === 'string' && subject.trim() !== '' ? subject : '未命名人物';
    }
    function subjectMatchesPerson(subject, personId, aliases) {
      if (subject === personId) return true;
      try { return !!(aliases && typeof aliases === 'object' && aliases[subject] === personId); } catch { return false; }
    }
    function catRefs(refs, sources) {
      const ids = Array.isArray(refs) ? refs.filter((id) => typeof id === 'string' && id !== '') : [];
      if (ids.length === 0) return '';
      const parts = [];
      for (const id of ids) {
        const src = sources && typeof sources === 'object' ? sources[id] : null;
        const line = src ? relSrcReadable(src) : '';
        if (line !== '') parts.push(line.replace(/^出处：/, ''));
      }
      return parts.length > 0 ? '出处：' + parts.join('；') : '出处：' + ids.length + ' 条记录';
    }
    const CAT_FIELD = { personId: '人物', lastTs: '最近出现', alias: '别名', canonical: '指向', subject: '关于', body: '内容', ts: '时间', revisedBy: '改口记录' };
    const CAT_STATUS = { stated: '原话', revised: '改口' };
    function catField(k, v) {
      if (v === undefined || v === null || (typeof v === 'object' && !Array.isArray(v))) return null;
      const label = CAT_FIELD[k] || k;
      const val = Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : String(v);
      return h('p', { className: 'perch-cat-field', key: 'f-' + k }, label + '：' + val);
    }
    function catDetail(detail, cat, aliases, sources) {
      if (!detail) return null;
      let body;
      if (detail.busy) body = h('p', { className: 'perch-note' }, '正在读…');
      else if (detail.fail) body = h('p', { className: 'perch-note perch-error', role: 'alert' }, ENT_OPEN_FAIL);
      else {
        const d = detail.data || {}, entry = d.entry && typeof d.entry === 'object' ? d.entry : {}, kind = typeof d.kind === 'string' ? d.kind : '';
        const catPeople = cat && Array.isArray(cat.people) ? cat.people : [];
        const selfRecord = kind === 'boundary' || kind === 'statement' || kind === 'milestone';
        const fields = [];
        for (const k of ['personId', 'lastTs', 'alias', 'canonical', 'subject', 'body', 'ts', 'revisedBy']) {
          let v = entry[k];
          if (selfRecord && k === 'body' && typeof v === 'string') {
            fields.push(h('p', { className: 'rd-cat-prose', key: 'body' }, v));
            continue;
          }
          if ((k === 'lastTs' || k === 'ts') && typeof v === 'string') { const w = rdWhen(v); if (w === '') continue; v = w; }
          if ((k === 'personId' || k === 'canonical') && typeof v === 'string') v = displayName(v, aliases, catPeople, (k === 'personId' && kind === 'person') ? entry.name : undefined);
          else if (k === 'subject' && typeof v === 'string') v = subjectLabel(v, aliases, catPeople);
          const f = catField(k, v); if (f) fields.push(f);
        }
        if (typeof entry.status === 'string' && entry.status !== '') fields.push(h('p', { className: 'perch-cat-field', key: 'f-status' }, '状态：' + (CAT_STATUS[entry.status] || entry.status)));
        const refLine = catRefs(entry.refs, sources);
        if (refLine !== '') fields.push(h('p', { className: 'perch-cat-field perch-cat-refs', key: 'f-refs' }, refLine));
        const related = [];
        if (kind === 'person' && Array.isArray(cat.impressions)) for (const imp of cat.impressions) {
          if (!imp || !subjectMatchesPerson(imp.subject, entry.personId, aliases) || typeof imp.id !== 'string') continue;
          const rl = catRefs(imp.refs, sources);
          const when = rdWhen(imp.ts);
          related.push(h('li', { className: 'perch-cat-row', key: 'rel-' + imp.id }, h('span', { className: 'perch-cat-name' }, subjectLabel(imp.subject, aliases, catPeople)), when !== '' ? h('span', { className: 'perch-cat-ts' }, when) : null, h('span', { className: 'perch-cat-body' }, typeof imp.body === 'string' ? imp.body : ''), rl ? h('span', { className: 'perch-cat-refs' }, rl) : null));
        }
        const label = KIND_LABEL[kind] || '记录';
        if (selfRecord) return h('section', { className: 'perch-cat-detail', 'aria-label': label + '详情', 'data-prose': true }, fields);
        body = h('div', null, h('p', { className: 'perch-cat-kind' }, '类型：' + label), fields,
          kind === 'person' ? h('div', { className: 'perch-cat-related' }, h('h3', { className: 'perch-cat-h' }, '关联印象'), related.length > 0 ? h('ul', { className: 'perch-cat-list' }, related) : h('p', { className: 'perch-note' }, '还没有印象')) : null);
      }
      return h('section', { className: 'perch-cat-detail' }, h('h2', { className: 'perch-cat-h' }, '详情'), body);
    }
    function EntitiesView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const [detail, setDetail] = useState(null);
      const [offset, setOffset] = useState(0);
      const seq = useRef(0), dseq = useRef(0);
      function load() {
        const mine = seq.current + 1; seq.current = mine; dseq.current += 1; setView({ busy: true }); setDetail(null); setOffset(0);
        (async () => {
          let r; try { r = await api.fetchCatalog(); } catch { r = null; }
          if (seq.current !== mine) return;
          if (deniedOf(r)) { setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          const ids = [];
          const add = (list) => { for (const it of (Array.isArray(list) ? list : [])) for (const id of (Array.isArray(it && it.refs) ? it.refs : [])) if (typeof id === 'string' && id !== '' && ids.indexOf(id) < 0) ids.push(id); };
          const sf = r.self && typeof r.self === 'object' ? r.self : {};
          add(r.impressions); add(sf.statements); add(sf.boundaries); add(sf.milestones);
          let s = { ok: true, items: [] };
          if (ids.length > 0) { try { s = await api.fetchSources(ids); } catch { s = null; } if (seq.current !== mine) return; }
          if (deniedOf(s)) { setView({ busy: false, denied: true }); return; }
          const src = {};
          if (s && s.ok === true && Array.isArray(s.items)) for (const item of s.items) if (item && typeof item.id === 'string') src[item.id] = item;
          setView({ busy: false, catalog: r, sources: src });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; dseq.current += 1; }; }, []);
      function open(id, key) {
        const mine = dseq.current + 1; dseq.current = mine;
        if (detail && detail.key === key) { setDetail(null); return; }
        setDetail({ key, busy: true });
        (async () => {
          let r; try { r = await api.fetchCatalogRef(id); } catch { r = null; }
          if (dseq.current !== mine) return;
          if (deniedOf(r)) { seq.current += 1; setDetail(null); setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true) { setDetail({ key, busy: false, fail: true }); return; }
          const ent = r.entry && typeof r.entry === 'object' ? r.entry : {};
          const have = view.sources && typeof view.sources === 'object' ? view.sources : {};
          const need = (Array.isArray(ent.refs) ? ent.refs : []).filter((x) => typeof x === 'string' && x !== '' && !have[x]);
          if (need.length > 0) {
            let s = null; try { s = await api.fetchSources(need); } catch { s = null; }
            if (dseq.current !== mine) return;
            if (deniedOf(s)) { seq.current += 1; setDetail(null); setView({ busy: false, denied: true }); return; }
            if (s && s.ok === true && Array.isArray(s.items)) {
              const add = {}; for (const item of s.items) if (item && typeof item.id === 'string') add[item.id] = item;
              setView((v) => Object.assign({}, v, { sources: Object.assign({}, v.sources || {}, add) }));
            }
          }
          setDetail({ key, busy: false, data: r });
        })();
      }
      let content;
      if (view.busy) content = h('p', { className: 'perch-note rd-note' }, '正在读…');
      else if (view.denied) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, DENY_TEXT);
      else if (view.fail) content = h('p', { className: 'perch-note perch-error rd-note', role: 'alert' }, ENT_FAIL);
      else {
        const cat = view.catalog || {}, aliases = cat.aliases && typeof cat.aliases === 'object' ? cat.aliases : {}, people = Array.isArray(cat.people) ? cat.people : [], impressions = Array.isArray(cat.impressions) ? cat.impressions : [], self = cat.self && typeof cat.self === 'object' ? cat.self : {}, sources = view.sources && typeof view.sources === 'object' ? view.sources : {};

        const ordered = people.filter((p) => p && typeof p.personId === 'string' && p.personId);
        const recent = (p) => Date.parse(p.lastTs) || 0;
        ordered.sort((a, b) => recent(b) - recent(a));
        const pageSize = 5, end = Math.min(offset + pageSize, ordered.length);
        function turn(next) {
          if (detail && detail.key.startsWith('person:')) { dseq.current += 1; setDetail(null); }
          setOffset(next);
        }
        const pager = ordered.length <= pageSize ? null : h('div', { className: 'rd-cat-pager' },
          h('button', { type: 'button', disabled: !offset, onClick: () => turn(offset - pageSize), 'aria-label': '上一页人物' }, '‹'),
          h('span', { 'aria-live': 'polite' }, (offset + 1) + '–' + end + ' / ' + ordered.length),
          h('button', { type: 'button', disabled: end === ordered.length, onClick: () => turn(end), 'aria-label': '下一页人物' }, '›'));
        function section(key, title, emptyText, rows, tools) {
          return h('section', { className: 'entry rd-entry perch-cat-sec perch-cat-' + key, key, 'data-empty': !rows.length },
            h('div', { className: 'rd-cat-head' }, h('h2', { className: 'perch-cat-h rd-group-title' }, title), tools),
            rows.length ? h('ul', { className: 'perch-cat-list rd-cat-list' }, rows) : h('p', { className: 'perch-note perch-cat-empty' }, emptyText));
        }
        function row(kind, id, name, ts, text, refs, number) {
          const key = kind + ':' + id, expanded = !!detail && detail.key === key;
          const when = rdWhen(ts), source = catRefs(refs, sources);
          const entry = expanded && detail.data && detail.data.entry;
          // 同源同文契约：列表来自 readCatalog，详情 entry 是 resolveCatalogRef 对同一 catalog 列表项的浅拷贝（body 不截断不改写，账本只追加）→ entry.body 与列表 text 逐字相同。
          // 「收起全文」只在展开成功且详情正文与列表完全同一份时出现（避免摘要 + 全文重复）；uientities.test 锁定该契约。
          const full = entry && entry.body === text;
          return h('li', { key, className: 'perch-cat-row' },
            h('button', { type: 'button', className: 'perch-cat-item perch-cat-' + kind, 'aria-expanded': expanded, onClick: () => open(id, key) },
              name ? h('span', { className: 'perch-cat-name' }, number ? h('span', { className: 'rd-cat-index' }, String(number).padStart(2, '0')) : null, name) : null,
              full && !name ? h('span', { className: 'rd-cat-fold' }, '收起全文') :
                when ? h('span', { className: 'perch-cat-ts' }, kind === 'person' ? '最近出现 · ' + when : when) : !name ? '查看详情' : null,
              typeof text === 'string' && text && !full ? h('span', { className: 'perch-cat-body' }, text) : null,
              source && !(entry && Array.isArray(entry.refs) && entry.refs.length) ? h('span', { className: 'perch-cat-refs' }, source) : null),
            expanded ? catDetail(detail, cat, aliases, sources) : null);
        }
        const personRows = ordered.slice(offset, end).map((p, i) => row('person', p.personId, entLabel(p.personId, aliases, people), p.lastTs, null, null, offset + i + 1));
        const records = (list, kind) => (Array.isArray(list) ? list : []).filter((it) => it && typeof it.id === 'string' && it.id)
          .map((it) => row(kind, it.id, kind === 'impression' ? subjectLabel(it.subject, aliases, people) : '', it.ts, it.body, it.refs));
        const group = (key, title) => section('self-' + key, title, '这一组没有记录', records(self[key], key));
        content = h('div', { className: 'rd-cat' },
          h('div', { className: 'rd-cat-grid' }, section('people', '人物', '还没有人物', personRows, pager), section('impressions', '印象', '还没有印象', records(impressions, 'impression'))),
          h('section', { className: 'rd-self perch-cat-self' },
            h('h2', { className: 'rd-group-title rd-self-title' }, '她自己'),
            h('div', { className: 'rd-self-groups' }, group('statements', '陈述'), group('boundaries', '边界'), group('milestones', '里程碑'))));
      }
      const retry = view.busy || view.fail ? h('button', { type: 'button', className: 'perch-btn rd-retry', onClick: load }, '再试一次') : null;
      return rdReader(props, 'entities', '实体', h('div', { className: 'rd-body' }, retry, content));
    }

    const GR_FAIL = '星图读不出来，稍后再试';
    const GR_EMPTY = '这一天还没有可看的记录';
    const GR_MORE = '只显示了部分节点，下面是稳定的展示选集';
    const GR_OPEN_FAIL = '这条记录打不开';
    const GR_KIND = { memory: '记忆', person: '人物', entity: '实体', milestone: KIND_LABEL.milestone };
    const GR_EDGE = { revision: '改口', contradiction: '矛盾', source: '出处' };
    const GR_HELP = '亮星代表记忆、人物或实体。鼠标悬停可查看详情和相关连线，移开收起。触屏轻点查看详情。拖动旋转，用加减按钮或滚轮缩放。背景星尘仅作装饰。';
    function graphVal(v) {
      if (v === undefined || v === null) return '—';
      if (Array.isArray(v)) return v.filter((x) => typeof x === 'string').join(', ') || '—';
      if (typeof v === 'object') return null;
      return String(v);
    }
    function graphNodeKeys(n) {
      if (n.kind === 'memory') return ['id', 'ts', 'type', 'action'];
      if (n.kind === 'person') return ['personId', 'lastTs'];
      return Object.keys(n);
    }
    // core-233（B8）：人物节点/详情里 personId、subject 的值走统一显示名（别名表 > 最近名字 > 未命名人物）；不改字段名与版式。
    function graphFields(n, keys, aliases, people) {
      const out = [];
      for (const k of (keys || graphNodeKeys(n))) {
        let v = n ? n[k] : undefined;
        if (n && k === 'personId' && typeof v === 'string') v = displayName(v, aliases, people, n.name);
        else if (n && k === 'subject' && typeof v === 'string') v = displayName(v, aliases, people);
        const s = graphVal(v);
        if (s !== null) out.push(h('span', { className: 'perch-graph-field', key: 'f-' + k }, k + '：' + s));
      }
      return out;
    }
    function graphDetail(detail, onClose, aliases, people) {
      if (!detail) return null;
      const n = detail.node || {};
      let body;
      if (detail.busy) body = h('p', { className: 'perch-note' }, '正在读…');
      else if (n.kind === 'memory') {
        const b = detail.body;
        if (detail.fail || !b) body = h('p', { className: 'perch-note perch-error', role: 'alert' }, GR_OPEN_FAIL);
        else body = h('div', null,
          EP[b.epistemic] ? h('p', { className: 'perch-rel-label' }, EP[b.epistemic]) : null,
          h('p', { className: 'perch-graph-body' }, typeof b.body === 'string' ? b.body : ''),
          b.truncated === true ? h('p', { className: 'perch-note' }, '仅显示部分原文') : null);
      } else body = null;
      return h('section', { className: 'perch-graph-detail' },
        graphFields(n, graphNodeKeys(n), aliases, people), body,
        h('button', { type: 'button', className: 'perch-btn perch-graph-close', onClick: onClose }, '关闭详情'));
    }
    const BG = '#071727', dustPalette = ['#f6f3eb', '#c2e5dc', '#f3dbb3', '#d4d0e4', '#e9bfbe'], starPalette = ['#fff1d8', '#e4f1ec', '#d8e5f6', '#e6dcf5', '#f0dce3', '#d0e9e2', '#f0dfb6', '#cedce5'];
    const eventColors = { utterance: '#f3e8d5', heard: '#c8e1dc', meta: '#e2dfd8', voice: '#e5c7cb', revise: '#ecd9b6', reflect: '#d9d5e4', narration: '#ead2c4', openq: '#bce6dd', answer: '#c9e0e5', ask: '#d6d5e5', refusal: '#e1c2c2', named: '#e4d6b6', seed: '#f3e8d5', absence: '#cbd7dc', grant_offer: '#c9e1d2' };
    const edgeColors = { personLink: '#bce6dd', revise: '#edce9b', respond: '#a9d4d0', reflects: '#c8baf1', narrates: '#8cb3bd', openq: '#edb4be', reference: '#93aabc', revision: '#edce9b', contradiction: '#edb4be', source: '#a9d4d0' };
    const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
    function starLayout(g) {
      const nodes = [], map = new Map();
      for (const n of (Array.isArray(g.nodes) ? g.nodes : [])) {
        if (!n || typeof n.id !== 'string' || n.id === '' || map.has(n.id)) continue;
        if (n.kind !== 'memory' && n.kind !== 'person' && n.kind !== 'entity' && n.kind !== 'milestone') continue;
        const item = { id: n.id, kind: n.kind, ts: n.ts, type: n.type, node: n };
        nodes.push(item); map.set(n.id, item);
      }
      function dustRandom() {
        let seed = 0x91e10da5;
        return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      }
      const rand = dustRandom(), fieldRand = dustRandom();
      const noise = () => rand() + rand() + rand() + rand() - 2;
      const rng = (id) => { let a = hash(id); return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
      // range is just the requested day. Rank the cumulative visible sample, including ties.
      const mem = nodes.filter((n) => n.kind === 'memory');
      const time = (m) => Date.parse(m.ts) || 0;
      mem.sort((a, b) => time(a) - time(b) || (a.id < b.id ? -1 : 1));
      const progressOf = (i, count) => (i + .5) / count;
      function place(m, progress, nr) {
        const nz = () => nr() + nr() + nr() + nr() - 2, maxRadius = .32 + progress * 1.16, core = nr() < .34;
        const radius = core ? Math.sqrt(nr()) * .5 : Math.pow(nr(), 1.08) * maxRadius;
        const onArm = nr() < .62, arm = Math.floor(nr() * 2);
        const angle = onArm ? arm * Math.PI - radius * 1.95 + nz() * (.1 + radius * .045) : nr() * Math.PI * 2;
        const jitter = onArm ? .04 + progress * .025 : .055 + progress * .045;
        m.x = Math.cos(angle) * radius + nz() * jitter; m.y = Math.sin(angle) * radius * .76 + nz() * jitter * .75;
        m.z = nz() * (.14 + radius * .08) + Math.sin(angle * 1.3 + radius) * .07 * radius;
      }
      mem.forEach((m, i) => place(m, progressOf(i, mem.length), rng(m.id)));
      for (const n of nodes) {
        if (n.kind === 'memory') continue;
        const nr = rng(n.id), nz = () => nr() + nr() + nr() + nr() - 2;
        if (n.kind === 'person') {
          // Keep the original person positions independent of hover links.
          const spread = .035 + Math.pow(nr(), 2) * .47;
          n.x = nz() * spread; n.y = nz() * spread * .76; n.z = nz() * spread * .55;
        } else {
          const anchor = n.kind === 'milestone' && Array.isArray(n.node.refs) && n.node.refs.map((id) => map.get(id)).find((m) => m && m.kind === 'memory');
          if (anchor) {
            const a = nr() * Math.PI * 2;
            n.x = anchor.x + .066 * Math.cos(a); n.y = anchor.y + .066 * Math.sin(a); n.z = anchor.z;
          } else place(n, nr(), nr);
        }
      }
      const chooseDustColor = () => { const n = rand(); return n < .48 ? dustPalette[0] : n < .70 ? dustPalette[1] : n < .87 ? dustPalette[2] : n < .94 ? dustPalette[3] : dustPalette[4]; };
      function sampleBody() { const core = rand() < .34, r = core ? Math.sqrt(rand()) * .4 : .1 + Math.sqrt(rand()) * 1.16, arm = rand() < .82, which = Math.floor(rand() * 2), a = arm ? which * Math.PI - r * 1.95 + noise() * (.1 + .065 * r) : rand() * Math.PI * 2, thickness = .13 + .2 * Math.exp(-r * .72), warp = Math.sin(a * 1.15 + r * 1.4) * .085 * r + Math.cos(a * 1.7 - r) * .04, spread = arm ? .055 + .03 * r : .21; return { x: Math.cos(a) * r + noise() * spread, y: Math.sin(a) * r * .76 + warp + noise() * spread, z: noise() * thickness + Math.sin(a * 1.3 + r) * .07 * r }; }
      const dust = [];
      for (let i = 0; i < 7600; i += 1) { const u = rand() * 2 - 1, a = rand() * Math.PI * 2, r = .22 + Math.pow(rand(), .78) * 2.85, s = Math.sqrt(1 - u * u); dust.push({ x: Math.cos(a) * s * r, y: Math.sin(a) * s * r * .8, z: u * r * .62, size: .22 + rand() * .48, alpha: .16 + rand() * .27, color: chooseDustColor(), glint: rand() > .994, decor: true, background: true }); }
      for (let i = 0; i < 8500; i += 1) dust.push({ ...sampleBody(), size: .14 + Math.pow(rand(), 4) * .62, alpha: .09 + rand() * .19, color: chooseDustColor(), glint: rand() > .997, decor: true, nebula: true });
      for (let i = 0; i < 1400; i += 1) { const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * .4; dust.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * .82, z: noise() * .2, size: .16 + Math.pow(rand(), 3) * .75, alpha: .14 + rand() * .22, color: chooseDustColor(), glint: rand() > .97, decor: true, nebula: true }); }
      // Bounded decorative samples follow the same spiral as the original full-ledger preview.
      // Never add these particles to the hit map, list or edges.
      const total = g.stats && g.stats.byKind && g.stats.byKind.memory;
      const count = mem.length ? Math.min(10000, Math.max(mem.length, Number.isSafeInteger(total) ? total : 0)) : 0;
      const per = Math.max(1, Math.min(48, Math.floor(14000 / Math.max(1, count))));
      // The preview paints the finer particles at 82% of the outer dust size.
      const fineSize = () => (.16 + Math.pow(rand(), 4) * 1.05) * .82;
      for (let i = 0; i < count; i += 1) {
        const progress = progressOf(i, count), m = mem[Math.floor(progress * mem.length)];
        const p = count === mem.length ? m : {};
        if (p !== m) place(p, progress, fieldRand);
        const color = eventColors[m.type] || dustPalette[hash(m.id) % dustPalette.length];
        dust.push({ x: p.x, y: p.y, z: p.z, size: fineSize(), alpha: .2 + Math.pow(rand(), 1.25) * .48, color, decor: true, glint: rand() > .995 });
        for (let j = 0; j < per; j += 1) {
          const sp = .04 + Math.pow(rand(), 1.5) * .2;
          dust.push({ x: p.x + noise() * sp, y: p.y + noise() * sp * .78, z: p.z + noise() * sp, size: fineSize(), alpha: .18 + Math.pow(rand(), 1.25) * .48, color: chooseDustColor(), decor: true, sparkle: true, glint: rand() > .997 });
        }
      }
      const edges = [];
      for (const e of (Array.isArray(g.edges) ? g.edges : [])) {
        if (e && typeof e.from === 'string' && typeof e.to === 'string' && map.has(e.from) && map.has(e.to)) edges.push({ a: e.from, b: e.to, kind: String(e.kind) });
      }
      // Existing pointer hover draws only incident lines. Keep person links out of the evidence list.
      for (const link of (Array.isArray(g.personLinks) ? g.personLinks : [])) {
        if (edges.length >= 600) break;
        const a = link && map.get(link.from), b = link && map.get(link.to);
        if (a && a.kind === 'memory' && b && b.kind === 'person') edges.push({ a: a.id, b: b.id, kind: 'personLink' });
      }
      return { nodes, map, edges, dust };
    }
    function starDayNum(s) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
    }
    function starDayOf(s, tz) {
      if (typeof s !== 'string') return null;
      const v = s.trim(), plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      if (plain) {
        const d = new Date(Date.UTC(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3])));
        return d.getUTCFullYear() === Number(plain[1]) && d.getUTCMonth() === Number(plain[2]) - 1 && d.getUTCDate() === Number(plain[3]) ? v : null;
      }
      const t = Date.parse(v);
      if (!Number.isFinite(t)) return null;
      try {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t));
        const get = (k) => ((parts.find((p) => p.type === k) || {}).value || '');
        const y = get('year'), m = get('month'), d = get('day');
        return y && m && d ? y + '-' + m + '-' + d : null;
      } catch (err) { return ymd(new Date(t)); }
    }
    function starAt(s, tz) {
      if (typeof s !== 'string') return null;
      const v = s.trim(), day = starDayOf(v, tz);
      if (!day) return null;
      const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? day + 'T00:00:00Z' : v);
      return { day, t: Number.isFinite(t) ? t : 0 };
    }
    function starShort(s, tz) {
      const a = starAt(s, tz);
      if (!a) return '';
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.day);
      return m ? Number(m[2]) + '月' + Number(m[3]) + '日' : '';
    }
    function starReduced() {
      try { return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true; } catch (err) { return false; }
    }
    function StarKernel(props) {
      const cvRef = props.cvRef, view = { data: props.data }, setStarOk = props.setStarOk, openNode = props.onOpen, ctl = props.ctl;
      useEffect(() => {
        if (ctl) {
          ctl.stop = () => { spin = false; if (frame) { caf(frame); frame = 0; } };
          ctl.start = () => { spin = true; wake(); };
          ctl.spinning = () => spin;
          ctl.zoom = (step) => { scale = Math.max(.55, Math.min(2.5, scale * (step > 0 ? 1.08 : 1 / 1.08))); paint(); };
          ctl.reset = () => { rot = 0; pitch = .3; orbit = 0; scale = 1.16; rotV = 0; pitchV = 0; pendingRot = 0; pendingPitch = 0; paint(); wake(); };
          ctl.resize = () => resize();
          ctl.hoverNode = () => hot && !drag ? data.map.get(hot)?.node : null;
          if (props.hold === true) Promise.resolve().then(() => { try { ctl.stop(); } catch (err) { /* ignore */ } });
        }
        const cv = cvRef.current, g = view.data;
        if (!cv || typeof cv.getContext !== 'function') { setStarOk(false); return undefined; }
        if (!g) return undefined;
        const ctx = cv.getContext('2d');
        if (!ctx) { setStarOk(false); return undefined; }
        setStarOk(true);
        const data = starLayout(g), doc = typeof document !== 'undefined' ? document : undefined, win = typeof window !== 'undefined' ? window : undefined;
        const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null, caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : () => {};
        const mq = win && typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
        const nowFn = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
        let spin = !(mq && mq.matches);
        let rot=0,pitch=.3,orbit=0,scale=1.16,width=0,height=0,dpr=1,hot=null,drag=null,rotV=0,pitchV=0,pendingRot=0,pendingPitch=0,dragFrame=0,frame=0,last=0,alive=true;
        function project(p) {
          const ox = p.x * Math.cos(orbit) - p.y * Math.sin(orbit), oy = p.x * Math.sin(orbit) + p.y * Math.cos(orbit);
          const x = ox * Math.cos(rot) + p.z * Math.sin(rot), z = p.z * Math.cos(rot) - ox * Math.sin(rot), y = oy * Math.cos(pitch) - z * Math.sin(pitch), depth = z * Math.cos(pitch) + oy * Math.sin(pitch);
          const k = Math.min(.415 * width, .62 * height) * scale / (1 - depth * .19);
          return { ...p, sx: width * .545 + (x * .95 + y * .29) * k, sy: height * .52 + (y * .64 - x * .24) * k, depth };
        }
        function hit(x, y) { let best = null, dist = 20; for (const n of data.nodes) { const p = project(n), d = Math.hypot(p.sx - x, p.sy - y); if (d < dist) { dist = d; best = p; } } return best; }
        function paint() {
          if (!width || !height) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height); ctx.fillStyle = BG; ctx.fillRect(0, 0, width, height);
          const fov = Math.min(.44 * width, .66 * height) * scale;
          ctx.save(); ctx.globalCompositeOperation = 'screen';
          const c = project({ x: 0, y: 0, z: 0 }), core = Math.max(40, Math.min(100, fov * .22)), gr = ctx.createRadialGradient(c.sx, c.sy, 0, c.sx, c.sy, core);
          gr.addColorStop(0, '#f4e4c44a'); gr.addColorStop(.2, '#cddfd51d'); gr.addColorStop(.65, '#8ab0b70a'); gr.addColorStop(1, '#8ab0b700');
          ctx.fillStyle = gr; ctx.fillRect(c.sx - core, c.sy - core, core * 2, core * 2);
          const fastDraw = !!drag || Math.abs(rotV) + Math.abs(pitchV) > .035;
          for (const item of data.dust) {
            if (fastDraw && (item.background || item.sparkle)) continue;
            const p = project(item);
            if (p.sx < 0 || p.sx > width || p.sy < 0 || p.sy > height) continue;
            const k = item.decor ? 1 : .82, size = item.size * Math.max(.65, Math.min(1.5, fov / 360)) * k, depth = .72 + (p.depth + 1) * .14;
            ctx.globalAlpha = item.alpha * depth; ctx.fillStyle = item.color; ctx.beginPath(); ctx.arc(p.sx, p.sy, size, 0, Math.PI * 2); ctx.fill();
            if (item.glint && !fastDraw) { const halo = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, size * 4.4); halo.addColorStop(0, item.color + '82'); halo.addColorStop(.24, item.color + '32'); halo.addColorStop(1, item.color + '00'); ctx.fillStyle = halo; ctx.globalAlpha = .58 * depth; ctx.fillRect(p.sx - size * 4.4, p.sy - size * 4.4, size * 8.8, size * 8.8); }
          }
          let personRays = 0;
          if (hot !== null) for (const e of data.edges) {
            if (e.a !== hot && e.b !== hot) continue;
            if (e.kind === 'personLink' && e.b === hot && personRays++ >= 6) continue;
            const a = data.map.get(e.a), b = data.map.get(e.b); if (!a || !b) continue;
            const p = project(a), q = project(b);
            ctx.globalAlpha = .52; ctx.strokeStyle = edgeColors[e.kind] || '#dce5df'; ctx.lineWidth = .9;
            ctx.beginPath(); ctx.moveTo(p.sx, p.sy); ctx.lineTo(q.sx, q.sy); ctx.stroke();
          }
          for (const n of data.nodes) {
            const p = project(n), isMemory = n.kind === 'memory', milestone = n.kind === 'milestone', h = hash(n.id);
            const star = isMemory ? (eventColors[n.type] || starPalette[h % starPalette.length]) : (n.kind === 'person' ? '#bce6dd' : starPalette[h % starPalette.length]);
            const s = isMemory ? (milestone ? 2.35 : 1.55) : 2.3, glow = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, s * (isMemory ? 5.2 : 5.4));
            glow.addColorStop(0, isMemory ? (milestone ? '#fff0c8b8' : star + 'a0') : (n.kind === 'person' ? '#bce6ddae' : star + 'ae'));
            glow.addColorStop(.18, isMemory ? star + '42' : (n.kind === 'person' ? '#bce6dd46' : star + '46')); glow.addColorStop(1, '#fff0c800');
            ctx.fillStyle = glow; ctx.fillRect(p.sx - s * 5.6, p.sy - s * 5.6, s * 11.2, s * 11.2);
            ctx.fillStyle = isMemory ? (milestone ? '#fff3d7' : star) : (n.kind === 'person' ? '#c4ede1' : star);
            ctx.globalAlpha = milestone ? 1 : .95; ctx.beginPath(); ctx.arc(p.sx, p.sy, s, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
            if (milestone || n.node.ring === true) { ctx.strokeStyle = '#FFDA9E'; ctx.globalAlpha = .26; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(p.sx, p.sy, s + 5, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(p.sx, p.sy, s + 5, 0, Math.PI * 2); ctx.stroke(); }
          }
          ctx.restore(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        }
        function resize() {
          const r = typeof cv.getBoundingClientRect === 'function' ? cv.getBoundingClientRect() : null;
          width = Math.max(1, (r && r.width) || cv.clientWidth || 0); height = Math.max(1, (r && r.height) || cv.clientHeight || 0);
          const dpr0 = (typeof devicePixelRatio === 'number' ? devicePixelRatio : (win && win.devicePixelRatio)) || 1;
          dpr = Math.min(2, dpr0, Math.sqrt(6000000 / Math.max(1, width * height)));
          cv.width = Math.round(width * dpr); cv.height = Math.round(height * dpr);
          paint();
        }
        function tick(t) {
          frame = 0; if (!alive || (doc && doc.hidden)) return;
          const dt = last ? Math.min(100, t - last) : 0; last = t; let moving = false;
          if (spin && !drag) { orbit += dt * .000055; moving = true; }
          if (!drag && Math.abs(rotV) + Math.abs(pitchV) > .035) { rot += rotV * dt / 1000; pitch = Math.max(-1.1, Math.min(1.1, pitch + pitchV * dt / 1000)); const damp = Math.exp(-dt / 480); rotV *= damp; pitchV *= damp; moving = true; }
          if (moving) paint();
          if (raf && (spin || moving)) frame = raf(tick);
        }
        function wake() { if (alive && !frame && raf && !(doc && doc.hidden)) frame = raf(tick); }
        function flushDrag() { dragFrame = 0; if (!drag) return; if (pendingRot || pendingPitch) { rot += pendingRot; pitch = Math.max(-1.1, Math.min(1.1, pitch + pendingPitch)); pendingRot = pendingPitch = 0; paint(); } }
        function onDown(e) {
          if (e.button !== 0) return;
          const now = nowFn();
          drag = { x: e.clientX, y: e.clientY, appliedX: e.clientX, appliedY: e.clientY, lastX: e.clientX, lastY: e.clientY, lastT: now, sampleT: now, vx: 0, vy: 0, id: e.pointerId, moved: false };
          rotV = pitchV = 0; pendingRot = pendingPitch = 0; hot = null;
          if (typeof cv.setPointerCapture === 'function') { try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
          if (cv.style) cv.style.cursor = 'grabbing';
        }
        function onMove(e) {
          if (drag) {
            if (e.pointerId !== drag.id) return;
            const now = nowFn();
            if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
            drag.lastX = e.clientX; drag.lastY = e.clientY;
            if (drag.moved) {
              const dx = e.clientX - drag.appliedX, dy = e.clientY - drag.appliedY, dtt = Math.max(8, now - drag.sampleT), rx = dx * Math.PI / Math.max(1, width), ry = dy * (Math.PI * .72) / Math.max(1, height), vx = rx * 1000 / dtt, vy = ry * 1000 / dtt;
              pendingRot += rx; pendingPitch += ry; drag.vx = drag.vx * .62 + vx * .38; drag.vy = drag.vy * .62 + vy * .38;
              drag.appliedX = e.clientX; drag.appliedY = e.clientY; drag.sampleT = drag.lastT = now; spin = false; hot = null;
              if (!dragFrame && raf) dragFrame = raf(flushDrag);
              wake();
            }
            return;
          }
          const r = typeof cv.getBoundingClientRect === 'function' ? cv.getBoundingClientRect() : { left: 0, top: 0 };
          const p = hit(e.clientX - r.left, e.clientY - r.top), next = p ? p.id : null;
          if (next !== hot) { hot = next; if (cv.style) cv.style.cursor = hot ? 'pointer' : 'grab'; paint(); }
        }
        function onUp(e) {
          if (!drag || drag.id !== e.pointerId) return;
          if (dragFrame) caf(dragFrame);
          dragFrame = 0; flushDrag();
          const now = nowFn(), wasMoved = drag.moved, r = typeof cv.getBoundingClientRect === 'function' ? cv.getBoundingClientRect() : { left: 0, top: 0 }, p = !wasMoved ? hit(e.clientX - r.left, e.clientY - r.top) : null;
          rotV = wasMoved && now - drag.lastT < 100 ? Math.max(-1.5, Math.min(1.5, drag.vx)) : 0;
          pitchV = wasMoved && now - drag.lastT < 100 ? Math.max(-1.2, Math.min(1.2, drag.vy)) : 0;
          drag = null;
          if (p && p.node) { hot = p.id; openNode(p.node); }
          if (cv.style) cv.style.cursor = hot ? 'pointer' : 'grab';
          paint(); wake();
        }
        function onLeave() { if (!drag && hot !== null) { hot = null; if (cv.style) cv.style.cursor = 'grab'; paint(); } }
        function onCancel() { if (dragFrame) caf(dragFrame); dragFrame = 0; pendingRot = pendingPitch = 0; drag = null; hot = null; if (cv.style) cv.style.cursor = 'grab'; paint(); }
        function onWheel(e) { if (e.preventDefault) e.preventDefault(); scale = Math.max(.55, Math.min(2.5, scale * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); paint(); }
        const ons = [], add = (t, k, f, o) => { if (t && typeof t.addEventListener === 'function') { t.addEventListener(k, f, o); ons.push([t, k, f, o]); } };
        add(cv, 'pointerdown', onDown); add(cv, 'pointermove', onMove); add(cv, 'pointerup', onUp); add(cv, 'pointerleave', onLeave); add(cv, 'pointercancel', onCancel); add(cv, 'wheel', onWheel, { passive: false });
        const onVis = () => { if (!alive) return; if (doc && doc.hidden) { if (frame) caf(frame); frame = 0; last = 0; } else wake(); };
        add(doc, 'visibilitychange', onVis);
        let ro = null;
        if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => { if (alive) resize(); }); if (typeof ro.observe === 'function') ro.observe(cv.parentElement || cv); } else add(win, 'resize', resize);
        if (mq && typeof mq.addEventListener === 'function') add(mq, 'change', () => { spin = !(mq && mq.matches); if (spin) wake(); });
        resize(); if (spin) wake();
        return () => {
          alive = false; if (frame) caf(frame); if (dragFrame) caf(dragFrame);
          for (const [t, k, f, o] of ons) if (typeof t.removeEventListener === 'function') t.removeEventListener(k, f, o);
          if (ro && typeof ro.disconnect === 'function') ro.disconnect();
        };
      }, [view.data]);
      return null;
    }
    function StarPeek({ peek, links, api, deny, keep, leave, aliases, people }) {
      const n = peek.node, memory = n.kind === 'memory';
      const [read, setRead] = useState(null);
      useEffect(() => {
        if (!memory) return undefined;
        let live = true;
        (async () => {
          let result;
          try { result = await api.fetchBodies([n.id]); } catch { result = null; }
          if (!live) return;
          if (deniedOf(result)) { deny(); return; }
          const item = result?.ok && result.byId && Object.hasOwn(result.byId, n.id) ? result.byId[n.id] : null;
          setRead({ item });
        })();
        return () => { live = false; };
      }, [n]);
      const b = read?.item;
      const type = { utterance: '发言', heard: '听到的话', revise: '改口', reflect: '反思', meta: '记录', voice: '语音', narration: '叙述', openq: '待解问题', ask: '提问', answer: '回答' };
      const title = memory ? [GR_KIND.memory, Object.hasOwn(type, n.type) ? type[n.type] : '', EP[b?.epistemic]].filter(Boolean).join(' · ') : GR_KIND[n.kind];
      const stamp = rdWhen(n.ts || n.lastTs || n.at);
      let body = n.body || n.label;
      if (memory) body = !read ? '正在读…' : (typeof b?.body === 'string' ? b.body : '暂无可读原文');
      if (n.kind === 'person') {
        const count = Array.isArray(links) ? links.filter((l) => l && l.to === n.id).length : 0;
        body = [displayName(n.personId, aliases, people, n.name), count ? '图中关联 ' + count + ' 条记忆' : '图中暂无关联记忆'].filter(Boolean).join(' · ');
      }
      return h('aside', { className: 'star-peek', role: 'tooltip', style: peek.style, onPointerEnter: keep, onPointerLeave: leave },
        h('div', { className: 'star-peek-title' }, title),
        stamp ? h('time', null, stamp) : null,
        typeof body === 'string' && body ? h('p', null, body) : null,
        b?.truncated === true ? h('small', null, '仅显示部分原文') : null);
    }
    function GraphView(props) {
      const api = props.api || {};
      const tz = localTz();
      const [today] = useState(() => ymd(new Date()));
      const [date, setDate] = useState(today);
      const [tick, setTick] = useState(0);
      const [view, setView] = useState({ busy: true });
      const [detail, setDetail] = useState(null);
      const seq = useRef(0), dseq = useRef(0), cvRef = useRef(null), ctlRef = useRef({}), focusFrom = useRef(null), spinHold = useRef(false), xRef = useRef(null);
      const [starOk, setStarOk] = useState(true);
      const [spinning, setSpinning] = useState(!starReduced());
      const [help, setHelp] = useState(false);
      const [list, setList] = useState(false);
      const [playing, setPlaying] = useState(false);
      const [paused, setPaused] = useState(false);
      const [nav, setNav] = useState(false);
      const [peek, setPeek] = useState(null);
      // core-233（B8）：星图的人物显示名也要先看别名表（entity-alias-confirmed）与目录最近名字；只读目录，取不到不挡星图。
      const [personDir, setPersonDir] = useState({ aliases: {}, people: [] });
      useEffect(() => {
        let alive = true;
        (async () => {
          let r; try { r = await api.fetchCatalog(); } catch { r = null; }
          if (!alive || !r || r.ok !== true) return;
          setPersonDir({ aliases: r.aliases && typeof r.aliases === 'object' ? r.aliases : {}, people: Array.isArray(r.people) ? r.people : [] });
        })();
        return () => { alive = false; };
      }, []);
      const hover = useRef({}), mouse = useRef(false);
      function clearPeekTimers() {
        const t = hover.current;
        if (t.show != null) clearTimeout(t.show);
        if (t.hide != null) clearTimeout(t.hide);
        t.show = t.hide = null;
      }
      function dismissPeek() {
        clearPeekTimers();
        hover.current = {};
        setPeek(null);
      }
      function leavePeek() {
        const t = hover.current;
        if (!t.node || t.hide != null) return;
        if (t.show != null) {
          clearPeekTimers();
          if (!peek) { dismissPeek(); return; }
          t.node = peek.node;
        }
        t.hide = setTimeout(dismissPeek, 160);
      }
      function hoverStar(e) {
        if (!e || e.pointerType !== 'mouse' || e.buttons || detail || help || list || !starOk) return;
        const n = ctlRef.current.hoverNode?.();
        if (!n) { leavePeek(); return; }
        const t = hover.current;
        if (t.node === n) {
          if (t.hide != null) clearPeekTimers();
          return;
        }
        clearPeekTimers();
        const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        const space = Math.min(320, r.width / 2);
        const rightward = x < space || (x > r.width / 2 && r.width - x >= space);
        const style = { [rightward ? 'left' : 'right']: (rightward ? x : r.width - x) + 14,
          [y < r.height / 2 ? 'top' : 'bottom']: Math.min(y, r.height - y) + 10 };
        t.node = n;
        t.show = setTimeout(() => { t.show = null; setPeek({ node: n, style }); }, 135);
      }
      useEffect(() => {
        dismissPeek();
        return clearPeekTimers;
      }, [date, tick, list, help, view.data]);
      useEffect(() => {
        if (!peek || typeof document === 'undefined' || !document.addEventListener) return undefined;
        const esc = (e) => { if (e.key === 'Escape') dismissPeek(); };
        document.addEventListener('keydown', esc);
        return () => document.removeEventListener('keydown', esc);
      }, [!!peek]);
      const start = moveDay(today, -43);
      const off = (d) => { const a = starDayNum(start), b = starDayNum(d); return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.min(43, Math.round((b - a) / 86400000))) : 43; };
      useEffect(() => {
        let alive = true;
        const mine = seq.current + 1;
        seq.current = mine; dseq.current += 1; ctlRef.current = {}; setDetail(null); setView({ busy: true });
        (async () => {
          let r;
          try { r = await api.fetchGraph(date, tz); } catch { r = null; }
          if (!alive || seq.current !== mine) return;
          if (deniedOf(r)) { setDetail(null); setView({ busy: false, denied: true }); return; }
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          if (!spinHold.current) setSpinning(!starReduced());
          setView({ busy: false, data: r });
        })();
        return () => { alive = false; dseq.current += 1; };
      }, [date, tick]);
      useEffect(() => {
        if (!playing) return undefined;
        const id = setInterval(() => setDate((d) => moveDay(start, Math.min(43, off(d) + 1))), 900);
        return () => clearInterval(id);
      }, [playing]);
      useEffect(() => { if (playing && date >= today) { setPlaying(false); setPaused(false); } }, [date, playing]);
      useEffect(() => {
        const el = cvRef.current && cvRef.current.parentElement; if (!el || typeof ResizeObserver !== 'function') return undefined;
        const ro = new ResizeObserver(() => { try { if (ctlRef.current && typeof ctlRef.current.resize === 'function') ctlRef.current.resize(); } catch (err) { /* ignore */ } });
        ro.observe(el); return () => ro.disconnect();
      }, [view.data]);
      useEffect(() => {
        try {
          if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
          const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
          if (typeof mq.addEventListener !== 'function') return undefined;
          const onMq = () => setSpinning(!mq.matches);
          mq.addEventListener('change', onMq);
          return () => { if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', onMq); };
        } catch (err) { return undefined; }
      }, []);
      useEffect(() => {
        if (!detail) return undefined;
        const el = xRef.current;
        if (el && typeof el.focus === 'function') { try { el.focus(); } catch (err) { /* ignore */ } }
        return undefined;
      }, [!!detail]);
      useEffect(() => {
        if (detail) return undefined;
        const f = focusFrom.current; focusFrom.current = null;
        if (f && typeof f.focus === 'function') { try { f.focus(); } catch (err) { /* ignore */ } }
        return undefined;
      }, [detail]);
      useEffect(() => {
        if (!detail) return undefined;
        const onKey = (e) => { if (e && e.key === 'Escape') closeDetail(); };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') { document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }
        return undefined;
      }, [!!detail]);
      function openNode(n, from) {
        dismissPeek();
        focusFrom.current = from || cvRef.current || null;
        const mine = dseq.current + 1; dseq.current = mine;
        if (n.kind !== 'memory') { setDetail({ node: n }); return; }
        setDetail({ node: n, busy: true });
        (async () => {
          let r;
          try { r = await api.fetchBodies([n.id]); } catch { r = null; }
          if (dseq.current !== mine) return;
          if (deniedOf(r)) { seq.current += 1; setDetail(null); setView({ busy: false, denied: true }); return; }
          const item = r && r.ok === true && r.byId && typeof r.byId === 'object' ? r.byId[n.id] : null;
          setDetail({ node: n, body: item, fail: !item });
        })();
      }
      function closeDetail() { dseq.current += 1; setDetail(null); }
      const toggleSpin = () => { const c = ctlRef.current; if (spinning) { if (c.stop) c.stop(); spinHold.current = true; setSpinning(false); } else { if (c.start) c.start(); spinHold.current = false; setSpinning(true); } };
      const resetView = () => { const c = ctlRef.current; if (c.reset) c.reset(); };
      const zoomView = (step) => { const c = ctlRef.current; if (c.zoom) c.zoom(step); };
      const syncSpin = () => { const c = ctlRef.current; if (c.spinning) { const s = !!c.spinning(); if (!s && spinning) spinHold.current = true; setSpinning(s); } };
      const pickDay = (v) => { setPlaying(false); setPaused(false); setDate(moveDay(start, Math.max(0, Math.min(43, Number(v) || 0)))); };
      const togglePlay = () => { if (playing) { setPlaying(false); setPaused(true); return; } if (paused) { setPaused(false); setPlaying(true); return; } setDate(start); setPlaying(true); };
      const g = view.data;
      const ready = !view.busy && !view.denied && !view.fail && !!g && Array.isArray(g.nodes) && g.nodes.length > 0;
      const nodes = ready ? g.nodes : [];
      const st = g && g.stats && typeof g.stats === 'object' ? g.stats : {};
      const bk = st.byKind && typeof st.byKind === 'object' ? st.byKind : {};
      const be = st.byEdgeKind && typeof st.byEdgeKind === 'object' ? st.byEdgeKind : {};
      const shownDate = (g && g.range && g.range.date) || date;
      const fmtN = (v) => num(v).toLocaleString('zh-CN');
      let milestone = null;
      if (ready) {
        const shownDay = starDayOf(String(shownDate), tz) || String(shownDate).slice(0, 10);
        let best = null;
        for (const n of nodes) {
          if (!n || n.kind !== 'milestone') continue;
          const a = starAt(n.at, tz);
          if (!a || a.day > shownDay) continue;
          if (!best || a.day > best.day || (a.day === best.day && a.t > best.t)) best = { n, day: a.day, t: a.t };
        }
        if (best) milestone = best.n;
      }
      let stageNote = null;
      if (view.busy) stageNote = h('p', { className: 'perch-note star-wait' }, '正在读…');
      else if (view.denied) stageNote = h('p', { className: 'perch-note perch-error star-wait', role: 'alert' }, DENY_TEXT);
      else if (view.fail || !g) stageNote = h('p', { className: 'perch-note perch-error star-wait', role: 'alert' }, GR_FAIL);
      else if (nodes.length === 0) stageNote = h('p', { className: 'perch-note perch-graph-empty star-wait' }, GR_EMPTY);
      let listMount = null;
      if (ready) {
        const stat = (key, label, v) => h('li', { key, className: 'perch-stat perch-graph-stat-' + key }, label, h('b', null, String(num(v))));
        const stats = [
          stat('nodes', '总节点', st.totalNodes), stat('edges', '总边', st.totalEdges),
          stat('memory', '记忆', bk.memory), stat('person', '人物', bk.person), stat('entity', '实体', bk.entity),
          stat('revision', '改口', be.revision), stat('contradiction', '矛盾', be.contradiction), stat('source', '出处', be.source),
        ];
        const group = (kind) => {
          const rows = [];
          for (const n of nodes) if (n && n.kind === kind && typeof n.id === 'string' && n.id !== '') {
            rows.push(h('li', { key: kind + '-' + n.id, className: 'perch-graph-row' },
              h('button', { type: 'button', className: 'perch-graph-item perch-graph-' + kind, onClick: (e) => openNode(n, e && e.currentTarget) }, graphFields(n, graphNodeKeys(n), personDir.aliases, personDir.people))));
          }
          return rows.length === 0 ? null : h('section', { key: kind, className: 'perch-graph-sec perch-graph-sec-' + kind },
            h('h2', { className: 'perch-graph-h' }, GR_KIND[kind]), h('ul', { className: 'perch-graph-list' }, rows));
        };
        const edgeRows = [];
        const edges = Array.isArray(g.edges) ? g.edges : [];
        for (let i = 0; i < edges.length; i += 1) {
          const e = edges[i];
          if (!e || typeof e.from !== 'string' || typeof e.to !== 'string') continue;
          const kind = String(e.kind);
          edgeRows.push(h('li', { key: 'e-' + i, className: 'perch-graph-edge' },
            h('span', { className: 'perch-graph-edge-ends' }, e.from + ' → ' + e.to),
            h('span', { className: 'perch-graph-edge-kind' }, (GR_EDGE[kind] || kind) + '（' + kind + '）')));
        }
        listMount = h('div', null,
          g.truncated === true ? h('p', { className: 'perch-note perch-graph-more' }, GR_MORE) : null,
          h('ul', { className: 'perch-stats perch-graph-stats' }, stats),
          group('memory'), group('person'), group('entity'), group('milestone'),
          h('section', { className: 'perch-graph-sec perch-graph-sec-edges' },
            h('h2', { className: 'perch-graph-h' }, '连线'),
            edgeRows.length > 0 ? h('ul', { className: 'perch-graph-list perch-graph-edges' }, edgeRows) : h('p', { className: 'perch-note' }, '这一天没有连线')));
      }
      const key = (cls, label) => h('span', { key: label }, h('i', { className: 'star-dot' + cls }), label);
      const stage = h('section', { className: 'star-stage' + (ready && !starOk ? ' perch-star-off' : '') },
        h('div', { className: 'star-head' }, h('h1', null, '星图'), ready ? h('div', { className: 'star-stats' },
          h('span', null, '事件 ' + fmtN(bk.memory)), h('span', null, '人物 ' + fmtN(bk.person)), h('span', null, '实体 ' + fmtN(bk.entity))) : null),
        ready ? h(React.Fragment, null,
          h('canvas', { className: 'perch-star-canvas' + (starOk ? '' : ' perch-star-canvas-off'), ref: cvRef, tabIndex: 0, 'aria-label': '星图：悬停查看详情和连线，触屏轻点查看，拖动旋转，滚轮缩放',
            onPointerMove: hoverStar, onPointerLeave: leavePeek, onPointerCancel: dismissPeek, onWheel: dismissPeek,
            onPointerDown: (e) => { mouse.current = e.pointerType === 'mouse'; dismissPeek(); },
            onPointerUp: (e) => { syncSpin(); hoverStar(e); } }),
          starOk ? null : h('p', { className: 'perch-note star-note' }, '这个环境画不了星图，下面是列表'),
          h(StarKernel, { cvRef, data: g, setStarOk, ctl: ctlRef.current, onOpen: (node) => { if (!mouse.current) openNode(node); }, hold: spinHold.current }),
          peek && !detail && !list && !help && starOk ? h(StarPeek, { key: peek.node.id, peek, links: g.personLinks, api, aliases: personDir.aliases, people: personDir.people, keep: () => { clearPeekTimers(); hover.current.node = peek.node; }, leave: dismissPeek,
            deny: () => { dismissPeek(); seq.current += 1; dseq.current += 1; setDetail(null); setView({ busy: false, denied: true }); } }) : null,
          h('div', { className: 'star-hint' }, '悬停看详情和连线，触屏轻点查看'),
          starOk ? h('div', { className: 'star-actions' },
            h('button', { type: 'button', className: 'star-btn star-help-btn', 'aria-expanded': help ? 'true' : 'false', 'aria-controls': 'star-help', onClick: () => setHelp((v) => !v) }, '读图说明'),
            h('button', { type: 'button', className: 'star-btn star-spin-btn', 'aria-pressed': spinning ? 'false' : 'true', onClick: toggleSpin }, spinning ? '停止旋转' : '继续旋转'),
            h('button', { type: 'button', className: 'star-btn star-reset-btn', onClick: resetView }, '复位')) : null,
          h('aside', { id: 'star-help', className: 'star-help', hidden: !help }, GR_HELP),
          h('div', { className: 'star-key', 'aria-label': '图例' }, key('', '记忆'), key(' person', '人物'), key(' entity', '实体')),
          starOk ? h('div', { className: 'star-zoom' },
            h('button', { type: 'button', className: 'star-btn star-spin-icon', 'aria-label': spinning ? '停止旋转' : '继续旋转', 'aria-pressed': spinning ? 'false' : 'true', onClick: toggleSpin },
              h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true }, spinning ? h('path', { d: 'M7 5h3v14H7zM14 5h3v14h-3z' }) : h('path', { d: 'M8 5v14l11-7z' }))),
            h('button', { type: 'button', className: 'star-btn star-zoom-btn', 'aria-label': '放大', onClick: () => zoomView(1) }, '＋'),
            h('button', { type: 'button', className: 'star-btn star-zoom-btn', 'aria-label': '缩小', onClick: () => zoomView(-1) }, '−')) : null,
          detail ? h('aside', { className: 'star-detail', role: 'dialog', 'aria-label': '节点详情', onKeyDown: (e) => { if (e && e.key === 'Escape') closeDetail(); } },
            h('div', { className: 'star-detail-head' },
              h('h2', { className: 'star-detail-title' }, '详情'),
              h('button', { type: 'button', className: 'star-detail-x', 'aria-label': '关闭详情', ref: xRef, onClick: closeDetail }, '×')),
            h('div', { className: 'star-detail-scroll' }, graphDetail(detail, closeDetail, personDir.aliases, personDir.people))) : null)
        : h('div', { className: 'star-waitbox' }, stageNote, view.fail && !view.busy ? h('button', { type: 'button', className: 'star-btn star-retry', onClick: () => setTick((x) => x + 1) }, '再试一次') : null));
      const timeline = h('section', { className: 'star-time', 'aria-label': '成长时间轴' },
        h('div', { className: 'star-when' },
          h('span', { className: 'star-when-date' }, rdCalDate(shownDate)),
          h('span', { className: 'star-when-count' }, ready ? fmtN(bk.memory) + ' 条事件 · ' + fmtN(bk.person) + ' 个人物' : ''),
          milestone ? h('span', { className: 'star-milestone' }, '✧ ' + (milestone.label || GR_KIND.milestone) + ' · ' + starShort(milestone.at, tz)) : null),
        h('div', { className: 'star-scrub' },
          h('button', { type: 'button', className: 'star-play', onClick: togglePlay }, playing ? '暂停回放' : paused ? '继续回放' : '回放成长'),
          h('div', { className: 'star-rangebox' },
            h('input', { type: 'range', min: 0, max: 43, step: 1, value: off(date), 'aria-label': '查看日期', 'aria-valuetext': rdCalDate(shownDate), onChange: (e) => pickDay(e && e.target ? e.target.value : 0) }),
            h('div', { className: 'star-ends' }, h('span', null, starShort(start)), h('span', null, '今天 ' + starShort(today))))));
      const listShown = list || !starOk;
      const foot = h('div', { className: 'star-foot' },
        h('span', { className: 'star-foot-note' }, '星图最多展示 300 个可读节点。上方统计涵盖截至所选日期的全部可见记录。'),
        ready && starOk ? h('button', { type: 'button', className: 'star-list-btn', 'aria-expanded': listShown ? 'true' : 'false', 'aria-controls': 'star-list', onClick: () => setList((v) => !v) }, listShown ? '收起列表' : '结构化列表') : null);
      const listPanel = ready ? h('section', { id: 'star-list', className: 'star-list' + (starOk ? '' : ' star-list-degrade'), 'aria-label': '结构化列表', hidden: !listShown }, listMount) : null;
      const onHome = () => { setNav(false); if (typeof props.onHome === 'function') props.onHome(); };
      const navItems = [['home', '首页', onHome], ['today', '今天', () => { if (typeof props.setPage === 'function') props.setPage('today'); }], ['map', '记忆图谱', props.onBack], ['graph', '星图', () => { if (typeof props.setPage === 'function') props.setPage('graph'); }]];
      return h('div', { className: 'perch-app star-page' },
        h('div', { className: 'star-shell' },
          h('header', { className: 'star-top' },
            h('button', { type: 'button', 'aria-label': '返回首页', className: 'star-brand', onClick: onHome },
              h('img', { className: 'star-logo', src: '/perch/assets?name=' + encodeURIComponent('wordmark.svg'), alt: 'perch' })),
            h('nav', { className: 'star-nav' + (nav ? ' star-nav-open' : ''), 'aria-label': '页面' },
              navItems.map(([key, label, cb]) => h('button', { key, type: 'button', 'aria-current': key === 'graph' ? 'page' : undefined, onClick: () => { setNav(false); if (typeof cb === 'function') cb(); } }, label))),
            h('button', { type: 'button', className: 'star-menu', 'aria-label': '打开导航', 'aria-expanded': nav ? 'true' : 'false', onClick: () => setNav((v) => !v) },
              h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true }, h('path', { d: 'M4 7h16M4 12h16M4 17h16' })))),
          h('main', { className: 'star-main' }, stage, timeline, foot, listPanel)));
    }


    const SET_FAIL = '没读出来，稍后再试', SET_HL = { ok: '正常', warn: '注意', fail: '异常', unknown: '未知' }, SET_RCH = ['qq', 'bilibili', 'douyin'];
    const SET_WHY = { 'fixed-field': '固定项不能改', 'read-only': '只读项不能改', invalid: '格式或范围不对', 'unknown-field': '不认识的设置项' };
    const SET_QQ = [['connected', '已连接'], ['bridge', '桥'], ['accountOnline', '账号在线'], ['identityMatch', '身份匹配'], ['canSend', '可发送']];
    const STK_PAGE = 8, TOOL_PAGE = 8;
    function setText(v) {
      if (v === true) return '开'; if (v === false) return '关'; if (Array.isArray(v)) return v.join('，') || '—';
      if (v && typeof v === 'object') { const ks = Object.keys(v); return ks.length ? ks.map((k) => k + ':' + v[k]).join('，') : '—'; }
      return v === null || v === undefined || v === '' ? '—' : String(v);
    }
    function setInit(v, type) { if (type === 'stringList' || type === 'toolList') return (Array.isArray(v) ? v : []).join('\n'); if (type === 'map') return v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).map((k) => k + ':' + v[k]).join('\n') : ''; return v === null || v === undefined ? '' : String(v); }
    function setFormOf(schema, settings, only) {
      const out = {};
      for (const g of (schema && Array.isArray(schema.groups) ? schema.groups : [])) for (const f of (g && !(only && g.id !== only) && Array.isArray(g.fields) ? g.fields : [])) {
        if (!f || typeof f.key !== 'string' || f.fixed === true || f.readOnly === true) continue;
        const k = g.id + '.' + f.key, gs = settings && settings[g.id] && typeof settings[g.id] === 'object' ? settings[g.id] : {};
        if (f.secret === true) { out[k] = ''; continue; }
        const v = Object.prototype.hasOwnProperty.call(gs, f.key) ? gs[f.key] : f.default;
        out[k] = f.type === 'bool' ? v === true : setInit(v, f.type);
      }
      return out;
    }
    function setRead(f, v) {
      if (f.type === 'bool') return v === true;
      const s = v === null || v === undefined ? '' : String(v);
      if (f.type === 'int') { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) ? n : s; }
      if (f.type === 'stringList' || f.type === 'toolList') return s.split(/[\n,，]/).map((x) => x.trim()).filter((x) => x !== '');
      if (f.type === 'map') { const o = {}; for (const line of s.split('\n')) { const t = line.trim(); if (!t) continue; const i = t.indexOf(':'); const k = (i < 0 ? t : t.slice(0, i)).trim(); if (k !== '') o[k] = (i < 0 ? '' : t.slice(i + 1)).trim(); } return o; }
      return s;
    }
    function setLabelOf(schema, full) { for (const g of (schema && Array.isArray(schema.groups) ? schema.groups : [])) for (const f of (g && Array.isArray(g.fields) ? g.fields : [])) if (g.id + '.' + f.key === full) return typeof f.label === 'string' ? f.label : ''; return ''; }
    function biliTextOf(b) { if (b && b.loggedIn === true) return '已登录'; const s = b && b.state; return s === 'pending' || s === 'scanned' ? '扫码中' : s === 'expired' ? '已过期' : s === 'failed' ? '失败' : '未登录'; }
    const SET_META = { day: ['01 / DAY', '调度时间与频率'], speech: ['02 / TALK', '联系范围与节奏'], world: ['03 / WORLD', 'B 站 · 抖音 · 上网时段与筛选'], qq: ['04 / QQ', '桥接配置与连接状态'], stickers: ['05 / STICKERS', '内容按实际登记显示，不在页面另算淘汰规则'], data: ['06 / DATA', '哪些能看、哪些仍待单独确认'], assets: ['07 / RUNTIME', '可选依赖的安装状态'], other: ['08 / OTHER', '版本、反馈与月活统计'] };
    const SET_MINUTE_LABELS = { '两次最少间隔': true, '主人活动窗': true };
    function setUnitOf(f) { const label = f && typeof f.label === 'string' ? f.label.trim() : ''; return Object.prototype.hasOwnProperty.call(SET_MINUTE_LABELS, label) ? '分钟' : ''; }
    const SET_LEVEL_TEXT = { quiet: '安静（只接 @）', balanced: '平衡（随机接话）', lively: '活跃（更常接话）' };
    function setGroupLevelsNode(g, f, form, change) {
      const k = g.id + '.' + f.key, wkey = g.id + '.groupWhitelist';
      const label = typeof f.label === 'string' && f.label !== '' ? f.label : String(f.key);
      const parseList = (s) => (typeof s === 'string' ? s : '').split(/[\n,，]/).map((x) => x.trim()).filter((x) => x !== '');
      const cur = {};
      for (const line of (typeof form[k] === 'string' ? form[k] : '').split('\n')) {
        const t = line.trim(); if (!t) continue;
        const i = t.indexOf(':'); const id = (i < 0 ? t : t.slice(0, i)).trim();
        if (id !== '') cur[id] = (i < 0 ? '' : t.slice(i + 1)).trim();
      }
      const ids = [];
      for (const id of [...parseList(form[wkey]), ...Object.keys(cur)]) if (ids.indexOf(id) < 0) ids.push(id);
      const enums = Array.isArray(f.enum) ? f.enum : [];
      const head = h('div', { className: 'lt-row perch-set-field', key: k + '.head' },
        h('span', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, label, h('span', { className: 'lt-perm perm edit' }, '可改')),
          h('span', { className: 'lt-hint' }, ids.length === 0 ? '先在上面的群白名单里填群号，这里会按群出现下拉选择。' : '按群下拉选择；只有在上面“群里随机搭话”打开时才生效。')));
      if (ids.length === 0) return h('div', { className: 'perch-set-grouplevels', key: k }, head);
      const setOne = (gid, val) => { const next = Object.assign({}, cur); next[gid] = val; change(k, Object.keys(next).map((id) => id + ':' + next[id]).join('\n')); };
      const rows = ids.map((gid) => {
        const raw = Object.prototype.hasOwnProperty.call(cur, gid) ? cur[gid] : 'balanced';
        const val = enums.indexOf(raw) >= 0 ? raw : (enums.indexOf('balanced') >= 0 ? 'balanced' : enums[0]);
        return h('label', { className: 'lt-row perch-set-field', key: k + '.' + gid },
          h('span', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, '群 ' + gid)),
          h('span', { className: 'lt-control' }, h('select', { name: k + '.' + gid, className: 'lt-in lt-select lt-any perch-set-in', value: val, 'aria-label': label + '：群 ' + gid, onChange: (e) => setOne(gid, e && e.target ? e.target.value : val) },
            enums.map((x) => h('option', { key: String(x), value: String(x) }, SET_LEVEL_TEXT[x] || String(x))))));
      });
      return h('div', { className: 'perch-set-grouplevels', key: k }, head, ...rows);
    }
    function setFieldNode(g, f, form, change, cur, hasToken) {
      const k = g.id + '.' + f.key, label = typeof f.label === 'string' && f.label !== '' ? f.label : String(f.key);
      const perm = f.fixed === true ? ['固定', 'fixed'] : f.readOnly === true ? ['只读', 'read'] : ['可改', 'edit'];
      const badge = h('span', { key: 'perm', className: 'lt-perm perm ' + perm[1] }, perm[0]), help = typeof f.help === 'string' && f.help !== '' ? h('span', { className: 'lt-hint' }, f.help) : null;
      const unit = setUnitOf(f), unitNode = unit ? h('span', { className: 'lt-unit perch-set-unit' }, unit) : null;
      if (f.fixed === true || f.readOnly === true) return h('div', { className: 'lt-row perch-set-ro', key: k },
        h('div', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, label, badge), help), h('div', { className: 'lt-control' }, h('span', { className: 'lt-ro-val' }, setText(cur[f.key])), unitNode));
      if (f.type === 'map' && g.id === 'speech' && f.key === 'groupLevels') return setGroupLevelsNode(g, f, form, change);
      const v = form[k], sv = v === undefined || v === null ? '' : String(v), on = (e) => change(k, e && e.target ? e.target.value : '');
      let input;
      if (f.type === 'bool') { const checked = v === true; input = h('button', { type: 'button', role: 'switch', name: k, className: 'lt-switch perch-set-in', 'aria-checked': checked ? 'true' : 'false', 'aria-label': label, onClick: () => change(k, !checked) }); }
      else if (f.secret === true) input = h('input', { type: 'password', name: k, className: 'lt-in perch-set-in', value: sv, placeholder: hasToken ? '已配置' : '未配置', autoComplete: 'off', onChange: on });
      else if (f.type === 'int') input = h('input', { type: 'number', name: k, className: 'lt-in lt-num perch-set-in', min: f.min, max: f.max, value: sv, onChange: on });
      else if (f.type === 'stringList' || f.type === 'map') input = h('textarea', { name: k, className: 'lt-area lt-any perch-set-in', rows: 2, value: sv, placeholder: f.type === 'map' ? '每行一条：gid:quiet' : '逗号或换行分隔', onChange: on });
      else if (Array.isArray(f.enum)) input = h('select', { name: k, className: 'lt-in lt-select lt-any perch-set-in', value: sv, onChange: on }, f.enum.map((x) => h('option', { key: String(x), value: String(x) }, String(x))));
      else input = h('input', { type: 'text', name: k, className: 'lt-in perch-set-in' + (f.type === 'hhmm' ? ' lt-time' : f.key === 'bridgeUrl' ? ' lt-wide' : ''), value: sv, placeholder: f.type === 'hhmm' ? 'HH:MM' : f.key === 'bridgeUrl' ? 'wss://…' : '', onChange: on });
      return h('label', { className: 'lt-row perch-set-field', key: k },
        h('span', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, label, badge), help), h('span', { className: 'lt-control' }, input, unitNode));
    }
    function setPairNode(g, f, nf, form, change, base) {
      const field = (ff) => { const k = g.id + '.' + ff.key, v = form[k], sv = v === undefined || v === null ? '' : String(v); return h('input', { type: 'text', name: k, className: 'lt-in lt-time perch-set-in', value: sv, placeholder: 'HH:MM', 'aria-label': typeof ff.label === 'string' && ff.label !== '' ? ff.label : ff.key, onChange: (e) => change(k, e && e.target ? e.target.value : '') }); };
      return h('div', { className: 'lt-row lt-pair', key: g.id + '.' + f.key },
        h('div', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, base, h('span', { className: 'lt-perm perm edit' }, '可改'))),
        h('div', { className: 'lt-control' }, field(f), h('span', { className: 'lt-unit' }, '至'), field(nf)));
    }
    function SettingsView(props) {
      const alive = useRef(true), seq = useRef(0), assetTimer = useRef(null), assetPolls = useRef(0), lcTimer = useRef(null), lcPolls = useRef(0), reviewTimer = useRef(null), reviewPolls = useRef(0), loginTimer = useRef(null), loginPolls = useRef(0);
      const [st, setSt] = useState({ busy: true }), [form, setForm] = useState({}), [sec, setSec] = useState({}), [imp, setImp] = useState({ scope: 'owner' }), [saving, setSaving] = useState('');
      const [stkQ, setStkQ] = useState(''), [stkPage, setStkPage] = useState(0), [toolQ, setToolQ] = useState(''), [toolPage, setToolPage] = useState(0), [toolInput, setToolInput] = useState(''), [toolMsg, setToolMsg] = useState('');
      const put = (k, v) => setSec((s) => Object.assign({}, s, { [k]: v }));
      const patch = (k, p) => setSec((s) => Object.assign({}, s, { [k]: Object.assign({}, s[k] && typeof s[k] === 'object' ? s[k] : {}, p) }));
      const note = (t) => h('p', { className: 'perch-note' }, t), fail = () => h('p', { className: 'perch-note perch-error', role: 'alert' }, SET_FAIL);
      function denySt() { seq.current += 1; setSt({ busy: false, denied: true }); setForm({}); setSec({}); setImp({ scope: 'owner' }); setSaving(''); }
      const ld = (p, k, pick) => { const mine = seq.current; getJson(p).then((d) => { if (!alive.current || seq.current !== mine) return; if (deniedOf(d)) { denySt(); return; } put(k, d && d.ok === true ? pick(d) : { fail: true }); }); };
      const impMsg = (m) => setImp((s) => Object.assign({}, s, { msg: m }));
      const change = (k, v) => setForm((f) => Object.assign({}, f, { [k]: v }));
      function loginClearTimer() { if (loginTimer.current !== null) { clearTimeout(loginTimer.current); loginTimer.current = null; } }
      function loadLogin() {
        const mine = seq.current;
        getJson('/perch/api/login/status').then((d) => {
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(d)) { denySt(); return; }
          if (!d || d.ok !== true) { put('login', { fail: true }); return; }
          const b = d.bilibili && typeof d.bilibili === 'object' ? d.bilibili : {}, y = d.douyin && typeof d.douyin === 'object' ? d.douyin : {};
          setSec((s) => { const o = s.login && typeof s.login === 'object' ? s.login : {}; const loggedB = b.loggedIn === true; return Object.assign({}, s, { login: { fail: false, bili: { state: typeof b.state === 'string' ? b.state : 'idle', loggedIn: loggedB }, douyin: { loggedIn: y.loggedIn === true }, url: loggedB ? '' : (typeof o.url === 'string' ? o.url : ''), key: loggedB ? '' : (typeof o.key === 'string' ? o.key : ''), svg: loggedB ? '' : (typeof o.svg === 'string' ? o.svg : ''), msg: typeof o.msg === 'string' ? o.msg : '' } }); });
        });
      }
      function pollLogin() {
        if (!alive.current || loginPolls.current >= 90) return;
        loginPolls.current += 1;
        const mine = seq.current;
        getJson('/perch/api/login/status').then((d) => {
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(d)) { denySt(); return; }
          if (!d || d.ok !== true) return;
          const b = d.bilibili && typeof d.bilibili === 'object' ? d.bilibili : {}, y = d.douyin && typeof d.douyin === 'object' ? d.douyin : {};
          const loggedB = b.loggedIn === true;
          setSec((s) => { const o = s.login && typeof s.login === 'object' ? s.login : {}; return Object.assign({}, s, { login: { fail: false, bili: { state: typeof b.state === 'string' ? b.state : 'idle', loggedIn: loggedB }, douyin: { loggedIn: y.loggedIn === true }, url: loggedB ? '' : (typeof o.url === 'string' ? o.url : ''), key: loggedB ? '' : (typeof o.key === 'string' ? o.key : ''), svg: loggedB ? '' : (typeof o.svg === 'string' ? o.svg : ''), msg: loggedB ? '' : (typeof o.msg === 'string' ? o.msg : '') } }); });
          if (!loggedB && alive.current) { loginTimer.current = setTimeout(() => { loginTimer.current = null; pollLogin(); }, 2000); }
        });
      }
      function loadStickers() { ld('/perch/api/stickers', 'stickers', (d) => Array.isArray(d.items) ? { items: d.items, rules: d.rules && typeof d.rules === 'object' ? d.rules : {} } : { fail: true }); }
      function speechAssetAction(action) {
        const current = sec.assets && Array.isArray(sec.assets.items) ? sec.assets.items : [];
        const asr = current.find((it) => it && it.key === 'asr');
        if (!asr || asr.busy === true) return;
        patch('assets', { actionBusy: action, actionMessage: '' });
        postJson('/perch/api/assets-status', { key: 'asr', action }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (!r || r.ok !== true) {
            patch('assets', { actionBusy: '', actionMessage: action === 'cancel' ? '没取消成，稍后再试' : '没开始准备，稍后再试' });
            return;
          }
          const message = action === 'cancel' ? '已取消准备' : r.state === 'ready' ? 'ASR 已可用' : '已开始准备 ASR';
          patch('assets', { actionBusy: '', actionMessage: message });
          ld('/perch/api/assets-status', 'assets', (d) => Array.isArray(d.items) ? { items: d.items } : { fail: true });
          if (action === 'prepare' && r.state !== 'ready') { assetPolls.current = 0; pollAssets(); }
        });
      }
      function backupNow() {
        if (sec.data && sec.data.busy === true) return;
        patch('data', { busy: true, msg: '' });
        postJson('/perch/api/lifecycle', { action: 'backup' }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true) patch('data', { busy: false, msg: '已备份（保留最近 ' + (Number(r.kept) || 1) + ' 份）' });
          else patch('data', { busy: false, msg: '没备份成，稍后再试' });
        });
      }
      function rotateNow() {
        if (sec.rotate && sec.rotate.busy === true) return;
        patch('rotate', { busy: true, msg: '' });
        postJson('/perch/api/rotate', {}).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true && r.rotated === true) patch('rotate', { busy: false, msg: '已换到新会话；旧会话已归档，不会删除。' });
          else if (r && r.ok === true && r.deferred === 'drain') patch('rotate', { busy: false, msg: '这一轮还在跑；等这一轮结束会自动换房。' });
          else if (r && r.ok === true) patch('rotate', { busy: false, msg: '现在没到换房的时候。' });
          else patch('rotate', { busy: false, msg: '这次没换成功，稍后再试。' });
        });
      }
      function loadMigration() {
        const mine = seq.current;
        getJson('/perch/api/migrate').then((d) => {
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(d)) { denySt(); return; }
          if (d && d.ok === true) put('migration', Object.assign({}, d, { confirm: false, busy: false, msg: '' }));
          else if (d && d.reason === 'no-legacy-ledger') put('migration', { ok: true, emptyLegacy: true, sourceExists: false, ready: false, migrated: false, badLines: [], unavailableTypes: [], counts: {}, msg: '' });
          else put('migration', Object.assign({}, sec.migration && typeof sec.migration === 'object' ? sec.migration : {}, { fail: true }));
        });
      }
      function migrateRun() {
        const m = sec.migration && typeof sec.migration === 'object' ? sec.migration : {};
        if (m.busy === true || m.fail === true) return;
        const bad = Array.isArray(m.badLines) ? m.badLines : [];
        if (bad.length > 0 && m.confirm !== true) { patch('migration', { confirm: true, msg: '已确认丢弃这些坏行；再点一次开始迁移。' }); return; }
        patch('migration', { busy: true, msg: '' });
        postJson('/perch/api/migrate', { action: 'migrate', discardBadLines: bad.map((b) => b && b.line).filter((n) => Number.isInteger(n)) }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true) {
            put('migration', Object.assign({}, sec.migration && typeof sec.migration === 'object' ? sec.migration : {}, { busy: false, confirm: false, msg: '旧版数据已经迁好；现在用的是新账本。' }));
            loadMigration();
          } else {
            const why = r && typeof r.reason === 'string' ? r.reason : '';
            const text = why === 'migration-recovery-required' || why === 'rollback-recovery-required' ? '磁盘操作中断，先保留现有文件，不要重复迁移。' : why === 'migration-legacy-view-write-failed' ? '旧判断参考没有写成，迁移没有完成。' : why === 'bad-lines-unconfirmed' ? '坏行还没确认丢弃' : why === 'unsupported-types' ? '有旧事件类型还没对好，先停下来看清单' : why === 'selfcheck-failed' ? '本机核对没过，旧账没动' : '这次没迁成，旧账没动，稍后再试';
            patch('migration', { busy: false, msg: text });
          }
        });
      }
      function migrateRollback() {
        const m = sec.migration && typeof sec.migration === 'object' ? sec.migration : {};
        if (m.busy === true || m.fail === true) return;
        patch('migration', { busy: true, msg: '' });
        postJson('/perch/api/migrate', { action: 'rollback' }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true) { put('migration', Object.assign({}, m, { busy: false, msg: '已经退回旧账本。' })); loadMigration(); }
          else {
            const why = r && r.reason;
            const msg = why === 'new-events-exist' ? '新账本里已经有新写的内容，只能向前，不能退回。'
              : why === 'rollback-journal-missing' ? '这次迁移没有完整的回退记录，未改动文件。'
              : why === 'migration-files-changed' ? '迁移后的文件有改动，已停止退回，避免覆盖改动。'
              : why === 'rollback-recovery-required' ? '退回中断，先保留现有文件，不要重复操作。' : '没退回成，稍后再试';
            patch('migration', { busy: false, msg });
          }
        });
      }
      function putReviewRv(rv) {
        if (!rv || typeof rv !== 'object') return;
        setSec((s) => { const m = s.migration && typeof s.migration === 'object' ? s.migration : {}; return Object.assign({}, s, { migration: Object.assign({}, m, { legacyReview: rv }) }); });
      }
      function pollReview() {
        if (!alive.current || reviewPolls.current >= 7200) return;
        reviewPolls.current += 1;
        getJson('/perch/api/migrate?review=1').then((d) => {
          if (!alive.current) return;
          if (deniedOf(d)) { denySt(); return; }
          if (!d || d.ok !== true || !d.legacyReview || typeof d.legacyReview !== 'object') { patch('review', { msg: '续批状态没读出来，稍后再试' }); return; }
          setSec((s) => {
            const m = s.migration && typeof s.migration === 'object' ? s.migration : {}, rv = s.review && typeof s.review === 'object' ? s.review : {};
            const prev = m.legacyReview && typeof m.legacyReview === 'object' ? m.legacyReview : {};
            const next = d.legacyReview;
            const merged = Object.assign({}, prev, next, { sessions: Array.isArray(next.sessions) && next.sessions.length > 0 ? next.sessions : (Array.isArray(prev.sessions) ? prev.sessions : []) });
            return Object.assign({}, s, { migration: Object.assign({}, m, { legacyReview: merged }), review: Object.assign({}, rv, { msg: '' }) });
          });
          if (d.legacyReview.status === 'running' && alive.current) reviewTimer.current = setTimeout(() => { reviewTimer.current = null; pollReview(); }, 2000);
        });
      }
      function reviewStart() {
        const m = sec.migration && typeof sec.migration === 'object' ? sec.migration : {};
        const rv = m.legacyReview && typeof m.legacyReview === 'object' ? m.legacyReview : {};
        const sessions = Array.isArray(rv.sessions) ? rv.sessions : [];
        const stored = sec.review && typeof sec.review === 'object' && typeof sec.review.sel === 'string' ? sec.review.sel : '';
        const sid = stored !== '' && sessions.some((s) => s && s.id === stored) ? stored : (sessions[0] && typeof sessions[0].id === 'string' ? sessions[0].id : '');
        if (sid === '') { patch('review', { msg: '还没有绑定「跟她说话」的会话，先完成绑定' }); return; }
        patch('review', { busy: true, sel: sid, msg: '' });
        postJson('/perch/api/migrate', { action: 'legacy-review/start', sessionId: sid }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true && r.legacyReview && typeof r.legacyReview === 'object') {
            patch('review', { busy: false, msg: '' });
            putReviewRv(r.legacyReview);
            if (r.legacyReview.status === 'running') {
              reviewPolls.current = 0;
              if (reviewTimer.current !== null) { clearTimeout(reviewTimer.current); reviewTimer.current = null; }
              reviewTimer.current = setTimeout(() => { reviewTimer.current = null; pollReview(); }, 1500);
            }
            return;
          }
          if (r && r.legacyReview && typeof r.legacyReview === 'object') putReviewRv(r.legacyReview);
          const why = r && typeof r.reason === 'string' ? r.reason : '';
          const msg = why === 'already-running' ? '已经在自动续批了' : why === 'no-bound' ? '还没有绑定「跟她说话」的会话' : why === 'not-bound' ? '只能送进「跟她说话」的会话' : why === 'no-legacy-view' ? '还没找到旧判断参考件，先完成迁移' : '没开始成，稍后再试';
          patch('review', { busy: false, msg });
        });
      }
      function reviewStop() {
        patch('review', { busy: true, msg: '' });
        postJson('/perch/api/migrate', { action: 'legacy-review/stop' }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true && r.legacyReview && typeof r.legacyReview === 'object') {
            patch('review', { busy: false, msg: '' });
            putReviewRv(r.legacyReview);
            if (r.legacyReview.status === 'running') {
              if (reviewTimer.current === null) reviewTimer.current = setTimeout(() => { reviewTimer.current = null; pollReview(); }, 1500);
            } else reviewPolls.current = 7200;
            return;
          }
          patch('review', { busy: false, msg: '没停下成，稍后再试' });
        });
      }
      function lcPatch(p) { setSec((s) => Object.assign({}, s, { lc: Object.assign({}, s.lc && typeof s.lc === 'object' ? s.lc : {}, p) })); }
      function lcStatusText(v) { const m = { pending: '等待确认', stopping: '正在停下她', applying: '正在处理', restarting: '正在重新启动', done: '已完成', failed: '没有完成', recovering: '还需要恢复' }; return m[v] || '处理中'; }
      function lcFailText(action, status, code) {
        if (action === 'delete' || status === 'recovering') return status === 'recovering' ? '删除还没全部完成；重启 DSH 后会接着清理剩余内容，稍后也可以再查看状态。' : '删除没有全部完成；重启 DSH 后会接着清理剩余内容，稍后也可以再查看状态。';
        if (code === 'restart-failed') return '运行时没能重新启动；已完成的处理已经记下，重启 DSH 后会按新的进度恢复。';
        if (code === 'ledger-write-failed') return '账本没写进去，旧内容没有变；稍后再试。';
        if (code === 'runtime-stop-failed') return '她没能停下来，这次没有继续；稍后再试。';
        if (code === 'reset-apply-failed') return '清理缓存时出错，旧进度还在；稍后再试。';
        return '这次没有完成；稍后可以重新查看状态，或重新准备。';
      }
      function lcPoll(opId, action) {
        if (!alive.current || typeof opId !== 'string' || opId === '') return;
        getJson('/perch/api/lifecycle/status?opId=' + encodeURIComponent(opId)).then((d) => {
          if (!alive.current) return;
          if (deniedOf(d)) { denySt(); return; }
          if (!d || d.ok !== true) { lcPatch({ step: 'failed', busy: false, msg: '状态没读出来；可以再点一次查看状态。' }); return; }
          const status = typeof d.status === 'string' ? d.status : '', code = d.error && typeof d.error.code === 'string' ? d.error.code : '';
          lcPatch({ status, errCode: code, stage: typeof d.stage === 'string' ? d.stage : '' });
          if (status === 'done') { lcPatch({ step: 'done', busy: false, msg: action === 'reset' ? '已重置。她会在新的开始里继续。' : '已完全删除。数据根里只保留了删除审计标记。' }); return; }
          if (status === 'failed' || status === 'recovering') { lcPatch({ step: status === 'recovering' ? 'recovering' : 'failed', busy: false, msg: lcFailText(action, status, code) }); return; }
          lcPolls.current += 1;
          if (lcPolls.current > 120) { lcPatch({ step: 'failed', busy: false, msg: '处理还在进行；先停在这里，稍后可以再查看状态。' }); return; }
          if (lcTimer.current !== null) clearTimeout(lcTimer.current);
          lcTimer.current = setTimeout(() => { lcTimer.current = null; lcPoll(opId, action); }, 1200);
        }).catch(() => { if (alive.current) lcPatch({ step: 'failed', busy: false, msg: '状态没读出来；可以再点一次查看状态。' }); });
      }
      function lcPrepare(action) {
        const cur = sec.lc && typeof sec.lc === 'object' ? sec.lc : {};
        if (cur.busy === true || cur.step === 'running' || cur.step === 'loading') return;
        if (lcTimer.current !== null) { clearTimeout(lcTimer.current); lcTimer.current = null; }
        setSec((s) => Object.assign({}, s, { lc: { mode: action, step: 'loading', busy: true, msg: '', opId: '', confirmToken: '', preview: null, resetReason: '', resetAck: false, deleteAck: '', status: '', errCode: '', stage: '' } }));
        postJson('/perch/api/lifecycle/' + action + '/prepare', {}).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (!r || r.ok !== true) {
            const why = r && r.reason;
            const m = why === 'already-deleted' ? '已经删过了，不能再操作。' : why === 'deletion-in-progress' ? '上次删除还没收尾，先不要操作。' : why === 'runtime-busy' ? '还有任务在进行，稍后再试。' : '没准备好，稍后再试。';
            lcPatch({ step: 'failed', busy: false, msg: m }); return;
          }
          lcPatch({ step: 'preview', busy: false, opId: typeof r.opId === 'string' ? r.opId : '', confirmToken: typeof r.confirmToken === 'string' ? r.confirmToken : '', expiresAt: r.expiresAt, preview: r.preview && typeof r.preview === 'object' ? r.preview : null, msg: '' });
        }).catch(() => { if (alive.current) lcPatch({ step: 'failed', busy: false, msg: '没准备好，稍后再试。' }); });
      }
      function lcExecute(action) {
        const cur = sec.lc && typeof sec.lc === 'object' ? sec.lc : {};
        if (cur.busy === true || cur.mode !== action || typeof cur.opId !== 'string' || cur.opId === '') return;
        if (cur.step !== 'confirm') {
          if (action === 'reset') {
            const reason = typeof cur.resetReason === 'string' ? cur.resetReason.trim() : '';
            if (reason === '') { lcPatch({ msg: '请写明这次重置的原因。' }); return; }
            if (cur.resetAck !== true) { lcPatch({ msg: '请先确认已经看清重置范围。' }); return; }
            lcPatch({ step: 'confirm', msg: '再点一次确认：开始重置，旧内容默认不再可见。' });
          } else {
            const ack = typeof cur.deleteAck === 'string' ? cur.deleteAck.trim() : '';
            if (ack !== '完全删除') { lcPatch({ msg: '请输入「完全删除」四个字确认。' }); return; }
            lcPatch({ step: 'confirm', msg: '再点一次确认：删除后无法恢复。' });
          }
          return;
        }
        const body = action === 'reset' ? { opId: cur.opId, confirmToken: cur.confirmToken, reason: String(cur.resetReason).trim() } : { opId: cur.opId, confirmToken: cur.confirmToken };
        lcPatch({ step: 'running', busy: true, status: 'stopping', msg: '', errCode: '' });
        postJson('/perch/api/lifecycle/' + action, body).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (!r || r.ok !== true) {
            const why = r && r.reason;
            const m = why === 'confirm-expired' ? '确认已过期，请重新点一次准备。' : why === 'confirm-consumed' ? '这次确认已经用过了，请重新准备。' : why === 'confirm-invalid' ? '确认信息不对，请重新准备。' : why === 'runtime-busy' ? '还有任务在进行，稍后再试。' : why === 'already-deleted' ? '已经删过了，不能再操作。' : why === 'deletion-in-progress' ? '上次删除还没收尾，先不要操作。' : why === 'bad-request' ? '缺少必要信息，请重新准备。' : '没开始成，稍后再试。';
            lcPatch({ step: 'failed', busy: false, msg: m }); return;
          }
          const outOp = typeof r.opId === 'string' && r.opId !== '' ? r.opId : cur.opId;
          lcPatch({ step: 'running', busy: true, status: typeof r.status === 'string' ? r.status : 'stopping', opId: outOp, msg: '已开始，正在处理…' });
          lcPolls.current = 0;
          if (lcTimer.current !== null) clearTimeout(lcTimer.current);
          lcTimer.current = setTimeout(() => { lcTimer.current = null; lcPoll(outOp, action); }, 300);
        }).catch(() => { if (alive.current) lcPatch({ step: 'failed', busy: false, msg: '没开始成，稍后再试。' }); });
      }
      function pollAssets() {
        if (!alive.current || assetPolls.current >= 600) { patch('assets', { actionMessage: '准备仍在进行，可稍后重新打开本页查看状态' }); return; }
        assetPolls.current += 1;
        getJson('/perch/api/assets-status').then((d) => {
          if (!alive.current) return;
          if (deniedOf(d)) { denySt(); return; }
          if (!d || d.ok !== true || !Array.isArray(d.items)) { patch('assets', { actionMessage: '状态读取失败，可稍后重新打开本页查看' }); return; }
          const items = d.items, asr = items.find((it) => it && it.key === 'asr'), phase = asr && typeof asr.phase === 'string' ? asr.phase : '';
          setSec((s) => Object.assign({}, s, { assets: Object.assign({}, s.assets || {}, { fail: false, items, actionMessage: asr && asr.available === true ? 'ASR 已准备好' : s.assets && s.assets.actionMessage || '' }) }));
          if (['downloading', 'checking', 'loading', 'waking', 'cancelling'].includes(phase)) assetTimer.current = setTimeout(() => { assetTimer.current = null; pollAssets(); }, 1500);
          else if (phase === 'failed') patch('assets', { actionMessage: 'ASR 准备失败，检查网络或空间后可重试' });
        });
      }
      function biliBegin() { loginClearTimer(); loginPolls.current = 0; postJson('/perch/api/login/bilibili/begin', {}).then((r) => { if (!alive.current) return; if (deniedOf(r)) { denySt(); return; } if (r && r.ok === true) { patch('login', { bili: { state: typeof r.state === 'string' ? r.state : 'pending', loggedIn: false }, url: typeof r.url === 'string' ? r.url : '', key: typeof r.key === 'string' ? r.key : '', svg: typeof r.svg === 'string' ? r.svg : '', msg: '' }); if (alive.current) loginTimer.current = setTimeout(() => { loginTimer.current = null; pollLogin(); }, 1500); } else patch('login', { msg: '扫码没开始，稍后再试' }); }); }
      function biliCancel() { loginClearTimer(); postJson('/perch/api/login/bilibili/cancel', {}).then((r) => { if (!alive.current) return; if (deniedOf(r)) { denySt(); return; } if (r && r.ok === true) patch('login', { bili: { state: typeof r.state === 'string' ? r.state : 'idle', loggedIn: false }, url: '', key: '', svg: '', msg: '' }); else patch('login', { msg: '没取消成，稍后再试' }); }); }
      function douyinOpen() { postJson('/perch/api/login/douyin/open', {}).then((r) => { if (!alive.current) return; if (deniedOf(r)) { denySt(); return; } if (r && r.ok === true) { patch('login', { msg: '已在默认浏览器打开，完成后刷新' }); loadLogin(); } else patch('login', { msg: '没打开浏览器，稍后再试' }); }); }
      function worldPush(source) {
        const cur = sec.worldPush && typeof sec.worldPush === 'object' ? sec.worldPush : {};
        if (typeof cur.busy === 'string' && cur.busy !== '') return;
        patch('worldPush', { busy: source, msg: '' });
        postJson('/perch/api/world/push', { source }).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          if (r && r.ok === true) {
            const name = source === 'bilibili' ? 'B 站' : '抖音';
            patch('worldPush', { busy: '', msg: '已把 ' + String(Number(r.items) || 0) + ' 条' + name + '内容推给她看（不占今天次数）。' });
            return;
          }
          const reason = r && typeof r.reason === 'string' ? r.reason : '';
          const msgs = { busy: '她正在忙，等这一轮结束再推。', 'no-agent': '她现在不在线，先打开「跟她说话」再推。', 'no-binding': '还没有绑定「跟她说话」的会话。', 'world-off': '上网总闸关着，先打开总闸。', 'capability-off': '当前环境不能上网。', 'collect-failed': '这次没取到内容，稍后再试。', 'no-safe-titles': '取到的内容都被过滤了，没推。', io: '写账本失败，稍后再试。' };
          patch('worldPush', { busy: '', msg: msgs[reason] || '这次没推成，稍后再试。' });
        });
      }
      function stickerDel(id) { postJson('/perch/api/stickers/delete', { id }).then((r) => { if (!alive.current) return; if (deniedOf(r)) { denySt(); return; } if (r && r.ok === true) loadStickers(); else put('stkErr', '没删成，稍后再试'); }); }
      function stickerFile(e) {
        const file = e && e.target && e.target.files && e.target.files[0]; if (!file) return;
        try { const fr = new FileReader(); fr.onload = () => { const s = String(fr.result || ''), i = s.indexOf(','); setImp((x) => Object.assign({}, x, { b64: i >= 0 ? s.slice(i + 1) : '', mime: typeof file.type === 'string' ? file.type : '', msg: '' })); }; fr.onerror = () => impMsg('没导入成，稍后再试'); fr.readAsDataURL(file); } catch { impMsg('没导入成，稍后再试'); }
      }
      function stickerImport() {
        if (imp.busy === true) return; if (typeof imp.b64 !== 'string' || imp.b64 === '') { impMsg('先选一个文件'); return; }
        const scope = typeof imp.scope === 'string' && imp.scope !== '' ? imp.scope : 'owner', body = { bytesBase64: imp.b64, mime: typeof imp.mime === 'string' && imp.mime !== '' ? imp.mime : 'application/octet-stream', scope };
        if (typeof imp.label === 'string' && imp.label !== '') body.label = imp.label; if (typeof imp.caption === 'string' && imp.caption !== '') body.caption = imp.caption;
        setImp((x) => Object.assign({}, x, { busy: true, msg: '' }));
        postJson('/perch/api/stickers/import', body).then((r) => { if (!alive.current) return; if (deniedOf(r)) { denySt(); return; } if (r && r.ok === true) { setImp({ scope, msg: '已导入' }); loadStickers(); } else setImp((x) => Object.assign({}, x, { busy: false, msg: '没导入成，稍后再试' })); });
      }
      function saveGroup(g) {
        if (saving) return; const body = {};
        for (const f of (Array.isArray(g.fields) ? g.fields : [])) {
          if (!f || typeof f.key !== 'string' || f.fixed === true || f.readOnly === true) continue;
          const k = g.id + '.' + f.key;
          if (f.secret === true) { const t = form[k]; if (typeof t === 'string' && t.trim() !== '') body[k] = t; continue; }
          body[k] = setRead(f, form[k]);
        }
        setSaving(g.id); setSec((s) => { const n = Object.assign({}, s); delete n['err-' + g.id]; n.saved = ''; return n; });
        postJson('/perch/api/settings', body).then((r) => {
          if (!alive.current) return;
          if (deniedOf(r)) { denySt(); return; }
          setSaving('');
          if (r && r.ok === true && r.settings && typeof r.settings === 'object') {
            setSt((s) => Object.assign({}, s, { settings: r.settings, hasToken: r.hasAccessToken === true })); setForm((old) => Object.assign({}, old, setFormOf(st.schema, r.settings, g.id)));
            setSec((s) => Object.assign({}, s, { saved: g.id }));
            if (g.id === 'qq') ld('/perch/api/qq-status', 'qq', (d) => d.status && typeof d.status === 'object' ? { status: d.status } : { fail: true });
            return;
          }
          const texts = [];
          for (const e of (r && Array.isArray(r.errors) ? r.errors : [])) {
            if (!e || typeof e !== 'object') continue;
            const lab = setLabelOf(st.schema, typeof e.field === 'string' ? e.field : ''), t = (lab ? lab + '：' : '') + (SET_WHY[e.why] || '值不符合要求');
            if (texts.indexOf(t) < 0) texts.push(t);
          }
          put('err-' + g.id, texts.length > 0 ? texts.join('；') : '没保存成，稍后再试');
        });
      }
      useEffect(() => {
        alive.current = true; seq.current += 1; const mine = seq.current;
        getJson('/perch/api/settings').then((d) => {
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(d)) { denySt(); return; }
          if (!d || d.ok !== true || !d.schema || !Array.isArray(d.schema.groups)) { setSt({ busy: false, fail: true }); return; }
          setSt({ busy: false, schema: d.schema, settings: d.settings && typeof d.settings === 'object' ? d.settings : {}, hasToken: d.hasAccessToken === true, toolCandidates: Array.isArray(d.toolCandidates) ? d.toolCandidates.filter((x) => typeof x === 'string' && x !== '') : [], reviewCost: d.reviewCost && typeof d.reviewCost === 'object' ? d.reviewCost : null, integrationCost: d.integrationCost && typeof d.integrationCost === 'object' ? d.integrationCost : null });
          setForm(setFormOf(d.schema, d.settings || {}));
        });
        loadLogin(); ld('/perch/api/qq-status', 'qq', (d) => d.status && typeof d.status === 'object' ? { status: d.status } : { fail: true });
        ld('/perch/api/assets-status', 'assets', (d) => Array.isArray(d.items) ? { items: d.items } : { fail: true });
        ld('/perch/api/about', 'about', (d) => d.info && typeof d.info === 'object' ? { info: d.info } : { fail: true });
        loadStickers(); loadMigration();
        return () => { alive.current = false; loginClearTimer(); if (assetTimer.current !== null) { clearTimeout(assetTimer.current); assetTimer.current = null; } if (lcTimer.current !== null) { clearTimeout(lcTimer.current); lcTimer.current = null; } if (reviewTimer.current !== null) { clearTimeout(reviewTimer.current); reviewTimer.current = null; } };
      }, []);
      function loginBlock() {
        const lg = sec.login;
        if (!lg) return note('正在读登录状态…');
        if (lg.fail) return fail();
        const b = lg.bili || {}, dy = lg.douyin || {}, scanning = (typeof lg.url === 'string' && lg.url !== '') || b.state === 'pending' || b.state === 'scanned';
        return h('div', { className: 'perch-set-login' },
          h('p', null, 'B 站：' + biliTextOf(b)),
          typeof lg.svg === 'string' && lg.svg !== '' ? h('img', { className: 'perch-set-qr', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(lg.svg), alt: 'B 站登录二维码' }) : null,
          lg.url ? h('p', null, h('a', { className: 'perch-set-link', href: lg.url, target: '_blank', rel: 'noopener noreferrer' }, '打开二维码')) : null,
          typeof lg.key === 'string' && lg.key !== '' ? h('p', { className: 'perch-note' }, 'key：' + lg.key) : null,
          h('div', { className: 'perch-actions' }, h('button', { type: 'button', className: 'perch-btn', onClick: biliBegin }, '扫码登录'), scanning ? h('button', { type: 'button', className: 'perch-btn', onClick: biliCancel }, '取消') : null, h('button', { type: 'button', className: 'perch-btn', onClick: loadLogin }, '刷新登录状态')),
          h('p', null, '抖音：' + (dy.loggedIn === true ? '已登录' : '未登录')),
          h('div', { className: 'perch-actions' }, h('button', { type: 'button', className: 'perch-btn', onClick: douyinOpen }, '抖音用默认浏览器登录')),
          lg.msg ? h('p', { className: 'perch-note' }, lg.msg) : null,
          h('div', { className: 'perch-set-world-push' },
            h('p', { className: 'perch-note' }, '手动推流：立刻让她看一屏（不占今天看世界次数和叫醒次数）。'),
            h('div', { className: 'perch-actions' },
              h('button', { type: 'button', className: 'perch-btn perch-world-push-bilibili', disabled: typeof (sec.worldPush && sec.worldPush.busy) === 'string' && sec.worldPush.busy !== '', onClick: () => worldPush('bilibili') }, sec.worldPush && sec.worldPush.busy === 'bilibili' ? 'B 站推流中…' : 'B 站推流'),
              h('button', { type: 'button', className: 'perch-btn perch-world-push-douyin', disabled: typeof (sec.worldPush && sec.worldPush.busy) === 'string' && sec.worldPush.busy !== '', onClick: () => worldPush('douyin') }, sec.worldPush && sec.worldPush.busy === 'douyin' ? '抖音推流中…' : '抖音推流')),
            sec.worldPush && typeof sec.worldPush.msg === 'string' && sec.worldPush.msg !== '' ? h('p', { className: 'perch-note perch-set-world-push-msg', role: 'status' }, sec.worldPush.msg) : null));
      }
      function qqBlock() { const q = sec.qq; if (!q) return note('正在读 QQ 状态…'); if (q.fail) return fail(); const s = q.status || {}; return h('div', { className: 'perch-set-qq' }, note('QQ 桥连接状态（修改上面的配置并保存后会自动重连）'), SET_QQ.map(([k, l]) => h('p', { key: k, className: 'perch-note' }, l + '：' + (s[k] === true ? '是' : '否')))); }
      function stickersBlock() {
        const sk = sec.stickers; let body;
        if (!sk) body = note('正在读表情库…');
        else if (sk.fail) body = fail();
        else {
          const rules = sk.rules || {}, raw = [];
          for (const it of (Array.isArray(sk.items) ? sk.items : [])) {
            if (!it || typeof it.id !== 'string' || it.id === '') continue;
            raw.push(it);
          }
          const q = stkQ.trim().toLowerCase();
          const matched = q === '' ? raw : raw.filter((it) => [it.label, it.caption, it.visibility, it.id].some((v) => typeof v === 'string' && v.toLowerCase().includes(q)));
          const pages = Math.max(1, Math.ceil(matched.length / STK_PAGE));
          const page = Math.min(Math.max(0, stkPage), pages - 1);
          const rows = matched.slice(page * STK_PAGE, (page + 1) * STK_PAGE).map((it) =>
            h('li', { key: it.id, className: 'perch-set-item perch-set-sticker' }, h('span', { className: 'perch-set-name' }, typeof it.label === 'string' && it.label !== '' ? it.label : '未命名'), h('p', { className: 'perch-note' }, (typeof it.caption === 'string' ? it.caption : '') + ' ｜ 来源：' + String(it.scope || it.visibility || '—') + ' ｜ 用过 ' + String(typeof it.usedCount === 'number' ? it.usedCount : 0) + ' 次'), h('button', { type: 'button', className: 'perch-btn perch-set-del', onClick: () => stickerDel(it.id) }, '删除')));
          const toolbar = h('div', { className: 'perch-set-toolbar' },
            h('input', { type: 'search', name: 'stickers.search', className: 'perch-set-in', value: stkQ, placeholder: '搜索标签、说明或来源', 'aria-label': '搜索表情', onChange: (e) => { setStkQ(e && e.target ? e.target.value : ''); setStkPage(0); } }),
            h('span', { className: 'perch-set-ro' }, q === '' ? '共 ' + raw.length + ' 个' : '找到 ' + matched.length + ' / ' + raw.length + ' 个'));
          const pager = pages > 1 ? h('div', { className: 'perch-set-pager' },
            h('button', { type: 'button', className: 'perch-btn perch-set-stk-prev', disabled: page <= 0, onClick: () => setStkPage(Math.max(0, page - 1)) }, '上一页'),
            h('span', null, '第 ' + (page + 1) + ' / ' + pages + ' 页'),
            h('button', { type: 'button', className: 'perch-btn perch-set-stk-next', disabled: page >= pages - 1, onClick: () => setStkPage(Math.min(pages - 1, page + 1)) }, '下一页')) : null;
          body = h('div', null, note('规则：上限 ' + String(rules.limit != null ? rules.limit : '—') + ' 个；' + String(rules.idleDays != null ? rules.idleDays : '—') + ' 天未用淘汰'), raw.length === 0 ? note('还没有表情') : h('div', null, toolbar, matched.length === 0 ? note('没有匹配的表情') : h('ul', { className: 'perch-set-list perch-set-stickers' }, rows), pager));
        }
        const inp = (k, hint) => h('input', { type: 'text', name: 'stickers.' + k, className: 'perch-set-in', value: typeof imp[k] === 'string' ? imp[k] : '', placeholder: hint, onChange: (e) => setImp((x) => Object.assign({}, x, { [k]: e && e.target ? e.target.value : '' })) });
        const fld = (label, node) => h('label', { className: 'perch-set-field' }, h('span', { className: 'perch-set-label' }, label), node);
        return h('div', { className: 'perch-set-extra' }, body, sec.stkErr ? h('p', { className: 'perch-note perch-error', role: 'alert' }, sec.stkErr) : null,
          h('div', { className: 'perch-set-import' },
            fld('选择文件', h('input', { type: 'file', name: 'stickers.file', className: 'perch-set-in', onChange: stickerFile })),
            fld('范围', h('select', { name: 'stickers.scope', className: 'perch-set-in', value: typeof imp.scope === 'string' ? imp.scope : 'owner', onChange: (e) => setImp((x) => Object.assign({}, x, { scope: e && e.target ? e.target.value : 'owner' })) }, h('option', { value: 'owner' }, 'owner'), h('option', { value: 'public' }, 'public'))),
            fld('标签', inp('label', '可选')), fld('说明', inp('caption', '可选')),
            h('button', { type: 'button', className: 'perch-btn perch-set-import-btn', disabled: imp.busy === true, onClick: stickerImport }, imp.busy === true ? '正在导入…' : '导入'),
            imp.msg ? h('p', { className: 'perch-note' }, imp.msg) : null));
      }
      function extraToolsBlock() {
        const key = 'other.extraTools';
        const raw = typeof form[key] === 'string' ? form[key] : '';
        const sel = raw.split('\n').map((x) => x.trim()).filter((x) => x !== '');
        const setSel = (list) => { change(key, list.join('\n')); setToolMsg(''); };
        const cands = [];
        for (const n of (Array.isArray(st.toolCandidates) ? st.toolCandidates : [])) {
          if (typeof n === 'string' && n !== '' && !cands.includes(n)) cands.push(n);
        }
        const q = toolQ.trim().toLowerCase();
        const matched = q === '' ? cands : cands.filter((n) => n.toLowerCase().includes(q));
        const pages = Math.max(1, Math.ceil(matched.length / TOOL_PAGE));
        const page = Math.min(Math.max(0, toolPage), pages - 1);
        const slice = matched.slice(page * TOOL_PAGE, (page + 1) * TOOL_PAGE);
        const toggle = (name) => { const i = sel.indexOf(name); setSel(i >= 0 ? sel.filter((x) => x !== name) : [...sel, name]); };
        const addManual = () => {
          const v = toolInput.trim();
          if (v === '') return;
          if (!/^[A-Za-z_][A-Za-z0-9_.:-]{0,79}$/.test(v)) { setToolMsg('工具名格式不对：只能用字母、数字、下划线、点、冒号或短横线。'); return; }
          if (sel.includes(v)) { setToolMsg('这个工具已经在清单里了。'); return; }
          setSel([...sel, v]);
          setToolInput('');
          setToolMsg('已加入，点组里的“保存”后生效。');
        };
        return h('div', { className: 'perch-set-tools' },
          h('h3', { className: 'perch-set-tools-h' }, '允许她使用的额外工具'),
          note('默认只给她原有的工具。装了插件后，在这里勾选允许她用的工具；没勾的不会放行，命令行、子智能体等危险工具始终不放行。'),
          h('p', { className: 'perch-set-ro' }, sel.length > 0 ? '已授权 ' + sel.length + ' 个' : '还没有额外授权'),
          sel.length > 0 ? h('div', { className: 'perch-set-chips' }, sel.map((name) => h('span', { key: name, className: 'perch-set-chip' }, name, h('button', { type: 'button', className: 'perch-set-chip-x', 'aria-label': '移除 ' + name, onClick: () => setSel(sel.filter((x) => x !== name)) }, '移除')))) : null,
          h('div', { className: 'perch-set-toolbar' },
            h('input', { type: 'search', name: 'other.extraTools.search', className: 'perch-set-in', value: toolQ, placeholder: '搜索已装工具', 'aria-label': '搜索可加工具', onChange: (e) => { setToolQ(e && e.target ? e.target.value : ''); setToolPage(0); } }),
            h('span', { className: 'perch-set-ro' }, cands.length === 0 ? '未列出已装工具' : '可加 ' + matched.length + ' 个')),
          cands.length === 0 ? note('宿主目前没有列出可加的工具；可以在下面手动填工具名。') : matched.length === 0 ? note('没有匹配的工具') : h('ul', { className: 'perch-set-list perch-set-tool-list' }, slice.map((name) => h('li', { key: name, className: 'perch-set-tool-row' }, h('label', null, h('input', { type: 'checkbox', name: 'other.extraTools.' + name, checked: sel.includes(name), onChange: () => toggle(name) }), name)))),
          pages > 1 ? h('div', { className: 'perch-set-pager' },
            h('button', { type: 'button', className: 'perch-btn perch-set-tools-prev', disabled: page <= 0, onClick: () => setToolPage(Math.max(0, page - 1)) }, '上一页'),
            h('span', null, '第 ' + (page + 1) + ' / ' + pages + ' 页'),
            h('button', { type: 'button', className: 'perch-btn perch-set-tools-next', disabled: page >= pages - 1, onClick: () => setToolPage(Math.min(pages - 1, page + 1)) }, '下一页')) : null,
          h('div', { className: 'perch-set-toolbar' },
            h('input', { type: 'text', name: 'other.extraTools.manual', className: 'perch-set-in', value: toolInput, placeholder: '手动输入工具名', 'aria-label': '手动输入工具名', onChange: (e) => setToolInput(e && e.target ? e.target.value : '') }),
            h('button', { type: 'button', className: 'perch-btn perch-set-tool-add', onClick: addManual }, '加入清单')),
          toolMsg ? h('p', { className: 'perch-note', role: 'status' }, toolMsg) : null);
      }
      function assetsBlock() {
        const as = sec.assets; if (!as) return note('正在读资产状态…'); if (as.fail) return fail();
        const items = Array.isArray(as.items) ? as.items : []; if (items.length === 0) return note('没有资产信息');
        return h('ul', { className: 'perch-set-list perch-set-assets' }, items.map((it, i) => {
          if (!it || typeof it !== 'object') return null;
          const label = typeof it.label === 'string' && it.label !== '' ? it.label : String(it.key || ''), d = typeof it.detail === 'string' && it.detail !== '' ? it.detail : '', e = typeof it.effect === 'string' && it.effect !== '' && it.effect !== d ? it.effect : '';
          const speech = it.key === 'asr' || it.key === 'voiceprint', busy = as.actionBusy === 'prepare' || as.actionBusy === 'cancel', phase = typeof it.phase === 'string' ? it.phase : '';
          const pending = ['downloading', 'checking', 'loading', 'waking', 'cancelling'].includes(phase);
          const controls = it.key === 'asr' && it.installable === true
            ? h('div', { className: 'perch-actions' }, it.available === true
              ? h('span', { className: 'perch-note' }, '宿主当前不支持移除已安装模型')
              : pending
                ? h('button', { type: 'button', className: 'perch-btn', disabled: busy, onClick: () => speechAssetAction('cancel') }, as.actionBusy === 'cancel' ? '正在取消…' : '取消准备')
                : h('button', { type: 'button', className: 'perch-btn', disabled: busy, onClick: () => speechAssetAction('prepare') }, as.actionBusy === 'prepare' ? '正在启动…' : '准备 ASR'))
            : it.key === 'voiceprint' ? h('p', { className: 'perch-note' }, '宿主没有声纹模型安装或移除接口') : null;
          return h('li', { key: String(it.key || i), className: 'perch-set-item' }, h('span', null, label + '：' + (it.available === true ? '可用' : pending ? '准备中' : '不可用')), d ? h('p', { className: 'perch-note' }, d) : null, e ? h('p', { className: 'perch-note' }, e) : null, speech && it.key === 'asr' && as.actionMessage ? h('p', { className: 'perch-note', role: 'status' }, as.actionMessage) : null, controls);
        }));
      }
      function otherBlock() {
        const a = sec.about; let infoNode;
        if (!a) infoNode = note('正在读版本信息…'); else if (a.fail) infoNode = fail();
        else {
          const info = a.info || {}, links = info.links && typeof info.links === 'object' ? info.links : {}, v = typeof info.versionLabel === 'string' && info.versionLabel.trim() !== '' ? info.versionLabel : '版本 ' + (typeof info.version === 'string' ? info.version : ''), ln = [];
          const link = (k, href, txt) => h('a', { key: k, className: 'perch-set-link', href, target: '_blank', rel: 'noopener noreferrer' }, txt);
          if (typeof links.repo === 'string' && links.repo !== '') ln.push(link('repo', links.repo, '查看更新'));
          if (typeof links.githubIssue === 'string' && links.githubIssue !== '') ln.push(link('issue', links.githubIssue, '反馈'));
          infoNode = h('div', { className: 'perch-set-about' }, h('p', { className: 'perch-note' }, v), ln.length > 0 ? h('p', { className: 'perch-actions' }, ln) : null);
        }
        return h('div', { className: 'perch-set-extra' }, infoNode, extraToolsBlock(), h('button', { type: 'button', className: 'perch-btn perch-set-about', onClick: props.onAbout }, '关于与反馈'));
      }
      function lifecycleBlock() {
        const lc = sec.lc && typeof sec.lc === 'object' ? sec.lc : {};
        const step = typeof lc.step === 'string' ? lc.step : '', mode = lc.mode === 'delete' ? 'delete' : lc.mode === 'reset' ? 'reset' : '';
        const busy = lc.busy === true || step === 'running' || step === 'loading';
        const preview = lc.preview && typeof lc.preview === 'object' ? lc.preview : null;
        const reset = mode === 'reset', confirming = step === 'confirm';
        const showPreview = mode !== '' && (step === 'preview' || confirming);
        const reason = typeof lc.resetReason === 'string' ? lc.resetReason : '';
        const ack = typeof lc.deleteAck === 'string' ? lc.deleteAck : '';
        const ready = preview && lc.opId && (reset ? reason.trim() !== '' && lc.resetAck === true : ack.trim() === '完全删除');
        const option = (action, title, badge, detail) => h('div', { className: 'lt-life-option', 'data-mode': action, 'data-active': mode === action ? 'true' : undefined },
          h('span', { className: 'lt-perm lt-life-badge' }, badge),
          h('p', null, detail),
          h('button', { type: 'button', className: 'perch-btn perch-life-' + action, disabled: busy, onClick: () => lcPrepare(action) }, title));
        const row = (label, value) => h('div', { className: 'lt-life-scope-row' }, h('dt', null, label), h('dd', null, value));
        const field = (label, key, value, placeholder) => h('label', { className: 'lt-life-field' },
          h('span', { className: 'lt-label' }, label),
          h('input', { type: 'text', name: 'lifecycle.' + key, className: 'lt-in perch-set-in', required: true, value, placeholder, autoComplete: 'off', onChange: (e) => lcPatch({ [key === 'reason' ? 'resetReason' : 'deleteAck']: e && e.target ? e.target.value : '', step: 'preview', msg: '' }) }));
        const epoch = (value) => Number.isSafeInteger(value) ? String(value) : '—';
        const outsideLabels = { 'host-attachments': '宿主里的附件', 'host-sessions': '宿主会话记录', archives: '归档备份', 'external-channel-copy': '外部渠道那边的副本' };
        const outside = preview && Array.isArray(preview.unverified) ? Object.keys(outsideLabels).filter((k) => preview.unverified.includes(k)).map((k) => outsideLabels[k]).join('、') : '';
        const scope = preview && (reset
          ? h(React.Fragment, null,
            h('p', { className: 'lt-life-epochs' }, '当前版本 ' + epoch(preview.fromEpoch) + ' → 新版本 ' + epoch(preview.toEpoch)),
            h('dl', { className: 'lt-life-scope' },
              row('会清掉', '派生缓存、上下文缓存'),
              row('会保留', '账本、档案、会话。旧内容默认不再可见。'),
              row('关系方', '不会自动通知。')))
          : h('dl', { className: 'lt-life-scope' },
            row('会清空', '数据根里的全部内容（含隐藏文件）。删掉后不能恢复。'),
            row('只保留', Array.isArray(preview.keeps) && preview.keeps.includes('deletion-audit.json') ? '删除审计标记' : '—'),
            row('根外不处理', outside || '—')));
        const status = confirming ? lcStatusText('pending') : step === 'loading' ? '正在准备…' : step === 'running' ? lcStatusText(lc.status) : ['done', 'failed', 'recovering'].includes(step) ? lcStatusText(step) : '';
        const checkStatus = lc.opId && (step === 'failed' || step === 'recovering');
        return h('div', { className: 'perch-set-extra perch-set-lifecycle' },
          h('h3', { className: 'lt-life-title' }, '重置与完全删除'),
          h('div', { className: 'lt-life-options' },
            option('reset', '重置她', '保留原始记录', '从新的版本继续。旧内容默认不再可见，原始记录仍保留。'),
            option('delete', '完全删除', '不可恢复', '清空数据根里的内容，只留下删除审计标记。')),
          showPreview ? h('div', { className: 'lt-life-panel', 'data-mode': mode },
            h('h4', { className: 'lt-life-title' }, reset ? '重置范围' : '删除范围'),
            scope || note('范围没读出来。请重新打开预览。'),
            preview ? h('div', { className: 'lt-life-form' },
              reset ? field('重置原因（必填）', 'reason', reason, '会记在这次重置里') : field('输入「完全删除」确认', 'deleteAck', ack, '完全删除'),
              reset ? h('label', { className: 'lt-life-check' },
                h('input', { type: 'checkbox', className: 'perch-life-reset-ack', checked: lc.resetAck === true, onChange: (e) => lcPatch({ resetAck: e.target.checked, step: 'preview', msg: '' }) }),
                '我已看清重置范围') : null,
              h('div', { className: 'lt-life-actions' },
                h('button', { type: 'button', className: 'perch-btn ' + (reset ? 'perch-life-reset-go' : 'perch-life-delete-go'), 'data-confirm': confirming ? 'true' : undefined, disabled: busy || !ready, onClick: () => lcExecute(mode) },
                  reset ? (confirming ? '再点一次确认重置' : '确认重置她') : (confirming ? '再点一次确认删除' : '确认完全删除')))) : null) : null,
          h('div', { role: 'status', 'aria-atomic': 'true' },
            status ? h('div', { className: 'lt-life-state', 'data-state': step, 'data-mode': mode },
              h('strong', null, status), lc.msg ? note(lc.msg) : null) : null),
          checkStatus ? h('div', { className: 'lt-life-actions lt-life-followup' },
            h('button', { type: 'button', className: 'perch-btn perch-life-status', onClick: () => lcPoll(lc.opId, mode) }, '查看状态'),
            step === 'failed' ? h('button', { type: 'button', className: 'perch-btn perch-life-retry', disabled: busy, onClick: () => lcPrepare(mode) }, '重新准备') : null) : null);
      }
      function legacyReviewBlock() {
        const m = sec.migration && typeof sec.migration === 'object' ? sec.migration : null;
        const rv = m && m.legacyReview && typeof m.legacyReview === 'object' ? m.legacyReview : null;
        if (!rv || rv.available !== true) return null;
        const sessions = Array.isArray(rv.sessions) ? rv.sessions : [];
        const stored = sec.review && typeof sec.review === 'object' && typeof sec.review.sel === 'string' ? sec.review.sel : '';
        const sel = stored !== '' && sessions.some((s) => s && s.id === stored) ? stored : (sessions[0] && typeof sessions[0].id === 'string' ? sessions[0].id : '');
        const busy = rv.status === 'running';
        const processed = Number(rv.processed) || 0, total = Number(rv.total) || 0, remaining = Number(rv.remaining) || 0;
        const off = Number.isInteger(rv.offset) ? rv.offset : 0;
        const summary = rv.done === true ? '旧判断复核：共 ' + total + ' 条，已全部处理完。' : '旧判断复核：已处理 ' + processed + ' / 共 ' + total + ' 条，剩余 ' + remaining + ' 条' + (busy ? '' : '，下一批 offset=' + off) + '。';
        const opts = sessions.map((s) => { const id = s && typeof s.id === 'string' ? s.id : ''; if (id === '') return null; const title = typeof s.title === 'string' && s.title !== '' ? s.title : ('会话 ' + id.slice(-8)); return h('option', { key: id, value: id }, title + (s.running === true ? '（正在跑）' : '')); }).filter(Boolean);
        const reviewBusy = sec.review && sec.review.busy === true;
        return h('div', { className: 'perch-set-review' },
          h('p', { className: 'perch-note' }, summary),
          h('label', { className: 'perch-set-field' }, h('span', { className: 'perch-set-label' }, '复核会话（她本人）'),
            opts.length > 0 ? h('select', { name: 'legacy-review.session', className: 'perch-set-in', value: sel, disabled: busy || reviewBusy, onChange: (e) => patch('review', { sel: e && e.target ? e.target.value : '', msg: '' }) }, opts)
              : h('span', { className: 'perch-set-ro' }, '还没有绑定「跟她说话」的会话')),
          h('p', { className: 'perch-note' }, '只把标准提示词送进「跟她说话」的会话，由她本人一条条读、一条条写（每轮最多 3 页）；只有她本人写的判断才计入复核进度，插件不替她写、不会自动认领。'),
          h('div', { className: 'perch-actions' },
            !busy ? h('button', { type: 'button', className: 'perch-btn perch-set-review-start', disabled: reviewBusy || opts.length === 0, onClick: reviewStart }, reviewBusy ? '正在发出…' : '开始自动续批') : null,
            busy ? h('button', { type: 'button', className: 'perch-btn perch-set-review-stop', disabled: rv.stopping === true || reviewBusy, onClick: reviewStop }, rv.stopping === true ? '正在停止…' : '停止自动续批') : null),
          rv.message ? h('p', { className: 'perch-note perch-review-status', role: 'status' }, rv.message) : null,
          sec.review && typeof sec.review.msg === 'string' && sec.review.msg !== '' ? h('p', { className: 'perch-note perch-error', role: 'alert' }, sec.review.msg) : null);
      }
      function extraOf(g) {
        if (g.id === 'world') return loginBlock();
        if (g.id === 'qq') return qqBlock();
        if (g.id === 'stickers') return stickersBlock();
        if (g.id === 'data') {
          const m = sec.migration && typeof sec.migration === 'object' ? sec.migration : null;
          const bad = m && Array.isArray(m.badLines) ? m.badLines : [];
          const counts = m && m.counts && typeof m.counts === 'object' ? m.counts : {};
          const migNodes = [];
          if (m) {
            if (m.fail) migNodes.push(note('旧版迁移状态没读出来，稍后再试'));
            else if (m.emptyLegacy === true || m.sourceExists === false) migNodes.push(note('没有找到旧版账本，这里不用迁移。'));
            else if (m.migrated) migNodes.push(note('旧版数据已经迁到新账本。新账本里开始写入后就不能退回，只能向前。'));
            else if (m.ready) migNodes.push(note('可以迁移：旧事件 ' + String(counts.validEvents ?? 0) + ' 条，日记 ' + String(counts.diaryFiles ?? 0) + ' 篇，世界书 ' + String(counts.worldbookEnabled ?? 0) + ' 条；系统流水不进新账。'));
            else migNodes.push(note('旧版事件 ' + String(counts.migratedOld ?? 0) + ' 条可迁，系统流水 ' + String(counts.skippedMeta ?? 0) + ' 条不进新账；坏行 ' + String(counts.badLines ?? 0) + ' 条，旧事件类型 ' + String(counts.unavailableTypes ?? 0) + ' 种还没对上。'));
            if (bad.length > 0) migNodes.push(h('ul', { className: 'perch-set-list perch-mig-badlines' }, bad.slice(0, 20).map((b) => h('li', { key: 'bad-' + b.line, className: 'perch-set-item' }, '第 ' + String(b.line) + ' 行：' + String(b.why || '坏行')))));
            if (m.phase && !m.migrated && m.emptyLegacy !== true && m.sourceExists !== false) migNodes.push(note('当前状态：' + String(m.phase)));
          }
          return h('div', { className: 'perch-set-extra' },
            note('旧版迁移：旧账只读不动，新账另写；先看预览和本机核对，过关才切换。'),
            migNodes,
            h('div', { className: 'perch-actions' },
              h('button', { type: 'button', className: 'perch-btn perch-set-backup', disabled: sec.data && sec.data.busy === true, onClick: backupNow }, sec.data && sec.data.busy === true ? '正在备份…' : '现在备份'),
              m && !m.fail && !m.migrated && !m.targetExists && (m.ready || bad.length > 0) ? h('button', { type: 'button', className: 'perch-btn perch-set-migrate', disabled: m.busy === true || (m.unavailableTypes || []).length > 0, onClick: migrateRun }, m.busy === true ? '正在迁移…' : (bad.length > 0 && m.confirm !== true ? '我确认丢弃这些坏行' : '开始迁移旧版数据')) : null,
              m && m.canRollback === true && m.migrated ? h('button', { type: 'button', className: 'perch-btn perch-set-rollback', disabled: m.busy === true, onClick: migrateRollback }, '退回旧账本') : null,
              h('button', { type: 'button', className: 'perch-btn perch-set-dm', onClick: props.onDm }, '主动查阅私聊')),
            m && typeof m.msg === 'string' && m.msg !== '' ? h('p', { className: 'perch-note', role: 'status' }, m.msg) : null,
            sec.data && typeof sec.data.msg === 'string' && sec.data.msg !== '' ? h('p', { className: 'perch-note', role: 'status' }, sec.data.msg) : null,
            h('div', { className: 'perch-set-rotate-wrap' },
              note('换房：新开一个「跟她说话」的会话，带上近来的记忆；旧会话归档不删除。'),
              h('div', { className: 'perch-actions' },
                h('button', { type: 'button', className: 'perch-btn perch-set-rotate', disabled: sec.rotate && sec.rotate.busy === true, onClick: rotateNow }, sec.rotate && sec.rotate.busy === true ? '正在换房…' : '现在换房')),
              sec.rotate && typeof sec.rotate.msg === 'string' && sec.rotate.msg !== '' ? h('p', { className: 'perch-note', role: 'status' }, sec.rotate.msg) : null),
            lifecycleBlock(),
            legacyReviewBlock());
        }
        if (g.id === 'assets') return assetsBlock();
        if (g.id === 'other') return otherBlock();
        return null;
      }
      let mainBody;
      if (st.busy) mainBody = note('正在读…');
      else if (st.denied) mainBody = h('p', { className: 'perch-note perch-error', role: 'alert' }, DENY_TEXT);
      else if (st.fail) mainBody = fail();
      else {
        const groups = Array.isArray(st.schema.groups) ? st.schema.groups : [];
        mainBody = groups.length === 0 ? note('没有可显示的设置') : groups.map((g, gi) => {
          if (!g || typeof g.id !== 'string') return null;
          const rawCur = st.settings && st.settings[g.id] && typeof st.settings[g.id] === 'object' ? st.settings[g.id] : {}, err = sec['err-' + g.id];
          // 「其它」的版本只读行用 aboutInfo 当前版本填充（schema 里 version 默认空，会显示成 —）；不改 settings 持久值。
          const cur = g.id === 'other' && sec.about && sec.about.info && typeof sec.about.info.version === 'string' && sec.about.info.version.trim() !== '' ? Object.assign({}, rawCur, { version: sec.about.info.version.trim() }) : rawCur;
          const meta = SET_META[g.id] || [two(gi + 1), ''], fs = Array.isArray(g.fields) ? g.fields : [], fnodes = [], open = (x) => x && x.fixed !== true && x.readOnly !== true && x.secret !== true;
          for (let fi = 0; fi < fs.length; fi += 1) {
            const f = fs[fi], nf = fs[fi + 1];
            if (open(f) && open(nf) && f.type === 'hhmm' && nf.type === 'hhmm' && typeof f.label === 'string' && typeof nf.label === 'string') {
              const base = f.label.replace(/(开始|起始)$/, '');
              if (base !== f.label && base !== '' && nf.label.indexOf(base) === 0) { fnodes.push(setPairNode(g, f, nf, form, change, base)); fi += 1; continue; }
            }
            if (f && typeof f.key === 'string' && f.custom !== true) fnodes.push(setFieldNode(g, f, form, change, cur, st.hasToken === true));
          }
          const rc = st.reviewCost && typeof st.reviewCost === 'object' ? st.reviewCost : null;
          const rcLine = g.id === 'day' && rc !== null ? h('div', { className: 'lt-row perch-set-ro', key: 'growth-review-cost' },
            h('div', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, '今日复盘成本', h('span', { className: 'lt-perm perm read' }, '只读'))),
            h('div', { className: 'lt-control' }, h('span', { className: 'lt-ro-val' }, rc.mode === 'off' ? '已关闭 · 已用 0' : '已用 ' + rc.chars + ' 字（估算 ' + rc.tokens + ' token）· ' + rc.cards + ' 张卡 / ' + rc.candidates + ' 条候选 · 预算 ' + rc.maxChars + ' 字 · 今日剩余 ' + (Number.isFinite(rc.remainingCards) ? rc.remainingCards : 0) + ' 张卡 / ' + (Number.isFinite(rc.remainingChars) ? rc.remainingChars : 0) + ' 字（单卡还可写 ' + (Number.isFinite(rc.remainingCardChars) ? rc.remainingCardChars : 0) + ' 字）'))) : null;
          const ic = st.integrationCost && typeof st.integrationCost === 'object' ? st.integrationCost : null;
          const icLine = g.id === 'day' && ic !== null ? h('div', { className: 'lt-row perch-set-ro', key: 'growth-integration-cost' },
            h('div', { className: 'lt-rowtext' }, h('span', { className: 'lt-label' }, '今日经验回看成本', h('span', { className: 'lt-perm perm read' }, '只读'))),
            h('div', { className: 'lt-control' }, h('span', { className: 'lt-ro-val' }, ic.mode === 'off' ? '已关闭 · 已用 0' : '已用 ' + ic.chars + ' 字（估算 ' + ic.tokens + ' token）· ' + ic.cards + ' 张卡 / ' + ic.candidates + ' 条候选 · 预算 ' + ic.maxChars + ' 字 · 今日剩余 ' + (Number.isFinite(ic.remainingCards) ? ic.remainingCards : 0) + ' 张卡 / ' + (Number.isFinite(ic.remainingChars) ? ic.remainingChars : 0) + ' 字'))) : null;
          return h('section', { key: g.id, className: 'perch-set-group perch-set-' + g.id },
            h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-set-h' }, typeof g.label === 'string' && g.label !== '' ? g.label : g.id), meta[1] ? h('p', { className: 'lt-sub' }, meta[1]) : null), h('span', { className: 'lt-group-tag' }, meta[0])),
            fnodes,
            rcLine,
            icLine,
            fs.some((f) => open(f)) ? h('div', { className: 'lt-save-row' }, h('button', { type: 'button', className: 'perch-btn perch-set-save lt-primary', disabled: saving === g.id, onClick: () => saveGroup(g) }, saving === g.id ? '正在保存…' : '保存'), sec.saved === g.id ? h('span', { className: 'perch-set-ok lt-saved' }, '已保存') : null) : null,
            err ? h('p', { className: 'perch-note perch-error lt-err', role: 'alert' }, err) : null, extraOf(g));
        });
      }
      const gcount = st.schema && Array.isArray(st.schema.groups) ? st.schema.groups.length : 0;
      return h('div', { className: 'perch-inner lt-view' },
        h('header', { className: 'lt-head' },
          h('div', null, h('div', { className: 'lt-eyebrow' }, '环境与运行'), h('h1', { className: 'perch-title' }, '设置'), h('p', { className: 'lt-head-p' }, '调整相处的环境。她的记忆、判断与想法在这里不能编辑。')),
          h('div', { className: 'lt-head-mark' }, (gcount > 0 ? gcount + ' 组 · ' : '') + '可改 / 只读 / 固定')),
        h('div', { className: 'lt-callout gold' }, h('strong', null, '这里没有人格设置'), h('p', null, '模型由 DSH 管理。')),
        mainBody);
    }

    const MAINT_KEYS = ['panel', 'qq', 'bilibili', 'douyin', 'ffmpeg', 'asr', 'voiceprint'], MAINT_LABELS = { panel: '面板', qq: 'QQ 渠道', bilibili: 'B 站', douyin: '抖音', ffmpeg: 'ffmpeg', asr: '语音转写', voiceprint: '声纹' };
    /* ui-026：重启任务跟踪节奏。立刻查第 1 次，running 后每 1500ms 递归一次，最多 21 次（约 30s）仍未完成即超时；测试用假时钟推进。 */
    const MAINT_POLL_MS = 1500, MAINT_POLL_MAX = 21, MAINT_TIMEOUT_MSG = '重启还在进行中，请稍后重新检查。', MAINT_RESTART = { qq: '重启 QQ 渠道', bilibili: '重启 B 站采集器', douyin: '重启抖音采集器' };
    function maintTime(v) {
      if (v === null || v === undefined || v === '') return '';
      let d = null;
      if (typeof v === 'number' && Number.isFinite(v)) d = new Date(v);
      else if (v instanceof Date) d = Number.isFinite(v.getTime()) ? v : null;
      else if (typeof v === 'string') { const t = Date.parse(v); if (Number.isFinite(t)) d = new Date(t); else return v.length > 60 ? v.slice(0, 60) : v; }
      if (!d) return '';
      return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
    }
    function maintHealth(d) {
      const raw = Array.isArray(d.items) ? d.items : [], by = {};
      for (const it of raw) { if (it && typeof it === 'object' && MAINT_KEYS.indexOf(it.key) >= 0) by[it.key] = it; }
      return { checkedAt: d.checkedAt === undefined ? null : d.checkedAt, items: MAINT_KEYS.map((key) => {
        const it = by[key] && typeof by[key] === 'object' ? by[key] : {}, st = typeof it.status === 'string' && Object.prototype.hasOwnProperty.call(SET_HL, it.status) ? it.status : 'unknown';
        return { key, label: typeof it.label === 'string' && it.label !== '' ? it.label : MAINT_LABELS[key], status: st, message: typeof it.message === 'string' ? it.message.slice(0, 200) : '还没检查', checkedAt: it.checkedAt === undefined ? null : it.checkedAt, retryable: st !== 'unknown' && it.retryable === true };
      }) };
    }
    /** 独立维护页（ui-021）：只读自检 + 主人受控重启 + 求助预览；所有数据来自既有 owner 路由。 */
    function MaintenanceView(props) {
      const alive = useRef(true), epoch = useRef(0), hseq = useRef(0), lseq = useRef(0), aseq = useRef(0), cseq = useRef(0), hpseq = useRef(0), dseq = useRef(0), rseq = useRef(0), rlock = useRef(false), rtimer = useRef(null), clock = useRef(false);
      const [st, setSt] = useState({ denied: false, health: null, login: null, assets: null }), [chk, setChk] = useState(false);
      const [help, setHelp] = useState({ open: false, phase: 'idle', steps: [] }), [dg, setDg] = useState({ phase: 'idle', preview: null }), [rst, setRst] = useState({ phase: 'idle', key: '', msg: '' });
      function put(k, v) { setSt((s) => Object.assign({}, s, { [k]: v })); }
      function stopPoll() { if (rtimer.current !== null) { clearTimeout(rtimer.current); rtimer.current = null; } }
      function deny() {
        epoch.current += 1; hseq.current += 1; lseq.current += 1; aseq.current += 1; cseq.current += 1; hpseq.current += 1; dseq.current += 1; rseq.current += 1; rlock.current = false; clock.current = false; stopPoll();
        setChk(false); setSt({ denied: true, health: null, login: null, assets: null }); setHelp({ open: false, phase: 'idle', steps: [] }); setDg({ phase: 'idle', preview: null }); setRst({ phase: 'idle', key: '', msg: '' });
      }
      /** 三项同步刷新（ui-026）：health / login / assets 并行发出、各自更新对应行；任一 denied 走 deny 清空；三项都返回才解除共享 busy，迟到响应按 epoch/seq 丢弃。force=true 供重启终态覆盖进行中的手动刷新。 */
      function loadAll(force) {
        if (clock.current && force !== true) return;
        clock.current = true;
        const e = epoch.current, c = (cseq.current += 1), mh = (hseq.current += 1), ml = (lseq.current += 1), ma = (aseq.current += 1);
        let left = 3;
        const fin = () => { left -= 1; if (left === 0 && alive.current && epoch.current === e && cseq.current === c) { clock.current = false; setChk(false); } };
        setChk(true);
        getJson('/perch/api/health').then((d) => {
          if (!alive.current || epoch.current !== e || hseq.current !== mh) return;
          if (deniedOf(d)) { deny(); return; }
          const nh = d && d.ok === true ? maintHealth(d) : { fail: true };
          put('health', nh);
          // ui-028：新检查结果若使待确认渠道不再可重启，立即清除确认态，避免隐藏确认框仍占 busy 卡住其它按钮/复现旧确认。
          setRst((r) => {
            if (r && r.phase === 'confirm') {
              const it = nh && !nh.fail && Array.isArray(nh.items) ? nh.items.find((x) => x.key === r.key) : null;
              if (!(it && it.retryable === true && (it.status === 'fail' || it.status === 'warn'))) return { phase: 'idle', key: '', msg: '' };
            }
            return r;
          });
          fin();
        });
        getJson('/perch/api/login/status').then((d) => {
          if (!alive.current || epoch.current !== e || lseq.current !== ml) return;
          if (deniedOf(d)) { deny(); return; }
          if (!d || d.ok !== true) { put('login', { fail: true }); fin(); return; }
          const b = d.bilibili && typeof d.bilibili === 'object' ? d.bilibili : {}, y = d.douyin && typeof d.douyin === 'object' ? d.douyin : {};
          put('login', { ok: true, bili: b.loggedIn === true, douyin: y.loggedIn === true }); fin();
        });
        getJson('/perch/api/assets-status').then((d) => {
          if (!alive.current || epoch.current !== e || aseq.current !== ma) return;
          if (deniedOf(d)) { deny(); return; }
          put('assets', !d || d.ok !== true || !Array.isArray(d.items) ? { fail: true } : { ok: true, items: d.items }); fin();
        });
      }
      function loadHelp() {
        const e = epoch.current, mine = (hpseq.current += 1);
        setHelp((s) => ({ open: true, phase: 'busy', steps: s && s.open ? s.steps : [] }));
        getJson('/perch/api/help').then((d) => {
          if (!alive.current || epoch.current !== e || hpseq.current !== mine) return;
          if (deniedOf(d)) { deny(); return; }
          setHelp(d && d.ok === true && Array.isArray(d.steps) ? { open: true, phase: 'ok', steps: d.steps } : { open: true, phase: 'fail', steps: [] });
        });
      }
      function preview() {
        const e = epoch.current, mine = (dseq.current += 1);
        setDg({ phase: 'busy', preview: null });
        getJson('/perch/api/diagnostic-preview').then((d) => {
          if (!alive.current || epoch.current !== e || dseq.current !== mine) return;
          if (deniedOf(d)) { deny(); return; }
          const p = d && d.ok === true && d.preview && typeof d.preview === 'object' ? d.preview : null;
          setDg(p ? { phase: 'ok', preview: p } : { phase: 'fail', preview: null });
        });
      }
      function canRestart(key) {
        if (!SET_RCH.includes(key) || !st.health || st.health.fail) return false;
        const it = st.health.items.find((x) => x.key === key);
        return !!(it && it.retryable === true && (it.status === 'fail' || it.status === 'warn'));
      }
      function askRestart(key) { if (!canRestart(key) || rst.phase === 'running' || rlock.current) return; rseq.current += 1; rlock.current = false; stopPoll(); setRst({ phase: 'confirm', key, msg: '' }); }
      function cancelRestart() { if (rst.phase === 'confirm') setRst({ phase: 'idle', key: '', msg: '' }); }
      /** 跟踪 jobId：立刻查一次，running 则每 MAINT_POLL_MS 递归轮询，到 MAINT_POLL_MAX 次仍未完成即超时；done/failed/未知/非 200 都停止轮询，done/failed 后重查三项。 */
      function trackRestart(key, jobId, e, mine, n) {
        getJson('/perch/api/restart-status?jobId=' + encodeURIComponent(jobId)).then((j) => {
          if (!alive.current || epoch.current !== e || rseq.current !== mine) return;
          if (deniedOf(j)) { deny(); return; }
          const job = j && j.ok === true && j.job && typeof j.job === 'object' ? j.job : null, s = job && job.status;
          if (s === 'running' && n < MAINT_POLL_MAX) {
            rtimer.current = setTimeout(() => { rtimer.current = null; if (alive.current && epoch.current === e && rseq.current === mine) trackRestart(key, jobId, e, mine, n + 1); }, MAINT_POLL_MS);
            return;
          }
          rlock.current = false; rtimer.current = null;
          if (s === 'done') setRst({ phase: 'ok', key, msg: typeof job.message === 'string' && job.message.trim() !== '' ? job.message.trim().slice(0, 200) : '重启完成' });
          else if (s === 'running') { setRst({ phase: 'timeout', key, msg: '' }); return; }
          else setRst({ phase: 'fail', key, msg: '' });
          loadAll(true);
        });
      }
      function confirmRestart(key) {
        if (rlock.current || !canRestart(key) || rst.phase !== 'confirm' || rst.key !== key) return;
        rlock.current = true; const e = epoch.current, mine = (rseq.current += 1);
        stopPoll(); setRst({ phase: 'running', key, msg: '处理中…' });
        postJson('/perch/api/restart', { channelId: key }).then((r) => {
          if (!alive.current || epoch.current !== e || rseq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true || typeof r.jobId !== 'string' || r.jobId === '') { rlock.current = false; setRst({ phase: 'fail', key, msg: '' }); return; }
          trackRestart(key, r.jobId, e, mine, 1);
        });
      }
      useEffect(() => { alive.current = true; loadAll(true); return () => { alive.current = false; epoch.current += 1; hseq.current += 1; lseq.current += 1; aseq.current += 1; cseq.current += 1; hpseq.current += 1; dseq.current += 1; rseq.current += 1; rlock.current = false; clock.current = false; stopPoll(); }; }, []);
      const head = h('header', { className: 'lt-head' }, h('div', null, h('div', { className: 'lt-eyebrow' }, '运行状态'), h('h1', { className: 'perch-title' }, '维护与自检'), h('p', { className: 'lt-head-p' }, '这里检查项目和渠道运行情况。记忆状态仍在记忆图谱页。')), h('div', { className: 'lt-head-mark' }, '检查项目，不评判她'));
      if (st.denied) return h('div', { className: 'perch-inner lt-view lt-maint' }, head, h('p', { className: 'perch-note perch-error lt-maint-deny', role: 'alert' }, DENY_TEXT));
      const hh = st.health, lm = st.login, as = st.assets, items = hh && !hh.fail ? hh.items : [];
      const get = (k) => items.find((x) => x.key === k) || { key: k, label: MAINT_LABELS[k], status: 'unknown', message: '还没检查', checkedAt: null, retryable: false };
      const badge = (text, tone) => h('span', { key: text, className: 'lt-badge lt-badge-' + tone }, text);
      const timeOf = (it) => maintTime(it && it.checkedAt !== undefined && it.checkedAt !== null && it.checkedAt !== '' ? it.checkedAt : hh && hh.checkedAt);
      /* ui-026 红/金分级：健康数据成功时按 status 分级（不看 retryable）；fail→红色失败条（QQ 优先、其余按 items 顺序）；无 fail 才看 warn→淡金注意条；ok/unknown/读取失败不出条。 */
      const pickItem = (s) => hh && !hh.fail ? items.find((it) => it.key === 'qq' && it.status === s) || items.find((it) => it.status === s) || null : null;
      const failItem = pickItem('fail'), warnItem = failItem ? null : pickItem('warn'), alertItem = failItem || warnItem;
      let banner = null;
      if (alertItem) {
        const isFail = !!failItem, at = timeOf(alertItem), msg = alertItem.message && alertItem.message !== '暂时没有更多信息' ? alertItem.message : '';
        const sub = [at ? '最近一次检查 ' + at : '', msg].filter(Boolean).join(' · ') || '暂时没有更多信息';
        const title = isFail ? (alertItem.key === 'qq' ? 'QQ 渠道没有连接' : alertItem.label + '异常') : (alertItem.key === 'qq' ? 'QQ 渠道需要注意' : alertItem.label + '需要注意');
        banner = h('div', { key: 'banner', className: 'lt-banner ' + (isFail ? 'fail' : 'warn') + ' lt-maint-banner', role: isFail ? 'alert' : 'status' },
          h('span', { className: 'lt-banner-icon', 'aria-hidden': 'true' }, isFail ? '!' : 'i'),
          h('div', { className: 'lt-banner-text' }, h('strong', null, title), h('small', null, sub)),
          h('button', { type: 'button', className: 'perch-btn lt-recheck lt-banner-btn', disabled: chk, onClick: () => loadAll() }, '重新检查'));
      }
      let checkBody = null;
      if (!hh) checkBody = h('p', { className: 'perch-note lt-self-load', role: 'status' }, '正在读自检结果…');
      else if (hh.fail) checkBody = h('p', { className: 'perch-note perch-error lt-self-fail', role: 'alert' }, '没读出来，稍后再试');
      else {
        const panel = get('panel'), qq = get('qq'), pb = SET_HL[panel.status] ? SET_HL[panel.status] : SET_HL.unknown;
        const pTone = panel.status === 'ok' ? 'ok' : panel.status === 'warn' ? 'warn' : panel.status === 'fail' ? 'fail' : 'unknown';
        const panelHint = panel.status === 'ok' ? (timeOf(panel) ? '最近检测 ' + timeOf(panel) : panel.message) : panel.message;
        const qTone = qq.status === 'ok' ? 'ok' : qq.status === 'unknown' ? 'unknown' : qq.status === 'warn' ? 'warn' : 'fail', qText = qq.status === 'ok' ? '正常' : qq.status === 'unknown' ? '未知' : qq.status === 'warn' ? SET_HL.warn : '需要处理';
        const qHint = qq.status === 'ok' ? (timeOf(qq) ? '最近检测 ' + timeOf(qq) : qq.message) : qq.message, qBad = qq.status === 'fail' || qq.status === 'warn';
        let lText = '读取中', lTone = 'unknown', lHint = '';
        if (lm && lm.ok) {
          if (lm.bili && lm.douyin) { lText = '已登录'; lTone = 'ok'; }
          else if (!lm.bili && !lm.douyin) { lText = '尚未登录'; lTone = 'warn'; }
          else { lText = '部分登录'; lTone = 'warn'; lHint = 'B 站：' + (lm.bili ? '已登录' : '未登录') + ' · 抖音：' + (lm.douyin ? '已登录' : '未登录'); }
        } else if (lm && lm.fail) {
          const bs = get('bilibili').status, ds = get('douyin').status, sev = bs === 'fail' || ds === 'fail' ? 'fail' : bs === 'warn' || ds === 'warn' ? 'warn' : bs === 'unknown' || ds === 'unknown' ? 'unknown' : 'ok';
          lText = SET_HL[sev]; lTone = sev;
        }
        const assetBadges = ['ffmpeg', 'asr', 'voiceprint'].map((k) => {
          const hi = get(k), nm = k === 'ffmpeg' ? 'ffmpeg' : k === 'asr' ? 'ASR' : '声纹';
          const ai = as && as.ok && Array.isArray(as.items) ? as.items.find((x) => x && x.key === k) : null;
          if (hi.status === 'fail') return badge(nm + ' 异常', 'fail');
          if (ai && typeof ai.available === 'boolean') return ai.available === true ? badge(nm + ' 可用', 'ok') : badge(nm + ' 未安装' + (ai.optional === true ? '（可选）' : ''), 'warn');
          const tn = hi.status === 'ok' ? 'ok' : hi.status === 'warn' ? 'warn' : hi.status === 'fail' ? 'fail' : 'unknown';
          return badge(nm + ' ' + (hi.status === 'ok' ? '可用' : SET_HL[hi.status] ? SET_HL[hi.status] : SET_HL.unknown), tn);
        });
        checkBody = h('div', { className: 'lt-checks' },
          h('div', { className: 'lt-row lt-check-row lt-check-panel' }, h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, 'perch 面板'), panelHint ? h('p', { className: 'lt-hint' }, panelHint) : null), h('div', { className: 'lt-control' }, badge(pb, pTone))),
          h('div', { className: 'lt-row lt-check-row lt-check-qq' }, h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, 'QQ 桥'), qHint ? h('p', { className: 'lt-hint' }, qHint) : null), h('div', { className: 'lt-control' }, badge(qText, qTone), qBad ? h('button', { type: 'button', className: 'perch-btn lt-explain', disabled: help.phase === 'busy', onClick: loadHelp }, '查看说明') : null)),
          h('div', { className: 'lt-row lt-check-row lt-check-login' }, h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, 'B 站 / 抖音登录'), lHint ? h('p', { className: 'lt-hint' }, lHint) : null), h('div', { className: 'lt-control' }, badge(lText, lTone))),
          h('div', { className: 'lt-row lt-check-row lt-check-assets' }, h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, '运行资产')), h('div', { className: 'lt-control lt-asset-badges' }, assetBadges)));
      }
      const checkCard = h('section', { key: 'check', className: 'lt-card lt-selfcheck', 'aria-label': '运行自检' },
        h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'lt-card-h' }, '运行自检'), h('p', { className: 'lt-sub' }, '仅显示可以采取行动的状态')), h('button', { type: 'button', className: 'perch-btn lt-recheck lt-card-recheck', disabled: chk, onClick: () => loadAll() }, '重新检查')),
        checkBody);
      const canQQ = canRestart('qq'), others = ['bilibili', 'douyin'].filter((k) => canRestart(k)), cKey = rst.phase === 'confirm' && canRestart(rst.key) ? rst.key : '', busyR = rst.phase === 'running' || (rst.phase === 'confirm' && cKey !== '');
      const qRow = h('div', { className: 'lt-row lt-restart-row lt-restart-qq' },
        h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, 'QQ 渠道'), h('p', { className: 'lt-hint' }, '重启会短暂断开连接，完成后重新检查状态。')),
        h('div', { className: 'lt-control' }, h('button', { type: 'button', className: 'perch-btn lt-danger lt-restart-qqbtn', disabled: !canQQ || busyR, onClick: () => askRestart('qq') }, '重启 QQ 渠道')));
      const otherRows = others.length === 0
        ? h('div', { className: 'lt-row lt-restart-row lt-restart-others' }, h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, '其它渠道')), h('div', { className: 'lt-control' }, h('button', { type: 'button', className: 'perch-btn lt-subtle lt-no-restart', disabled: true }, '当前无需重启')))
        : others.map((k) => {
          const it = get(k);
          return h('div', { key: k, className: 'lt-row lt-restart-row lt-restart-other' }, h('div', { className: 'lt-rowtext' }, h('div', { className: 'lt-row-title' }, it.label + '渠道'), h('p', { className: 'lt-hint' }, '重启会短暂断开连接，完成后重新检查状态。')), h('div', { className: 'lt-control' }, h('button', { type: 'button', className: 'perch-btn lt-danger lt-restart-otherbtn', disabled: busyR, onClick: () => askRestart(k) }, MAINT_RESTART[k])));
        });
      const confirmPanel = cKey ? h('div', { className: 'lt-restart-panel', role: 'group', 'aria-label': '确认重启' },
        h('p', { className: 'lt-note lt-warn' }, '只会短暂影响' + get(cKey).label + '，不动账本和设置'),
        h('div', { className: 'lt-inline-actions' }, h('button', { type: 'button', className: 'perch-btn lt-primary lt-confirm-restart', onClick: () => confirmRestart(cKey) }, '确认' + MAINT_RESTART[cKey]), h('button', { type: 'button', className: 'perch-btn lt-subtle lt-cancel-restart', onClick: cancelRestart }, '取消'))) : null;
      const rstMsg = rst.phase === 'running' ? '处理中…' : rst.phase === 'ok' ? (rst.msg || '重启完成') : rst.phase === 'fail' ? '重启失败，稍后再试' : rst.phase === 'timeout' ? MAINT_TIMEOUT_MSG : '';
      const rstNode = ['running', 'ok', 'fail', 'timeout'].includes(rst.phase)
        ? h('p', { className: 'lt-note lt-restart-msg lt-restart-status ' + (rst.phase === 'fail' ? 'perch-error' : rst.phase === 'ok' ? 'lt-ok' : 'lt-warn'), role: rst.phase === 'fail' ? 'alert' : 'status' }, rstMsg) : null;
      const recoverCard = h('section', { key: 'recover', className: 'lt-card lt-recover', 'aria-label': '恢复渠道' },
        h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'lt-card-h' }, '恢复渠道'), h('p', { className: 'lt-sub' }, '只重启渠道服务，不改账本与配置。')), h('span', { className: 'lt-perm edit lt-op' }, '运行操作')),
        qRow, otherRows, confirmPanel, rstNode);
      let helpNode = null;
      if (help.open) {
        if (help.phase === 'busy') helpNode = h('p', { className: 'lt-note lt-help-out', role: 'status' }, '正在读…');
        else if (help.phase === 'fail') helpNode = h('p', { className: 'lt-note perch-error lt-help-out', role: 'alert' }, '没读出来，稍后再试');
        else if (help.steps.length === 0) helpNode = h('p', { className: 'lt-note lt-help-out' }, '没有求助步骤');
        else helpNode = h('div', { className: 'lt-help-out lt-help-steps' }, h('h3', { className: 'lt-mini-h' }, '求助步骤'), h('ol', { className: 'lt-steps' }, help.steps.map((s, i) => s && typeof s === 'object' ? h('li', { key: 'hs' + i }, h('b', null, String(s.title == null ? '' : s.title) + '：'), h('span', null, String(s.detail == null ? '' : s.detail))) : null)));
      }
      let dgNode = null;
      if (dg.phase === 'busy') dgNode = h('p', { className: 'lt-note lt-help-out lt-diag-out', role: 'status' }, '正在看…');
      else if (dg.phase === 'fail') dgNode = h('p', { className: 'lt-note perch-error lt-help-out lt-diag-out', role: 'alert' }, '没读出来，稍后再试');
      else if (dg.phase === 'ok') {
        const p = dg.preview || {}, fields = Array.isArray(p.fields) ? p.fields.filter((f) => f && typeof f === 'object') : [], ex = Array.isArray(p.excluded) ? p.excluded.filter((x) => typeof x === 'string' && x !== '') : [];
        const logs = Array.isArray(p.redactedLogs) ? p.redactedLogs.filter((x) => typeof x === 'string') : [], joined = logs.join('\n'), cut = joined.length > 2000, logText = cut ? joined.slice(0, 2000) : joined;
        dgNode = h('div', { className: 'lt-help-out lt-diag-out lt-diag-preview' },
          h('h3', { className: 'lt-mini-h' }, '诊断包预览'),
          h('p', { className: 'lt-note lt-diag-meta' }, '大小：' + aboutBytes(p.sizeBytes) + (typeof p.generatedAt === 'string' && p.generatedAt !== '' ? ' · 生成于 ' + p.generatedAt : '')),
          fields.length === 0 ? h('p', { className: 'lt-note' }, '没有可预览的字段') : h('ul', { className: 'lt-diag-fields' }, fields.map((f, i) => h('li', { key: 'df' + i }, (typeof f.category === 'string' && f.category !== '' ? f.category : '字段') + '：' + (typeof f.key === 'string' ? f.key : '') + ' · ' + (f.present === true ? '有' : '无') + ' · ' + aboutBytes(f.sizeBytes)))),
          h('p', { className: 'lt-note lt-diag-ex' }, '排除项：' + (ex.length > 0 ? ex.map((x) => ABOUT_EXCL[x] || x).join('、') : '无')),
          h('p', { className: 'lt-note lt-diag-logcap' }, '脱敏日志' + (cut ? '（只显示前 2000 字）' : '')),
          logs.length === 0 ? h('p', { className: 'lt-note lt-diag-empty' }, '没有日志') : h('pre', { className: 'lt-diag-log' }, logText),
          cut ? h('p', { className: 'lt-note lt-diag-cut' }, '已截断，只显示前 2000 字') : null);
      }
      const helpCard = h('section', { key: 'help', className: 'lt-card lt-help', 'aria-label': '求助' },
        h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'lt-card-h' }, '求助'), h('p', { className: 'lt-sub' }, '先看清将要分享的内容。'))),
        h('div', { className: 'lt-two lt-help-act' },
          h('button', { type: 'button', className: 'perch-btn lt-help-btn lt-preview', disabled: dg.phase === 'busy', onClick: preview }, '预览诊断包'),
          h('button', { type: 'button', className: 'perch-btn lt-help-btn lt-helpguide', disabled: help.phase === 'busy', onClick: loadHelp }, '查看求助步骤')),
        dgNode, helpNode);
      return h('div', { className: 'perch-inner lt-view lt-maint' }, head, banner, checkCard, recoverCard, helpCard,
        h('div', { key: 'why', className: 'lt-callout gold lt-maint-note' }, h('strong', null, '两种检查分开'), h('p', null, '“记忆状态”查看账本派生事实。“运行自检”查看渠道、进程与依赖是否可用。')));
    }

    const NOTES_FAIL = '没读出来，稍后再试', NOTES_EMPTY = '当前没有待看的便利贴', NOTES_SRC_FAIL = '出处没取到', NOTES_MARK_FAIL = '没标上，稍后再试';
    function noteTimeText(ts) {
      const t = typeof ts === 'string' ? Date.parse(ts) : NaN;
      if (!Number.isFinite(t)) return typeof ts === 'string' && ts !== '' ? ts : '—';
      const d = new Date(t);
      return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
    }
    const NOTE_SRC_KIND = { her: '她说的话', owner: '主人说过的话', other: '别人说过的话', world: '外面看到的事', system: '账本记录' };
    const NOTE_SRC_TYPE = { utterance: '她说的话', heard: '听到的话', do: '做过的事', think: '她的想法', see: '看到的事', leave: '她留给你的话' };
    const NOTE_SRC_CHANNEL = { qq: 'QQ 里的记录', dsh: '会话里的记录', tool: '工具记录', ledger: '账本记录', 'owner-import': '导入的记录' };
    function noteSrcPick(map, v) { const k = typeof v === 'string' ? v.trim().toLowerCase() : ''; return k !== '' && Object.prototype.hasOwnProperty.call(map, k) ? map[k] : ''; }
    function noteSrcLabel(it) {
      const src = it && typeof it === 'object' ? it : {}, inner = src.source && typeof src.source === 'object' ? src.source : {};
      return noteSrcPick(NOTE_SRC_KIND, inner.kind) || noteSrcPick(NOTE_SRC_TYPE, inner.type) || noteSrcPick(NOTE_SRC_TYPE, src.type) || noteSrcPick(NOTE_SRC_CHANNEL, inner.channel) || noteSrcPick(NOTE_SRC_CHANNEL, src.channel) || '账本记录';
    }
    function noteSrcLine(it) {
      const src = it && typeof it === 'object' ? it : {};
      const t = typeof src.ts === 'string' ? Date.parse(src.ts) : (typeof src.ts === 'number' && Number.isFinite(src.ts) ? src.ts : NaN);
      let when = '时间未知';
      if (Number.isFinite(t)) { const d = new Date(t); when = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); }
      return '出处：' + noteSrcLabel(src) + ' · ' + when;
    }
    function notesCard(n, view, mark, toggleSrc) {
      const b = view.bodies[n.id];
      if (!b || typeof b !== 'object') return null;
      const isRead = view.readSet.has(n.id), refs = Array.isArray(n.refs) ? n.refs.filter((x) => typeof x === 'string' && x !== '') : [];
      const exp = !!view.expanded[n.id], src = view.srcById[n.id];
      let srcNode = null;
      if (exp) {
        if (!src) srcNode = h('p', { className: 'perch-notes-src lt-src' }, '正在找出处…');
        else if (src.fail) srcNode = h('p', { className: 'perch-notes-src lt-src' }, NOTES_SRC_FAIL);
        else srcNode = src.items.map((it, i) => h('p', { className: 'perch-notes-src lt-src', key: 's' + i }, noteSrcLine(it)));
      }
      if (isRead) return h('li', { className: 'perch-notes-item lt-read-entry', key: n.id }, h('p', { className: 'lt-read-body' }, typeof b.body === 'string' ? b.body : ''), b.truncated === true ? h('p', { className: 'lt-clip' }, '仅显示部分原文') : null);
      return h('li', { className: 'perch-notes-item lt-note', key: n.id },
        h('div', { className: 'lt-note-top' }, h('span', null, '留给你'), h('time', { className: 'perch-notes-ts', dateTime: typeof n.ts === 'string' ? n.ts : undefined }, noteTimeText(n.ts))),
        h('p', { className: 'perch-notes-body lt-note-body' }, typeof b.body === 'string' ? b.body : ''),
        b.truncated === true ? h('p', { className: 'lt-clip' }, '仅显示部分原文') : null,
        h('p', { className: 'lt-note-meta' }, '来源：账本记录 · 留言', h('span', { className: 'lt-dot', 'aria-hidden': 'true' }, '　'), '状态：还没读'),
        h('div', { className: 'perch-notes-act lt-note-act' },
          h('button', { type: 'button', className: 'perch-btn perch-notes-read-btn lt-primary', onClick: () => mark(n.id) }, '读过了'),
          refs.length > 0 ? h('button', { type: 'button', className: 'perch-btn perch-notes-src-btn lt-subtle', 'aria-expanded': exp, onClick: () => toggleSrc(n, exp) }, exp ? '收起出处' : '查看出处') : null),
        srcNode);
    }
    function NotesView(props) {
      const api = props.api || {};
      const alive = useRef(true), seq = useRef(0);
      const [view, setView] = useState({ busy: true, expanded: {}, srcById: {} });
      function deny() { seq.current += 1; setView({ busy: false, denied: true, expanded: {}, srcById: {} }); }
      function load() {
        const mine = seq.current + 1; seq.current = mine;
        setView({ busy: true, expanded: {}, srcById: {} });
        (async () => {
          let r;
          try { r = await api.fetchOwnerNotes(); } catch { r = null; }
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true) { setView({ busy: false, fail: true, expanded: {}, srcById: {} }); return; }
          const notes = Array.isArray(r.notes) ? r.notes.filter((n) => n && typeof n.id === 'string' && n.id !== '') : [], read = Array.isArray(r.read) ? r.read.filter((x) => typeof x === 'string') : [];
          let b = { ok: true, byId: {} };
          if (notes.length > 0) {
            try { b = await api.fetchBodies(notes.map((n) => n.id)); } catch { b = { ok: false }; }
            if (!alive.current || seq.current !== mine) return;
          }
          if (deniedOf(b)) { deny(); return; }
          if (!b || b.ok !== true || !b.byId || typeof b.byId !== 'object') { setView({ busy: false, fail: true, expanded: {}, srcById: {} }); return; }
          setView({ busy: false, notes, bodies: b.byId, read, expanded: {}, srcById: {}, markErr: '' });
        })();
      }
      useEffect(() => { alive.current = true; load(); return () => { alive.current = false; seq.current += 1; }; }, []);
      function mark(id) {
        (async () => {
          let r;
          try { r = await api.markNoteRead(id); } catch { r = null; }
          if (!alive.current) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true) { setView((v) => Object.assign({}, v, { markErr: NOTES_MARK_FAIL })); return; }
          setView((v) => { const read = Array.isArray(r.read) ? r.read : (v.read.indexOf(id) >= 0 ? v.read : v.read.concat(id)); return Object.assign({}, v, { read, markErr: '' }); });
        })();
      }
      function toggleSrc(n, isOpen) {
        const id = n.id;
        if (isOpen) { setView((v) => { const e = Object.assign({}, v.expanded); delete e[id]; return Object.assign({}, v, { expanded: e }); }); return; }
        setView((v) => Object.assign({}, v, { expanded: Object.assign({}, v.expanded, { [id]: true }) }));
        if (view.srcById[id]) return;
        const mine = seq.current;
        (async () => {
          let r;
          try { r = await api.fetchSources(n.refs); } catch { r = { ok: false }; }
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          const items = r && r.ok === true && Array.isArray(r.items) ? r.items : null;
          const rec = items && items.length > 0 ? { items } : { fail: true };
          setView((v) => Object.assign({}, v, { srcById: Object.assign({}, v.srcById, { [id]: rec }) }));
        })();
      }
      let content, readCol;
      if (view.busy) content = h('p', { className: 'lt-note-msg perch-note' }, '正在读…');
      else if (view.denied) content = h('p', { className: 'lt-note-msg perch-note perch-error', role: 'alert' }, DENY_TEXT);
      else if (view.fail) content = h('p', { className: 'lt-note-msg perch-note perch-error', role: 'alert' }, NOTES_FAIL);
      else {
        const notes = Array.isArray(view.notes) ? view.notes : [], readSet = new Set(view.read || []);
        const seen = { readSet, expanded: view.expanded || {}, srcById: view.srcById || {}, bodies: view.bodies || {} };
        const newRows = [], readRows = [];
        for (const n of notes) {
          const card = notesCard(n, seen, mark, toggleSrc);
          if (!card) continue;
          (readSet.has(n.id) ? readRows : newRows).push(card);
        }
        content = newRows.length === 0 ? h('p', { className: 'lt-note-empty audit-empty perch-empty' }, NOTES_EMPTY) : h('ul', { className: 'perch-notes-list lt-note-list' }, newRows);
        readCol = readRows.length === 0 ? h('p', { className: 'audit-empty lt-read-empty' }, '这次还没有读过留言') : h('ul', { className: 'perch-notes-list lt-read-list' }, readRows);
      }
      return h('div', { className: 'perch-inner lt-view' },
        h('header', { className: 'lt-head' },
          h('div', null, h('div', { className: 'lt-eyebrow' }, '只读留言'), h('h1', { className: 'perch-title' }, '便利贴'), h('p', { className: 'lt-head-p' }, '她留给你的话，内容直接来自账本，不在这里改写。')),
          h('div', { className: 'lt-head-mark' }, '没有正在进行的对话时，她留给你的话会出现在这里。')),
        h('div', { className: 'lt-callout' }, h('strong', null, '这和投递到 QQ 的话不同'), h('p', null, '这里显示的是没有活跃对话时留下的留言。她在主人 QQ 私聊里的直接发言照常留在原会话。')),
        view.markErr ? h('p', { className: 'perch-note perch-error lt-err', role: 'alert' }, view.markErr) : null,
        view.fail ? h('button', { type: 'button', className: 'perch-btn perch-notes-retry lt-subtle', onClick: load }, '再试一次') : null,
        h('div', { className: 'lt-notes-grid' },
          h('section', { className: 'perch-notes-sec perch-notes-new' }, h('h2', { className: 'perch-notes-h lt-sr' }, '还没读的'), content),
          h('aside', { className: 'perch-notes-sec perch-notes-read' }, h('h3', { className: 'perch-notes-h' }, '读过的留言'),
            h('p', { className: 'lt-read-quiet' }, '已读状态保存在本地 notes-read.json，关闭页面或重启后仍然保留；按账本重新读取留言。'), readCol)),
        h('section', { className: 'lt-card lt-note-why' }, h('h2', { className: 'lt-card-h' }, '显示与消失'),
          h('div', { className: 'lt-why-row' }, h('div', { className: 'lt-row-title' }, '显示条件'), h('p', null, '没有正在进行的对话时，她留给你的话会出现在这里；查询结果不再符合时消失。')),
          h('div', { className: 'lt-why-row' }, h('div', { className: 'lt-row-title' }, '读过标记'), h('p', null, '点“读过了”后移入“读过的留言”，已读状态记在本地 notes-read.json，重启后保留；不写账本、不写硬盘，也不删除留言。')),
          h('div', { className: 'lt-why-row' }, h('div', { className: 'lt-row-title' }, '何时消失'), h('p', null, '源记录被删除、撤权，或派生查询确认不再符合留话条件时消失。点“读过了”不删除留言。'))));
    }

    const DM_FAIL = '没读出来，稍后再试', DM_DENY = DENY_TEXT, DM_EMPTY = '没找到符合条件的记录', DM_NO_AUDIT = '还没有查看记录', DM_NONE = '未筛选';
    const DM_KEYS = ['from', 'to', 'person', 'keyword'], DM_LAB = { from: '从', to: '到', person: '人物', keyword: '关键词' };
    function dmFilterPersonName(person, aliases) {
      const raw = typeof person === 'string' ? person.trim() : '';
      if (raw === '') return '未命名人物';
      const a = aliases && typeof aliases === 'object' ? aliases : {};
      if (Object.prototype.hasOwnProperty.call(a, raw)) return raw;
      const id = raw.indexOf('person:') === 0 ? raw.slice(7) : raw;
      return displayName(id, a);
    }
    function dmFiltersText(flt, aliases) {
      const f = flt && typeof flt === 'object' ? flt : {}, out = [];
      for (const k of DM_KEYS) if (typeof f[k] === 'string' && f[k] !== '') out.push(DM_LAB[k] + '：' + (k === 'person' ? dmFilterPersonName(f[k], aliases) : f[k]));
      return out.length > 0 ? out.join('；') : DM_NONE;
    }
    function DmView(props) {
      const api = props.api || {};
      const alive = useRef(true), seq = useRef(0), aseq = useRef(0), dseq = useRef(0);
      const [f, setF] = useState({ from: '', to: '', person: '', keyword: '' });
      const [view, setView] = useState({ phase: 'idle', items: [], count: 0, cursor: null, filters: {}, paging: false, moreErr: false });
      const [audit, setAudit] = useState({ phase: 'idle', records: [], total: 0 });
      const [confirmAll, setConfirmAll] = useState(false);
      const [auditBusy, setAuditBusy] = useState(false);
      const [auditMsg, setAuditMsg] = useState('');
      const [aliases, setAliases] = useState({});
      function loadCatalog() {
        if (typeof api.fetchCatalog !== 'function') return;
        (async () => {
          let r; try { r = await api.fetchCatalog(); } catch { r = null; }
          if (!alive.current) return;
          if (!r || r.ok !== true || !r.aliases || typeof r.aliases !== 'object' || Array.isArray(r.aliases)) return;
          setAliases(Object.assign({}, r.aliases));
        })();
      }
      function deny() {
        seq.current += 1; aseq.current += 1; dseq.current += 1;
        setView({ phase: 'deny', items: [], count: 0, cursor: null, filters: {}, paging: false, moreErr: false });
        setAudit({ phase: 'deny', records: [], total: 0 });
        setConfirmAll(false); setAuditBusy(false); setAuditMsg('');
      }
      function loadAudit() {
        const mine = (aseq.current += 1); setConfirmAll(false);
        setAudit({ phase: 'busy', records: [], total: 0 });
        (async () => {
          let r; try { r = await api.fetchOwnerDmAudit(); } catch { r = null; }
          if (!alive.current || aseq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true || !Array.isArray(r.records)) { setAudit({ phase: 'fail', records: [], total: 0 }); return; }
          setAudit({ phase: 'ok', records: r.records, total: num(r.total) });
        })();
      }
      function submit() {
        const mine = (seq.current += 1);
        const flt = {};
        for (const k of DM_KEYS) { const v = f[k]; if (typeof v === 'string' && v.trim() !== '') flt[k] = v.trim(); }
        setConfirmAll(false); setAuditMsg('');
        setView({ phase: 'busy', items: [], count: 0, cursor: null, filters: flt, paging: false, moreErr: false });
        (async () => {
          let r; try { r = await api.fetchOwnerDm(flt); } catch { r = null; }
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true || !Array.isArray(r.items)) { setView({ phase: 'fail', items: [], count: 0, cursor: null, filters: flt, paging: false, moreErr: false }); return; }
          const cur = typeof r.cursor === 'string' && r.cursor !== '' ? r.cursor : null;
          setView({ phase: 'ok', items: r.items.slice(), count: num(r.count), cursor: cur, filters: flt, paging: false, moreErr: false });
          loadAudit();
        })();
      }
      function more() {
        if (view.phase !== 'ok' || !view.cursor || view.paging) return;
        const mine = (seq.current += 1), cursor = view.cursor, flt = view.filters;
        setView((v) => Object.assign({}, v, { paging: true, moreErr: false }));
        (async () => {
          let r; try { r = await api.fetchOwnerDm(Object.assign({}, flt, { cursor })); } catch { r = null; }
          if (!alive.current || seq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true || !Array.isArray(r.items)) { setView((v) => Object.assign({}, v, { paging: false, moreErr: true })); return; }
          const cur = typeof r.cursor === 'string' && r.cursor !== '' ? r.cursor : null;
          setView((v) => Object.assign({}, v, { phase: 'ok', items: v.items.concat(r.items), count: num(r.count), cursor: cur, paging: false, moreErr: false }));
        })();
      }
      function del(payload) {
        if (auditBusy) return;
        const mine = (dseq.current += 1);
        setAuditBusy(true); setAuditMsg('');
        (async () => {
          let r; try { r = await api.deleteOwnerDmAudit(payload); } catch { r = null; }
          if (!alive.current || dseq.current !== mine) return;
          if (deniedOf(r)) { deny(); return; }
          if (!r || r.ok !== true) { setAuditBusy(false); setAuditMsg(DM_FAIL); return; }
          setConfirmAll(false); setAuditBusy(false);
          loadAudit();
        })();
      }
      useEffect(() => { alive.current = true; loadAudit(); loadCatalog(); return () => { alive.current = false; seq.current += 1; aseq.current += 1; dseq.current += 1; }; }, []);
      const input = (k, ph) => h('label', { className: 'perch-dm-field lt-dm-field lt-dm-' + k, key: k },
        h('span', null, DM_LAB[k]),
        h('input', { type: 'text', name: k, className: 'perch-dm-in lt-in', value: typeof f[k] === 'string' ? f[k] : '', placeholder: ph, onChange: (e) => { const v = e && e.target ? e.target.value : ''; setF((x) => Object.assign({}, x, { [k]: typeof v === 'string' ? v : '' })); } }));
      let content;
      if (view.phase === 'idle') content = h('p', { className: 'perch-note audit-empty lt-dm-hint' }, '填好条件后点「查看」');
      else if (view.phase === 'busy') content = h('p', { className: 'perch-note lt-dm-hint' }, '正在读…');
      else if (view.phase === 'deny') content = h('p', { className: 'perch-note perch-error', role: 'alert' }, DM_DENY);
      else if (view.phase === 'fail') content = h('p', { className: 'perch-note perch-error lt-dm-hint', role: 'alert' }, DM_FAIL);
      else {
        const items = Array.isArray(view.items) ? view.items : [];
        if (items.length === 0) content = h('p', { className: 'perch-note perch-dm-empty audit-empty' }, DM_EMPTY);
        else {
          const rows = [];
          for (let i = 0; i < items.length; i += 1) {
            const it = items[i];
            if (!it || typeof it !== 'object') continue;
            rows.push(h('li', { className: 'perch-dm-item', key: 'dm-' + i },
              h('p', { className: 'perch-dm-meta' }, noteTimeText(it.ts)),
              h('p', { className: 'perch-dm-person' }, '人物：' + displayName(typeof it.personRef === 'string' ? it.personRef : '', aliases)),
              h('p', { className: 'perch-dm-body' }, typeof it.body === 'string' ? it.body : '')));
          }
          content = h('div', null,
            h('p', { className: 'perch-note perch-dm-count lt-dm-count' }, '共 ' + num(view.count) + ' 条，已加载 ' + items.length + ' 条'),
            h('div', { className: 'lt-dm-thead', 'aria-hidden': 'true' }, h('span', null, '时间'), h('span', null, '人物'), h('span', null, '私聊正文')),
            h('ul', { className: 'perch-dm-list lt-dm-list' }, rows),
            view.moreErr ? h('p', { className: 'perch-note perch-error', role: 'alert' }, DM_FAIL) : null,
            view.cursor ? h('button', { type: 'button', className: 'perch-btn perch-dm-more lt-subtle', disabled: view.paging === true, onClick: more }, view.paging ? '正在读…' : '下一页') : null);
        }
      }
      let auditBody;
      if (audit.phase === 'idle' || audit.phase === 'busy') auditBody = h('p', { className: 'perch-note' }, '正在读…');
      else if (audit.phase === 'deny') auditBody = h('p', { className: 'perch-note perch-error', role: 'alert' }, DM_DENY);
      else if (audit.phase === 'fail') auditBody = h('p', { className: 'perch-note perch-error', role: 'alert' }, DM_FAIL);
      else {
        const recs = Array.isArray(audit.records) ? audit.records : [];
        if (recs.length === 0) auditBody = h('p', { className: 'perch-note perch-dm-audit-empty audit-empty' }, DM_NO_AUDIT);
        else {
          const arows = [];
          for (let i = 0; i < recs.length; i += 1) {
            const rec = recs[i];
            if (!rec || typeof rec !== 'object') continue;
            const idx = typeof rec.index === 'number' ? rec.index : i;
            arows.push(h('li', { className: 'perch-dm-audit-item', key: 'a-' + i },
              h('p', { className: 'perch-dm-meta' }, noteTimeText(rec.at)),
              h('p', { className: 'perch-dm-audit-filter' }, dmFiltersText(rec.filters, aliases)),
              h('p', { className: 'perch-dm-audit-count' }, '结果 ' + num(rec.resultCount) + ' 条'),
              h('button', { type: 'button', className: 'perch-btn perch-dm-audit-del lt-subtle', disabled: auditBusy, onClick: () => del({ indexes: [idx] }) }, '删除')));
          }
          auditBody = h('div', null,
            h('div', { className: 'lt-dm-ahead', 'aria-hidden': 'true' }, h('span', null, '查看时间'), h('span', null, '筛选条件'), h('span', null, '结果条数'), h('span', null, '')),
            h('ul', { className: 'perch-dm-audit-list' }, arows),
            h('div', { className: 'perch-actions lt-audit-act' },
              h('button', { type: 'button', className: 'perch-btn perch-dm-audit-clear lt-subtle', disabled: auditBusy, onClick: () => { if (confirmAll) del({ all: true }); else setConfirmAll(true); } }, confirmAll ? '确认删除全部' : '删除全部'),
              confirmAll ? h('button', { type: 'button', className: 'perch-btn perch-dm-audit-cancel lt-subtle', onClick: () => setConfirmAll(false) }, '取消') : null),
            confirmAll ? h('p', { className: 'perch-note perch-warn' }, '再点一次确认删除全部查看记录') : null);
        }
      }
      const denied = view.phase === 'deny' || audit.phase === 'deny';
      return h('div', { className: 'perch-inner lt-view' },
        h('header', { className: 'lt-head' },
          h('div', null, h('div', { className: 'lt-eyebrow' }, '主人专用 · 只读'), h('h1', { className: 'perch-title' }, '主动查阅私聊'), h('p', { className: 'lt-head-p' }, '只供主人查阅。筛选和阅读不会进入她的上下文，也不会作为她之后回答时的引用。')),
          h('div', { className: 'lt-head-mark' }, '可信宿主权限校验')),
        denied ? h('section', { className: 'lt-card gate lt-gate' },
          h('div', { className: 'lt-gate-icon', 'aria-hidden': 'true' }, '⌑'), h('h2', null, DM_DENY),
          h('p', null, '只供主人查阅。需要可信宿主确认主人身份后，才能读取私聊记录。'),
          h('p', { className: 'lt-foot' }, '页面不接受自己填写的身份或实例。')) : h('div', null,
          h('div', { className: 'lt-callout red' }, h('strong', null, '单独的只读查阅区'), h('p', null, '查询先按当前主人权限过滤，再按时间、人物和关键词筛选。未授权记录不参与结果、计数或空状态。')),
          h('section', { className: 'lt-card perch-dm-filter lt-card-pad' },
            h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-dm-h lt-card-h' }, '筛选记录'), h('p', { className: 'lt-sub' }, '执行查询后记录本次查阅元数据，不记录正文。')), h('span', { className: 'lt-badge lt-badge-ok' }, '按主人权限过滤')),
            h('div', { className: 'lt-dm-fields' }, input('from', '起始日期或时间'), input('to', '结束日期或时间'), input('person', '人物'), input('keyword', '搜索词')),
            h('div', { className: 'lt-dm-act' },
              h('button', { type: 'button', className: 'perch-btn perch-dm-query lt-primary', onClick: submit }, '查看'),
              h('button', { type: 'button', className: 'perch-btn perch-dm-reset lt-subtle', onClick: () => setF({ from: '', to: '', person: '', keyword: '' }) }, '清空'))),
          h('section', { className: 'lt-card perch-dm-res' },
            h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-dm-h lt-card-h' }, '查阅结果'), h('p', { className: 'lt-sub' }, '提交筛选条件后显示可见记录')), h('span', { className: 'lt-badge' }, '正文不进入记忆')),
            content),
          h('section', { className: 'lt-card perch-dm-card perch-dm-audit' },
            h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-dm-h lt-card-h' }, '查看记录'), h('p', { className: 'lt-sub' }, '记录保留 90 天，只记时间、筛选条件和结果条数。')), h('span', { className: 'lt-badge' }, '仅主人可看')),
            auditBody,
            auditMsg ? h('p', { className: 'perch-note perch-error', role: 'alert' }, auditMsg) : null,
            h('p', { className: 'lt-foot' }, '记录只用于核对本次查阅，不写入她的账本，也不进入她的上下文。'))));
    }

    // Shared by the mounted perch views. No listeners before mount or after last release.
    function localLight(now) {
      const hour = now.getHours();
      const scene = hour < 6 || hour >= 19 ? 'lake' : hour < 8 ? 'dawn' : hour < 17 ? 'day' : 'dusk';
      const greeting = hour < 5 ? '夜深了' : hour < 9 ? '早上好' : hour < 12 ? '上午好'
        : hour < 14 ? '中午好' : hour < 18 ? '下午好' : hour < 19 ? '暮色正好' : '夜色正好';
      const date = ymd(now);
      return { date, scene, greeting, day: (now.getMonth()+1)+' 月 '+now.getDate()+' 日', week: now.getDay() };
    }
    const lightListeners = new Set();
    let releaseLight = null;
    function useLight(part) {
      const read = () => { const t = localLight(new Date()); return part ? t[part] : t; };
      const [value, set] = useState(read);
      useEffect(() => {
        let last = value;
        const update = () => {
          const next = read();
          if (part ? last === next : last.date === next.date && last.scene === next.scene && last.greeting === next.greeting) return;
          last = next;
          set(next);
        };
        lightListeners.add(update);
        if (!releaseLight) {
          const doc = typeof document === 'object' ? document : null;
          const win = typeof window === 'object' ? window : null;
          const sync = () => { if (!doc?.hidden) lightListeners.forEach(fn => fn()); };
          const timer = typeof setInterval === 'function' ? setInterval(sync, 30000) : null;
          doc?.addEventListener?.('visibilitychange', sync);
          win?.addEventListener?.('pageshow', sync);
          win?.addEventListener?.('focus', sync);
          releaseLight = () => {
            if (timer !== null) clearInterval(timer);
            doc?.removeEventListener?.('visibilitychange', sync);
            win?.removeEventListener?.('pageshow', sync);
            win?.removeEventListener?.('focus', sync);
            releaseLight = null;
          };
        }
        update();
        return () => { lightListeners.delete(update); if (!lightListeners.size) releaseLight(); };
      }, [part]);
      return value;
    }
    function LightPicture({ url, className }) {
      // Keep the loaded picture under the incoming image only during an actual change.
      const [base, setBase] = useState('');
      const [failed, setFailed] = useState('');
      const current = useRef(null);
      const motion = useRef(null);
      useEffect(() => () => { motion.current?.cancel(); }, []);
      function loaded(e) {
        const img = e.currentTarget;
        if (img !== current.current) return;
        setFailed('');
        const finish = () => {
          if (img !== current.current) return;
          motion.current = null;
          setBase(url);
        };
        const reduce = img.closest('[data-light="lite"]') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        motion.current?.cancel();
        img.style.opacity = '1';
        if (!base || base === url || !img.animate || reduce) return finish();
        const anim = img.animate([{opacity:0},{opacity:1}], {duration:1050,easing:'ease-in-out'});
        motion.current = anim;
        anim.onfinish = finish;
      }
      const image = (src, extra) => h('img', { key:src, src, className, alt:'', draggable:false, ...extra });
      return h(React.Fragment, null,
        image(url, { ref:current, onLoad:loaded, onError:e => { if (e.currentTarget === current.current) setFailed(url); }, style:{ visibility:failed === url ? 'hidden' : undefined, opacity:base && base !== url ? 0 : 1 } }),
        base && url !== base ? image(base, { 'aria-hidden':true, style:{zIndex:-3} }) : null);
    }
    function atmosphere(page, scene) {
      if (page === 'map') return null;
      const isBook = ['overview','relations','status','entities'].includes(page);
      const name = isBook ? 'feather' : scene;
      return h('div', { className:'pl-air', 'aria-hidden':true },
        h('div', { className:'pl-land' },
          h(LightPicture, { key:isBook ? 'book' : 'shore', className:'pl-art', url:'/perch/assets?name='+name+'.webp' })));
    }

    const HOME_CSS = `.perch-app.ph-home{height:100%;width:100%;padding:0;background:#081729;color:#fff3dc;container:perchhome / size;overflow:auto;font:16px/1.6 "Noto Sans SC","Source Han Sans SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif} .perch-app.ph-home *{box-sizing:border-box} .perch-app.ph-home .ph-frame{isolation:isolate;position:relative;min-height:max(100%,420px);overflow:hidden;--hh:clamp(76px,11.9cqh,142px)} .perch-app.ph-home .ph-view{display:block;position:absolute;inset:0;width:100%;height:100%;max-width:none;object-fit:cover;object-position:76% 46%;pointer-events:none;z-index:-2} .perch-app.ph-home .ph-frame:before{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(#061424ad,transparent 24%),linear-gradient(90deg,#08172999,#08172955 32%,transparent 68%)} .perch-app.ph-home header{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:var(--hh);padding:0 4.25cqw;font-size:clamp(15px,1.34cqw,19px);letter-spacing:.065em} .perch-app.ph-home .ph-logo{width:clamp(116px,11.4cqw,190px);height:auto} .perch-app.ph-home nav,.perch-app.ph-home .ph-tools{display:flex;align-items:center;gap:clamp(15px,3.4cqw,68px)} .perch-app.ph-home .ph-tools{justify-self:end;gap:1.65cqw} .perch-app.ph-home button{cursor:pointer;color:#c1d6e1;min-height:44px;line-height:1.5;border:0;padding:0 4px;letter-spacing:inherit;font:inherit;background:transparent;white-space:nowrap} .perch-app.ph-home button:focus-visible{outline:2px solid #bce6dd;outline-offset:3px} .perch-app.ph-home header button:hover,.perch-app.ph-home button[aria-current]{color:#ffda9e} .perch-app.ph-home button[aria-current]{position:relative} .perch-app.ph-home button[aria-current]:after{content:'';position:absolute;bottom:0;left:calc(50% - 19px);width:38px;height:8px;background:#ffda9e;clip-path:polygon(0 42%,39% 42%,50% 0,61% 42%,100% 42%,100% 58%,61% 58%,50% 100%,39% 58%,0 58%)} .perch-app.ph-home .ph-main{margin-left:7.6cqw;padding:clamp(35px,calc(31cqh - var(--hh)),36cqh) 0 44px;max-width:49cqw} .perch-app.ph-home .ph-date{display:flex;align-items:center;gap:1em;color:#ffdfad;letter-spacing:.13em;font-size:clamp(14px,1.4cqw,21px)} .perch-app.ph-home .ph-date i{width:2em;height:1px;background:currentColor;opacity:.6} .perch-app.ph-home h1{font:500 clamp(56px,min(7.2cqw,10.3cqh),116px)/1.25 "Noto Serif SC","Source Han Serif SC",SimSun,serif;margin:clamp(20px,4.2cqh,58px) 0 clamp(38px,7.2cqh,98px) -.05em;letter-spacing:.075em;color:#fff3dc;text-shadow:0 2px 24px #08172966} .perch-app.ph-home h1.ph-night{font-family:"Noto Sans SC","Microsoft YaHei",sans-serif;font-weight:300;letter-spacing:.11em} .perch-app.ph-home .ph-action{display:inline-flex;align-items:center;gap:30px;padding:0 1.4em;height:clamp(48px,6.9cqh,64px);font-size:clamp(15px,1.5cqw,18px);letter-spacing:.065em;border-radius:999px;color:#081729;background:#ffda9e} .perch-app.ph-home .ph-action:hover{filter:brightness(1.07)} .perch-app.ph-home .ph-action:disabled{cursor:wait} .perch-app.ph-home p{font-size:15px;overflow-wrap:anywhere;color:#d8e8ef;margin:14px 0;text-shadow:0 1px 5px #04121f} .perch-app.ph-home p[role=alert]{color:#ffcec0;background:#3e2327e6;padding:6px 12px;border-radius:8px} @container perchhome (max-width:760px){ .perch-app.ph-home header{grid-template-columns:1fr auto;grid-template-rows:62px 46px;height:108px;width:100%;min-width:0} .perch-app.ph-home .ph-logo{width:105px} .perch-app.ph-home nav{grid-row:2;grid-column:1/-1;justify-content:space-between;gap:0;min-width:0} .perch-app.ph-home .ph-main{padding-top:clamp(20px,5cqh,50px);margin-left:7cqw;max-width:86cqw} .perch-app.ph-home h1{font-size:clamp(32px,min(10.5cqw,8cqh),65px);margin:14px 0 26px} .perch-app.ph-home .ph-view{height:78%;top:auto;object-position:80% 50%;mask-image:linear-gradient(transparent,#000 32%)} .perch-app.ph-home .ph-frame:before{background:linear-gradient(#081729 18%,#081729aa 35%,transparent 62%)} } @container perchhome (max-width:320px){.perch-app.ph-home header{font-size:13px} .perch-app.ph-home .ph-logo{width:78px}} @container perchhome (min-aspect-ratio:2/1){.perch-app.ph-home .ph-view{width:200cqh;left:auto;mask-image:linear-gradient(90deg,transparent,#000 30%)}}`;

function createPerchHome(React,asset) {
  const h=React.createElement;
  return function PerchHome({entry,busy,error,hostWarn,onContinue,setPage,stopText}) {
    const {day,week,scene,greeting}=useLight();
    const chat=entry?.ok===true && entry.mode==='continue';
    const hint=error||(!entry?'正在看看…':chat?'':entry.ok&&entry.mode==='first'?'还没有会话':stopText?.[entry.reason]||'暂时打不开');
    const go=(key,text)=>h('button',{type:'button',onClick:()=>setPage(key),'aria-current':key==='home'?'page':undefined},text);
    return h('div',{className:'perch-app ph-home','data-scene':scene},
      h('section',{className:'ph-frame','aria-label':'perch 首页'},
        h(LightPicture,{className:'ph-view',url:asset(scene+'.webp')}),
        h('header',null,h('img',{src:asset('wordmark.svg'),alt:'perch',className:'ph-logo'}),
          h('nav',{'aria-label':'页面'},go('home','首页'),go('today','今天'),go('map','记忆图谱'),go('graph','星图')),
          h('div',{className:'ph-tools'},go('notes','便利贴'),go('settings','设置'))),
        h('div',{className:'ph-main'},
          hostWarn?h('p',{role:'alert'},hostWarn):null,
          h('div',{className:'ph-date'},day,h('i',null),'星期'+'日一二三四五六'[week]),
          h('h1',{className:scene==='lake'?'ph-night':''},greeting),
          h('button',{type:'button',className:'ph-action',disabled:chat&&busy,onClick:chat?onContinue:()=>setPage('today')},
            chat?(busy?'正在看看…':'继续聊天'):'看看今天',h('span',{'aria-hidden':true},'↗')),
          hint?h('p',{role:error?'alert':'status'},hint):null)));
  };
}
    const PerchHome = createPerchHome(React, file => '/perch/assets?name=' + encodeURIComponent(file));

    function PerchApp(props) {
      const api = (props && props.api) || {};
      const [page, setPage] = useState('home');
      const [entry, setEntry] = useState(null);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const [hostWarn, setHostWarn] = useState('');

      useEffect(() => {
        let alive = true;
        Promise.resolve(api.fetchEntry ? api.fetchEntry() : null).then((r) => { if (alive) setEntry(r || { ok: false }); }, () => { if (alive) setEntry({ ok: false }); });
        return () => { alive = false; };
      }, []);
      useEffect(() => {
        let alive = true;
        Promise.resolve(getJson('/perch/api/host-compat')).then((d) => {
          if (!alive || !d || d.compatible !== false) return;
          const labels = Array.isArray(d.missing) ? d.missing.map((m) => m && typeof m.label === 'string' ? m.label : '').filter((s) => s !== '') : [];
          setHostWarn('宿主版本不兼容/缺某能力：' + labels.join('、'));
        }, () => {});
        return () => { alive = false; };
      }, []);

      async function onContinue() {
        setBusy(true); setError('');
        try {
          const r = await api.fetchEntry();
          setEntry(r || { ok: false });
          const ok = r && r.ok === true && r.mode === 'continue' && r.target && r.target.sessionId && api.openSession(r.target.sessionId);
          if (!ok) setError('现在没法继续，稍后再试');
        } catch { setEntry({ ok: false }); setError('现在没法继续，稍后再试'); }
        setBusy(false);
      }

      const rdNav = { onToday: () => setPage('today'), onOverview: () => setPage('overview'), onRelations: () => setPage('relations'), onStatus: () => setPage('status'), onEntities: () => setPage('entities') };
      if (page === 'today') return h(FirstShell, { page, setPage }, h(TodayView, { api, onBack: () => setPage('home'), onMap: () => setPage('map'), onDiary: () => setPage('diary'), ...rdNav }));
      if (page === 'diary') return h(FirstShell, { page, setPage }, h(DiaryView, { api, onBack: () => setPage('map'), onHome: () => setPage('home'), ...rdNav }));
      if (page === 'map') return h(FirstShell, { page, setPage }, h(MapView, { onHome: () => setPage('home'), onOverview: () => setPage('overview'), onRelations: () => setPage('relations'), onStatus: () => setPage('status'), onEntities: () => setPage('entities'), onGraph: () => setPage('graph') }));
      if (page === 'entities') return h(FirstShell, { page, setPage }, h(EntitiesView, { api, onBack: () => setPage('map'), onHome: () => setPage('home'), ...rdNav }));
      if (page === 'overview') return h(FirstShell, { page, setPage }, h(OverviewView, { api, onBack: () => setPage('map'), onHome: () => setPage('home'), ...rdNav }));
      if (page === 'relations') return h(FirstShell, { page, setPage }, h(RelationsView, { api, onBack: () => setPage('map'), onHome: () => setPage('home'), ...rdNav }));
      if (page === 'status') return h(FirstShell, { page, setPage }, h(MemoryStatusView, { api, onBack: () => setPage('map'), onHome: () => setPage('home'), ...rdNav }));
      if (page === 'graph') return h(GraphView, { api, setPage, onBack: () => setPage('map'), onHome: () => setPage('home') });
      if (page === 'settings') return h(LateShell, { page, setPage }, h(SettingsView, { onHome: () => setPage('home'), onDm: () => setPage('dm'), onAbout: () => setPage('about') }));
      if (page === 'notes') return h(LateShell, { page, setPage }, h(NotesView, { api, onHome: () => setPage('home') }));
      if (page === 'dm') return h(LateShell, { page, setPage }, h(DmView, { api, onHome: () => setPage('home') }));
      if (page === 'maintenance') return h(LateShell, { page, setPage }, h(MaintenanceView, {}));
      if (page === 'about') return h(LateShell, { page, setPage }, h(AboutView, { onHome: () => setPage('home') }));

      return h(PerchHome, { entry, busy, error, hostWarn, onContinue, setPage, stopText: STOP_TEXT });
    }

    const ABOUT_FAIL = '没读出来，稍后再试', ABOUT_SAVED = '已保存', ABOUT_EXPORT_FAIL = '没保存下来，稍后再试', ABOUT_ISSUE_FAIL = '现在不能生成反馈链接';
    // R4：只从已配置的仓库 / issue 链接推导 GitHub 仓库主页，不联网、不调 GitHub API；未配置返回 null（不放假按钮）。
    function aboutRepoHome(links) {
      const l = links && typeof links === 'object' ? links : {};
      const home = (owner, repo) => {
        const r = typeof repo === 'string' ? repo.replace(/\.git$/i, '') : '';
        if (typeof owner !== 'string' || owner === '' || owner === '.' || owner === '..' || r === '' || r === '.' || r === '..') return null;
        return 'https:' + '//github.com/' + owner + '/' + r;
      };
      if (typeof l.repo === 'string') {
        const m = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:[/?#].*)?$/i.exec(l.repo.trim());
        const h = m ? home(m[1], m[2]) : null;
        if (h) return h;
      }
      if (typeof l.githubIssue === 'string') {
        const m = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues(?:[/?#]|$)/i.exec(l.githubIssue.trim());
        if (m) return home(m[1], m[2]);
      }
      return null;
    }
    const ABOUT_EXCL = { accounts: '账号', credentials: '凭据', ledger: '账本', body: '正文', transcript: '转写', paths: '路径', username: '用户名', voiceprint: '声纹', media: '媒体', transcripts: '转写文本', installId: '安装 ID', rawPayload: '原始载荷', ownerDm: '私聊内容', viewRecords: '查看记录' };
    function aboutBytes(n) { const v = num(n); return v >= 1024 ? (v / 1024).toFixed(1) + ' KB' : v + ' 字节'; }
    function AboutView(props) {
      const alive = useRef(true), pseq = useRef(0), eseq = useRef(0), iseq = useRef(0);
      const [ab, setAb] = useState({ phase: 'busy' });
      const [dg, setDg] = useState({ phase: 'idle' });
      const [fb, setFb] = useState({ title: '', body: '', phase: 'idle', url: '' });
      function denyAll() {
        pseq.current += 1; eseq.current += 1; iseq.current += 1;
        setAb({ phase: 'deny' }); setDg({ phase: 'idle' }); setFb({ title: '', body: '', phase: 'idle', url: '' });
      }
      useEffect(() => {
        alive.current = true;
        getJson('/perch/api/about').then((d) => {
          if (!alive.current) return;
          if (deniedOf(d)) { denyAll(); return; }
          const info = d && d.ok === true && d.info && typeof d.info === 'object' ? d.info : null;
          setAb(info ? { phase: 'ok', info } : { phase: 'fail' });
        });
        return () => { alive.current = false; pseq.current += 1; eseq.current += 1; iseq.current += 1; };
      }, []);
      function preview() {
        const mine = (pseq.current += 1); eseq.current += 1;
        setDg({ phase: 'busy' });
        getJson('/perch/api/diagnostic-preview').then((d) => {
          if (!alive.current || pseq.current !== mine) return;
          if (deniedOf(d)) { denyAll(); return; }
          const p = d && d.ok === true && d.preview && typeof d.preview === 'object' ? d.preview : null;
          setDg(p ? { phase: 'ok', preview: p, confirm: false, busy: false, msg: '' } : { phase: 'fail' });
        });
      }
      function doExport() {
        if (dg.phase !== 'ok' || dg.confirm !== true || dg.busy === true) return;
        const mine = (eseq.current += 1);
        setDg((v) => Object.assign({}, v, { busy: true, msg: '' }));
        postJson('/perch/api/diagnostic-export', { confirm: true }).then((r) => {
          if (!alive.current || eseq.current !== mine) return;
          if (deniedOf(r)) { denyAll(); return; }
          if (r && r.ok === true && r.saved === true) setDg((v) => Object.assign({}, v, { busy: false, confirm: false, msg: ABOUT_SAVED }));
          else setDg((v) => Object.assign({}, v, { busy: false, confirm: false, msg: ABOUT_EXPORT_FAIL }));
        });
      }
      function genIssue() {
        const title = fb.title.trim(), body = fb.body.trim();
        if (title === '' || body === '' || fb.phase === 'busy') return;
        const mine = (iseq.current += 1);
        setFb((v) => Object.assign({}, v, { phase: 'busy', url: '' }));
        postJson('/perch/api/issue-url', { title, body }).then((r) => {
          if (!alive.current || iseq.current !== mine) return;
          if (deniedOf(r)) { denyAll(); return; }
          const url = r && r.ok === true && typeof r.url === 'string' && r.url !== '' ? r.url : '';
          if (url) setFb((v) => Object.assign({}, v, { phase: 'ok', url }));
          else setFb((v) => Object.assign({}, v, { phase: 'fail', url: '' }));
        });
      }
      const setField = (k, e) => { iseq.current += 1; const v = e && e.target ? e.target.value : ''; setFb((x) => Object.assign({}, x, { [k]: typeof v === 'string' ? v : '', url: '', phase: 'idle' })); };
      let infoNode;
      if (ab.phase === 'busy') infoNode = h('p', { className: 'perch-note' }, '正在读…');
      else if (ab.phase === 'deny') infoNode = h('p', { className: 'perch-note perch-error', role: 'alert' }, DENY_TEXT);
      else if (ab.phase === 'fail') infoNode = h('p', { className: 'perch-note perch-error', role: 'alert' }, ABOUT_FAIL);
      else {
        const info = ab.info || {}, sys = info.system && typeof info.system === 'object' ? info.system : {}, links = info.links && typeof info.links === 'object' ? info.links : {};
        const vl = typeof info.versionLabel === 'string' && info.versionLabel.trim() !== '' ? info.versionLabel.trim() : typeof info.version === 'string' && info.version !== '' ? '版本 ' + info.version : '版本未知';
        const sysParts = [];
        if (typeof sys.os === 'string' && sys.os !== '') sysParts.push(sys.os);
        if (typeof sys.arch === 'string' && sys.arch !== '') sysParts.push(sys.arch);
        if (typeof sys.node === 'string' && sys.node !== '') sysParts.push('Node ' + sys.node);
        const link = (k, href, txt) => typeof href === 'string' && href !== '' ? h('a', { key: k, className: 'perch-about-link', href, target: '_blank', rel: 'noreferrer' }, txt) : null;
        const ln = [link('upd', links.repo, '查看更新'), link('issue', links.githubIssue, 'GitHub 反馈'), link('qq', links.qqGroup, 'QQ 群')].filter(Boolean);
        const starHome = aboutRepoHome(links);
        infoNode = h('div', { className: 'perch-about-info' },
          h('p', null, vl),
          sysParts.length > 0 ? h('p', { className: 'perch-about-sys' }, '系统：' + sysParts.join(' · ')) : null,
          ln.length > 0 ? h('p', { className: 'perch-about-links' }, ln) : null,
          starHome ? h('p', { className: 'perch-about-star' }, h('a', { key: 'star', className: 'perch-about-star-link', href: starHome, target: '_blank', rel: 'noreferrer' }, '去 GitHub 给 perch 点个 Star')) : null);
      }
      const ready = dg.phase === 'ok';
      let dgActions;
      if (!ready) dgActions = h('div', { className: 'perch-actions lt-dg-actions' },
        h('button', { type: 'button', className: 'perch-btn perch-about-preview lt-subtle', disabled: dg.phase === 'busy', onClick: preview }, '预览'),
        h('button', { type: 'button', className: 'perch-btn perch-about-export lt-primary', disabled: true }, '导出到本地'),
        h('span', { className: 'perch-note lt-dg-note' }, '先预览'));
      else if (dg.confirm === true) dgActions = h('div', { className: 'perch-actions lt-dg-actions' },
        h('button', { type: 'button', className: 'perch-btn perch-about-preview lt-subtle', disabled: dg.busy === true, onClick: preview }, '预览'),
        h('button', { type: 'button', className: 'perch-btn perch-about-export-ok lt-primary', disabled: dg.busy === true, onClick: doExport }, dg.busy === true ? '正在保存…' : '确认导出'),
        h('button', { type: 'button', className: 'perch-btn perch-about-export-cancel lt-subtle', disabled: dg.busy === true, onClick: () => setDg((v) => Object.assign({}, v, { confirm: false })) }, '取消'));
      else dgActions = h('div', { className: 'perch-actions lt-dg-actions' },
        h('button', { type: 'button', className: 'perch-btn perch-about-preview lt-subtle', disabled: dg.busy === true, onClick: preview }, '预览'),
        h('button', { type: 'button', className: 'perch-btn perch-about-export lt-primary', disabled: dg.busy === true, onClick: () => setDg((v) => Object.assign({}, v, { confirm: true })) }, '导出到本地'));
      let dgBody = null;
      if (ready) {
        const p = dg.preview || {};
        const fields = Array.isArray(p.fields) ? p.fields.filter((f) => f && typeof f === 'object') : [];
        const ex = Array.isArray(p.excluded) ? p.excluded.filter((x) => typeof x === 'string' && x !== '') : [];
        const logs = Array.isArray(p.redactedLogs) ? p.redactedLogs.filter((x) => typeof x === 'string') : [];
        const joined = logs.join('\n'), cut = joined.length > 2000, logText = cut ? joined.slice(0, 2000) : joined;
        dgBody = h('div', { className: 'perch-about-preview' },
          h('p', { className: 'perch-note' }, '大小：' + aboutBytes(p.sizeBytes) + (typeof p.generatedAt === 'string' && p.generatedAt !== '' ? ' · 生成于 ' + p.generatedAt : '')),
          fields.length === 0 ? h('p', { className: 'perch-note' }, '没有可预览的字段') :
            h('ul', { className: 'perch-about-list' }, fields.map((f, i) => h('li', { className: 'perch-about-field', key: 'f' + i },
              h('b', null, (typeof f.category === 'string' && f.category !== '' ? f.category : '字段') + '：' + (typeof f.key === 'string' ? f.key : '')),
              h('span', { className: 'perch-about-meta' }, (f.present === true ? '有' : '无') + ' · ' + aboutBytes(f.sizeBytes))))),
          h('p', { className: 'perch-note' }, '排除项：' + (ex.length > 0 ? ex.map((x) => ABOUT_EXCL[x] || x).join('、') : '无')),
          h('p', { className: 'perch-note' }, '脱敏日志' + (cut ? '（只显示前 2000 字）' : '')),
          logs.length === 0 ? h('p', { className: 'perch-note' }, '没有日志') : h('pre', { className: 'perch-about-log' }, logText),
          cut ? h('p', { className: 'perch-note' }, '已截断，只显示前 2000 字') : null);
      } else if (dg.phase === 'busy') dgBody = h('p', { className: 'perch-note' }, '正在看…');
      else if (dg.phase === 'fail') dgBody = h('p', { className: 'perch-note perch-error', role: 'alert' }, ABOUT_FAIL);
      const dgMsgCls = dg.msg === ABOUT_SAVED ? 'perch-note perch-about-done' : 'perch-note perch-error';
      const infoLinks = ab.phase === 'ok' && ab.info && ab.info.links && typeof ab.info.links === 'object' ? ab.info.links : {};
      const linkBtn = (k, href, txt) => typeof href === 'string' && href !== '' ? h('a', { key: k, className: 'lt-linkbtn', href, target: '_blank', rel: 'noreferrer' }, txt) : h('button', { key: k, type: 'button', className: 'lt-linkbtn lt-linkbtn-off', disabled: true }, txt + ' · 未配置');
      const dgCard = h('section', { className: 'perch-about-card perch-about-dg' },
        h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-about-h lt-card-h' }, '反馈通道'), h('p', { className: 'lt-sub' }, '诊断包由你预览、确认并导出。')), h('span', { className: 'lt-badge' }, '不会自动发送')),
        h('div', { className: 'lt-row lt-dg-row' },
          h('div', null, h('div', { className: 'lt-row-title' }, '诊断包预览与导出'), h('p', { className: 'lt-hint' }, '版本 / 系统 / 脱敏日志 / 配置摘要')),
          h('div', { className: 'lt-control lt-dg-control' }, dgActions)),
        ready && dg.confirm === true ? h('p', { className: 'perch-note perch-warn' }, '确认后保存到本地，不上传') : null,
        dg.msg ? h('p', { className: dgMsgCls, role: dg.msg === ABOUT_SAVED ? undefined : 'alert' }, dg.msg) : null,
        dgBody ? h('h3', { className: 'lt-mini-h' }, '诊断包') : null, dgBody,
        h('div', { className: 'lt-row' }, h('div', null, h('div', { className: 'lt-row-title' }, 'QQ 群'), h('p', { className: 'lt-hint' }, '反馈主入口。链接由项目提供。')), h('div', { className: 'lt-control' }, linkBtn('qq', infoLinks.qqGroup, '打开 QQ 群'))),
        h('div', { className: 'lt-row' }, h('div', null, h('div', { className: 'lt-row-title' }, 'GitHub issue'), h('p', { className: 'lt-hint' }, '打开项目提供的 issue 入口，不自动提交。')), h('div', { className: 'lt-control' }, linkBtn('issue', infoLinks.githubIssue, '准备 issue'))),
        h('div', { className: 'lt-callout red lt-excl' }, h('strong', null, '诊断包明确不包含'), h('p', null, '账本、对话正文、登录凭据、私聊内容与查看记录。导出前再次逐项检查实际脱敏结果。')));
      const canIssue = fb.title.trim() !== '' && fb.body.trim() !== '' && fb.phase !== 'busy';
      const fbCard = h('section', { className: 'perch-about-card perch-about-fbcard' },
        h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-about-h lt-card-h' }, '反馈'), h('p', { className: 'lt-sub' }, '提交前请先看一遍，公开可见。只发送你写的文字，不附带诊断包。')), h('span', { className: 'lt-badge' }, '只生成草稿')),
        h('label', { className: 'perch-about-fb lt-fb' }, h('span', null, '标题'), h('input', { type: 'text', name: 'title', className: 'perch-about-in lt-in', value: fb.title, placeholder: '一句话说明', onChange: (e) => setField('title', e) })),
        h('label', { className: 'perch-about-fb lt-fb' }, h('span', null, '说明'), h('textarea', { name: 'body', className: 'perch-about-in lt-area', rows: 4, value: fb.body, placeholder: '发生了什么，你期待什么', onChange: (e) => setField('body', e) })),
        h('div', { className: 'perch-actions lt-fb-act' }, h('button', { type: 'button', className: 'perch-btn perch-about-issue lt-primary', disabled: !canIssue, onClick: genIssue }, fb.phase === 'busy' ? '正在生成…' : '生成反馈链接')),
        !canIssue && fb.phase !== 'busy' ? h('p', { className: 'perch-note' }, '标题和说明都要填') : null,
        fb.phase === 'fail' ? h('p', { className: 'perch-note perch-error', role: 'alert' }, ABOUT_ISSUE_FAIL) : null,
        fb.phase === 'ok' && fb.url ? h('div', { className: 'perch-about-issue-out' },
          h('a', { className: 'lt-linkbtn', href: fb.url, target: '_blank', rel: 'noreferrer' }, '打开 GitHub 新建 issue'),
          h('p', { className: 'perch-note' }, '在新页面填写并自行提交，公开可见。')) : null);
      const infoCard = h('section', { className: 'perch-about-card perch-about-info-card' },
        h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'perch-about-h lt-card-h' }, '项目现在是什么'), h('p', { className: 'lt-sub' }, '先作为 DSH 插件使用，独立运行是后续方向。')), h('span', { className: 'lt-group-tag' }, '当前状态')),
        h('div', { className: 'lt-pills' }, h('span', { key: 'a', className: 'lt-pill' }, '当前：DSH 插件'), h('span', { key: 'b', className: 'lt-pill' }, '记忆：perch 账本'), h('span', { key: 'c', className: 'lt-pill' }, '方向：独立运行')),
        h('p', { className: 'lt-info-cap' }, '版本与链接'), infoNode,
        h('p', { className: 'lt-foot' }, 'perch 仍在建设中。页面按已完成的能力逐步开放，不把计划中的功能写成已经可用。'));
      return h('div', { className: 'perch-inner lt-view' },
        h('header', { className: 'lt-head' },
          h('div', null, h('div', { className: 'lt-eyebrow' }, '项目说明与反馈'), h('h1', { className: 'perch-title' }, '关于与反馈'), h('p', { className: 'lt-head-p' }, '了解 perch 的设计方向，或检查诊断内容后反馈问题。')),
          h('div', { className: 'lt-head-mark' }, '项目现状 · 反馈入口')),
        h('section', { className: 'lt-hero' }, h('h2', null, '她不是从一份设定开始，', h('br'), '而是从一起经历过的日子里慢慢长出来。')),
        ab.phase === 'deny' ? null : dgCard,
        ab.phase === 'deny' ? null : h('section', { className: 'lt-card lt-theory' },
          h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'lt-card-h' }, '她怎么长'), h('p', { className: 'lt-sub' }, '从记录到记忆，再到稳定的自我认识。')), h('span', { className: 'lt-group-tag' }, '原理')),
          h('p', null, '账本保存她经历过的事。派生层整理记忆与出处；权限层决定哪些内容可见；模型可以更换，账本仍属于这个实例。'),
          h('p', { className: 'lt-foot' }, '这里只解释已经确认的机制，不用“成长分数”衡量她。')),
        ab.phase === 'deny' ? null : h('section', { className: 'lt-card lt-theory' },
          h('div', { className: 'lt-card-top' }, h('div', null, h('h2', { className: 'lt-card-h' }, '记忆让她保持连续'), h('p', { className: 'lt-sub' }, 'perch 想做的，是让共同经历有处可寻。')), h('span', { className: 'lt-group-tag' }, '设计目标')),
          h('p', null, '记忆留在 perch 的账本里，重要的改口与出处可以回看。模型可以更换，记录仍属于这个实例。哪些内容能被看见，由权限决定。'),
          h('p', null, '主动查阅的私聊只供主人查看，不进入她之后的上下文。每一条边界，都应该在产品里说清楚。')),
        infoCard,
        ab.phase === 'deny' ? null : fbCard);
    }

    function PerchIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
        h('path', { d: 'M4 19 Q11 16 19 5 Q17 15 4 19 Z' }),
        h('path', { d: 'M6 17 Q11 12 17 8' }));
    }

    const SHELL_CSS = `.perch-app.ph-first{width:100%;height:100%;padding:0;overflow:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#496370 transparent;container:perchpage / inline-size;background:radial-gradient(ellipse at 82% 8%,#12324766,transparent 46%),#081729;color:#FFF3DC;font-size:16px} .perch-app.ph-first *{box-sizing:border-box} .perch-app .perch-inner{min-width:0;box-sizing:border-box} .perch-app.ph-first .pf-frame{position:relative;isolation:isolate;display:flex;flex-direction:column;min-height:100%;--pf-gutter:clamp(24px,4.25cqw,106px)} .perch-app.ph-first .pf-head{position:relative;z-index:20;height:clamp(76px,9.4cqw,118px);display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:0 var(--pf-gutter);font-size:clamp(15px,1.34cqw,19px);letter-spacing:.08em} .perch-app.ph-first .pf-logo{display:block;width:clamp(116px,11.4cqw,190px);height:auto;justify-self:start} .perch-app.ph-first .pf-nav{display:flex;align-items:center;justify-self:center;gap:clamp(22px,3.65cqw,84px);color:#c1d6e1} .perch-app.ph-first .pf-nav button,.perch-app.ph-first .pf-menu{appearance:none;border:0;background:transparent;color:inherit;font:inherit;letter-spacing:inherit;cursor:pointer} .perch-app.ph-first .pf-nav button{height:48px;position:relative;padding:0 4px;white-space:nowrap;color:#c1d6e1} .perch-app.ph-first .pf-nav button[aria-current=page],.perch-app.ph-first .pf-nav button:hover,.perch-app.ph-first .pf-menu:hover{color:#FFF3DC} .perch-app.ph-first .pf-nav button[aria-current=page]:after{content:"";position:absolute;inset:auto 0 0;margin:auto;width:38px;height:8px;background:#FFDA9E;clip-path:polygon(0 45%,37% 45%,37% 55%,0 55%,0 45%,43% 45%,48% 35%,50% 0,53% 35%,59% 45%,100% 45%,100% 55%,59% 55%,53% 65%,50% 100%,48% 65%,43% 55%,43% 45%)} .perch-app.ph-first .pf-nav button:focus-visible,.perch-app.ph-first .pf-menu:focus-visible{outline:2px solid #FFE1AF;outline-offset:3px;border-radius:6px} .perch-app.ph-first .pf-menu{display:none;width:44px;height:44px;justify-self:end;align-items:center;justify-content:center;margin-right:-10px;color:#c1d6e1} .perch-app.ph-first .pf-menu svg{display:block;width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round} .perch-app.ph-first .pf-main{flex:1 1 auto;min-width:0;padding:clamp(26px,3.6cqw,56px) var(--pf-gutter) 56px}` +
      `@container perchpage (max-width:820px){.perch-app.ph-first .pf-head{height:76px;grid-template-columns:1fr auto;padding:0 5.5cqw} .perch-app.ph-first .pf-nav{display:none} .perch-app.ph-first .pf-nav.pf-open{display:flex;flex-direction:column;align-items:stretch;gap:0;position:absolute;left:5.5cqw;right:5.5cqw;top:70px;padding:6px 18px;background:#0c2135;border:1px solid #375365;border-radius:18px;box-shadow:0 18px 50px #030c1999;z-index:30} .perch-app.ph-first .pf-nav.pf-open button{height:46px;padding:0;text-align:left} .perch-app.ph-first .pf-nav.pf-open button[aria-current=page]:after{left:0;right:auto;bottom:6px} .perch-app.ph-first .pf-menu{display:inline-flex} .perch-app.ph-first .pf-main{padding:24px 5.5cqw 40px}}` +
      `.perch-app.ph-late{--lp-ink:#f4ead9;--lp-muted:#afc3c2;--lp-dim:#758d95;--lp-mint:#bce6dd;--lp-gold:#edce9b;--lp-sans:"Noto Sans SC","Source Han Sans SC","Microsoft YaHei UI","PingFang SC",system-ui,sans-serif;--lp-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif;width:100%;height:100%;padding:0;overflow:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#496370 transparent;isolation:isolate;color:var(--lp-ink);font-family:var(--lp-sans);font-size:15px;line-height:1.65;container:perchpage / inline-size;background:radial-gradient(ellipse at 83% 8%,#16404b52,transparent 33%),radial-gradient(ellipse at 12% 88%,#18334970,transparent 40%),linear-gradient(155deg,#071522,#0a1b2a 54%,#071522)} .perch-app.ph-late *{box-sizing:border-box} .perch-app.ph-late .pl-shell{max-width:1440px;margin:0 auto;padding:0 46px 48px} .perch-app.ph-late .pl-mast{height:90px;border-bottom:1px solid #ffffff19;display:flex;align-items:center;justify-content:space-between} .perch-app.ph-late .pl-brand{font:43px/1 Georgia,serif;letter-spacing:-.05em;color:var(--lp-ink);display:flex;align-items:center;gap:13px} .perch-app.ph-late .pl-bird{display:block;width:39px;height:32px;color:var(--lp-gold)} .perch-app.ph-late .pl-brand small{font:11px var(--lp-sans);letter-spacing:.18em;color:var(--lp-muted);text-transform:uppercase} .perch-app.ph-late .pl-layout{display:grid;grid-template-columns:230px minmax(0,1fr);gap:64px;padding-top:40px} .perch-app.ph-late .pl-side{align-self:start;position:sticky;top:22px;min-width:0} .perch-app.ph-late .pl-nav{display:grid;gap:5px} .perch-app.ph-late .pl-nav button{appearance:none;border:0;text-align:left;background:transparent;color:#c1d6e1;padding:12px 14px;border-radius:12px;cursor:pointer;display:flex;gap:12px;align-items:center;transition:.18s;font:inherit;letter-spacing:normal;white-space:nowrap} .perch-app.ph-late .pl-nav button:hover{background:#ffffff0b;color:var(--lp-ink)} .perch-app.ph-late .pl-nav button[aria-current=page]{background:linear-gradient(100deg,#bce6dd18,#bce6dd04);color:var(--lp-mint);box-shadow:inset 2px 0 var(--lp-mint)} .perch-app.ph-late .pl-nav button[aria-current=page] .pl-num{color:var(--lp-gold)} .perch-app.ph-late .pl-nav button[aria-disabled=true]{opacity:.42;cursor:not-allowed} .perch-app.ph-late .pl-nav button[aria-disabled=true]:hover{background:transparent;color:#c1d6e1} .perch-app.ph-late .pl-nav button:focus-visible{outline:2px solid var(--lp-mint);outline-offset:3px} .perch-app.ph-late .pl-num{width:21px;color:var(--lp-dim);font:11px "Segoe UI",sans-serif} .perch-app.ph-late .pl-side-note{margin:30px 10px 0;padding:15px 0;border-top:1px solid #ffffff18;color:var(--lp-dim);font-size:12px;line-height:1.65} .perch-app.ph-late .pl-side-note strong{display:block;color:var(--lp-muted);font-size:13px;font-weight:500;margin-bottom:5px} .perch-app.ph-late .pl-content{min-width:0;width:100%;max-width:1010px;padding-bottom:48px}` +
      `@container perchpage (max-width:1000px){.perch-app.ph-late .pl-shell{padding:0 28px 40px} .perch-app.ph-late .pl-layout{grid-template-columns:190px minmax(0,1fr);gap:34px}}` +
      `@container perchpage (max-width:700px){.perch-app.ph-late .pl-shell{padding:0 18px 32px} .perch-app.ph-late .pl-mast{height:72px} .perch-app.ph-late .pl-brand{font-size:34px} .perch-app.ph-late .pl-brand small{display:none} .perch-app.ph-late .pl-layout{display:block;padding-top:18px} .perch-app.ph-late .pl-side{position:static;margin-bottom:24px} .perch-app.ph-late .pl-side-note{display:none} .perch-app.ph-late .pl-nav{display:flex;overflow-x:auto;gap:4px;padding:4px 0 10px;scrollbar-width:none} .perch-app.ph-late .pl-nav::-webkit-scrollbar{display:none} .perch-app.ph-late .pl-nav button{white-space:nowrap;flex:none;padding:9px 11px;font-size:12px} .perch-app.ph-late .pl-num{display:none} .perch-app.ph-late .pl-content{max-width:none}}` +
      `@media (prefers-reduced-motion:reduce){.perch-app.ph-first .pf-nav button,.perch-app.ph-first .pf-menu,.perch-app.ph-late .pl-nav button{transition:none!important}}`;

    const MAP_CSS = `.perch-app.ph-first:has(.pm-page) .pf-frame{height:100%}` +
      `.perch-app.ph-first:has(.pm-page) .pf-main{padding:0;display:flex;flex-direction:column;min-height:0}` +
      `.perch-app .pm-page{flex:1 1 0%;min-height:0;padding:0;overflow:visible;container:perpmap / size}` +
      `.perch-app .pm-frame{--gutter:clamp(24px,4.25cqw,106px);--head:0px;--left:clamp(32px,6.65cqw,195px);--col:clamp(310px,34.4cqw,515px);--button:clamp(15px,1.5cqw,18px);--artw:min(104cqw,calc(171cqw - (var(--left) + var(--col))*1.7 - 12px),174cqh);--band:0px;--ink:#081729;--gold:#ffda9e;--mint:#bce6dd;--serif:"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif;--sans:"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;position:relative;display:block;height:100%;min-height:420px;overflow:visible;isolation:isolate;background:#081729;color:#fff3dc;font-family:var(--sans);font-size:16px;line-height:1.5;color-scheme:dark}` +
      `.perch-app .pm-frame *{box-sizing:border-box}` +
      `.perch-app .pm-frame .art{position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:hidden}` +
      `.perch-app .pm-frame .art img{position:absolute;display:block;user-select:none}` +
      `.perch-app .pm-frame .feather img{width:var(--artw);height:auto;right:calc((100cqw - var(--artw)) * .08 - 2cqw);top:51%;transform:translateY(-50%);-webkit-mask-image:linear-gradient(transparent,#000 14%,#000 83%,transparent),linear-gradient(90deg,transparent,#000 30%,#000 97%,transparent);mask-image:linear-gradient(transparent,#000 14%,#000 83%,transparent),linear-gradient(90deg,transparent,#000 30%,#000 97%,transparent);-webkit-mask-composite:source-in;mask-composite:intersect}` +
      `.perch-app .pm-frame .feather:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#081729 0%,#081729cf calc(var(--left) + var(--col) - 9cqw),transparent calc(var(--left) + var(--col) + 10cqw)),linear-gradient(#08172999,transparent 17%)}` +
      `.perch-app .pm-frame .index{margin-left:var(--left);width:var(--col);padding:clamp(18px,calc(21cqh - var(--head)),138px) 0 clamp(24px,5cqh,82px)}` +
      `.perch-app .pm-frame .index h1{font-family:var(--serif);font-weight:500;letter-spacing:.045em;line-height:1.3;color:#fff3dc;text-shadow:0 1px 15px #08172940;margin:0 0 clamp(24px,6cqh,80px) -.055em;font-size:clamp(39px,min(4.6cqw,6cqh),74px)}` +
      `.perch-app .pm-frame .list{border-bottom:1px solid #c2d6e63b}` +
      `.perch-app .pm-frame .row{appearance:none;display:grid;grid-template-columns:14% 31% 1fr auto;align-items:center;text-align:left;height:clamp(60px,9.5cqh,106px);width:100%;max-width:100%;margin:0;padding:0;border:0;border-top:1px solid #c2d6e63b;border-radius:0;background:none;color:inherit;font-family:var(--sans);font-weight:400;font-size:clamp(17px,1.62cqw,23px);letter-spacing:.045em;cursor:pointer;white-space:nowrap}` +
      `.perch-app .pm-frame .ico{display:block;flex:none;width:1.45em;height:1.45em;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round}` +
      `.perch-app .pm-frame .row .pm-ico-main{color:#ade8dc}` +
      `.perch-app .pm-frame .row .pm-title{font-family:var(--serif);font-weight:500;letter-spacing:.045em}` +
      `.perch-app .pm-frame .row .pm-sub{font-family:var(--sans);font-size:clamp(14px,1.35cqw,18px);color:#bdcfdf;letter-spacing:0}` +
      `.perch-app .pm-frame .row .pm-go{width:1.15em;transition:transform .18s}` +
      `.perch-app .pm-frame .row:hover{color:#bdebe1}` +
      `.perch-app .pm-frame .row:hover .pm-go{transform:translateX(4px)}` +
      `.perch-app .pm-frame .cta{appearance:none;display:flex;align-items:center;justify-content:space-between;gap:.65em;border:0;border-radius:100px;background:var(--mint);color:var(--ink);font-family:var(--sans);font-size:var(--button);font-weight:550;letter-spacing:.065em;height:clamp(48px,6.9cqh,64px);padding:0 1.18em 0 1em;width:clamp(172px,14.6cqw,218px);margin-top:clamp(22px,5.6cqh,74px);cursor:pointer;white-space:nowrap;transition:filter .16s,transform .16s}` +
      `.perch-app .pm-frame .cta:hover{filter:brightness(1.07);transform:translateY(-2px)}` +
      `.perch-app .pm-frame .cta:active{transform:none}` +
      `.perch-app .pm-frame .cta .pm-ico-ne{width:1.17em;stroke-width:1.9}` +
      `.perch-app .pm-frame .row:focus-visible,.perch-app .pm-frame .cta:focus-visible{outline:2px solid #ffe1af;outline-offset:3px}` +
      `@container perpmap (min-aspect-ratio: 2/1){.perch-app .pm-frame .index{margin-left:max(var(--left),calc(46cqw - 76cqh))}}` +
      `@container perpmap (min-aspect-ratio: 5/2){.perch-app .pm-frame .feather img{-webkit-mask-image:linear-gradient(transparent,#000 14%,#000 83%,transparent),linear-gradient(90deg,transparent,#000 30%,#000 87%,transparent);mask-image:linear-gradient(transparent,#000 14%,#000 83%,transparent),linear-gradient(90deg,transparent,#000 30%,#000 87%,transparent)}}` +
      `@container perpmap (max-height:620px){.perch-app .pm-frame .index{padding-top:14px} .perch-app .pm-frame .index h1{margin-bottom:18px} .perch-app .pm-frame .row{height:54px} .perch-app .pm-frame .cta{margin-top:20px}}` +
      `@container perpmap (max-width:560px) or ((max-width:700px) and (min-height:640px)) or (max-aspect-ratio: 9/10){` +
      `.perch-app .pm-frame{--left:6.5cqw;--col:calc(100% - 2 * var(--left));--artw:min(132cqw,78cqh);--band:clamp(265px,min(71cqw,46cqh),560px);min-height:max(100%,530px)}` +
      `.perch-app .pm-frame .feather img{width:max(104cqw,var(--artw));height:auto;right:-3%;top:max(calc(var(--band)*.49),calc(var(--head) + max(104cqw,var(--artw)) * .15));-webkit-mask-image:linear-gradient(transparent 0%,#000 17%,#000 65%,transparent 96%);mask-image:linear-gradient(transparent 0%,#000 17%,#000 65%,transparent 96%)}` +
      `.perch-app .pm-frame .feather:after{background:linear-gradient(#08172988,transparent 13%),linear-gradient(90deg,#081729de,transparent 58%),linear-gradient(transparent calc(var(--band)*.69),#081729 var(--band))}` +
      `.perch-app .pm-frame .index{padding:0 0 26px}` +
      `.perch-app .pm-frame .index h1{font-size:clamp(30px,7cqw,47px);height:calc(var(--band) - var(--head));padding-top:clamp(16px,calc(var(--band)*.42 - var(--head) - .6em),95px);margin-bottom:0}` +
      `.perch-app .pm-frame .row{height:clamp(55px,9.6cqh,88px);grid-template-columns:11% 28% 1fr auto}` +
      `.perch-app .pm-frame .cta{margin-top:clamp(20px,3.6cqh,46px)}` +
      `}` +
      `@container perpmap (max-width:420px){.perch-app .pm-frame .row{font-size:16px;grid-template-columns:12% 29% 1fr auto} .perch-app .pm-frame .row .pm-sub{font-size:13px}}` +
      `@container perpmap (max-width:310px){.perch-app .pm-frame .row{grid-template-columns:15% 1fr auto;grid-template-rows:auto auto;height:66px} .perch-app .pm-frame .row .pm-ico{grid-row:1/3} .perch-app .pm-frame .row .pm-go{grid-column:3} .perch-app .pm-frame .row .pm-sub{grid-column:2;grid-row:2;align-self:start}}` +
      `@media (prefers-reduced-motion:reduce){.perch-app .pm-frame .row .pm-go,.perch-app .pm-frame .cta{transition:none!important}}`;

    const FIRST_NAV = [['home', '首页'], ['today', '今天'], ['map', '记忆图谱'], ['graph', '星图']];
    const READ_CSS =
      `.perch-app.ph-first .rd-page{--rd-ink:#081729;--rd-gold:#FFDA9E;--rd-mint:#BCE6DD;--rd-soft:#C1D6E1;--rd-rule:1px solid #bce6dd36;--rd-serif:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif;--rd-sans:"Noto Sans SC","Microsoft YaHei UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;--rd-num:"Segoe UI Variable","Segoe UI","Bahnschrift",var(--rd-sans);color:#FFF3DC;font-family:var(--rd-sans);font-size:clamp(16px,1.28cqw,21px);line-height:1.78;letter-spacing:.018em} .perch-app.ph-first .rd-page button:focus-visible,.perch-app.ph-first .rd-page input:focus-visible{outline:2px solid #ffe1af;outline-offset:3px;border-radius:6px} .perch-app.ph-first .rd-title{font-family:var(--rd-serif);font-weight:500;letter-spacing:.045em;color:#FFF3DC;line-height:1.3;font-size:clamp(37px,4.1cqw,68px);margin:0 0 .85em;overflow-wrap:anywhere} .perch-app.ph-first .rd-note{margin:.6em 0 1.2em;color:var(--rd-soft);font-size:.92em} .perch-app.ph-first .rd-retry{margin:0 0 1.3em} .perch-app.ph-first .rd-reader{display:grid;grid-template-columns:clamp(166px,19cqw,300px) minmax(0,1fr);gap:3cqw;margin:clamp(10px,2.4cqw,32px) 0 0;padding-bottom:72px;max-width:1320px} .perch-app.ph-first .rd-side{align-self:start;position:sticky;top:32px;min-width:0} .perch-app.ph-first .rd-side-back{display:block;appearance:none;border:0;background:none;font:inherit;color:var(--rd-gold);font-size:.91em;letter-spacing:.1em;padding:.7em 0;cursor:pointer;text-align:left;min-height:40px} .perch-app.ph-first .rd-side-back:before{content:"← "} .perch-app.ph-first .rd-side-back:hover{color:#FFF3DC} .perch-app.ph-first .rd-side-links{margin-top:1.5em;display:flex;flex-direction:column} .perch-app.ph-first .rd-side-link{appearance:none;border:0;background:none;display:flex;align-items:center;gap:1em;width:100%;height:3.6em;text-align:left;color:var(--rd-soft);font:inherit;font-size:.96em;letter-spacing:.03em;cursor:pointer;white-space:nowrap} .perch-app.ph-first .rd-side-link:hover{color:#FFF3DC} .perch-app.ph-first .rd-side-link.chosen{color:var(--rd-mint)} .perch-app.ph-first .rd-side-link.chosen:after{content:"✦";font-size:12px;color:var(--rd-gold);margin-left:auto} .perch-app.ph-first .rd-home-link{margin-top:1.2em;appearance:none;border:0;background:none;color:var(--rd-soft);font:inherit;font-size:.88em;letter-spacing:.04em;padding:.5em 0;min-height:40px;cursor:pointer;text-align:left} .perch-app.ph-first .rd-home-link:hover{color:#FFF3DC} .perch-app.ph-first .rd-reading{min-width:0;max-width:780px} .perch-app.ph-first .rd-body{min-width:0} .perch-app.ph-first .rd-page .textlink{appearance:none;border:0;background:none;display:inline-flex;align-items:center;gap:8px;min-height:40px;color:var(--rd-mint);font:inherit;font-size:.88em;letter-spacing:.04em;cursor:pointer;padding:.2em 0} .perch-app.ph-first .rd-page .textlink:hover{color:var(--rd-gold)} .perch-app.ph-first .rd-page .textlink:after{content:"↗";font-size:.85em;line-height:1} .perch-app.ph-first .rd-page .evidence{font:400 13px/1.6 var(--rd-sans);display:inline-block;padding:0 .66em;background:#bce6dd14;border:1px solid #bce6dd42;color:var(--rd-mint);border-radius:6px;letter-spacing:.06em;margin-right:.85em;vertical-align:1px} .perch-app.ph-first .rd-page .evidence.relay{color:#f7d7aa;background:#f7d7aa0a;border-color:#f7d7aa47}` +
      ` .perch-app.ph-first .rd-page .evidence.inference{color:#ded6f5;border-color:#ded6f54a;background:#ded6f50c} .perch-app.ph-first .rd-page .clip{display:block;color:var(--rd-soft);margin-top:8px;font:400 14px/1.65 var(--rd-sans);letter-spacing:.02em} .perch-app.ph-first .rd-empty{display:flex;flex-direction:column;align-items:flex-start;gap:1em;padding-top:clamp(28px,6cqw,72px)} .perch-app.ph-first .rd-empty .ico{width:40px;height:40px;color:var(--rd-mint)} .perch-app.ph-first .rd-empty h3{margin:0;font:500 clamp(20px,1.9cqw,27px)/1.7 var(--rd-serif);letter-spacing:.045em;color:#FFF3DC} .perch-app.ph-first .rd-journal{width:min(100%,760px);margin:clamp(8px,2.2cqw,28px) 0 0 clamp(0px,2.4cqw,44px);padding:0 0 64px} .perch-app.ph-first .rd-top{display:flex;align-items:center;gap:1.8em;margin-bottom:.4em} .perch-app.ph-first .rd-toplink{appearance:none;border:0;background:none;font:inherit;color:var(--rd-soft);font-size:.88em;letter-spacing:.06em;cursor:pointer;padding:.35em 0;min-height:40px;white-space:nowrap} .perch-app.ph-first .rd-toplink:hover{color:var(--rd-gold)} .perch-app.ph-first .rd-calendar{display:flex;align-items:center;gap:16px;flex-wrap:wrap;font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-size:.91em;color:var(--rd-gold);letter-spacing:.06em;margin:0 0 1.1em} .perch-app.ph-first .rd-cal-btn{appearance:none;border:0;background:none;font:inherit;color:var(--rd-mint);font-size:.94em;letter-spacing:0;cursor:pointer;padding:.35em 0;min-height:40px;white-space:nowrap} .perch-app.ph-first .rd-cal-btn:hover{color:var(--rd-gold)} .perch-app.ph-first .rd-cal-date{font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-size:.94em;color:var(--rd-soft);letter-spacing:0} .perch-app.ph-first .rd-journal .rd-title{margin-bottom:.85em} .perch-app.ph-first .rd-notice{margin:0 0 24px;color:var(--rd-gold);font-size:.92em;letter-spacing:.04em} .perch-app.ph-first .rd-today-back{appearance:none;border:0;background:none;color:var(--rd-mint);font:inherit;font-size:.88em;letter-spacing:.04em;min-height:40px;cursor:pointer;padding:.5em 0;margin-top:14px} .perch-app.ph-first .rd-log{display:grid;grid-template-columns:clamp(94px,8.5cqw,145px) minmax(0,1fr);margin:0;min-width:0} .perch-app.ph-first .rd-time{height:100%;position:relative;color:var(--rd-gold);font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-weight:350;font-size:clamp(16px,1.35cqw,20px);line-height:1.35;padding-top:.1em;min-width:0;white-space:nowrap} .perch-app.ph-first .rd-time:before{content:"";position:absolute;top:1.65em;right:1.04em;width:1px;height:calc(100% - 1.5em);background:linear-gradient(#ffd89977,#ffd89911)} .perch-app.ph-first .rd-time i{position:absolute;right:.72em;top:.62em;width:.7em;height:.7em;background:var(--rd-gold);clip-path:polygon(50% 0,61% 38%,100% 50%,61% 60%,50% 100%,39% 60%,0 50%,39% 38%)} .perch-app.ph-first .rd-log-main{min-width:0;padding-bottom:clamp(28px,4.6cqw,62px)} .perch-app.ph-first .rd-log-meta{display:block;color:#c1d6e1;font-size:.86em;line-height:1.8;letter-spacing:.06em;overflow-wrap:anywhere} .perch-app.ph-first .rd-log h3.perch-day-body{font-family:var(--rd-sans);font-weight:400;font-size:clamp(18px,1.5cqw,23px);line-height:1.78;letter-spacing:.018em;color:#FFF3DC;margin:.45em 0 0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}` +
      ` .perch-app.ph-first .rd-ov-summary{margin:0 0 1em;color:var(--rd-soft);font-size:1.02em;line-height:1.8;letter-spacing:.02em} .perch-app.ph-first .rd-ov-summary b{color:#FFF3DC;font-weight:500} .perch-app.ph-first .rd-ov-range{font-family:var(--rd-num);font-variant-numeric:tabular-nums;color:#FFF3DC} .perch-app.ph-first .rd-ov .facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.6em;align-items:stretch;margin:1em 0 1.4em;padding:0;border:0;color:var(--rd-soft);font-size:.9em} .perch-app.ph-first .rd-ov .rd-fact{border-top:var(--rd-rule);border-bottom:var(--rd-rule);padding:1.1em .9em;min-width:0} .perch-app.ph-first .rd-ov .rd-fact+.rd-fact{border-left:var(--rd-rule)} .perch-app.ph-first .rd-ov .rd-fact-label{display:block;font-family:var(--rd-sans);font-size:.9em;letter-spacing:.06em;color:var(--rd-soft)} .perch-app.ph-first .rd-ov .rd-fact b{display:block;font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-weight:350;font-size:clamp(26px,2.6cqw,40px);line-height:1.35;color:var(--rd-gold);margin-top:.25em} .perch-app.ph-first .rd-ov-note{margin:.2em 0 1em;color:var(--rd-soft);font-size:.86em} .perch-app.ph-first .rd-search{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.6em;margin:1.4em 0 .6em;font-size:.94em;color:var(--rd-soft)} .perch-app.ph-first .rd-search label{letter-spacing:.06em} .perch-app.ph-first .rd-search input{min-width:0;width:min(62%,340px);padding:.65em 1.1em;border:var(--rd-rule);background:#081729a6;color:#FFF3DC;font:inherit;border-radius:20px} .perch-app.ph-first .rd-search input::placeholder{color:#8fa7b5;opacity:1} .perch-app.ph-first .rd-search-results{list-style:none;padding:0;margin:.5em 0 1.4em;display:grid;gap:.7em} .perch-app.ph-first .rd-search-result{min-width:0;padding:.8em 1em;border:var(--rd-rule);border-radius:12px;background:#0b1e2ba8;color:#e8eee8} .perch-app.ph-first .rd-search-result time,.perch-app.ph-first .rd-search-type{display:inline-block;color:var(--rd-soft);font-size:.82em;margin-right:.8em} .perch-app.ph-first .rd-search-result p{margin:.45em 0 0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65;color:#f4efdf} .perch-app.ph-first .rd-search input:disabled{opacity:.62;cursor:not-allowed;border-style:dashed} .perch-app.ph-first .rd-search-note{margin:.2em 0 1.4em;color:var(--rd-soft);font-size:.84em;letter-spacing:.04em} .perch-app.ph-first .rd-revision{margin:0 0 1.75em;padding-top:1.45em;border-top:var(--rd-rule);min-width:0} .perch-app.ph-first .rd-revision-title{margin:0 0 .35em;font-family:var(--rd-serif);font-weight:500;font-size:clamp(20px,1.63cqw,27px);line-height:1.7;letter-spacing:.04em;color:#FFF3DC;overflow-wrap:anywhere} .perch-app.ph-first .rd-contradiction .rd-revision-title{font-size:clamp(16px,1.25cqw,20px);color:var(--rd-gold);overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-step{position:relative;border-left:var(--rd-rule);padding:0 0 1.1em 1.65em;margin:.8em .3em 0;min-width:0} .perch-app.ph-first .rd-step:before{content:"✦";position:absolute;left:-.5em;top:0;color:var(--rd-gold);background:#0d2030;line-height:1.45;font-size:.8em} .perch-app.ph-first .rd-step-meta{display:block;color:#c1d6e1;font-size:.86em;line-height:1.8;letter-spacing:.06em;overflow-wrap:anywhere} .perch-app.ph-first .rd-step-label{color:var(--rd-mint);font-family:var(--rd-sans);letter-spacing:.08em;margin-right:.7em} .perch-app.ph-first .rd-when{font-family:var(--rd-num);font-variant-numeric:tabular-nums;color:var(--rd-soft);font-size:.94em;overflow-wrap:anywhere} .perch-app.ph-first .rd-step-body{margin:.4em 0 0;color:#f5eddd;font-family:var(--rd-sans);font-weight:400;font-size:clamp(16px,1.28cqw,21px);line-height:1.78;letter-spacing:.018em;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-orig-rec+.rd-orig-rec{margin-top:1em;padding-top:1em;border-top:var(--rd-rule)}` +
      ` .perch-app.ph-first .rd-orig-rec .rd-step-meta{margin-top:.15em} .perch-app.ph-first .rd-orig-rec .rd-step-body{margin-top:.25em} .perch-app.ph-first .rd-source{margin:.5em 0 0;color:var(--rd-soft);font-family:var(--rd-num);font-size:.82em;line-height:1.7;letter-spacing:.02em;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-src-toggle,.perch-app.ph-first .rd-source-btn{margin:.5em 0 .1em} .perch-app.ph-first .rd-contra{margin-top:1.6em} .perch-app.ph-first .rd-contradiction .perch-rel-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(14px,2.4cqw,36px);margin:.6em 0 0;align-items:start} .perch-app.ph-first .rd-contradiction .perch-rel-side{min-width:0;padding:0;border:0;background:none;border-radius:0} .perch-app.ph-first .rd-contradiction .perch-rel-side .step{margin-top:0} .perch-app.ph-first .rd-status-tabs{display:flex;flex-wrap:wrap;gap:.5em 1.1em;margin:0 0 1.3em} .perch-app.ph-first .rd-status-tab{appearance:none;border:var(--rd-rule);border-radius:999px;background:transparent;color:var(--rd-soft);font:inherit;font-size:.9em;line-height:1.4;letter-spacing:.04em;padding:.5em 1.1em;min-height:38px;cursor:pointer;white-space:nowrap} .perch-app.ph-first .rd-status-tab:hover{color:var(--rd-gold);border-color:#ffda9e66} .perch-app.ph-first .rd-status-tab.chosen{color:#FFF3DC;border-color:var(--rd-mint);background:#142f4555} .perch-app.ph-first .rd-more{display:inline-flex;margin:1em 0 0} .perch-app.ph-first .rd-status-groups{display:flex;flex-direction:column;gap:1.4em} .perch-app.ph-first .rd-status-group{margin:0;padding:1.35em clamp(16px,2.2cqw,30px) 1.1em;border:var(--rd-rule);border-radius:18px;background:linear-gradient(160deg,#122b4055,#0a1a2a44);min-width:0} .perch-app.ph-first .rd-group-title{margin:0 0 .8em;font-family:var(--rd-serif);font-weight:500;font-size:clamp(21px,1.7cqw,28px);line-height:1.6;letter-spacing:.045em;color:#FFF3DC} .perch-app.ph-first .rd-count{font-family:var(--rd-num);font-variant-numeric:tabular-nums;color:var(--rd-gold);font-weight:350;font-size:.82em;letter-spacing:.02em;margin-left:.15em} .perch-app.ph-first .rd-list{display:flex;flex-direction:column} .perch-app.ph-first .rd-option{margin:0;padding:1.15em 0 .9em;border-top:var(--rd-rule);min-width:0} .perch-app.ph-first .rd-option:first-child{border-top:0;padding-top:.2em} .perch-app.ph-first .rd-option-ts{margin:0 0 .35em;color:var(--rd-gold);font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-weight:350;font-size:.84em;line-height:1.6;letter-spacing:.03em;overflow-wrap:anywhere} .perch-app.ph-first .rd-option-ep{font-size:12px;margin:0 0 .35em} .perch-app.ph-first .rd-option-body{margin:.3em 0 0;color:#f5eddd;font-family:var(--rd-sans);font-weight:400;font-size:clamp(16px,1.3cqw,21px);line-height:1.78;letter-spacing:.018em;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-status-group .perch-status-empty{margin:.6em 0 0;color:var(--rd-soft);font-size:.92em} .perch-app.ph-first .rd-status-pair{border-top:0;padding-top:0;margin:0 0 1em} .perch-app.ph-first .rd-status-groups .rd-option .rd-source{margin:.4em 0 0} .perch-app.ph-first .rd-cat{display:flex;flex-direction:column;gap:clamp(18px,2.4cqw,34px);min-width:0} .perch-app.ph-first .rd-cat-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(20px,3cqw,48px);align-items:start} .perch-app.ph-first .rd-entry{margin:0;padding:0;border:0;background:none;border-radius:0;min-width:0} .perch-app.ph-first .rd-cat-list{list-style:none;padding:0;margin:0} .perch-app.ph-first .rd-cat .perch-cat-row{margin:0;min-width:0} .perch-app.ph-first .rd-cat .perch-cat-item{appearance:none;position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:.2em;font:inherit;width:100%;text-align:left;padding:1em 2.2em 1em 0;border:0;border-top:var(--rd-rule);border-radius:0;background:none;color:#FFF3DC;cursor:pointer;white-space:normal;overflow-wrap:anywhere}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-item:hover{color:var(--rd-mint)} .perch-app.ph-first .rd-cat .perch-cat-item:after{content:"＋";position:absolute;right:.3em;top:.75em;color:var(--rd-mint);font-family:var(--rd-sans);font-size:.95em} .perch-app.ph-first .rd-cat .perch-cat-item:hover:after{color:var(--rd-gold)} .perch-app.ph-first .rd-cat .perch-cat-person{padding:.75em 2.2em .75em 0;flex-direction:row;align-items:baseline;justify-content:space-between;gap:.4em 1em;flex-wrap:wrap} .perch-app.ph-first .rd-cat .perch-cat-name{display:inline-block;color:var(--rd-gold);font-family:var(--rd-serif);font-weight:500;font-size:clamp(17px,1.35cqw,21px);letter-spacing:.045em;line-height:1.7;margin:0} .perch-app.ph-first .rd-cat .perch-cat-ts{color:var(--rd-soft);font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-size:.78em;line-height:1.7;margin:0;white-space:nowrap} .perch-app.ph-first .rd-cat .perch-cat-body{display:block;width:100%;color:#FFF3DC;font-family:var(--rd-sans);font-weight:400;font-size:clamp(16px,1.22cqw,19px);line-height:1.78;letter-spacing:.018em;margin:.1em 0 0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-cat .perch-cat-refs{display:block;color:var(--rd-soft);font-family:var(--rd-num);font-variant-numeric:tabular-nums;font-size:.78em;line-height:1.75;letter-spacing:.02em;margin-top:.25em;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-cat .perch-cat-h{margin:0 0 .55em;font-family:var(--rd-serif);font-weight:500;font-size:clamp(21px,1.63cqw,27px);line-height:1.6;letter-spacing:.045em;color:#FFF3DC} .perch-app.ph-first .rd-cat .perch-cat-empty{margin:.4em 0 .2em;color:var(--rd-soft);font-size:.9em;letter-spacing:.03em} .perch-app.ph-first .rd-self{padding:clamp(18px,2.4cqw,30px);border:var(--rd-rule);border-radius:18px;background:linear-gradient(160deg,#122b4055,#0a1a2a44);min-width:0} .perch-app.ph-first .rd-self-title{margin:0 0 .7em} .perch-app.ph-first .rd-self-groups{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start} .perch-app.ph-first .rd-reading .perch-cat-detail{margin:0;padding:clamp(18px,2.4cqw,32px);border:var(--rd-rule);border-radius:20px;background:linear-gradient(160deg,#163248,#0c1e31);box-shadow:0 18px 66px #030c1955;min-width:0} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-h{margin:0 0 .6em;font-family:var(--rd-serif);font-weight:500;font-size:clamp(20px,1.7cqw,26px);letter-spacing:.045em;line-height:1.6;color:#FFF3DC} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-kind{margin:0 0 .7em;color:var(--rd-mint);font-size:.9em;letter-spacing:.04em} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-field{margin:.35em 0;color:var(--rd-soft);font-size:.9em;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-related{margin-top:1.2em;padding-top:1em;border-top:var(--rd-rule)} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-related .perch-cat-h{font-size:clamp(17px,1.3cqw,21px);margin-bottom:.5em} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-list{list-style:none;margin:0;padding:0} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-row{margin:0;padding:.8em 0;border-top:var(--rd-rule)}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-head{display:flex;align-items:center;justify-content:space-between;gap:.6em;flex-wrap:wrap;margin-bottom:.45em}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-head .perch-cat-h{margin:0}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-pager{display:flex;align-items:center;gap:8px;color:var(--rd-soft);font:14px var(--rd-num);font-variant-numeric:tabular-nums}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-pager button{background:#15324780;color:var(--rd-mint);border:var(--rd-rule);width:36px;height:36px;border-radius:50%;font:22px/1 var(--rd-sans);cursor:pointer}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-pager button:disabled{opacity:.42;cursor:default}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-index{display:inline-block;min-width:2.6em;font:14px var(--rd-num);color:var(--rd-mint);font-variant-numeric:tabular-nums}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-item[aria-expanded=true]:after{content:"−";color:var(--rd-gold)}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-item[aria-expanded=true] .perch-cat-name{color:var(--rd-mint)}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-item[aria-expanded=false] .perch-cat-body{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-item .perch-cat-ts{white-space:normal}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-detail{margin:0 0 1em}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-detail .perch-cat-field{font-size:1em;color:#fff3dc}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-sec[data-empty=true]{display:flex;align-items:baseline;flex-wrap:wrap;gap:.25em 1.3em}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-sec[data-empty=true] .rd-cat-head{margin:0}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-sec[data-empty=true] .perch-cat-h{font-size:1em;color:var(--rd-soft)}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-sec[data-empty=true] .perch-cat-empty{margin:0;font-size:.85em}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-fold{color:var(--rd-mint);font-size:.88em}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-detail[data-prose]{padding:0;border:0;background:none;box-shadow:none}` +
      ` .perch-app.ph-first .rd-cat .perch-cat-detail[data-prose] .perch-cat-field{font-size:.85em;color:var(--rd-soft);font-weight:400}` +
      ` .perch-app.ph-first .rd-cat .rd-cat-prose{white-space:pre-wrap;overflow-wrap:anywhere;color:#fff3dc;font:400 clamp(16px,1.4cqw,20px)/1.95 var(--rd-sans);letter-spacing:.02em;margin:0 0 1em}` +
      ` .perch-app.ph-first .rd-cat button:focus-visible{outline:2px solid var(--rd-mint);outline-offset:2px}` +
      ` .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-name{color:var(--rd-gold);font-family:var(--rd-serif);font-weight:500;letter-spacing:.045em;margin-right:.6em} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-body{display:block;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;margin:.2em 0 0;color:#FFF3DC;line-height:1.78} .perch-app.ph-first .rd-reading .perch-cat-detail .perch-cat-refs{display:block;color:var(--rd-soft);font-family:var(--rd-num);font-size:.8em;margin-top:.2em;overflow-wrap:anywhere} @container perchpage (max-width:850px){.perch-app.ph-first .rd-reader{display:block;margin-top:10px;padding-bottom:48px} .perch-app.ph-first .rd-side{position:static;display:flex;flex-wrap:wrap;align-items:center;gap:4px 18px;margin:0 0 1.5em;min-width:0} .perch-app.ph-first .rd-side-links{order:3;flex:1 0 100%;margin-top:0;display:flex;flex-direction:row;flex-wrap:wrap;gap:2px 2cqw;border-bottom:var(--rd-rule);padding-bottom:4px} .perch-app.ph-first .rd-side-link{width:auto;height:auto;padding:.5em 0;font-size:.94em;gap:.45em} .perch-app.ph-first .rd-side-link.chosen:after{display:none} .perch-app.ph-first .rd-home-link{margin-top:0} .perch-app.ph-first .rd-journal{width:min(100%,86cqw);margin-left:0;padding-bottom:48px} .perch-app.ph-first .rd-reading{max-width:none}} @container perchpage (max-width:700px){.perch-app.ph-first .rd-cat-grid{grid-template-columns:minmax(0,1fr);gap:22px} .perch-app.ph-first .rd-self-groups{grid-template-columns:minmax(0,1fr);gap:18px} .perch-app.ph-first .rd-title{font-size:clamp(30px,7cqw,44px)}} @container perchpage (max-width:600px){.perch-app.ph-first .rd-page{font-size:16px} .perch-app.ph-first .rd-journal{width:100%;padding-top:6px} .perch-app.ph-first .rd-journal .rd-title{font-size:34px} .perch-app.ph-first .rd-reading .rd-title{font-size:32px} .perch-app.ph-first .rd-log{grid-template-columns:75px minmax(0,1fr)} .perch-app.ph-first .rd-time{font-size:15px} .perch-app.ph-first .rd-time:before{right:.76em} .perch-app.ph-first .rd-time i{right:.42em} .perch-app.ph-first .rd-log h3.perch-day-body{font-size:20px} .perch-app.ph-first .rd-top{gap:1.1em;flex-wrap:wrap} .perch-app.ph-first .rd-calendar{gap:10px;font-size:13px} .perch-app.ph-first .rd-page .evidence{font-size:12px} .perch-app.ph-first .rd-ov .facts{gap:.3em} .perch-app.ph-first .rd-ov .rd-fact{padding:1em .4em} .perch-app.ph-first .rd-ov .rd-fact b{font-size:26px} .perch-app.ph-first .rd-search{flex-direction:column;align-items:flex-start;gap:.35em} .perch-app.ph-first .rd-search input{width:100%} .perch-app.ph-first .rd-contradiction .perch-rel-pair{grid-template-columns:minmax(0,1fr);gap:1em} .perch-app.ph-first .rd-step{padding-left:1.3em;margin-left:.15em} .perch-app.ph-first .rd-self{padding:18px}} @container perchpage (max-width:400px){.perch-app.ph-first .rd-log{grid-template-columns:70px minmax(0,1fr)} .perch-app.ph-first .rd-side-link{font-size:14px} .perch-app.ph-first .rd-calendar{gap:6px} .perch-app.ph-first .rd-ov .rd-fact{padding:.9em .3em}} @media (prefers-reduced-motion:reduce){.perch-app.ph-first .rd-page *{transition:none!important;animation:none!important}}`;


    function firstActive(page) {
      if (page === 'today') return 'today';
      if (page === 'graph') return 'graph';
      if (page === 'home') return 'home';
      return 'map';
    }
    function FirstShell(props) {
      const [open, setOpen] = useState(false);
      const cur = firstActive(props.page);
      const scene = useLight('scene');
      const go = (key) => { setOpen(false); props.setPage(key); };
      return h('div', { className: 'perch-app ph-first', 'data-scene': scene,
        'data-page': props.page === 'today' || props.page === 'map' ? props.page : 'book' },
        atmosphere(props.page, scene),
        h('div', { className: 'pf-frame' },
          h('header', { className: 'pf-head' },
            h('button', { type: 'button', 'aria-label': '返回首页', className: 'pf-brand', onClick: () => go('home') },
              h('img', { className: 'pf-logo', src: '/perch/assets?name=' + encodeURIComponent('wordmark.svg'), alt: 'perch' })),
            h('nav', { className: 'pf-nav' + (open ? ' pf-open' : ''), 'aria-label': '页面' },
              FIRST_NAV.map(([key, label]) => h('button', { key, type: 'button', onClick: () => go(key), 'aria-current': cur === key ? 'page' : undefined }, label))),
            h('button', { type: 'button', className: 'pf-menu', 'aria-label': '打开导航', 'aria-expanded': open ? 'true' : 'false', onClick: () => setOpen((v) => !v) },
              h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true }, h('path', { d: 'M4 7h16M4 12h16M4 17h16' })))),
          h('div', { className: 'pf-main' }, props.children)));
    }

    const LATE_CSS =
      `.perch-app.ph-late .lt-view{min-width:0} .perch-app.ph-late .lt-head{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin:2px 0 26px} .perch-app.ph-late .lt-eyebrow{color:var(--lp-mint);font-size:12px;letter-spacing:.18em;text-transform:uppercase;line-height:1.6} .perch-app.ph-late .perch-title{font-family:var(--lp-serif);font-weight:500;font-size:clamp(34px,4.4cqw,54px);line-height:1.15;letter-spacing:.04em;color:var(--lp-ink);margin:10px 0 8px} .perch-app.ph-late .lt-head-p{margin:0;color:var(--lp-muted);font-size:14px;line-height:1.7;max-width:650px} .perch-app.ph-late .lt-head-mark{font-size:12px;color:var(--lp-dim);text-align:right;white-space:nowrap;padding-bottom:5px} .perch-app.ph-late .lt-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}` +
      `.perch-app.ph-late .lt-callout{padding:15px 17px;background:#bce6dd0a;border-left:2px solid var(--lp-mint);border-radius:0 12px 12px 0;color:#c4d7d1;font-size:13px;line-height:1.7;margin:0 0 16px} .perch-app.ph-late .lt-callout.gold{background:#edce9b0a;border-left-color:var(--lp-gold)} .perch-app.ph-late .lt-callout.red{background:#e6a9a00b;border-left-color:var(--lp-rose)} .perch-app.ph-late .lt-callout strong{display:block;color:var(--lp-ink);font-weight:550} .perch-app.ph-late .lt-callout p{margin:4px 0 0} .perch-app.ph-late .lt-foot{color:var(--lp-dim);font-size:12px;line-height:1.7;margin:9px 1px 0} .perch-app.ph-late .lt-badge{display:inline-flex;align-items:center;gap:7px;border-radius:20px;padding:5px 10px;border:1px solid #ffffff20;background:#ffffff06;color:var(--lp-muted);font-size:12px;line-height:1.4;white-space:nowrap} .perch-app.ph-late .lt-badge:before{content:"";width:6px;height:6px;border-radius:50%;background:var(--lp-dim)} .perch-app.ph-late .lt-badge-ok{color:#c5e8db;border-color:#bce6dd35} .perch-app.ph-late .lt-badge-ok:before{background:var(--lp-mint);box-shadow:0 0 10px #bce6dd80}` +
      `.perch-app.ph-late .lt-card,.perch-app.ph-late .perch-set-group,.perch-app.ph-late .perch-about-card,.perch-app.ph-late .perch-dm-card{padding:23px 25px;margin:0 0 15px;border:1px solid #d2e2d51b;border-radius:18px;background:linear-gradient(135deg,#0e2532e8,#0a1c29df);box-shadow:0 18px 50px #00000015} .perch-app.ph-late .lt-card-top{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin:0 0 14px} .perch-app.ph-late .perch-set-h,.perch-app.ph-late .lt-card-h,.perch-app.ph-late .perch-about-h,.perch-app.ph-late .perch-dm-h{font-family:var(--lp-serif);font-weight:500;font-size:22px;line-height:1.35;letter-spacing:.03em;color:var(--lp-ink);margin:0;padding:0} .perch-app.ph-late .lt-sub{color:var(--lp-muted);font-size:13px;line-height:1.65;margin:4px 0 0} .perch-app.ph-late .lt-group-tag{color:var(--lp-dim);font-size:12px;letter-spacing:.07em;white-space:nowrap;padding-top:5px}` +
      `.perch-app.ph-late .lt-row{display:grid;grid-template-columns:minmax(180px,1fr) minmax(220px,360px);align-items:center;gap:24px;margin:0;padding:13px 0;border-top:1px solid #ffffff12;color:var(--lp-ink);font-size:14px} .perch-app.ph-late .lt-card-top+.lt-row{border-top:0;padding-top:2px} .perch-app.ph-late .lt-rowtext{display:block;min-width:0} .perch-app.ph-late .lt-label{display:flex;align-items:center;flex-wrap:wrap;gap:8px;color:#c1d6e1;font-size:14px;line-height:1.5} .perch-app.ph-late .lt-perm{font-size:12px;letter-spacing:.05em;border-radius:6px;padding:3px 7px;line-height:1.4;white-space:nowrap} .perch-app.ph-late .lt-perm.edit{color:var(--lp-mint);background:#bce6dd12} .perch-app.ph-late .lt-perm.read{color:#b7cee3;background:#add6e312} .perch-app.ph-late .lt-perm.fixed{color:var(--lp-gold);background:#edce9b12} .perch-app.ph-late .lt-hint{display:block;color:var(--lp-dim);font-size:12px;line-height:1.55;margin-top:2px} .perch-app.ph-late .lt-control{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;min-width:0} .perch-app.ph-late .lt-ro-val{color:var(--lp-muted);font-size:13px;overflow-wrap:anywhere;text-align:right} .perch-app.ph-late .lt-unit{color:var(--lp-muted);font-size:12px}` +
      `.perch-app.ph-late .lt-in,.perch-app.ph-late .lt-area,.perch-app.ph-late .perch-set-import .perch-set-in{font:inherit;font-size:14px;line-height:1.5;min-height:38px;padding:7px 11px;border:1px solid #38505a;border-radius:10px;background:#071722;color:var(--lp-ink);min-width:0;max-width:100%;box-sizing:border-box;flex:none} .perch-app.ph-late .lt-in{width:160px} .perch-app.ph-late .lt-time{width:98px;text-align:center;font-variant-numeric:tabular-nums} .perch-app.ph-late .lt-num{width:76px;text-align:center} .perch-app.ph-late .lt-wide{width:min(100%,300px)} .perch-app.ph-late .lt-select{min-width:142px} .perch-app.ph-late .lt-any{width:100%} .perch-app.ph-late .lt-area{display:block;width:100%;min-height:64px;resize:vertical} .perch-app.ph-late .lt-in::placeholder,.perch-app.ph-late .lt-area::placeholder{color:#8fa7b5;opacity:1} .perch-app.ph-late .lt-switch{appearance:none;position:relative;flex:none;width:43px;height:25px;min-height:0;padding:2px;margin:0;border:1px solid #527076;border-radius:20px;background:#20343b;cursor:pointer;transition:.2s;box-sizing:border-box} .perch-app.ph-late .lt-switch:after{content:"";position:absolute;top:3px;left:3px;width:17px;height:17px;border-radius:50%;background:#a4b5b2;transition:.2s} .perch-app.ph-late .lt-switch[aria-checked=true]{background:#497c75;border-color:#82b5aa} .perch-app.ph-late .lt-switch[aria-checked=true]:after{left:21px;background:#e4f2e5} .perch-app.ph-late .lt-switch:disabled{opacity:.4;cursor:not-allowed}` +
      `.perch-app.ph-late .perch-btn{display:inline-flex;align-items:center;justify-content:center;font:inherit;font-size:13px;font-weight:400;line-height:1.4;margin:0;padding:8px 13px;min-height:34px;border:1px solid #527078;border-radius:10px;background:#102b38;color:var(--lp-ink);cursor:pointer;white-space:nowrap;transition:border-color .18s,background .18s;box-sizing:border-box} .perch-app.ph-late .perch-btn:hover{border-color:#bce6dd80;background:#163541} .perch-app.ph-late .perch-btn:disabled{opacity:.48;cursor:not-allowed} .perch-app.ph-late .lt-primary{background:var(--lp-mint);border-color:var(--lp-mint);color:#10272a;font-weight:600} .perch-app.ph-late .lt-primary:hover{background:var(--lp-mint);border-color:var(--lp-mint);filter:brightness(1.05)} .perch-app.ph-late .lt-subtle{background:transparent} .perch-app.ph-late .lt-subtle:hover{background:#ffffff0a} .perch-app.ph-late .lt-linkbtn{display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:8px 13px;border:1px solid #527078;border-radius:10px;background:#102b38;color:var(--lp-ink);font-size:13px;line-height:1.4;text-decoration:none;white-space:nowrap;transition:border-color .18s,background .18s} .perch-app.ph-late .lt-linkbtn:hover{border-color:#bce6dd80;background:#163541} .perch-app.ph-late .lt-linkbtn-off{opacity:.48;cursor:not-allowed;background:#0c202c;color:var(--lp-muted)} .perch-app.ph-late .perch-btn:focus-visible,.perch-app.ph-late .lt-linkbtn:focus-visible,.perch-app.ph-late .lt-in:focus-visible,.perch-app.ph-late .lt-area:focus-visible,.perch-app.ph-late .lt-switch:focus-visible{outline:2px solid var(--lp-mint);outline-offset:2px}` +
      `.perch-app.ph-late .perch-note{color:var(--lp-muted);font-size:13px;line-height:1.65;margin:5px 0 0} .perch-app.ph-late .perch-note.perch-error,.perch-app.ph-late .perch-error{color:#f0b8ae} .perch-app.ph-late .perch-warn,.perch-app.ph-late .perch-note.perch-warn{color:var(--lp-gold)} .perch-app.ph-late .perch-set-ok{color:var(--lp-mint);font-size:12px} .perch-app.ph-late .lt-save-row{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin:0;padding-top:14px;border-top:1px solid #ffffff12} .perch-app.ph-late .lt-extra,.perch-app.ph-late .perch-set-extra,.perch-app.ph-late .perch-set-login,.perch-app.ph-late .perch-set-qq,.perch-app.ph-late .perch-set-assets{margin:14px 0 0;padding-top:12px;border-top:1px solid #ffffff12;color:var(--lp-muted);font-size:13px} .perch-app.ph-late .perch-set-login p,.perch-app.ph-late .perch-set-qq p,.perch-app.ph-late .perch-set-extra p{margin:4px 0;color:var(--lp-muted);font-size:13px} .perch-app.ph-late .perch-set-qq{display:flex;flex-wrap:wrap;gap:4px 18px} .perch-app.ph-late .perch-set-link{color:var(--lp-mint);text-decoration:none} .perch-app.ph-late .perch-set-link:hover{color:var(--lp-gold)} .perch-app.ph-late .perch-set-extra>.perch-btn,.perch-app.ph-late .perch-set-about{margin-top:10px} .perch-app.ph-late .perch-set-item{margin:8px 0;padding:9px 12px;border:1px solid #ffffff12;border-left:2px solid #3d5960;background:#ffffff06;border-radius:8px;overflow-wrap:anywhere} .perch-app.ph-late .perch-set-list{list-style:none;padding:0;margin:6px 0} .perch-app.ph-late .perch-set-item p{font-size:12px;margin:3px 0 0} .perch-app.ph-late .perch-set-del{margin-left:8px;min-height:28px;padding:4px 10px;font-size:12px} .perch-app.ph-late .perch-set-import{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px;margin-top:12px} .perch-app.ph-late .perch-set-import .perch-set-field{display:flex;flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:4px;margin:0;padding:0;border:0} .perch-app.ph-late .perch-set-import .perch-set-label{min-width:0;color:var(--lp-muted);font-size:12px} .perch-app.ph-late .perch-set-import .perch-set-in{width:100%;font-size:13px;min-height:34px;padding:6px 10px} .perch-app.ph-late .perch-set-import-btn{align-self:end;justify-self:start} .perch-app.ph-late .perch-set-login .perch-actions,.perch-app.ph-late .perch-set-extra .perch-actions{margin:6px 0}` +
      `.perch-app.ph-late .lt-notes-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:17px;align-items:start;margin:0 0 17px} .perch-app.ph-late .perch-notes-sec{margin:0;min-width:0} .perch-app.ph-late .perch-notes-list{list-style:none;padding:0;margin:0} .perch-app.ph-late .lt-note-list{display:grid;gap:17px} .perch-app.ph-late .perch-notes-item.lt-note{position:relative;overflow:hidden;margin:0;min-height:220px;padding:25px 27px 22px;border:1px solid #e8ca8b35;border-radius:4px 16px 16px 16px;background:linear-gradient(145deg,#2b302c,#192b2f);box-shadow:0 22px 55px #0004} .perch-app.ph-late .lt-note:before{content:"";position:absolute;left:-1px;top:-1px;width:34px;height:34px;background:linear-gradient(45deg,#071522 49%,#b8945a 50%,#354039 54%);clip-path:polygon(0 0,100% 0,0 100%);opacity:.85} .perch-app.ph-late .lt-note-top{display:flex;justify-content:space-between;align-items:center;gap:12px;color:var(--lp-gold);font-size:12px;line-height:1.6} .perch-app.ph-late .perch-notes-ts{margin:0;color:var(--lp-gold);font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap} .perch-app.ph-late .perch-notes-body.lt-note-body{font-family:var(--lp-serif);font-weight:500;font-size:clamp(19px,1.7cqw,23px);line-height:1.8;letter-spacing:.02em;margin:24px 0 22px;color:#f1e8d7;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-late .lt-clip{color:var(--lp-dim);font-size:12px;line-height:1.6;margin:0 0 8px} .perch-app.ph-late .lt-note-meta{display:flex;flex-wrap:wrap;gap:4px 12px;color:var(--lp-muted);font-size:12px;line-height:1.6;border-top:1px solid #ffffff18;padding-top:12px;margin:0} .perch-app.ph-late .perch-notes-act.lt-note-act{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 0} .perch-app.ph-late .lt-src{color:var(--lp-muted);font-size:12px;line-height:1.7;margin:10px 0 0;padding-top:9px;border-top:1px dashed #ffffff1f;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app.ph-late .perch-notes-read{min-height:240px;padding:22px;border:1px dashed #557078;border-radius:16px;color:var(--lp-muted);background:transparent} .perch-app.ph-late .perch-notes-read .perch-notes-h{color:var(--lp-ink);font-family:var(--lp-serif);font-weight:500;font-size:18px;line-height:1.4;letter-spacing:.02em;margin:0 0 8px} .perch-app.ph-late .lt-read-quiet{color:var(--lp-dim);font-size:12px;line-height:1.65;margin:0 0 14px} .perch-app.ph-late .audit-empty{padding:24px;border:1px dashed #405962;border-radius:12px;color:var(--lp-dim);text-align:center;font-size:12px;line-height:1.65;margin:0} .perch-app.ph-late .lt-read-list{margin-top:2px} .perch-app.ph-late .lt-read-entry{margin:0;padding:11px 0;border:0;border-top:1px solid #ffffff18;border-radius:0;list-style:none;color:#c1d6e1;font-size:13px;line-height:1.65;overflow-wrap:anywhere} .perch-app.ph-late .lt-read-entry:first-child{border-top:0;padding-top:2px} .perch-app.ph-late .lt-read-body{margin:0;white-space:pre-wrap;overflow-wrap:anywhere} .perch-app.ph-late .lt-read-entry .lt-clip{margin:4px 0 0} .perch-app.ph-late .lt-note-msg{margin:0;padding:22px} .perch-app.ph-late .lt-note-why{margin:0} .perch-app.ph-late .lt-note-why .lt-card-h{margin:0 0 6px} .perch-app.ph-late .lt-why-row{display:grid;grid-template-columns:minmax(160px,.7fr) minmax(0,1.3fr);gap:24px;align-items:baseline;padding:13px 0;border-top:1px solid #ffffff12} .perch-app.ph-late .lt-why-row .lt-row-title{color:#c1d6e1;font-size:14px} .perch-app.ph-late .lt-why-row p{margin:0;color:var(--lp-muted);font-size:12px;line-height:1.7;text-align:right}` +
      `.perch-app.ph-late .perch-dm-filter.lt-card{display:block;padding:23px 25px;margin:0 0 15px} .perch-app.ph-late .lt-dm-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 24px} .perch-app.ph-late .lt-dm-person,.perch-app.ph-late .lt-dm-keyword{grid-column:1/-1} .perch-app.ph-late .lt-dm-field{display:flex;flex-direction:row;align-items:center;gap:12px;min-width:0;margin:0;padding:11px 0;border-top:1px solid #ffffff12;color:#c1d6e1;font-size:14px} .perch-app.ph-late .lt-dm-field>span{flex:none;width:52px;color:#c1d6e1;font-size:14px} .perch-app.ph-late .lt-dm-field .lt-in{flex:1;width:auto;min-width:0;min-height:36px;padding:6px 11px;font-size:13px} .perch-app.ph-late .lt-dm-act{display:flex;justify-content:flex-end;gap:8px;padding-top:13px;border-top:1px solid #ffffff12} .perch-app.ph-late .perch-dm-count{margin:0 0 10px;color:var(--lp-muted);font-size:12px} .perch-app.ph-late .lt-dm-thead,.perch-app.ph-late .lt-dm-ahead{display:grid;gap:14px;padding:9px 14px;background:#ffffff05;border:1px solid #ffffff16;border-bottom:0;border-radius:12px 12px 0 0;color:var(--lp-dim);font-size:12px;line-height:1.5} .perch-app.ph-late .lt-dm-thead{grid-template-columns:150px 155px minmax(0,1fr)} .perch-app.ph-late .lt-dm-ahead{grid-template-columns:150px minmax(0,1fr) 92px 54px} .perch-app.ph-late .perch-dm-list.lt-dm-list,.perch-app.ph-late .perch-dm-audit-list{list-style:none;margin:0;padding:0;border:1px solid #ffffff16;border-top:0;border-radius:0 0 12px 12px;overflow:hidden} .perch-app.ph-late .perch-dm-item{display:grid;grid-template-columns:150px 155px minmax(0,1fr);gap:14px;align-items:baseline;margin:0;padding:14px;border:0;border-bottom:1px solid #ffffff12;border-radius:0;overflow-wrap:anywhere} .perch-app.ph-late .perch-dm-item:last-child{border-bottom:0} .perch-app.ph-late .perch-dm-item .perch-dm-meta{color:var(--lp-gold);font-size:12px;line-height:1.65;font-variant-numeric:tabular-nums;margin:0} .perch-app.ph-late .perch-dm-item .perch-dm-person{color:var(--lp-mint);font-size:13px;line-height:1.65;margin:0} .perch-app.ph-late .perch-dm-item .perch-dm-body{color:var(--lp-ink);font-size:14px;line-height:1.7;margin:0;white-space:pre-wrap;word-break:break-word} .perch-app.ph-late .perch-dm-more{margin-top:12px} .perch-app.ph-late .perch-dm-audit-item{display:grid;grid-template-columns:150px minmax(0,1fr) 92px 54px;gap:14px;align-items:center;margin:0;padding:12px 14px;border:0;border-bottom:1px solid #ffffff12;border-radius:0;overflow-wrap:anywhere} .perch-app.ph-late .perch-dm-audit-item:last-child{border-bottom:0} .perch-app.ph-late .perch-dm-audit-item p{margin:0;font-size:12px;line-height:1.65} .perch-app.ph-late .perch-dm-audit-item .perch-dm-meta{color:var(--lp-gold);font-variant-numeric:tabular-nums} .perch-app.ph-late .perch-dm-audit-item .perch-dm-audit-filter{color:var(--lp-muted);overflow-wrap:anywhere} .perch-app.ph-late .perch-dm-audit-item .perch-dm-audit-count{color:var(--lp-ink);font-size:13px;white-space:nowrap} .perch-app.ph-late .perch-dm-audit-del{min-height:28px;padding:4px 10px;font-size:12px} .perch-app.ph-late .lt-audit-act{display:flex;gap:8px;margin:12px 0 0} .perch-app.ph-late .perch-dm-audit-empty,.perch-app.ph-late .perch-dm-empty{margin:0} .perch-app.ph-late .lt-card.lt-gate{max-width:560px;margin:56px auto 0;padding:34px 30px;text-align:center} .perch-app.ph-late .lt-gate-icon{width:66px;height:66px;border:1px solid #bce6dd55;color:var(--lp-mint);border-radius:50%;display:grid;place-items:center;margin:0 auto 18px;font-size:28px;line-height:1} .perch-app.ph-late .lt-gate h2{font-family:var(--lp-serif);font-weight:500;font-size:27px;line-height:1.4;letter-spacing:.03em;color:var(--lp-ink);margin:0 0 10px} .perch-app.ph-late .lt-gate p{color:var(--lp-muted);font-size:13px;line-height:1.75;margin:6px 0 0}` +
      `.perch-app.ph-late .lt-hero{position:relative;overflow:hidden;border-radius:18px;min-height:230px;display:flex;align-items:flex-end;padding:28px;margin:0 0 16px;border:1px solid #d8e8d119;background:radial-gradient(ellipse at 72% 20%,#89d6d34a,transparent 32%),radial-gradient(ellipse at 78% 70%,#edce9b3b,transparent 34%),linear-gradient(128deg,#102637,#0b1b2a 62%,#1b3740)} .perch-app.ph-late .lt-hero:after{content:"";position:absolute;right:9%;top:15%;width:220px;height:150px;border:1px solid #d7e4cf2c;border-radius:50%;transform:rotate(-28deg);box-shadow:0 0 80px #bce6dd13,inset 0 0 40px #edce9b0a} .perch-app.ph-late .lt-hero h2{position:relative;z-index:1;max-width:620px;margin:0;font-family:var(--lp-serif);font-weight:500;font-size:clamp(22px,2.5cqw,30px);line-height:1.5;letter-spacing:.04em;color:var(--lp-ink)} .perch-app.ph-late .lt-pills{display:flex;flex-wrap:wrap;gap:7px;margin:12px 0 4px} .perch-app.ph-late .lt-pill{border:1px solid #3d5960;color:#bfd6d1;border-radius:20px;padding:5px 10px;font-size:12px;line-height:1.5} .perch-app.ph-late .lt-info-cap{color:var(--lp-dim);font-size:12px;letter-spacing:.14em;margin:16px 0 4px;padding-top:14px;border-top:1px solid #ffffff12} .perch-app.ph-late .perch-about-info,.perch-app.ph-late .perch-about-info p{color:var(--lp-muted);font-size:13px;line-height:1.7;margin:3px 0} .perch-app.ph-late .perch-about-sys{color:var(--lp-muted);font-size:12px;margin:4px 0;overflow-wrap:anywhere} .perch-app.ph-late .perch-about-links{display:flex;flex-wrap:wrap;gap:14px;margin:9px 0 0} .perch-app.ph-late .perch-about-link{color:var(--lp-mint);font-size:13px;text-decoration:none;overflow-wrap:anywhere} .perch-app.ph-late .perch-about-link:hover{color:var(--lp-gold)} .perch-app.ph-late .lt-theory p{color:var(--lp-muted);font-size:13px;line-height:1.8;margin:8px 0 0} .perch-app.ph-late .lt-theory .lt-foot{margin-top:8px} .perch-app.ph-late .lt-mini-h{font-family:var(--lp-serif);font-weight:500;font-size:16px;line-height:1.4;letter-spacing:.04em;color:var(--lp-ink);margin:16px 0 6px} .perch-app.ph-late .lt-dg-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin:0} .perch-app.ph-late .lt-dg-note{color:var(--lp-dim);font-size:12px;margin:0} .perch-app.ph-late .perch-about-preview{padding-top:10px;border-top:1px solid #ffffff12} .perch-app.ph-late .perch-about-list{list-style:none;padding:0;margin:8px 0} .perch-app.ph-late .perch-about-field{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 4px;font-size:12px;overflow-wrap:anywhere} .perch-app.ph-late .perch-about-field b{color:var(--lp-mint);font-weight:500} .perch-app.ph-late .perch-about-meta{color:var(--lp-muted);font-size:12px} .perch-app.ph-late .perch-about-log{white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;margin:6px 0;padding:10px 12px;border:1px solid #ffffff1a;border-left:2px solid var(--lp-mint);border-radius:8px;background:#06151f;color:#c1d6e1;font-family:var(--lp-sans);font-size:12px;line-height:1.7} .perch-app.ph-late .perch-about-done{color:var(--lp-mint)} .perch-app.ph-late .lt-excl{margin-top:16px} .perch-app.ph-late .perch-about-fb.lt-fb{display:flex;flex-direction:column;gap:4px;margin:10px 0;color:var(--lp-muted);font-size:12px} .perch-app.ph-late .lt-fb .lt-in,.perch-app.ph-late .lt-fb .lt-area{width:100%} .perch-app.ph-late .perch-about-in{font:inherit;font-size:14px;line-height:1.5;min-height:38px;min-width:0;max-width:100%;box-sizing:border-box;padding:7px 11px;border:1px solid #38505a;border-radius:10px;background:#071722;color:var(--lp-ink)} .perch-app.ph-late .perch-about-in::placeholder{color:#8fa7b5;opacity:1} .perch-app.ph-late .lt-fb-act{margin:6px 0 0} .perch-app.ph-late .perch-about-issue-out{margin-top:12px;padding-top:10px;border-top:1px solid #ffffff12} .perch-app.ph-late .perch-about-issue-out .perch-note{margin-top:8px}` +
      `@container perchpage (max-width:1000px){.perch-app.ph-late .lt-row{grid-template-columns:minmax(0,1fr);gap:8px} .perch-app.ph-late .lt-control{justify-content:flex-start} .perch-app.ph-late .lt-head-mark{display:none}}` +
      `@container perchpage (max-width:700px){.perch-app.ph-late .lt-head{margin:2px 0 20px} .perch-app.ph-late .perch-title{font-size:34px} .perch-app.ph-late .lt-card,.perch-app.ph-late .perch-set-group,.perch-app.ph-late .perch-about-card,.perch-app.ph-late .perch-dm-card,.perch-app.ph-late .perch-dm-filter.lt-card{padding:17px 16px;border-radius:12px} .perch-app.ph-late .lt-card-top{gap:12px;margin-bottom:10px} .perch-app.ph-late .perch-set-h,.perch-app.ph-late .lt-card-h,.perch-app.ph-late .perch-about-h,.perch-app.ph-late .perch-dm-h{font-size:19px} .perch-app.ph-late .lt-row,.perch-app.ph-late .lt-dm-field{padding:11px 0} .perch-app.ph-late .lt-control{justify-content:flex-start} .perch-app.ph-late .lt-control>.lt-in{flex:1;width:auto} .perch-app.ph-late .lt-dg-control,.perch-app.ph-late .lt-dg-actions,.perch-app.ph-late .lt-dm-act,.perch-app.ph-late .lt-save-row{justify-content:flex-start} .perch-app.ph-late .lt-notes-grid{grid-template-columns:minmax(0,1fr);gap:14px} .perch-app.ph-late .lt-why-row{grid-template-columns:minmax(0,1fr);gap:5px;padding:11px 0} .perch-app.ph-late .lt-why-row p{text-align:left} .perch-app.ph-late .perch-notes-item.lt-note{min-height:200px;padding:20px 18px 16px} .perch-app.ph-late .perch-notes-body.lt-note-body{font-size:20px;line-height:1.8;margin:20px 0 18px} .perch-app.ph-late .perch-notes-read{min-height:140px;padding:18px} .perch-app.ph-late .lt-dm-fields{grid-template-columns:minmax(0,1fr)} .perch-app.ph-late .lt-dm-person,.perch-app.ph-late .lt-dm-keyword{grid-column:auto} .perch-app.ph-late .lt-dm-field>span{width:44px} .perch-app.ph-late .lt-dm-thead,.perch-app.ph-late .lt-dm-ahead{display:none} .perch-app.ph-late .perch-dm-list.lt-dm-list,.perch-app.ph-late .perch-dm-audit-list{border:0;border-radius:0} .perch-app.ph-late .perch-dm-item,.perch-app.ph-late .perch-dm-audit-item{display:block;padding:12px 0} .perch-app.ph-late .perch-dm-item .perch-dm-meta,.perch-app.ph-late .perch-dm-item .perch-dm-person,.perch-app.ph-late .perch-dm-audit-item p{margin:0 0 4px} .perch-app.ph-late .perch-set-import{grid-template-columns:minmax(0,1fr)} .perch-app.ph-late .lt-hero{min-height:180px;padding:20px} .perch-app.ph-late .lt-hero h2{font-size:22px} .perch-app.ph-late .lt-gate{margin:26px auto 0;padding:26px 18px} .perch-app.ph-late .perch-about-field{flex-direction:column;gap:0}}` +
      `@media (prefers-reduced-motion:reduce){.perch-app.ph-late .perch-btn,.perch-app.ph-late .lt-linkbtn,.perch-app.ph-late .lt-switch,.perch-app.ph-late .lt-switch:after{transition:none!important}}` +
      `
.perch-app.ph-late .perch-set-lifecycle{padding-top:18px;--life-danger:#f6b8b0;--life-danger-line:#986262;--life-danger-bg:#311f2a;--life-line:#38505a}
.perch-app.ph-late .lt-life-title{margin:0;color:var(--lp-ink);font-size:15px;font-weight:600;line-height:1.5}
.perch-app.ph-late .lt-life-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,212px),1fr));gap:10px;margin-top:10px}
.perch-app.ph-late .lt-life-option{display:grid;grid-template-rows:auto 1fr auto;justify-items:start;align-items:start;gap:7px;padding:13px 14px;border:1px solid var(--life-line);border-radius:12px;background:#091e2b}
.perch-app.ph-late .lt-life-option p{margin:0;line-height:1.55}
.perch-app.ph-late .lt-life-option[data-active=true]{border-color:#78a6a5}
.perch-app.ph-late .lt-life-option[data-mode=delete]{background:#281f2a;border-color:#6c4c53}
.perch-app.ph-late .lt-life-option[data-mode=delete][data-active=true]{border-color:var(--life-danger)}
.perch-app.ph-late .lt-life-badge{color:var(--lp-mint);background:#bce6dd16;font-size:12px}
.perch-app.ph-late [data-mode=delete] .lt-life-badge{color:var(--life-danger);background:#f6b8b01c}
.perch-app.ph-late .lt-life-panel{margin-top:12px;padding:14px;border:1px solid var(--life-line);border-radius:12px;background:#081c29}
.perch-app.ph-late .lt-life-panel[data-mode=delete]{border-color:var(--life-danger-line)}
.perch-app.ph-late .lt-life-panel[data-mode=delete] .lt-life-title{color:var(--life-danger)}
.perch-app.ph-late .lt-life-panel .lt-life-epochs{margin:8px 0 0;padding:7px 10px;border-radius:8px;background:#bce6dd0d;color:var(--lp-mint);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.perch-app.ph-late .lt-life-scope{margin:8px 0 0}
.perch-app.ph-late .lt-life-scope-row{display:grid;grid-template-columns:minmax(72px,auto) minmax(0,1fr);gap:10px;padding:6px 0;border-bottom:1px solid #ffffff12}
.perch-app.ph-late .lt-life-scope dt{color:var(--lp-ink);font-weight:500}
.perch-app.ph-late .lt-life-scope dd{margin:0;overflow-wrap:anywhere}
.perch-app.ph-late .lt-life-form{display:grid;gap:8px;margin-top:12px}
.perch-app.ph-late .lt-life-field{display:grid;gap:5px;min-width:0}
.perch-app.ph-late .lt-life-field .lt-in{width:min(100%,420px);min-height:40px}
.perch-app.ph-late .lt-life-check{display:flex;align-items:center;gap:9px;justify-self:start;min-height:36px;color:var(--lp-ink);cursor:pointer}
.perch-app.ph-late .lt-life-check input{flex:none;width:16px;height:16px;margin:0;accent-color:var(--lp-mint)}
.perch-app.ph-late .lt-life-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.perch-app.ph-late .lt-life-followup{margin-top:8px}
.perch-app.ph-late .perch-set-lifecycle .perch-btn{min-height:40px;max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:center}
.perch-app.ph-late .perch-set-lifecycle .perch-life-delete,.perch-app.ph-late .perch-set-lifecycle .perch-life-delete-go{background:var(--life-danger-bg);border-color:var(--life-danger-line);color:var(--life-danger)}
.perch-app.ph-late .perch-set-lifecycle .perch-life-delete:not(:disabled):hover,.perch-app.ph-late .perch-set-lifecycle .perch-life-delete-go:not(:disabled):hover{border-color:var(--life-danger)}
.perch-app.ph-late .perch-set-lifecycle .perch-life-reset-go[data-confirm=true]{background:var(--lp-mint);border-color:var(--lp-mint);color:#10272a;font-weight:600}
.perch-app.ph-late .perch-set-lifecycle .perch-life-delete-go[data-confirm=true]{background:var(--life-danger);border-color:var(--life-danger);color:#341a24;font-weight:600}
.perch-app.ph-late .perch-set-lifecycle .perch-btn:disabled{opacity:1;background:#192731;border-color:#394953;color:#9cabb0;cursor:not-allowed}
.perch-app.ph-late .perch-set-lifecycle .perch-btn:focus-visible,.perch-app.ph-late .perch-set-lifecycle input:focus-visible{outline:2px solid var(--lp-mint);outline-offset:2px}
.perch-app.ph-late .lt-life-state{--life-state:#b7cee3;margin-top:10px;padding:10px 13px;border:1px solid var(--life-line);border-inline-start:3px solid var(--life-state);border-radius:8px;background:#0a1e2b;overflow-wrap:anywhere}
.perch-app.ph-late .lt-life-state strong{color:var(--life-state);font-size:14px;font-weight:600}
.perch-app.ph-late .lt-life-state p{margin:3px 0 0}
.perch-app.ph-late .lt-life-state[data-state=done]{--life-state:var(--lp-mint)}
.perch-app.ph-late .lt-life-state[data-state=confirm],.perch-app.ph-late .lt-life-state[data-state=recovering]{--life-state:var(--lp-gold)}
.perch-app.ph-late .lt-life-state[data-state=failed],.perch-app.ph-late .lt-life-state[data-state=confirm][data-mode=delete]{--life-state:var(--life-danger);background:#281f2a}
@container perchpage (max-width:600px){
  .perch-app.ph-late .lt-life-options{grid-template-columns:minmax(0,1fr)}
  .perch-app.ph-late .lt-life-option{padding:11px 12px}
  .perch-app.ph-late .perch-set-lifecycle .perch-btn,.perch-app.ph-late .lt-life-check{min-height:44px}
}
` +
      ` .perch-app.ph-late .lt-banner{display:flex;gap:13px;align-items:center;margin:0 0 18px;padding:15px 18px;border:1px solid #e6a9a04a;border-radius:12px;background:linear-gradient(90deg,#53292b,#271f29);color:#f3d9d1} .perch-app.ph-late .lt-banner-icon{display:grid;place-items:center;flex:none;width:27px;height:27px;border:1px solid #e6a9a088;border-radius:50%;color:#f0b8ae;font-size:13px;line-height:1} .perch-app.ph-late .lt-banner-text{flex:1;min-width:0} .perch-app.ph-late .lt-banner strong{display:block;font-size:13px;font-weight:550;line-height:1.6} .perch-app.ph-late .lt-banner small{display:block;color:#d4aaa6;font-size:12px;line-height:1.6;overflow-wrap:anywhere} .perch-app.ph-late .lt-banner .perch-btn{flex:none;margin-left:auto}` +
      `.perch-app.ph-late .lt-banner.warn{border-color:#edce9b4a;background:linear-gradient(90deg,#3a3323,#1f2629);color:#f0e2c4} .perch-app.ph-late .lt-banner.warn .lt-banner-icon{border-color:#edce9b88;color:#eed4a0} .perch-app.ph-late .lt-banner.warn small{color:#d9c49a}` +
      ` .perch-app.ph-late .lt-badge-warn{color:#eed4a0;border-color:#edce9b35} .perch-app.ph-late .lt-badge-warn:before{background:var(--lp-gold)} .perch-app.ph-late .lt-badge-fail{color:#f0b8ae;border-color:#e6a9a035} .perch-app.ph-late .lt-badge-fail:before{background:#e6a9a0;box-shadow:0 0 10px #e6a9a066} .perch-app.ph-late .lt-badge-unknown{color:var(--lp-muted);border-color:#ffffff20;background:#ffffff06} .perch-app.ph-late .lt-badge-unknown:before{background:var(--lp-dim);box-shadow:none} .perch-app.ph-late .lt-maint .lt-row-title{color:#c1d6e1;font-size:14px;line-height:1.5} .perch-app.ph-late .lt-maint .lt-row{padding:15px 0} .perch-app.ph-late .lt-maint .lt-card-top+.lt-row{padding-top:2px} .perch-app.ph-late .lt-danger{border-color:#9d625d;background:#351f25;color:#efbbb2} .perch-app.ph-late .lt-danger:hover{border-color:#e6a9a0;background:#42262c} .perch-app.ph-late .lt-ok{color:var(--lp-mint)} .perch-app.ph-late .lt-no-restart{border-color:#ffffff20;color:var(--lp-dim)}` +
      ` .perch-app.ph-late .lt-restart-panel{margin:2px 0 14px;padding:13px 15px;border:1px solid #edce9b30;border-radius:12px;background:#edce9b08} .perch-app.ph-late .lt-restart-panel .lt-note{margin:0 0 10px} .perch-app.ph-late .lt-inline-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin:0} .perch-app.ph-late .lt-restart-status{margin:4px 0 0} .perch-app.ph-late .lt-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:0} .perch-app.ph-late .lt-two .perch-btn{width:100%;min-height:44px;padding:10px 14px;font-size:14px} .perch-app.ph-late .lt-help-out{margin:14px 0 0;padding-top:12px;border-top:1px solid #ffffff12} .perch-app.ph-late .lt-help-out .lt-mini-h{margin-top:0} .perch-app.ph-late .lt-steps{margin:8px 0 0;padding-left:22px;color:#c1d6e1;font-size:13px;line-height:1.8} .perch-app.ph-late .lt-steps li{margin:0 0 6px} .perch-app.ph-late .lt-steps b{color:var(--lp-ink);font-weight:550} .perch-app.ph-late .lt-diag-fields{list-style:none;padding:0;margin:8px 0;display:grid;gap:4px} .perch-app.ph-late .lt-diag-fields li{color:#c1d6e1;font-size:12px;line-height:1.7;overflow-wrap:anywhere} .perch-app.ph-late .lt-diag-log{white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;margin:6px 0;padding:10px 12px;border:1px solid #ffffff1a;border-left:2px solid var(--lp-mint);border-radius:8px;background:#06151f;color:#c1d6e1;font-family:var(--lp-sans);font-size:12px;line-height:1.7} .perch-app.ph-late .lt-maint-note{margin:6px 0 0} .perch-app.ph-late .perch-about-star{margin:14px 0 0} .perch-app.ph-late .perch-about-star-link{display:inline-flex;align-items:center;gap:7px;padding:8px 15px;border:1px solid #edce9b4d;border-radius:999px;background:linear-gradient(135deg,#edce9b1c,#bce6dd0d);color:var(--lp-gold);font-size:13px;font-weight:500;line-height:1.5;letter-spacing:.03em;text-decoration:none;transition:border-color .18s,background .18s} .perch-app.ph-late .perch-about-star-link:after{content:"↗";font-size:12px;color:var(--lp-mint)} .perch-app.ph-late .perch-about-star-link:hover{border-color:var(--lp-gold);background:#edce9b26;color:var(--lp-ink)} .perch-app.ph-late .perch-about-star-link:focus-visible{outline:2px solid var(--lp-mint);outline-offset:2px} @media (prefers-reduced-motion:reduce){.perch-app.ph-late .perch-about-star-link{transition:none!important}} .perch-app .rd-diaries{display:flex;flex-direction:column} .perch-app .rd-diary{padding:0 0 18px;margin:0 0 18px;border-bottom:1px solid #bce6dd26} .perch-app .rd-diary:last-child{border-bottom:0;margin-bottom:0} .perch-app .rd-diary .rd-log-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px} .perch-app .rd-diary-tag{display:inline-block;padding:1px 9px;border:1px solid #ffda9e55;border-radius:999px;color:#FFDA9E;font-family:var(--rd-serif,"Noto Serif SC","Songti SC",serif);font-size:.82em;letter-spacing:.08em;line-height:1.7} .perch-app .rd-diary .rd-diary-body{margin:.2em 0 0;color:#FFF3DC;font-family:var(--rd-serif,"Noto Serif SC","Songti SC",serif);font-size:clamp(16px,1.22cqw,19px);line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word} .perch-app .rd-diary .rd-time{color:#FFDA9E;font-family:var(--rd-num,"Segoe UI",monospace);font-size:.84em}` +
      `@container perchpage (max-width:700px){.perch-app.ph-late .lt-banner{flex-wrap:wrap;align-items:flex-start;padding:13px 14px} .perch-app.ph-late .lt-banner-text{flex:1 1 calc(100% - 44px)} .perch-app.ph-late .lt-banner .perch-btn{margin:2px 0 0 40px} .perch-app.ph-late .lt-two{grid-template-columns:minmax(0,1fr);gap:10px} .perch-app.ph-late .lt-inline-actions{justify-content:flex-start} .perch-app.ph-late .lt-maint .lt-card-top{flex-wrap:wrap} .perch-app.ph-late .lt-asset-badges{justify-content:flex-start} .perch-app.ph-late .lt-steps{padding-left:20px}}` +
      `.perch-app[data-scene]{--air:117 191 201;--glint:237 206 155;--airtime:1050ms} .perch-app[data-scene="dawn"]{--air:154 209 205;--glint:255 205 158} .perch-app[data-scene="day"]{--air:106 196 224;--glint:226 248 225} .perch-app[data-scene="dusk"]{--air:207 139 156;--glint:255 178 113} .perch-app[data-scene="lake"]{--air:90 138 185;--glint:122 227 215} .perch-app[data-light="lite"]{--airtime:0ms} .perch-app.ph-first[data-scene],.perch-app.ph-late[data-scene]{container-type:size;isolation:isolate;position:relative;background:#081729} .perch-app .pl-air{height:0;position:sticky;top:0;z-index:-1;pointer-events:none} .perch-app .pl-land{position:relative;isolation:isolate;height:100cqh;overflow:hidden;background:#081729} .perch-app .pl-art{position:absolute;inset:0;width:100%;height:100%;max-width:none;object-fit:cover;object-position:76% 50%;z-index:-2} .perch-app .pl-land:before,.perch-app .pl-land:after{content:"";position:absolute;inset:0} .perch-app .pl-land:before{background:rgb(var(--air) / .055);transition:background-color var(--airtime)} .perch-app .pl-land:after{background:linear-gradient(90deg,#071627 0%,#071627ee 30%,#071627d2 48%,#071627b9 55%,#0716277a 62%,#07162736 69%,#07162712 78%),linear-gradient(#071627cb,transparent 28%,transparent 66%,#071627ae)} .perch-app.ph-first[data-page="today"] .rd-journal{width:min(48cqw,760px)} .perch-app.ph-first[data-page="book"] .pl-land:after{background:linear-gradient(90deg,#071627e6 5%,#071627cf 72%,#07162797),linear-gradient(#07162788,transparent 46%,#071627a0)} .perch-app.ph-first[data-page="book"] .pl-art{object-position:72% center} .perch-app.ph-first[data-page="book"] .pl-land:before{background:rgb(var(--glint) / .27)} .perch-app.ph-first[data-page="map"] .pm-frame .feather img{filter:var(--feather-filter,none);transition:filter var(--airtime)} .perch-app.ph-first[data-scene="dawn"]{--feather-filter:sepia(.26) brightness(1.09)} .perch-app.ph-first[data-scene="day"]{--feather-filter:brightness(1.14) saturate(.92)} .perch-app.ph-first[data-scene="dusk"]{--feather-filter:sepia(.54) saturate(1.15)} .perch-app.ph-late[data-scene]{scroll-padding-top:104px;--lp-dim:#a2b9c3;--lp-muted:#c6d9d8} .perch-app.ph-late .pl-land:after{background:linear-gradient(90deg,#081729ce,#081729ef 32%,#081729d6 66%,#0817299e),linear-gradient(0deg,#081729c4,#08172952 58%,#08172977)} .perch-app.ph-late .pl-land:before{background:rgb(var(--glint) / .13)} .perch-app.ph-late .pl-art{object-position:76% center} .perch-app.ph-late .pl-land:before{mask-image:linear-gradient(90deg,transparent 18%,black)} .perch-app.ph-late .pl-shell{min-height:100%} .perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;background:#081729f2;border:0} .perch-app.ph-late[data-scene] .pl-mast:before{content:"";position:absolute;inset:0 -46px;z-index:-1;background:linear-gradient(90deg,#081729 12%,#081729ed),rgb(var(--air) / .88);border-bottom:1px solid rgb(var(--air) / .26);pointer-events:none;transition:border-color var(--airtime),background-color var(--airtime)} .perch-app.ph-late[data-scene] .pl-side{top:116px;max-height:max(88px,calc(100cqh - 130px));overflow-y:auto;scrollbar-width:thin} .perch-app.ph-late[data-scene] .pl-brand,.perch-app.ph-first .pf-brand,.perch-app.ph-late .pl-home{appearance:none;cursor:pointer;background:transparent;border:0;padding:0;min-height:44px;justify-self:start} .perch-app.ph-late[data-scene] .pl-brand .pl-bird{display:block;width:clamp(112px,12cqw,160px);height:auto} .perch-app.ph-late[data-scene] .pl-brand .pl-wordmark{display:block;width:clamp(112px,12cqw,160px);height:auto} .perch-app.ph-late .lt-view .lt-callout{background-color:#0a1e2bcf} .perch-app.ph-late .lt-head-mark{color:#d4e5e3;white-space:normal;max-width:36%} .perch-app.ph-late .pl-layout{position:relative} .perch-app.ph-late .pl-nav button:not([aria-current]):not(:hover){color:#cee1e2} .perch-app.ph-late .pl-nav .pl-num{color:#afc7d0} .perch-app[data-scene][data-light="lite"] .pl-land:before{display:none} .perch-app[data-scene][data-light="lite"] .pm-frame .feather img{filter:none} .perch-app.ph-late .pl-home{display:inline-flex;align-items:center;justify-content:center;gap:10px;font:500 14px/1.4 var(--lp-sans);letter-spacing:.05em;color:#fff3dc;white-space:nowrap;border:1px solid rgb(var(--glint) / .38);background:rgb(var(--glint) / .07);border-radius:24px;padding:0 18px;transition:background-color .2s,border-color .2s} .perch-app.ph-late .pl-home svg{width:20px;height:20px;color:rgb(var(--glint));transition:color var(--airtime)} .perch-app.ph-late .pl-home:hover{background:#ffffff17;border-color:#fff3dc99} .perch-app.ph-first .pf-brand:focus-visible,.perch-app.ph-late[data-scene] .pl-mast button:focus-visible{outline:2px solid #bce6dd;outline-offset:3px} @container perchpage (max-width:1000px){ .perch-app.ph-late[data-scene] .pl-mast:before{inset-inline:-28px} .perch-app.ph-first[data-page="today"] .rd-journal{width:53cqw} .perch-app.ph-first[data-page="today"] .pl-land:after{background:linear-gradient(90deg,#071627fd,#071627e0 42%,#071627be 59%,#07162777 68%,#07162724 78%),linear-gradient(#071627bd,transparent 40%,#07162777)} } @container perchpage (max-width:850px){ .perch-app.ph-first[data-page="today"] .rd-journal{width:100%} .perch-app.ph-first[data-page="today"] .pl-land:after,.perch-app.ph-first[data-page="book"] .pl-land:after{background:linear-gradient(#071627ee,#071627c9 33%,#071627da 70%,#071627f5)} .perch-app.ph-first[data-page="today"] .pl-art{object-position:76% 50%} } @container perchpage (max-width:700px){ .perch-app.ph-late[data-scene] .pl-side{max-height:none;overflow:visible;margin-bottom:18px} .perch-app.ph-late[data-scene] .pl-mast:before{inset-inline:-18px} .perch-app.ph-late .pl-home{gap:6px;padding:0 13px;font-size:13px} .perch-app.ph-late .pl-nav{display:flex;flex-wrap:wrap;overflow:visible;gap:3px 4px;padding:0} .perch-app.ph-late .pl-nav button{min-height:44px;flex:auto;padding:7px 10px;justify-content:center;font-size:13px} .perch-app.ph-late .pl-nav button[aria-current=page]{box-shadow:inset 0 -2px #bce6dd;background:#bce6dd11} } @container perchpage (max-width:430px){ .perch-app.ph-late .pl-nav{display:grid;grid-template-columns:repeat(6,1fr)} .perch-app.ph-late .pl-nav button{grid-column:span 2;padding:6px 0} .perch-app.ph-late .pl-nav button:nth-child(n+4){grid-column:span 3} } @container perchpage (max-width:340px){ .perch-app.ph-late[data-scene] .pl-brand{font-size:26px;gap:6px} .perch-app.ph-late[data-scene] .pl-brand .pl-bird{width:94px} .perch-app.ph-late[data-scene] .pl-brand .pl-wordmark{width:94px} .perch-app.ph-late .pl-nav button{font-size:12px} } @media (prefers-reduced-motion:reduce){ .perch-app[data-scene]{--airtime:0ms} .perch-app.ph-late .pl-home{transition:none} }`;
    const LATE_NAV = [['settings', '01', '设置'], ['notes', '02', '便利贴'], ['dm', '03', '主动查阅私聊'], ['maintenance', '04', '维护与自检'], ['about', '05', '关于与反馈']];
    function LateShell(props) {
      const scene = useLight('scene');
      const home = () => props.setPage('home');
      return h('div', { className: 'perch-app ph-late', 'data-scene': scene },
        atmosphere(props.page, scene),
        h('div', { className: 'pl-shell' },
          h('header', { className: 'pl-mast' },
            h('button', { className: 'pl-brand', type: 'button', onClick: home, 'aria-label': 'perch 首页' },
              h('img', { className: 'pl-wordmark', src: '/perch/assets?name=wordmark.svg', alt: 'perch' })),
            h('button', { className: 'pl-home', type: 'button', onClick: home },
              h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.55, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                h('path', { d: 'M20 12H4m7-7-7 7 7 7' })), '返回首页')),
          h('div', { className: 'pl-layout' },
            h('aside', { className: 'pl-side' },
              h('nav', { className: 'pl-nav', 'aria-label': '页面导航' },
                LATE_NAV.map(([key, num, label]) => h('button', { key, type: 'button', onClick: key === 'maintenance' ? () => props.setPage('maintenance') : () => props.setPage(key), 'aria-current': props.page === key ? 'page' : undefined }, h('span', { className: 'pl-num' }, num), label))),
              h('div', { className: 'pl-side-note' }, h('strong', null, '她的东西只读'), '这里只呈现状态与已发生的记录。')),
            h('div', { className: 'pl-content' }, props.children))));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const api = {
          fetchEntry, fetchToday, fetchBodies, fetchDiaries, fetchGraph, fetchOverview, searchOverview, fetchRevisions, fetchMemoryStatus, fetchSources, fetchCatalog, fetchCatalogRef, fetchOwnerNotes, markNoteRead, fetchOwnerDm, fetchOwnerDmAudit, deleteOwnerDmAudit,
          openSession(id) {
            try {
              const svc = ctx.get('uiWorkspace');
              if (!svc || typeof svc.openSession !== 'function') return false;
              svc.openSession(id);
              return true;
            } catch { return false; }
          },
        };
        ctx.effect(() => {
          const st = document.createElement('style');
          st.setAttribute('data-perch-ui', '');
          st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;
          document.head.appendChild(st);
          return () => st.remove();
        }, 'perch: ui style');
        ctx.effect(() => {
          const offMain = ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-perch', inject: () => ({ api }) }, PerchApp));
          const offIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'dsh-perch', order: 900, label: 'perch' }, PerchIcon));
          return () => { offMain(); offIcon(); };
        }, 'perch: slots');
      },
    };
  },
});
