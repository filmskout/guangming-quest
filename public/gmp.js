/* ============================================================
   GMP — Guangming Multiplayer Pack
   自包含单机多人轮流框架（可注入任意单文件 H5 游戏）
   功能：选 2-6 玩家 / 每槽位 人类 or AI / AI 拟真随机名+人设 /
        轮流 take turn / 每轮每人一次行动 / 累计积分 / 结算排行榜
   用法：
     GMP.setup({
       title:'游戏名', accent:'#1a6ef5',
       rounds:3,                       // 总轮数
       actionLabel:'转动转盘',          // 人类行动按钮文案
       onMatchStart(players){},        // 开局回调
       onTurnStart(player, done){},    // 轮到某玩家：游戏自行处理，结束调用 done(scoreDelta)
       aiTurn(player, done){},         // AI 自动行动：done(scoreDelta)（缺省=随机）
       onMatchEnd(ranking){},          // 结算回调
       mount:'#gmp-root'               // 挂载点（可选）
     });
   核心状态：GMP.players / GMP.cur / GMP.round / GMP.rounds
   ============================================================ */
(function(){
  const NAMES = ['阿强','小美','大雄','阿琳','光仔','晓彤','大佬B','靓仔','花姐','阿杰','莉莉','阿伟','囡囡','车神','阿May','肥仔','靓女','大文','阿珍','卷王','欧皇','阿俊','甜甜','阿豪','小晴','大头','阿芬','尼克','阿May','闪电'];
  const PERSONA = [
    {tag:'激进型', desc:'敢冲敢拼，喜欢高风险高回报', bias:1.18, variance:0.35, style:'aggressive'},
    {tag:'稳健型', desc:'步步为营，求稳不冒进', bias:0.95, variance:0.12, style:'steady'},
    {tag:'手气党', desc:'全凭运气，时灵时不灵', bias:1.0, variance:0.5, style:'lucky'},
    {tag:'卷王', desc:'追求极致，不达目标不罢休', bias:1.12, variance:0.15, style:'tryhard'},
    {tag:'佛系', desc:'随缘佛系，输赢都开心', bias:0.88, variance:0.3, style:'chill'},
    {tag:'欧皇', desc:'天选之子，关键时刻总能爆发', bias:1.25, variance:0.4, style:'lucky'},
    {tag:'老江湖', desc:'经验老道，沉着冷静', bias:1.05, variance:0.12, style:'steady'},
    {tag:'新手', desc:'初出茅庐，偶有失误', bias:0.82, variance:0.4, style:'rookie'},
  ];
  const COLORS = ['#ef4444','#1a6ef5','#22c55e','#f59e0b','#a855f7','#06b6d4'];

  function pick(a){ return a[Math.floor(Math.random()*a.length)]; }
  function shuffle(a){ for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }

  // ── 轮间变规则 / Bonus 轮 ──
  // mult: 基础分倍率；comeback: 落后加成强度倍数(0=关)
  const MODIFIERS = [
    { key:'normal',   ic:'🎯', ti:'常规轮',   de:'正常计分，稳扎稳打',           mult:1,   comeback:1 },
    { key:'double',   ic:'🔥', ti:'双倍轮',   de:'本轮得分 ×2，全力一搏！',        mult:2,   comeback:1 },
    { key:'comeback', ic:'🌪️', ti:'逆风轮',   de:'越落后加成越高，翻盘就趁现在',     mult:1,   comeback:2.4 },
    { key:'frenzy',   ic:'⚡', ti:'狂热轮',   de:'得分 ×1.5，手速与运气的较量',     mult:1.5, comeback:1.2 },
    { key:'precision',ic:'💎', ti:'精算轮',   de:'稳定发挥有奖，得分 ×1.3',         mult:1.3, comeback:1 },
  ];
  const FINAL_MOD = { key:'final', ic:'👑', ti:'决胜轮', de:'最后一轮 ×2 且逆风狂飙，鹿死谁手！', mult:2, comeback:2.4 };
  function rollModifier(round, rounds, last){
    if(round===1) return MODIFIERS[0];
    if(round===rounds) return FINAL_MOD;
    let pool = MODIFIERS.filter(m=>m.key!=='normal' && m.key!==(last&&last.key));
    return pick(pool.length?pool:MODIFIERS);
  }
  function comebackFactor(p, mod){
    // 落后于榜首越多，加成越高；mod.comeback 放大该效应
    if(!mod || mod.comeback<=0) return 1;
    const top = Math.max.apply(null, G.players.map(x=>x.score));
    if(top<=0) return 1;
    const gap = Math.max(0, top - p.score);
    const ratio = Math.min(1, gap/Math.max(top,1));      // 0~1
    const boost = ratio * 0.4 * mod.comeback;             // 常规最高+40%，逆风轮更高
    return 1 + boost;
  }
  function showModifier(mod){
    let ov=document.getElementById('gmp-mod');
    if(!ov){ ov=document.createElement('div'); ov.id='gmp-mod'; ov.className='gmp-mod'; document.body.appendChild(ov); }
    ov.innerHTML=`<div class="mb"><div class="ic">${mod.ic}</div><div class="ti">${mod.ti}</div>
      <div class="de">${mod.de}</div><div class="rd">第 ${G.round}/${G.rounds} 轮</div></div>`;
    ov.classList.add('on');
    clearTimeout(G._modT); G._modT=setTimeout(()=>ov.classList.remove('on'), 1500);
  }
  function toast(msg){
    let w=document.getElementById('gmp-toast-wrap');
    if(!w){ w=document.createElement('div'); w.id='gmp-toast-wrap'; w.className='gmp-toast-wrap'; document.body.appendChild(w); }
    const t=document.createElement('div'); t.className='gmp-toast'; t.textContent=msg; w.appendChild(t);
    setTimeout(()=>t.remove(), 2500);
  }

  // 头像：读图 → 居中正方形裁切 → 缩到 240 → base64（本地，不上传）
  function cropAvatar(file, cb){
    const r=new FileReader();
    r.onload=()=>{ const img=new Image(); img.onload=()=>{
      const S=240, c=document.createElement('canvas'); c.width=S; c.height=S;
      const x=c.getContext('2d');
      const m=Math.min(img.width,img.height), sx=(img.width-m)/2, sy=(img.height-m)/2;
      x.drawImage(img, sx,sy,m,m, 0,0,S,S);
      cb(c.toDataURL('image/jpeg',0.82));
    }; img.src=r.result; };
    r.readAsDataURL(file);
  }
  // 玩家头像 HTML（有照片显示照片，否则首字母/机器人）
  function tok(p, size){
    const sz = size||'';
    if(p.avatar) return `<div class="gmp-tok" style="${sz}background:${p.color};overflow:hidden"><img src="${p.avatar}" style="width:100%;height:100%;object-fit:cover"></div>`;
    return `<div class="gmp-tok" style="${sz}background:${p.color}">${p.isAI?'🤖':(p.name[0]||'P')}</div>`;
  }

  const G = {
    players:[], cur:0, round:1, rounds:3, cfg:null, _acted:0,
    setup, beginMatch, nextTurn, addScore, ranking, showLeaderboard, quitMatch, _styleInjected:false
  };

  // 多人对局进行中退出：二次确认后回到游戏首页（走各游戏的 onExit 收尾）
  function quitMatch(){
    if(!document.body.classList.contains('gmp-active')) return;
    if(!confirm('确定退出本局多人游戏？当前进度将不保存。')) return;
    const hud=document.getElementById('gmp-hud'); if(hud) hud.classList.remove('on');
    const turn=document.getElementById('gmp-turn'); if(turn) turn.classList.remove('on');
    document.body.classList.remove('gmp-active');
    if(G.cfg && G.cfg.onExit) G.cfg.onExit(); else location.reload();
  }

  // ── 注入样式 ──
  function injectStyle(accent, hudBg){
    if(G._styleInjected) return; G._styleInjected=true;
    const s=document.createElement('style');
    s.textContent = `
    .gmp-ov{position:fixed;inset:0;z-index:9999;display:none;align-items:center;justify-content:center;
      background:rgba(6,10,22,.72);backdrop-filter:blur(6px);padding:16px;overflow:auto}
    .gmp-ov.on{display:flex}
    .gmp-card{width:100%;max-width:430px;background:#0e1830;border:1px solid rgba(255,255,255,.12);
      border-radius:22px;box-shadow:0 24px 70px rgba(0,0,0,.6);color:#eef4ff;overflow:hidden;
      font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif}
    .gmp-hd{padding:20px 20px 12px;text-align:center}
    .gmp-hd h3{margin:0 0 4px;font-size:21px;font-weight:800;letter-spacing:.3px}
    .gmp-hd p{margin:0;font-size:12.5px;color:#9fb2d4}
    .gmp-bd{padding:6px 18px 18px}
    .gmp-row{display:flex;align-items:center;gap:10px;padding:9px 11px;margin-bottom:8px;
      background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);border-radius:14px}
    .gmp-tok{width:34px;height:34px;border-radius:50%;flex:none;display:grid;place-items:center;
      font-weight:900;color:#fff;font-size:15px}
    .gmp-nm{flex:1;min-width:0}
    .gmp-nm input{width:100%;background:transparent;border:0;color:#fff;font-size:14.5px;font-weight:700;outline:none}
    .gmp-nm .sub{font-size:11px;color:#9fb2d4;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .gmp-seg{display:flex;background:rgba(0,0,0,.28);border-radius:10px;padding:2px;flex:none}
    .gmp-seg button{border:0;background:transparent;color:#9fb2d4;font-size:12px;font-weight:700;
      padding:6px 11px;border-radius:8px;cursor:pointer;transition:.15s}
    .gmp-seg button.on{background:ACCENT;color:#fff}
    .gmp-count{display:flex;align-items:center;justify-content:center;gap:14px;margin:6px 0 14px}
    .gmp-count button{width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,.18);
      background:rgba(255,255,255,.06);color:#fff;font-size:22px;cursor:pointer}
    .gmp-count .n{font-size:30px;font-weight:800;min-width:42px;text-align:center}
    .gmp-ftr{padding:6px 18px 20px;display:flex;gap:10px}
    .gmp-btn{flex:1;border:0;border-radius:13px;padding:13px;font-size:15px;font-weight:800;cursor:pointer;transition:.18s}
    .gmp-btn.go{background:linear-gradient(100deg,ACCENT,ACCENT);color:#fff;box-shadow:0 8px 22px rgba(0,0,0,.3)}
    .gmp-btn.go:active{transform:scale(.97)}
    .gmp-btn.gh{background:rgba(255,255,255,.07);color:#cdd8ef}
    .gmp-fld{font-size:12px;color:#9fb2d4;text-align:center;margin-bottom:6px}
    /* HUD bar */
    .gmp-hud{position:fixed;top:0;left:0;right:0;z-index:9000;display:none;align-items:center;gap:8px;
      padding:7px 12px;padding-top:calc(7px + env(safe-area-inset-top));background:HUDBG;backdrop-filter:blur(8px);
      border-bottom:1px solid rgba(255,255,255,.1);color:#eef4ff;
      font-family:-apple-system,'PingFang SC',sans-serif}
    .gmp-hud.on{display:flex}
    /* 多人进行时：给主容器 .app 顶部留出 HUD 高度（border-box→内容收缩不溢出/不滚动）；
       兜底再给 body 留白以防个别游戏不用 .app；首页角标 logo 让位 */
    body.gmp-active .app{padding-top:calc(var(--gmp-hud-h,52px) + env(safe-area-inset-top,0px))!important}
    body.gmp-active .ba-corner{opacity:0;pointer-events:none}
    .gmp-hud .rd{font-size:11px;color:#9fb2d4;font-weight:700;white-space:nowrap}
    .gmp-hud .who{display:flex;align-items:center;gap:7px;flex:1;min-width:0}
    .gmp-hud .who .gmp-tok{width:26px;height:26px;font-size:12px}
    .gmp-hud .who b{font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .gmp-hud .who .ai{font-size:10px;background:rgba(255,255,255,.14);padding:1px 6px;border-radius:6px;color:#cdd8ef}
    .gmp-hud .gmp-sc{display:flex;gap:5px;overflow-x:auto;max-width:42%;aspect-ratio:auto}
    .gmp-hud .gmp-sc .gmp-chip{display:flex;align-items:center;gap:4px;background:rgba(255,255,255,.06);
      border-radius:8px;padding:3px 7px;font-size:11px;white-space:nowrap}
    .gmp-hud .gmp-sc .gmp-chip i{width:8px;height:8px;border-radius:50%;display:inline-block}
    .gmp-quit{flex:0 0 auto;width:26px;height:26px;border:none;border-radius:50%;cursor:pointer;
      background:rgba(255,255,255,.12);color:#eef4ff;font-size:13px;font-weight:700;line-height:1;
      display:flex;align-items:center;justify-content:center;margin-left:2px}
    .gmp-quit:active{transform:scale(.9);background:rgba(255,90,90,.4)}
    /* turn banner */
    .gmp-turn{position:fixed;inset:0;z-index:9500;display:none;align-items:center;justify-content:center;
      pointer-events:none}
    .gmp-turn.on{display:flex}
    .gmp-turn .b{background:HUDBG;border:1.5px solid ACCENT;border-radius:18px;padding:22px 30px;
      text-align:center;color:#fff;animation:gmpPop .4s ease;box-shadow:0 16px 50px rgba(0,0,0,.5)}
    .gmp-turn .b .t{font-size:13px;color:#9fb2d4;margin-bottom:6px}
    .gmp-turn .b .n{font-size:24px;font-weight:900}
    .gmp-turn .b .p{font-size:12px;color:#9fb2d4;margin-top:5px}
    @keyframes gmpPop{from{transform:scale(.8);opacity:0}to{transform:scale(1);opacity:1}}
    /* leaderboard */
    .gmp-lb .row{display:flex;align-items:center;gap:11px;padding:11px;border-radius:13px;margin-bottom:8px;
      background:rgba(255,255,255,.05)}
    .gmp-lb .row.win{background:linear-gradient(100deg,rgba(245,166,35,.22),rgba(245,166,35,.06));
      border:1px solid rgba(245,166,35,.4)}
    .gmp-lb .rk{font-size:18px;font-weight:900;width:30px;text-align:center}
    .gmp-lb .gmp-sc{font-family:'Orbitron',monospace;font-size:18px;font-weight:800;color:#ffd27a;aspect-ratio:auto}
    /* share preview card — compact, no-scroll, big image */
    .gmp-share-card{max-width:400px;padding:0}
    .gmp-share-img-wrap{padding:14px 14px 0;text-align:center}
    .gmp-share-img-wrap img{width:100%;max-height:72vh;object-fit:contain;border-radius:16px;
      border:1px solid rgba(255,255,255,.12);box-shadow:0 10px 34px rgba(0,0,0,.5)}
    .gmp-share-tip{text-align:center;font-size:14px;font-weight:700;color:#ffd27a;
      padding:11px 14px 4px;letter-spacing:.5px}
    /* ── 每游戏差异化皮肤（setup 卡片）── */
    .gmp-skin-emoji{font-size:46px;line-height:1;margin-bottom:8px;filter:drop-shadow(0 4px 12px rgba(0,0,0,.45))}
    .gmp-card.sk{position:relative}
    .gmp-card.sk .gmp-hd{position:relative;padding-top:26px;overflow:hidden}
    .gmp-card.sk .gmp-hd h3{font-size:23px}
    .gmp-card.sk .gmp-hd::before{content:'';position:absolute;inset:0 0 auto 0;height:100%;opacity:.16;z-index:-1}
    .gmp-card.sk .gmp-hd::after{content:'';position:absolute;left:50%;bottom:8px;transform:translateX(-50%);width:60px;height:4px;border-radius:4px;background:ACCENT}
    /* 转盘：圆形霓虹 / 暖橙 — 旋转律动 */
    .gmp-skin-wheel{background:radial-gradient(circle at 50% -10%,#3a1f12,#0e0a12 60%);border-color:rgba(239,79,46,.45)}
    .gmp-skin-wheel .gmp-hd::before{background:conic-gradient(from 0deg,#ef4f2e,#f59e0b,#ef4f2e,#06b6d4,#ef4f2e)}
    .gmp-skin-wheel .gmp-row{border-radius:999px;background:rgba(239,79,46,.1);border-color:rgba(239,79,46,.28)}
    .gmp-skin-wheel .gmp-tok{border-radius:50%;box-shadow:0 0 0 2px rgba(239,79,46,.55)}
    .gmp-skin-wheel .gmp-seg,.gmp-skin-wheel .gmp-btn{border-radius:999px}
    .gmp-skin-wheel .gmp-count button{border-radius:50%;border-color:rgba(239,79,46,.5)}
    .gmp-skin-wheel .gmp-skin-emoji{animation:gmpSpin 6s linear infinite}
    @keyframes gmpSpin{to{transform:rotate(360deg)}}
    /* 拼图：方块拼接 / 青绿 — 虚线网格、棋盘格头 */
    .gmp-skin-jigsaw{background:linear-gradient(135deg,#0f241f,#0a1512);border-color:rgba(95,182,160,.42)}
    .gmp-skin-jigsaw .gmp-hd::before{background:repeating-conic-gradient(#5fb6a0 0 25%,transparent 0 50%) 0 0/30px 30px}
    .gmp-skin-jigsaw .gmp-row{border-radius:8px;background:rgba(95,182,160,.09);border:1.5px dashed rgba(95,182,160,.45)}
    .gmp-skin-jigsaw .gmp-tok{border-radius:7px}
    .gmp-skin-jigsaw .gmp-seg,.gmp-skin-jigsaw .gmp-btn{border-radius:7px}
    .gmp-skin-jigsaw .gmp-count button{border-radius:7px;border-color:rgba(95,182,160,.5)}
    .gmp-skin-jigsaw .gmp-count .n{font-family:'Orbitron',monospace}
    /* 厨房：暖红灶台 / 圆润厚边 — 条纹餐布头 */
    .gmp-skin-kitchen{background:linear-gradient(135deg,#2a140f,#140a08);border-color:rgba(255,138,58,.45)}
    .gmp-skin-kitchen .gmp-hd::before{background:repeating-linear-gradient(45deg,#ef4d3a 0 14px,#ff8a3a 14px 28px)}
    .gmp-skin-kitchen .gmp-row{border-radius:16px;background:rgba(255,138,58,.1);border-color:rgba(255,138,58,.3);border-left:5px solid #ef4d3a}
    .gmp-skin-kitchen .gmp-tok{border-radius:30% 30% 50% 50%}
    .gmp-skin-kitchen .gmp-btn,.gmp-skin-kitchen .gmp-seg{border-radius:16px}
    .gmp-skin-kitchen .gmp-count button{border-color:rgba(255,138,58,.5)}
    /* 密室：暗黑石板 / 冷青 — 锐利直角、扫描线头 */
    .gmp-skin-escape{background:linear-gradient(135deg,#0c1a1a,#070f0f);border-color:rgba(73,197,177,.4);border-radius:8px}
    .gmp-skin-escape .gmp-hd::before{background:repeating-linear-gradient(0deg,#49c5b1 0 2px,transparent 2px 10px)}
    .gmp-skin-escape .gmp-hd h3{font-family:'Orbitron',monospace;letter-spacing:2px}
    .gmp-skin-escape .gmp-row{border-radius:4px;background:rgba(73,197,177,.07);border:0;border-left:3px solid #49c5b1}
    .gmp-skin-escape .gmp-tok{border-radius:4px}
    .gmp-skin-escape .gmp-seg,.gmp-skin-escape .gmp-btn{border-radius:4px}
    .gmp-skin-escape .gmp-count button{border-radius:4px;border-color:rgba(73,197,177,.5)}
    /* 卡牌：紫蓝卡面 / 斜切 — 卡背菱格头、倾斜头像 */
    .gmp-skin-cards{background:linear-gradient(135deg,#1a1430,#0c0a1a);border-color:rgba(168,85,247,.45)}
    .gmp-skin-cards .gmp-hd::before{background:repeating-linear-gradient(60deg,#a855f7 0 12px,#1a6ef5 12px 24px)}
    .gmp-skin-cards .gmp-row{border-radius:12px;background:linear-gradient(100deg,rgba(168,85,247,.14),rgba(26,110,245,.07));border-color:rgba(168,85,247,.32)}
    .gmp-skin-cards .gmp-tok{border-radius:10px;transform:rotate(-4deg)}
    .gmp-skin-cards .gmp-btn.go{background:linear-gradient(100deg,#a855f7,#1a6ef5)}
    .gmp-skin-cards .gmp-count button{border-color:rgba(168,85,247,.5)}
    /* round modifier banner */
    .gmp-mod{position:fixed;inset:0;z-index:9600;display:none;align-items:center;justify-content:center;pointer-events:none}
    .gmp-mod.on{display:flex}
    .gmp-mod .mb{background:linear-gradient(135deg,HUDBG,HUDBG);border:2px solid ACCENT;
      border-radius:20px;padding:20px 28px;text-align:center;color:#fff;animation:gmpPop .42s ease;box-shadow:0 18px 56px rgba(0,0,0,.6);max-width:84%}
    .gmp-mod .mb .ic{font-size:46px;line-height:1;margin-bottom:8px}
    .gmp-mod .mb .ti{font-size:22px;font-weight:900;letter-spacing:.5px}
    .gmp-mod .mb .de{font-size:13px;color:#cdd8ef;margin-top:5px}
    .gmp-mod .mb .rd{font-size:11px;color:#9fb2d4;margin-top:8px;letter-spacing:1px}
    /* floating toast (mvp / combo / comeback) */
    .gmp-toast-wrap{position:fixed;top:calc(48px + env(safe-area-inset-top));left:0;right:0;z-index:9550;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
    .gmp-toast{background:HUDBG;border:1px solid ACCENT;border-radius:999px;padding:8px 16px;
      font-size:13.5px;font-weight:800;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.45);
      font-family:-apple-system,'PingFang SC',sans-serif;animation:gmpToast 2.4s ease forwards;white-space:nowrap}
    @keyframes gmpToast{0%{transform:translateY(-14px);opacity:0}12%{transform:translateY(0);opacity:1}80%{opacity:1}100%{transform:translateY(-8px);opacity:0}}
    .gmp-hud .gmp-sc .gmp-chip.lead{background:linear-gradient(100deg,rgba(245,166,35,.3),rgba(245,166,35,.1));box-shadow:0 0 0 1px rgba(245,166,35,.5)}
    .gmp-hud .rd .mod{color:#ffd27a;font-weight:800;margin-left:5px}
    /* leaderboard title badges */
    .gmp-lb .ttl{display:inline-block;font-size:10.5px;font-weight:800;padding:1px 7px;border-radius:6px;margin-left:6px;
      background:linear-gradient(100deg,ACCENT,rgba(255,255,255,.15));color:#fff;vertical-align:middle}
    .gmp-lb .row .meta{font-size:11px;color:#9fb2d4;margin-top:2px}
    `.replace(/ACCENT/g, accent||'#1a6ef5').replace(/HUDBG/g, hudBg||'rgba(8,14,30,.92)');
    document.head.appendChild(s);
  }

  // ── 玩家选择界面 ──
  function setup(cfg){
    G.cfg = cfg;
    G.rounds = cfg.rounds || 3;
    injectStyle(cfg.accent, cfg.hudBg);
    let mount = cfg.mount ? document.querySelector(cfg.mount) : null;
    let ov = document.getElementById('gmp-setup');
    if(!ov){ ov=document.createElement('div'); ov.id='gmp-setup'; ov.className='gmp-ov'; document.body.appendChild(ov); }
    // 默认配置：4 人，前 1 个人类其余 AI
    let count = cfg.defaultCount || 4;
    const MAXP = 6, MINP = 2;
    let slots = [];
    function freshSlots(){
      const names = shuffle(NAMES.slice());
      slots = [];
      for(let i=0;i<MAXP;i++){
        const ai = i!==0;
        slots.push({ name: ai? names.pop() : '玩家'+(i+1), isAI: ai, persona: pick(PERSONA), color: COLORS[i] });
      }
    }
    freshSlots();
    function render(){
      ov.innerHTML = `<div class="gmp-card sk gmp-skin-${cfg.skin||'default'}">
        <div class="gmp-hd"><div class="gmp-skin-emoji">${cfg.shareEmoji||'🎮'}</div><h3>${cfg.title||'多人游戏'}</h3><p>${cfg.setupSub||'选择玩家人数，设置每位是真人还是 AI'}</p></div>
        <div class="gmp-bd">
          <div class="gmp-fld">${cfg.countLabel||'玩家人数'}（${MINP}–${MAXP}）</div>
          <div class="gmp-count">
            <button onclick="GMP._dc(-1)">−</button><div class="n" id="gmp-n">${count}</div><button onclick="GMP._dc(1)">＋</button>
          </div>
          <div id="gmp-slots"></div>
        </div>
        <div class="gmp-ftr">
          <button class="gmp-btn gh" onclick="GMP._reroll()">🎲 换 AI</button>
          <button class="gmp-btn go" onclick="GMP._start()">${cfg.startLabel||'开始'}（${cfg.rounds}轮）</button>
        </div>
      </div>`;
      renderSlots();
      ov.classList.add('on');
    }
    function tokInner(s){
      if(s.avatar) return `<img src="${s.avatar}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
      return s.isAI?'🤖':(s.name[0]||'P');
    }
    function renderSlots(){
      const box = ov.querySelector('#gmp-slots'); if(!box) return;
      box.innerHTML = slots.slice(0,count).map((s,i)=>`
        <div class="gmp-row">
          <div class="gmp-tok" style="background:${s.color};overflow:hidden;${s.isAI?'':'cursor:pointer;position:relative'}" ${s.isAI?'':`onclick="GMP._pick(${i})" title="上传头像"`}>${tokInner(s)}${s.isAI?'':'<span style="position:absolute;right:-1px;bottom:-1px;font-size:10px;background:#0e1830;border-radius:50%;width:14px;height:14px;display:grid;place-items:center">📷</span>'}</div>
          <div class="gmp-nm">
            <input value="${s.name}" maxlength="8" oninput="GMP._nm(${i},this.value)" ${s.isAI?'':''}>
            <div class="sub">${s.isAI? 'AI · '+s.persona.tag+'｜'+s.persona.desc : '真人玩家 · 点头像上传照片'}</div>
          </div>
          <div class="gmp-seg">
            <button class="${s.isAI?'':'on'}" onclick="GMP._role(${i},false)">真人</button>
            <button class="${s.isAI?'on':''}" onclick="GMP._role(${i},true)">AI</button>
          </div>
        </div>`).join('');
    }
    G._dc = d => { count=Math.max(MINP,Math.min(MAXP,count+d)); const n=ov.querySelector('#gmp-n'); if(n)n.textContent=count; renderSlots(); };
    G._nm = (i,v) => { slots[i].name=v; };
    G._role = (i,ai) => {
      slots[i].isAI=ai;
      if(ai && (!slots[i].name || slots[i].name.startsWith('玩家'))) slots[i].name=pick(NAMES);
      if(!ai) slots[i].name='玩家'+(i+1);
      slots[i].persona=pick(PERSONA); renderSlots();
    };
    G._reroll = () => { slots.forEach(s=>{ if(s.isAI){ s.name=pick(NAMES); s.persona=pick(PERSONA);} }); renderSlots(); };
    G._pick = (i) => {
      const inp=document.createElement('input'); inp.type='file'; inp.accept='image/*';
      inp.onchange=e=>{ const f=e.target.files[0]; if(!f) return;
        cropAvatar(f, dataUrl=>{ slots[i].avatar=dataUrl; renderSlots(); });
      };
      inp.click();
    };
    G._start = () => {
      ov.classList.remove('on');
      const players = slots.slice(0,count).map((s,i)=>({
        id:i, name:s.name||('玩家'+(i+1)), isAI:s.isAI, persona:s.persona, color:s.color, score:0, avatar:s.avatar||null
      }));
      beginMatch(players);
    };
    render();
  }

  // ── 开局 ──
  function beginMatch(players){
    G.players=players; G.cur=0; G.round=1; G._acted=0;
    players.forEach(p=>{ p.score=0; p.mvps=0; p.streak=0; p.peakStreak=0; p.comebacks=0; p.bestTurn=0; p._roundStart=0; });
    G.roundMod = rollModifier(1, G.rounds, null);
    ensureHud();
    G.cfg.onMatchStart && G.cfg.onMatchStart(players);
    const hud=document.getElementById('gmp-hud');
    hud.classList.add('on');
    document.body.classList.add('gmp-active');
    requestAnimationFrame(()=>{ const hh=hud.offsetHeight; if(hh) document.documentElement.style.setProperty('--gmp-hud-h', hh+'px'); });
    if(G.rounds>1) showModifier(G.roundMod);
    startTurn();
  }

  function ensureHud(){
    if(document.getElementById('gmp-hud')) return;
    const h=document.createElement('div'); h.id='gmp-hud'; h.className='gmp-hud';
    document.body.appendChild(h);
    const t=document.createElement('div'); t.id='gmp-turn'; t.className='gmp-turn';
    document.body.appendChild(t);
  }

  function renderHud(){
    const p=G.players[G.cur];
    const h=document.getElementById('gmp-hud'); if(!h) return;
    const top=Math.max.apply(null, G.players.map(x=>x.score));
    const mod=G.roundMod;
    h.innerHTML = `<div class="rd">第 ${G.round}/${G.rounds} 轮${mod&&mod.key!=='normal'?`<span class="mod">${mod.ic}${mod.ti}</span>`:''}</div>
      <div class="who">${tok(p,'width:26px;height:26px;font-size:12px;')}
        <b>${p.name}</b>${p.isAI?'<span class="ai">AI</span>':''}</div>
      <div class="gmp-sc">${G.players.map(x=>`<span class="gmp-chip${x.score===top&&top>0?' lead':''}">${x.score===top&&top>0?'👑':`<i style="background:${x.color}"></i>`}${x.score}</span>`).join('')}</div>
      <button class="gmp-quit" title="退出多人" onclick="GMP.quitMatch()">✕</button>`;
  }

  function startTurn(){
    renderHud();
    const p=G.players[G.cur];
    p._roundStart = p.score;
    // turn banner
    const tb=document.getElementById('gmp-turn');
    const mod=G.roundMod;
    tb.innerHTML=`<div class="b"><div class="t">轮到</div><div class="n" style="color:${p.color}">${p.name}</div>
      <div class="p">${p.isAI? 'AI · '+p.persona.tag : '请行动'} · 第 ${G.round}/${G.rounds} 轮${mod&&mod.key!=='normal'?` · ${mod.ic}${mod.ti}`:''}</div></div>`;
    tb.classList.add('on');
    setTimeout(()=>{
      tb.classList.remove('on');
      const done = (delta)=>finishTurn(delta||0);
      if(p.isAI){
        if(G.cfg.aiTurn) G.cfg.aiTurn(p, done);
        else defaultAi(p, done);
      } else {
        G.cfg.onTurnStart && G.cfg.onTurnStart(p, done);
      }
    }, p.isAI?900:1100);
  }


  function defaultAi(p, done){
    // 拟真：按 persona bias 给随机分
    const base = 50 + Math.random()*50;
    const v = p.persona.variance||0.25;
    const factor = p.persona.bias * (1 - v + Math.random()*2*v);
    setTimeout(()=>done(Math.round(base*factor)), 700+Math.random()*600);
  }

  function addScore(delta){ G.players[G.cur].score += delta; renderHud(); }

  function finishTurn(rawDelta){
    const p=G.players[G.cur];
    const mod=G.roundMod||MODIFIERS[0];
    let delta=rawDelta||0;
    let bonus=0;
    if(delta>0){
      const mult=mod.mult||1;
      const cf=comebackFactor(p, mod);
      const adj=Math.round(delta*mult*cf);
      bonus=adj-delta;
      delta=adj;
      // 连击：连续两回合拿到正分
      p.streak=(p.streak||0)+1;
      p.peakStreak=Math.max(p.peakStreak||0, p.streak);
      p.bestTurn=Math.max(p.bestTurn||0, delta);
      if(cf>1.12){ p.comebacks=(p.comebacks||0)+1; }
    } else {
      p.streak=0;
    }
    if(delta) { p.score += delta; renderHud(); }
    // 反馈 toast
    const tips=[];
    if(bonus>0 && (mod.mult||1)>1) tips.push(`${mod.ic} ${mod.ti} +${bonus}`);
    else if(bonus>0) tips.push(`🌪️ 逆风加成 +${bonus}`);
    if(p.streak>=2 && delta>0) tips.push(`🔥 ${p.streak} 连击`);
    if(tips.length) toast(`${p.name}：${tips.join('  ')}`);

    G._acted++;
    G.cur = (G.cur+1) % G.players.length;
    if(G.cur===0){ // 一轮结束 → 评回合 MVP，进入下一轮
      crownRoundMVP();
      G.round++;
      if(G.round > G.rounds){ return showLeaderboard(); }
      G.roundMod = rollModifier(G.round, G.rounds, mod);
      if(G.rounds>1) showModifier(G.roundMod);
    }
    setTimeout(startTurn, 360);
  }

  function crownRoundMVP(){
    // 本轮净增分最高者
    let best=null, bestGain=-Infinity;
    G.players.forEach(p=>{ const g=p.score-(p._roundStart||0); if(g>bestGain){ bestGain=g; best=p; } });
    if(best && bestGain>0){ best.mvps=(best.mvps||0)+1; toast(`🏅 第${G.round}轮 MVP：${best.name}（+${bestGain}）`); }
    // 重置本轮起点在 startTurn 里按玩家记录，无需在此清
  }

  function nextTurn(delta){ finishTurn(delta||0); } // 别名

  function ranking(){ return G.players.slice().sort((a,b)=>b.score-a.score); }

  // 结算称号：给每位玩家挑一个最贴切的故事化称号
  function computeTitles(rank){
    const titles={};
    const maxMvp=Math.max.apply(null, rank.map(p=>p.mvps||0));
    const maxStreak=Math.max.apply(null, rank.map(p=>p.peakStreak||0));
    const maxComeback=Math.max.apply(null, rank.map(p=>p.comebacks||0));
    const maxBest=Math.max.apply(null, rank.map(p=>p.bestTurn||0));
    rank.forEach((p,i)=>{
      const t=[];
      if(i===0) t.push('🏆 全场冠军');
      if((p.mvps||0)>0 && p.mvps===maxMvp) t.push(`🏅 MVP×${p.mvps}`);
      if((p.peakStreak||0)>=3 && p.peakStreak===maxStreak) t.push(`🔥 连击王·${p.peakStreak}连`);
      if((p.comebacks||0)>0 && p.comebacks===maxComeback && i<=Math.floor(rank.length/2)) t.push('🌪️ 逆风之王');
      if((p.bestTurn||0)>0 && p.bestTurn===maxBest) t.push(`💥 单回合最高${p.bestTurn}`);
      titles[p.id]=t;
    });
    return titles;
  }

  function showLeaderboard(){
    document.getElementById('gmp-hud').classList.remove('on');
    document.body.classList.remove('gmp-active');
    const rank=ranking();
    const titles=computeTitles(rank);
    G._titles=titles;
    let ov=document.getElementById('gmp-lb'); if(!ov){ov=document.createElement('div');ov.id='gmp-lb';ov.className='gmp-ov';document.body.appendChild(ov);}
    const medal=['🥇','🥈','🥉'];
    ov.innerHTML=`<div class="gmp-card gmp-lb">
      <div class="gmp-hd"><h3>🏆 最终排行</h3><p>${G.rounds} 轮 · ${G.players.length} 位玩家 · 含轮间变规则</p></div>
      <div class="gmp-bd">${rank.map((p,i)=>{
        const tt=(titles[p.id]||[]);
        return `
        <div class="row ${i===0?'win':''}">
          <div class="rk">${medal[i]||('#'+(i+1))}</div>
          ${tok(p)}
          <div class="gmp-nm"><div style="font-weight:800;font-size:15px">${p.name}${p.isAI?' <span style="font-size:10px;color:#9fb2d4">AI</span>':''}${tt[0]?`<span class="ttl">${tt[0]}</span>`:''}</div>
            <div class="sub">${p.isAI?p.persona.tag:'真人'}</div>
            ${tt.length>1?`<div class="meta">${tt.slice(1).join(' · ')}</div>`:''}</div>
          <div class="gmp-sc">${p.score}</div>
        </div>`;}).join('')}</div>
      <div class="gmp-ftr">
        <button class="gmp-btn gh" onclick="GMP._share()">📸 分享图</button>
        <button class="gmp-btn gh" onclick="GMP._again()">再来</button>
        <button class="gmp-btn go" onclick="GMP._exit()">返回</button>
      </div></div>`;
    ov.classList.add('on');
    G._exit=()=>{ ov.classList.remove('on'); G.cfg.onExit? G.cfg.onExit() : location.reload(); };
    G._again=()=>{ ov.classList.remove('on'); setup(G.cfg); };
    G._share=()=>makeShareImage(rank);
    G.cfg.onMatchEnd && G.cfg.onMatchEnd(rank);
  }

  // ── 分享图（Canvas 合成，全本地） ──
  function roundRect(x,X,Y,W,H,r){ x.beginPath();x.moveTo(X+r,Y);x.arcTo(X+W,Y,X+W,Y+H,r);x.arcTo(X+W,Y+H,X,Y+H,r);x.arcTo(X,Y+H,X,Y,r);x.arcTo(X,Y,X+W,Y,r);x.closePath(); }
  function loadImg(src){ return new Promise(res=>{ if(!src)return res(null); const i=new Image(); i.crossOrigin='anonymous'; i.onload=()=>res(i); i.onerror=()=>res(null); i.src=src; }); }

  async function makeShareImage(rank){
    const cfg=G.cfg, accent=cfg.accent||'#1a6ef5';
    const W=720, H=1280, c=document.createElement('canvas'); c.width=W;c.height=H;
    const x=c.getContext('2d');
    // 背景
    const bg=x.createLinearGradient(0,0,W,H); bg.addColorStop(0,'#0a142b');bg.addColorStop(1,'#060a14');
    x.fillStyle=bg; x.fillRect(0,0,W,H);
    // 顶部主视觉条
    const topbar=x.createLinearGradient(0,0,W,0); topbar.addColorStop(0,accent);topbar.addColorStop(1,'#06b6d4');
    x.fillStyle=topbar; x.fillRect(0,0,W,8);
    // ── HERO 主视觉（游戏实拍图 + 渐变压暗 + emoji + 标题）──
    let hy=40;
    const hh=360, hx=40, hw=W-80;
    roundRect(x,hx,hy,hw,hh,26); x.save(); x.clip();
    const heroImg=await loadImg(cfg.shareHero);
    if(heroImg){
      const r=Math.max(hw/heroImg.width,hh/heroImg.height);
      x.drawImage(heroImg, hx+(hw-heroImg.width*r)/2, hy+(hh-heroImg.height*r)/2, heroImg.width*r, heroImg.height*r);
      // 压暗以保证文字可读
      const ov=x.createLinearGradient(0,hy,0,hy+hh);
      ov.addColorStop(0,'rgba(6,12,28,0.15)'); ov.addColorStop(0.55,'rgba(6,12,28,0.35)'); ov.addColorStop(1,'rgba(6,12,28,0.86)');
      x.fillStyle=ov; x.fillRect(hx,hy,hw,hh);
    } else {
      const hg=x.createLinearGradient(hx,hy,hx+hw,hy+hh); hg.addColorStop(0,accent); hg.addColorStop(1,'#06b6d4');
      x.fillStyle=hg; x.fillRect(hx,hy,hw,hh);
      x.fillStyle='rgba(255,255,255,0.10)'; x.beginPath(); x.arc(hx+hw-40,hy+40,150,0,7); x.fill();
    }
    x.restore();
    // 真实 BigApple LOGO（右上角）
    const logo=await loadImg(cfg.shareLogo||'ba-logo.png');
    if(logo){
      const lw=120, lh=lw*logo.height/logo.width;
      x.save(); x.shadowColor='rgba(0,0,0,0.45)'; x.shadowBlur=10; x.drawImage(logo, hx+hw-lw-20, hy+18, lw, lh); x.restore();
    }
    // 游戏 emoji（主视觉）
    x.textAlign='center'; x.textBaseline='alphabetic';
    x.save(); x.shadowColor='rgba(0,0,0,0.5)'; x.shadowBlur=18;
    x.font='118px serif'; x.fillText(cfg.shareEmoji||'🎡', W/2, hy+hh-128);
    x.restore();
    // 标题
    x.save(); x.shadowColor='rgba(0,0,0,0.55)'; x.shadowBlur=10;
    x.fillStyle='#fff'; x.font='900 50px -apple-system,"PingFang SC",sans-serif';
    x.fillText(cfg.title||'光明游戏', W/2, hy+hh-58);
    x.restore();
    // tagline
    x.fillStyle='rgba(255,255,255,0.92)'; x.font='600 22px -apple-system,"PingFang SC",sans-serif';
    x.fillText(`${cfg.shareTagline||'光明地标多人游戏'} · ${G.rounds}轮战报`, W/2, hy+hh-24);
    hy+=hh+24;
    // ── 玩法亮点带（含冠军头像/角色）──
    const win=rank[0];
    const titles=(G._titles)||computeTitles(rank);
    let hl=cfg.shareHighlight;
    if(typeof hl==='function'){ try{ hl=hl(rank); }catch(e){ hl=''; } }
    if(!hl){ hl=win? `🏆 ${win.name} 以 ${win.score} 分夺冠` : ''; }
    // 把冠军称号拼到亮点（若有连击/逆风/MVP 故事）
    if(win){ const wt=(titles[win.id]||[]).filter(t=>!t.startsWith('🏆')); if(wt.length) hl += `，${wt[0].replace(/^[^\s]+\s/,'')}`; }
    const bh=92, bx=60, bw=W-120;
    x.fillStyle='rgba(255,255,255,0.06)'; roundRect(x,bx,hy,bw,bh,18); x.fill();
    x.strokeStyle=accent; x.lineWidth=2; roundRect(x,bx,hy,bw,bh,18); x.stroke();
    // 冠军头像
    if(win){
      const wav=await loadImg(win.avatar);
      const ax=bx+50, ay=hy+bh/2, ar=34;
      x.save(); x.beginPath(); x.arc(ax,ay,ar,0,7); x.closePath(); x.clip();
      x.fillStyle=win.color||accent; x.fillRect(ax-ar,ay-ar,ar*2,ar*2);
      if(wav){ const r=Math.max(ar*2/wav.width,ar*2/wav.height); x.drawImage(wav,ax-wav.width*r/2,ay-wav.height*r/2,wav.width*r,wav.height*r); }
      else { x.fillStyle='#fff'; x.font='900 30px sans-serif'; x.textAlign='center'; x.textBaseline='middle'; x.fillText(win.isAI?'🤖':(win.name[0]||'P'),ax,ay); x.textBaseline='alphabetic'; }
      x.restore();
      x.strokeStyle='#ffd27a'; x.lineWidth=3; x.beginPath(); x.arc(ax,ay,ar,0,7); x.stroke();
    }
    // 亮点文案
    x.textAlign='left'; x.fillStyle='#ffd27a'; x.font='800 24px -apple-system,"PingFang SC",sans-serif';
    x.fillText('本局亮点', bx+102, hy+38);
    x.fillStyle='#eaf0ff'; x.font='600 21px -apple-system,"PingFang SC",sans-serif';
    let hlText=hl; const maxw=bw-130;
    while(x.measureText(hlText).width>maxw && hlText.length>4){ hlText=hlText.slice(0,-2); }
    if(hlText!==hl) hlText+='…';
    x.fillText(hlText, bx+102, hy+68);
    hy+=bh+22;
    // 排行榜
    const medal=['🥇','🥈','🥉'];
    for(let i=0;i<rank.length;i++){
      const p=rank[i], rh=104, rW=W-120, rx=60;
      x.fillStyle = i===0? 'rgba(245,166,35,0.16)':'rgba(255,255,255,0.05)';
      roundRect(x,rx,hy,rW,rh-14,18); x.fill();
      if(i===0){ x.strokeStyle='rgba(245,166,35,0.5)';x.lineWidth=2; roundRect(x,rx,hy,rW,rh-14,18); x.stroke(); }
      // rank
      x.textAlign='left'; x.font='900 34px sans-serif'; x.fillStyle='#fff';
      x.fillText(medal[i]||('#'+(i+1)), rx+22, hy+rh/2+2);
      // avatar
      const av=await loadImg(p.avatar);
      const ax=rx+96, ay=hy+(rh-14)/2, ar=32;
      x.save(); x.beginPath(); x.arc(ax,ay,ar,0,7); x.closePath(); x.clip();
      x.fillStyle=p.color; x.fillRect(ax-ar,ay-ar,ar*2,ar*2);
      if(av){ const r=Math.max(ar*2/av.width,ar*2/av.height); x.drawImage(av,ax-av.width*r/2,ay-av.height*r/2,av.width*r,av.height*r); }
      else { x.fillStyle='#fff'; x.font='900 30px sans-serif'; x.textAlign='center'; x.fillText(p.isAI?'🤖':(p.name[0]||'P'),ax,ay+10); }
      x.restore();
      // name + tag
      x.textAlign='left'; x.fillStyle='#fff'; x.font='800 30px -apple-system,"PingFang SC",sans-serif';
      x.fillText(p.name+(p.isAI?'  (AI)':''), ax+50, hy+(rh-14)/2-2);
      const pt=(titles[p.id]||[]);
      const sub = pt.length? pt.slice(0,2).join('  ') : (p.isAI?p.persona.tag:'真人玩家');
      x.fillStyle = pt.length? '#ffd27a' : '#9fb2d4'; x.font='600 19px -apple-system,"PingFang SC",sans-serif';
      let subT=sub; while(x.measureText(subT).width>rW-260 && subT.length>4){ subT=subT.slice(0,-2); }
      x.fillText(subT, ax+50, hy+(rh-14)/2+26);
      // score
      x.textAlign='right'; x.fillStyle='#ffd27a'; x.font='800 38px Orbitron,monospace';
      x.fillText(p.score, rx+rW-24, hy+(rh-14)/2+12);
      hy+=rh;
      if(hy>H-110) break;
    }
    // 底部
    x.textAlign='center'; x.fillStyle='#7e8fb0'; x.font='500 20px -apple-system,"PingFang SC",sans-serif';
    x.fillText('光明 AI 黑客松 · 城市探索游戏合集', W/2, H-40);
    // 输出预览（长按保存）
    const url=c.toDataURL('image/png');
    let ov=document.getElementById('gmp-share'); if(!ov){ov=document.createElement('div');ov.id='gmp-share';ov.className='gmp-ov';document.body.appendChild(ov);}
    ov.innerHTML=`<div class="gmp-card gmp-share-card">
      <div class="gmp-share-img-wrap"><img src="${url}" alt="战报分享图"></div>
      <div class="gmp-share-tip">👆 长按图片保存到相册</div>
      <div class="gmp-ftr" style="padding:10px 16px 16px">
        <button class="gmp-btn gh" onclick="document.getElementById('gmp-share').classList.remove('on')">关闭</button>
        <button class="gmp-btn go" onclick="GMP._dl('${cfg.title||'战报'}')">⬇ 保存图片</button></div></div>`;
    ov.classList.add('on');
    G._shareUrl=url;
    G._dl=(name)=>{ const a=document.createElement('a'); a.href=G._shareUrl; a.download=(name||'战报')+'.png'; a.click(); };
  }

  window.GMP = G;
})();
