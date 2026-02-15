(() => {
  // Telegram WebApp (safe to run outside TG too)
  const tg = window.Telegram?.WebApp || null;
  try {
    tg?.ready?.();
    tg?.expand?.();
    tg?.setHeaderColor?.("#0b0e13");
    tg?.setBackgroundColor?.("#0b0e13");
    tg?.enableClosingConfirmation?.();
  } catch {}

  // --- Canvas setup
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });

  // Offscreen buffers for "render-light" post effects
  const scene = document.createElement("canvas");
  const sctx = scene.getContext("2d", { alpha: false, desynchronized: true });

  const bloom = document.createElement("canvas");
  const bctx = bloom.getContext("2d", { alpha: true, desynchronized: true });

  const uiScale = () => Math.max(1, Math.min(2, (window.devicePixelRatio || 1)));

  function resize() {
    const dpr = uiScale();
    const w = Math.floor(window.innerWidth * dpr);
    const h = Math.floor(window.innerHeight * dpr);
    canvas.width = w; canvas.height = h;
    scene.width = w; scene.height = h;
    bloom.width = w; bloom.height = h;
  }
  window.addEventListener("resize", resize, { passive: true });
  resize();

  // --- HUD elements
  const scoreEl = document.getElementById("score");
  const bestEl = document.getElementById("best");
  const livesEl = document.getElementById("lives");
  const timeEl = document.getElementById("time");
  const levelEl = document.getElementById("level");
  const overlay = document.getElementById("overlay");
  const ovTitle = document.getElementById("ovTitle");
  const ovSub = document.getElementById("ovSub");
  const btnPlay = document.getElementById("btnPlay");
  const btnHow = document.getElementById("btnHow");
  const btnSound = document.getElementById("btnSound");
  const how = document.getElementById("how");
  const toast = document.getElementById("toast");

  // --- Game constants
  const CFG = {
    title: "STICK CATCH",
    levelSeconds: 15,
    maxLevels: 12,
    lives: 3,
    // balance
    baseSpawn: 0.85, // sticks per second at level 1
    spawnGrowth: 0.14,
    baseSpeed: 520, // px/s at level 1
    speedGrowth: 0.08,
    baseWind: 18,
    windGrowth: 2.4,
    // catcher
    catcherSpeed: 820, // px/s
    bucketW: 140,
    bucketH: 55,
    // score
    catchScore: 10,
    streakBonusEvery: 6,
  };

  // --- Simple RNG helpers
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  // --- Audio (no external files)
  let audioOK = false;
  let muted = false;
  let actx = null;
  let master = null;
  let bgOsc = null, bgGain = null;

  function initAudio() {
    if (audioOK) return;
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      master = actx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(actx.destination);
      // background hum (very light)
      bgOsc = actx.createOscillator();
      bgOsc.type = "sine";
      bgOsc.frequency.value = 54;
      bgGain = actx.createGain();
      bgGain.gain.value = 0.03;
      bgOsc.connect(bgGain);
      bgGain.connect(master);
      bgOsc.start();
      audioOK = true;
    } catch {
      audioOK = false;
    }
  }

  function beep({ type="sine", f=440, f2=null, dur=0.08, gain=0.08, slide=0.0 }) {
    if (!audioOK || muted) return;
    const t0 = actx.currentTime;
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (f2 != null) o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t0 + dur);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(1, f * (1+slide)), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  function noiseBurst(dur=0.12, gain=0.05) {
    if (!audioOK || muted) return;
    const t0 = actx.currentTime;
    const buffer = actx.createBuffer(1, Math.floor(actx.sampleRate * dur), actx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i=0;i<data.length;i++) data[i] = (Math.random()*2-1) * (1 - i/data.length);
    const src = actx.createBufferSource();
    src.buffer = buffer;
    const g = actx.createGain();
    g.gain.value = gain;
    src.connect(g); g.connect(master);
    src.start(t0);
  }

  function sCatch() {
    beep({ type:"triangle", f:740, f2:1100, dur:0.06, gain:0.09 });
    beep({ type:"sine", f:1240, f2:880, dur:0.06, gain:0.05 });
    try { tg?.HapticFeedback?.impactOccurred?.("light"); } catch {}
  }
  function sMiss() {
    noiseBurst(0.14, 0.06);
    beep({ type:"sawtooth", f:220, f2:120, dur:0.16, gain:0.06 });
    try { tg?.HapticFeedback?.impactOccurred?.("medium"); } catch {}
  }
  function sLevelUp() {
    beep({ type:"square", f:520, f2:780, dur:0.12, gain:0.06 });
    beep({ type:"square", f:780, f2:1040, dur:0.12, gain:0.06 });
    try { tg?.HapticFeedback?.notificationOccurred?.("success"); } catch {}
  }
  function sGameOver() {
    beep({ type:"sawtooth", f:260, f2:90, dur:0.28, gain:0.07 });
    noiseBurst(0.22, 0.06);
    try { tg?.HapticFeedback?.notificationOccurred?.("error"); } catch {}
  }

  function setMuted(m) {
    muted = m;
    btnSound.textContent = muted ? "🔇" : "🔊";
    if (master) master.gain.value = muted ? 0 : 0.9;
    localStorage.setItem("stickcatch_muted", muted ? "1" : "0");
  }
  setMuted(localStorage.getItem("stickcatch_muted") === "1");

  // --- Game state
  const state = {
    running: false,
    started: false,
    paused: false,
    score: 0,
    best: 0,
    lives: CFG.lives,
    level: 1,
    levelTime: CFG.levelSeconds,
    streak: 0,
  };

  // Try restore best score: localStorage first, then Telegram CloudStorage
  function loadBest() {
    const ls = parseInt(localStorage.getItem("stickcatch_best") || "0", 10) || 0;
    state.best = ls;
    bestEl.textContent = String(state.best).padStart(5, "0");
    try {
      tg?.CloudStorage?.getItem?.("stickcatch_best", (err, val) => {
        if (!err && val) {
          const n = parseInt(val, 10) || 0;
          if (n > state.best) {
            state.best = n;
            localStorage.setItem("stickcatch_best", String(n));
            bestEl.textContent = String(n).padStart(5, "0");
          }
        }
      });
    } catch {}
  }
  loadBest();

  function saveBest() {
    localStorage.setItem("stickcatch_best", String(state.best));
    try { tg?.CloudStorage?.setItem?.("stickcatch_best", String(state.best)); } catch {}
  }

  // --- World layout (relative)
  function W(){return canvas.width;}
  function H(){return canvas.height;}
  function groundY(){return H()*0.86;}
  function platformY(){return H()*0.33;}
  function laneL(){return W()*0.18;}
  function laneR(){return W()*0.82;}

  const catcher = {
    x: 0.5,
    y: 0,
    w: CFG.bucketW,
    h: CFG.bucketH,
    vx: 0,
    targetX: null,
  };

  const throwers = []; // top characters positions
  const sideChars = []; // bottom side characters
  const sticks = [];
  const particles = []; // smoke + sparks
  const trails = []; // motion trails
  let spawnAcc = 0;

  function resetWorld() {
    sticks.length = 0;
    particles.length = 0;
    trails.length = 0;
    spawnAcc = 0;

    catcher.x = (laneL() + laneR()) * 0.5;
    catcher.y = groundY() - 50;
    catcher.vx = 0;
    catcher.targetX = null;

    throwers.length = 0;
    const topY = platformY() - 38;
    const count = 5;
    for (let i=0;i<count;i++){
      throwers.push({
        x: lerp(laneL()+40, laneR()-40, i/(count-1)),
        y: topY,
        t: rand(0, 10),
        flip: Math.random()<0.5,
      });
    }
    sideChars.length = 0;
    sideChars.push({ x: laneL()-20, y: groundY()-70, t: rand(0,10), flip:false });
    sideChars.push({ x: laneR()+20, y: groundY()-70, t: rand(0,10), flip:true });
  }

  // --- Input
  const input = { left:false, right:false, dragging:false, dragId:null };

  function pointerX(e){
    const rect = canvas.getBoundingClientRect();
    const dpr = uiScale();
    return (e.clientX - rect.left) * dpr;
  }

  function onPointerDown(e){
    initAudio();
    if (!state.started) return; // overlay handles start
    input.dragging = true;
    input.dragId = e.pointerId;
    catcher.targetX = pointerX(e);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  }
  function onPointerMove(e){
    if (!input.dragging || e.pointerId !== input.dragId) return;
    catcher.targetX = pointerX(e);
  }
  function onPointerUp(e){
    if (e.pointerId !== input.dragId) return;
    input.dragging = false;
    input.dragId = null;
    catcher.targetX = null;
  }
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  window.addEventListener("keydown", (e) => {
    initAudio();
    if (e.key === "ArrowLeft" || e.key === "a") input.left = true;
    if (e.key === "ArrowRight" || e.key === "d") input.right = true;
    if (e.key === " " && state.started && !state.running) startRun();
  });
  window.addEventListener("keyup", (e) => {
    if (e.key === "ArrowLeft" || e.key === "a") input.left = false;
    if (e.key === "ArrowRight" || e.key === "d") input.right = false;
  });

  // Prevent scroll bounce on iOS
  document.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });

  // --- Gameplay
  function fmtTime(n){
    const s = Math.max(0, Math.floor(n));
    return String(s).padStart(3, "0");
  }
  function livesStr(){
    return "❤".repeat(state.lives) + "♡".repeat(Math.max(0, CFG.lives - state.lives));
  }
  function syncHUD(){
    scoreEl.textContent = String(state.score).padStart(5, "0");
    bestEl.textContent = String(state.best).padStart(5, "0");
    livesEl.textContent = livesStr();
    timeEl.textContent = fmtTime(state.levelTime);
    levelEl.textContent = String(state.level);
  }

  function toastMsg(msg, ms=1200){
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(()=>toast.classList.add("hidden"), ms);
  }

  function levelParams(lvl){
    const L = Math.max(1, lvl);
    const spawn = CFG.baseSpawn + (L-1) * CFG.spawnGrowth;
    const speed = CFG.baseSpeed * (1 + (L-1) * CFG.speedGrowth);
    const wind = CFG.baseWind + (L-1) * CFG.windGrowth;
    return { spawn, speed, wind };
  }

  function spawnStick(){
    // pick thrower
    const t = throwers[(Math.random() * throwers.length) | 0];
    const { speed, wind } = levelParams(state.level);
    const size = rand(26, 34);
    sticks.push({
      x: t.x + rand(-14, 14),
      y: t.y + rand(16, 28),
      vx: rand(-wind, wind),
      vy: rand(0.1, 0.6) * 30,
      g: speed,
      w: size,
      h: size * 0.22,
      rot: rand(-0.8, 0.8),
      vr: rand(-2.2, 2.2),
      alive: true,
      glow: Math.random()<0.28,
    });

    // tiny spark
    particles.push({
      type:"spark",
      x: t.x + rand(-8,8),
      y: t.y + rand(12,22),
      vx: rand(-50,50),
      vy: rand(-20,40),
      life: rand(0.2,0.35),
      t: 0,
    });
  }

  function startMenu() {
    state.started = false;
    state.running = false;
    overlay.classList.remove("hidden");
    ovTitle.textContent = CFG.title;
    ovSub.textContent = "Tap PLAY to start";
    how.classList.add("hidden");
    btnHow.textContent = "HOW";
    syncHUD();
  }

  function newGame() {
    state.score = 0;
    state.lives = CFG.lives;
    state.level = 1;
    state.levelTime = CFG.levelSeconds;
    state.streak = 0;
    resetWorld();
    syncHUD();
  }

  function startRun() {
    state.started = true;
    state.running = true;
    overlay.classList.add("hidden");
    lastT = performance.now();
    // small kickoff sound
    sLevelUp();
  }

  function gameOver() {
    state.running = false;
    if (state.score > state.best) {
      state.best = state.score;
      saveBest();
    }
    sGameOver();
    overlay.classList.remove("hidden");
    ovTitle.textContent = "GAME OVER";
    ovSub.textContent = `Score: ${state.score}  •  Best: ${state.best}\nTap PLAY to retry`;
  }

  function levelUp() {
    state.level += 1;
    state.levelTime = CFG.levelSeconds;
    state.streak = 0;
    sLevelUp();
    toastMsg(`LEVEL ${state.level}`, 900);
  }

  // UI buttons
  btnPlay.addEventListener("click", () => {
    initAudio();
    if (!state.started || !state.running) {
      newGame();
      state.started = true;
      startRun();
    }
  });

  btnHow.addEventListener("click", () => {
    how.classList.toggle("hidden");
    btnHow.textContent = how.classList.contains("hidden") ? "HOW" : "CLOSE";
  });

  btnSound.addEventListener("click", () => {
    initAudio();
    setMuted(!muted);
  });

  overlay.addEventListener("click", (e) => {
    // allow tapping panel background to start too
    if (e.target === overlay) {
      initAudio();
      if (!state.started || !state.running) {
        newGame();
        state.started = true;
        startRun();
      }
    }
  });

  // initial menu
  startMenu();

  // --- Rendering helpers
  function clear(ctx, color="#0b0e13") {
    ctx.fillStyle = color;
    ctx.fillRect(0,0,W(),H());
  }

  function drawSky(ctx, t) {
    // sunset gradient
    const g = ctx.createLinearGradient(0, 0, 0, H());
    g.addColorStop(0, "#0b0e13");
    g.addColorStop(0.35, "#132034");
    g.addColorStop(0.62, "#1b2b3e");
    g.addColorStop(1, "#0b0e13");
    ctx.fillStyle = g;
    ctx.fillRect(0,0,W(),H());

    // sun glow
    const sx = W()*0.52, sy = H()*0.25;
    const rg = ctx.createRadialGradient(sx, sy, 0, sx, sy, H()*0.6);
    rg.addColorStop(0, "rgba(255,230,170,0.22)");
    rg.addColorStop(0.25, "rgba(255,180,130,0.10)");
    rg.addColorStop(0.6, "rgba(104,215,255,0.08)");
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0,0,W(),H());

    // film grain (light)
    const n = 260;
    ctx.globalAlpha = 0.045;
    for (let i=0;i<n;i++){
      const x = Math.random()*W(), y = Math.random()*H();
      const s = Math.random()*2+1;
      ctx.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,.7)" : "rgba(0,0,0,.7)";
      ctx.fillRect(x, y, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function drawCity(ctx) {
    // blurred silhouettes
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = "#0a0f18";
    const baseY = H()*0.62;
    const cols = 18;
    for (let i=0;i<cols;i++){
      const x = (i/cols)*W() + rand(-18,18);
      const w = rand(W()*0.03, W()*0.07);
      const h = rand(H()*0.12, H()*0.42);
      ctx.fillRect(x, baseY-h, w, h);
      // tiny windows
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = "rgba(104,215,255,.35)";
      for(let k=0;k<10;k++){
        const wx = x + rand(3, w-6);
        const wy = baseY - rand(10, h-10);
        ctx.fillRect(wx, wy, 2, 2);
      }
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = "#0a0f18";
    }
    // fake blur by drawing again with offset alpha
    ctx.globalAlpha = 0.18;
    ctx.translate(6, 0);
    ctx.fillStyle = "#0a0f18";
    for (let i=0;i<cols;i++){
      const x = (i/cols)*W() + rand(-18,18);
      const w = rand(W()*0.03, W()*0.07);
      const h = rand(H()*0.12, H()*0.42);
      ctx.fillRect(x, baseY-h, w, h);
    }
    ctx.restore();
  }

  function neonStroke(ctx, x1,y1,x2,y2, color, w=2, glow=10, a=1){
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.moveTo(x1,y1);
    ctx.lineTo(x2,y2);
    ctx.stroke();
    // glow pass
    ctx.globalAlpha = a*0.25;
    ctx.lineWidth = w+2;
    ctx.stroke();
    ctx.globalAlpha = a*0.12;
    ctx.lineWidth = w+5;
    ctx.stroke();
    ctx.restore();
  }

  function drawStructure(ctx, t) {
    const py = platformY();
    const gy = groundY();
    const xL = laneL(), xR = laneR();
    // floor
    ctx.save();
    const fg = ctx.createLinearGradient(0, gy-120, 0, H());
    fg.addColorStop(0, "rgba(0,0,0,0)");
    fg.addColorStop(0.35, "rgba(0,0,0,0.35)");
    fg.addColorStop(1, "rgba(0,0,0,0.78)");
    ctx.fillStyle = fg;
    ctx.fillRect(0, gy-120, W(), H()-(gy-120));

    // platform beams
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = "rgba(255,255,255,.12)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(xL, gy);
    ctx.lineTo(xL, py);
    ctx.lineTo(xR, py);
    ctx.lineTo(xR, gy);
    ctx.stroke();

    // inner frames
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255,255,255,.10)";
    for(let i=0;i<4;i++){
      const x = lerp(xL, xR, i/3);
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x, py);
      ctx.stroke();
    }

    // neon sign
    const sx = (xL+xR)/2, sy = py - 68;
    const w = (xR-xL)*0.58, h = 58;
    ctx.fillStyle = "rgba(10,14,19,.45)";
    ctx.strokeStyle = "rgba(255,255,255,.12)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(sx-w/2, sy-h/2, w, h, 12);
    ctx.fill(); ctx.stroke();

    // neon border
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = "rgba(104,215,255,.55)";
    ctx.lineWidth = 3;
    ctx.shadowColor = "rgba(104,215,255,.85)";
    ctx.shadowBlur = 18;
    ctx.strokeRect(sx-w/2+2, sy-h/2+2, w-4, h-4);
    ctx.restore();

    // text
    ctx.fillStyle = "rgba(233,244,255,.96)";
    ctx.font = `${Math.floor(H()*0.028)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(CFG.title, sx, sy+1);

    // subtle neon accents on edges
    neonStroke(ctx, xL, py, xL+70, py, "rgba(104,215,255,.7)", 3, 14, 0.8);
    neonStroke(ctx, xR-70, py, xR, py, "rgba(255,93,154,.55)", 3, 14, 0.8);

    ctx.restore();
  }

  function drawCharacter(ctx, x, y, t, flip=false, scale=1.0) {
    // futuristic silhouette with neon seams + smoke puff
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip ? -scale : scale, scale);

    // body
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(7,10,14,.95)";
    ctx.strokeStyle = "rgba(255,255,255,.08)";
    ctx.lineWidth = 2;

    // torso
    ctx.beginPath();
    ctx.roundRect(-22, -62, 44, 62, 16);
    ctx.fill(); ctx.stroke();

    // head
    ctx.beginPath();
    ctx.arc(0, -78, 14, 0, Math.PI*2);
    ctx.fill(); ctx.stroke();

    // legs
    ctx.beginPath(); ctx.roundRect(-20, 0, 16, 54, 10); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(  4, 0, 16, 54, 10); ctx.fill(); ctx.stroke();

    // arms
    const armSwing = Math.sin(t*2.2)*6;
    ctx.save();
    ctx.rotate((-10+armSwing) * Math.PI/180);
    ctx.beginPath(); ctx.roundRect(-40, -50, 14, 44, 10); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.rotate((12-armSwing) * Math.PI/180);
    ctx.beginPath(); ctx.roundRect(26, -50, 14, 44, 10); ctx.fill(); ctx.stroke();
    ctx.restore();

    // neon seams
    ctx.lineCap = "round";
    neonStroke(ctx, -10, -55, 10, -55, "rgba(104,215,255,.65)", 3, 14, 0.8);
    neonStroke(ctx, 0, -42, 0, -5, "rgba(104,215,255,.55)", 2, 14, 0.8);
    neonStroke(ctx, -12, 8, -12, 48, "rgba(255,93,154,.38)", 2, 14, 0.9);
    neonStroke(ctx,  12, 8,  12, 48, "rgba(104,215,255,.38)", 2, 14, 0.9);

    // "device" in hand + smoke
    const puff = (Math.sin(t*1.4) * 0.5 + 0.5);
    ctx.fillStyle = "rgba(255,255,255,.14)";
    ctx.fillRect(34, -35, 6, 14);

    // smoke particles
    if (Math.random() < 0.16) {
      particles.push({
        type:"smoke",
        x: x + (flip ? -32 : 32) * scale,
        y: y - 40 * scale,
        vx: rand(-18, 18),
        vy: rand(-35, -15),
        life: rand(0.8, 1.4),
        t: 0,
        r: rand(10, 18) * scale
      });
    }
    // quick smoke on draw as well
    ctx.globalAlpha = 0.15 + puff*0.18;
    ctx.fillStyle = "rgba(220,240,255,.7)";
    ctx.beginPath();
    ctx.ellipse(54, -54, 14, 9, 0, 0, Math.PI*2);
    ctx.fill();

    ctx.restore();
  }

  function drawCatcher(ctx) {
    const x = catcher.x, y = catcher.y;
    // body
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "rgba(7,10,14,.95)";
    ctx.strokeStyle = "rgba(255,255,255,.10)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-22, -70, 44, 70, 16);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -86, 14, 0, Math.PI*2); ctx.fill(); ctx.stroke();

    // bucket (catch area)
    const bw = CFG.bucketW, bh = CFG.bucketH;
    ctx.save();
    ctx.translate(0, -10);
    ctx.fillStyle = "rgba(30,40,55,.85)";
    ctx.strokeStyle = "rgba(104,215,255,.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-bw/2, 0, bw, bh, 14);
    ctx.fill(); ctx.stroke();

    // neon rim
    ctx.shadowColor = "rgba(104,215,255,.65)";
    ctx.shadowBlur = 18;
    ctx.strokeStyle = "rgba(104,215,255,.55)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-bw/2+2, 2, bw-4, 14, 10);
    ctx.stroke();

    // inner
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = "rgba(0,0,0,.8)";
    ctx.beginPath();
    ctx.roundRect(-bw/2+8, 14, bw-16, bh-20, 12);
    ctx.fill();

    ctx.restore();

    // seams
    neonStroke(ctx, -10, -62, 10, -62, "rgba(104,215,255,.55)", 3, 14, 0.75);

    ctx.restore();
  }

  function drawStick(ctx, s, dt) {
    // motion trail
    if (Math.random() < 0.35) {
      trails.push({
        x: s.x, y: s.y, rot: s.rot,
        w: s.w, h: s.h,
        life: 0.18, t: 0,
        glow: s.glow
      });
    }

    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.rot);
    // body
    ctx.fillStyle = "rgba(220,230,245,.92)";
    ctx.strokeStyle = "rgba(10,14,19,.40)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-s.w/2, -s.h/2, s.w, s.h, 6);
    ctx.fill(); ctx.stroke();

    // tip
    ctx.fillStyle = "rgba(180,190,205,.95)";
    ctx.fillRect(s.w/2 - s.w*0.25, -s.h/2, s.w*0.12, s.h);

    // optional glow seam
    if (s.glow) {
      ctx.globalAlpha = 0.85;
      ctx.shadowColor = "rgba(104,215,255,.75)";
      ctx.shadowBlur = 16;
      ctx.strokeStyle = "rgba(104,215,255,.55)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(-s.w/2+3, -s.h/2+3, s.w-6, s.h-6, 6);
      ctx.stroke();
    }

    ctx.restore();
  }

  function updateParticles(dt) {
    for (let i=particles.length-1;i>=0;i--){
      const p = particles[i];
      p.t += dt;
      const k = p.t / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.98;
      if (p.type === "smoke") {
        p.vy -= 6 * dt;
        p.r *= 1.005;
      } else if (p.type === "spark") {
        p.vy += 220 * dt;
      }
      if (k >= 1) particles.splice(i,1);
    }
    for (let i=trails.length-1;i>=0;i--){
      const tr = trails[i];
      tr.t += dt;
      if (tr.t >= tr.life) trails.splice(i,1);
    }
  }

  function drawParticles(ctx) {
    // smoke + sparks + trails
    // trails behind sticks
    for (const tr of trails) {
      const a = 1 - tr.t / tr.life;
      ctx.save();
      ctx.translate(tr.x, tr.y);
      ctx.rotate(tr.rot);
      ctx.globalAlpha = a * 0.22;
      ctx.fillStyle = tr.glow ? "rgba(104,215,255,.45)" : "rgba(255,255,255,.35)";
      ctx.beginPath();
      ctx.roundRect(-tr.w/2, -tr.h/2, tr.w, tr.h, 6);
      ctx.fill();
      ctx.restore();
    }

    for (const p of particles) {
      const a = 1 - p.t / p.life;
      if (p.type === "smoke") {
        ctx.save();
        ctx.globalAlpha = a * 0.22;
        ctx.fillStyle = "rgba(230,245,255,.8)";
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI*2);
        ctx.fill();
        ctx.restore();
      } else if (p.type === "spark") {
        ctx.save();
        ctx.globalAlpha = a * 0.65;
        ctx.fillStyle = "rgba(104,215,255,.9)";
        ctx.fillRect(p.x, p.y, 2.5, 2.5);
        ctx.restore();
      }
    }
  }

  function vignette(ctx) {
    const g = ctx.createRadialGradient(W()/2, H()*0.45, H()*0.25, W()/2, H()*0.55, H()*0.75);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.65, "rgba(0,0,0,0.20)");
    g.addColorStop(1, "rgba(0,0,0,0.65)");
    ctx.fillStyle = g;
    ctx.fillRect(0,0,W(),H());
  }

  function render(t, dt) {
    // Scene
    clear(sctx, "#0b0e13");
    drawSky(sctx, t);
    drawCity(sctx);

    // Structure and characters
    drawStructure(sctx, t);
    for (const th of throwers) {
      th.t += dt;
      drawCharacter(sctx, th.x, th.y, th.t, th.flip, 1.0);
    }
    for (const sc of sideChars) {
      sc.t += dt;
      drawCharacter(sctx, sc.x, sc.y, sc.t, sc.flip, 0.92);
    }

    // Sticks
    for (const s of sticks) drawStick(sctx, s, dt);

    // Catcher
    drawCatcher(sctx);

    // Particles
    drawParticles(sctx);

    // Post: bloom-ish by drawing bright pass blurred
    bctx.clearRect(0,0,W(),H());
    bctx.globalCompositeOperation = "source-over";
    bctx.drawImage(scene, 0, 0);
    bctx.globalAlpha = 0.35;
    bctx.filter = "blur(10px)";
    bctx.drawImage(scene, 0, 0);
    bctx.globalAlpha = 0.22;
    bctx.filter = "blur(22px)";
    bctx.drawImage(scene, 0, 0);
    bctx.filter = "none";
    bctx.globalAlpha = 1;

    // Present
    ctx.drawImage(scene, 0, 0);
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.55;
    ctx.drawImage(bloom, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // vignette
    vignette(ctx);
  }

  // --- Simulation
  function update(dt) {
    if (!state.running) return;

    // level timer
    state.levelTime -= dt;
    if (state.levelTime <= 0) {
      if (state.level >= CFG.maxLevels) {
        // win/loop — keep increasing but cap spawn growth
        state.level += 1;
        state.levelTime = CFG.levelSeconds;
        toastMsg(`LEVEL ${state.level}`, 900);
        sLevelUp();
      } else {
        levelUp();
      }
    }

    const { spawn } = levelParams(state.level);
    spawnAcc += dt * spawn;
    while (spawnAcc >= 1) {
      spawnAcc -= 1;
      spawnStick();
    }

    // catcher move
    let ax = 0;
    if (input.left) ax -= 1;
    if (input.right) ax += 1;

    if (catcher.targetX != null) {
      const dx = catcher.targetX - catcher.x;
      catcher.vx = clamp(dx * 8, -CFG.catcherSpeed, CFG.catcherSpeed);
    } else {
      catcher.vx = ax * CFG.catcherSpeed;
    }

    catcher.x += catcher.vx * dt;
    catcher.x = clamp(catcher.x, laneL()+CFG.bucketW*0.35, laneR()-CFG.bucketW*0.35);

    // sticks physics + collisions
    const gy = groundY();
    const bw = CFG.bucketW;
    const bh = CFG.bucketH;

    const bucket = {
      x1: catcher.x - bw/2,
      x2: catcher.x + bw/2,
      y1: catcher.y - 10,
      y2: catcher.y - 10 + bh
    };

    for (let i=sticks.length-1;i>=0;i--){
      const s = sticks[i];
      s.vy += s.g * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.vr * dt;

      // wind sway
      s.vx += Math.sin((s.y*0.01) + performance.now()*0.001) * dt * 18;

      // collide with bucket (AABB)
      if (s.y > bucket.y1 && s.y < bucket.y2 && s.x > bucket.x1 && s.x < bucket.x2) {
        // caught
        sticks.splice(i,1);
        state.score += CFG.catchScore;
        state.streak += 1;

        // streak bonus
        if (state.streak > 0 && state.streak % CFG.streakBonusEvery === 0) {
          const bonus = 30 + state.level*5;
          state.score += bonus;
          toastMsg(`STREAK +${bonus}`, 700);
          beep({ type:"triangle", f:980, f2:1400, dur:0.09, gain:0.06 });
        }

        sCatch();
        // particles burst
        for (let k=0;k<10;k++){
          particles.push({
            type:"spark",
            x: s.x + rand(-6,6),
            y: s.y + rand(-4,4),
            vx: rand(-120,120),
            vy: rand(-160,40),
            life: rand(0.18,0.32),
            t: 0,
          });
        }
        continue;
      }

      // out of bounds bottom => miss
      if (s.y > gy + 60) {
        sticks.splice(i,1);
        state.lives -= 1;
        state.streak = 0;
        sMiss();
        if (state.lives <= 0) {
          gameOver();
          break;
        }
      }
    }

    // best live update
    if (state.score > state.best) {
      state.best = state.score;
      // don't spam cloud; save only on gameover
    }

    updateParticles(dt);
    syncHUD();
  }

  // --- Main loop
  let lastT = performance.now();
  function loop(now) {
    const dt = Math.min(0.033, (now - lastT) / 1000);
    lastT = now;

    update(dt);
    render(now/1000, dt);

    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

})();