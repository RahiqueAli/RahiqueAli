"use strict";

const $ = id => document.getElementById(id);
const board = $("board");
const canvas = board.querySelector("canvas");
const ctx = canvas.getContext("2d");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const colors = ["#fc67c6", "#60edff", "#c18aff"];
let recordKey, waves, total, wave, transition;
const grid = { cols: 0, dx: 0, dy: 0, top: 0 };
let width, height, horizon, shipY, background;
let targets = [], queue, aim, ship, shot, debris, started, finished, hits, best;
let sound, lastFrame;
const seconds = n => (n / 1000).toFixed(2) + "s";
const columnX = col => width / 2 + (col - (grid.cols - 1) / 2) * grid.dx;
const rowY = row => grid.top + row * grid.dy;
const bottom = t => 6 - (t.count - t.remaining);
const laneCol = t => targets.length === 1 ? (grid.cols-1)/2 :
  Math.round(1 + t.index*(grid.cols-3)/(targets.length-1));
const posX = t => columnX(laneCol(t));
const mix = (a, b, t) => a + (b - a) * t;

function tone(freq, duration = .12) {
  if (!sound || $("sound").getAttribute("aria-pressed") !== "true") return;
  const oscillator = sound.createOscillator();
  const gain = sound.createGain();
  const time = sound.currentTime;
  oscillator.frequency.value = freq;
  oscillator.frequency.exponentialRampToValueAtTime(freq * 1.5, time + duration);
  gain.gain.setValueAtTime(.055, time);
  gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
  oscillator.connect(gain).connect(sound.destination);
  oscillator.start();
  oscillator.stop(time + duration);
}
$("sound").addEventListener("click", () => {
  try {
    sound ??= new AudioContext();
    sound.resume();
    $("sound").setAttribute("aria-pressed", $("sound").getAttribute("aria-pressed") !== "true");
    tone(550);
  } catch { $("sound").disabled = true }
});

let loading = false, checkedAt = 0, latest, current;
const help = $("help").textContent;
async function loadCalendar() {
  if (loading) return;
  loading = true;
  checkedAt = Date.now();
  // Even an old bookmark must look up the latest published calendar.
  for (const source of [
    "https://api.github.com/repos/RahiqueAli/RahiqueAli/contents/signal-flight/calendar.json?ref=main",
    "https://raw.githubusercontent.com/RahiqueAli/RahiqueAli/main/signal-flight/calendar.json"
  ]) {
    try {
      const response = await fetch(source, {
        cache:"no-store", signal:AbortSignal.timeout(8000),
        headers:{Accept:"application/vnd.github.raw+json"}
      });
      if (!response.ok) continue;
      const data = await response.json();
      if (!Array.isArray(data.waves) || !data.waves.every(w => Array.isArray(w) &&
          w.length > 0 && w.length <= 6 && w.every(t => Number.isInteger(t.count) &&
          t.count > 0 && t.count <= 7 && /^\d{4}-\d\d-\d\d$/.test(t.date)))) continue;
      if (!/^\d{4}-\d\d-\d\d$/.test(data.through)) continue;
      if (!latest || data.through >= latest.through) latest = data;
      break;
    } catch { /* Keep an active round intact if GitHub is temporarily offline. */ }
  }
  loading = false;
  if (!current || JSON.stringify(current) !== JSON.stringify(latest)) {
    if (started == null) reset();
    else $("date").textContent = "New calendar next round";
  }
}

function reset() {
  if (latest) {
    current = latest;
    waves = current.waves;
    total = waves.flat().reduce((n, lane) => n + lane.count, 0);
    $("date").textContent = "Through " + current.through;
  }
  $("reset").disabled = false;
  if (!total) {
    targets = [];
    $("targets").replaceChildren();
    $("victory").hidden = true;
    started = finished = null;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    setControls();
    $("wave").textContent = waves ? "No contributions yet" : "Calendar unavailable";
    $("hits").textContent = waves ? "0 / 0" : "—";
    $("status").textContent = $("wave").textContent;
    $("help").textContent = waves ? "The next contribution will light up a box." : "Reload to retry the GitHub calendar.";
    return;
  }
  $("help").textContent = help;
  recordKey = "rahique-flight-v2:" + waves.map(w => w.map(t => t.count).join("")).join("-");
  best = null;
  try { best = Number(localStorage.getItem(recordKey)) } catch {}
  queue = [];
  debris = [];
  started = finished = shot = transition = null;
  ship = .5;
  hits = 0;
  $("victory").hidden = true;
  $("hits").textContent = "0 / " + total;
  $("clock").textContent = "0.00s";
  $("best").textContent = best ? seconds(best) : "—";
  startWave(0);
}
function startWave(index) {
  wave = index;
  $("wave").textContent = "Wave " + (wave+1) + " / " + waves.length;
  $("targets").replaceChildren();
  targets = waves[wave].map(({date, count}, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.addEventListener("click", () => fire(i));
    $("targets").append(button);
    const label = new Date(date+"T00:00:00Z").toLocaleDateString("en-US",
      {month:"short", day:"2-digit", timeZone:"UTC"});
    return {date, label, button, count, remaining:count, pending:0, color:colors[i % 3], index:i};
  });
  aim = 0;
  $("status").textContent = $("wave").textContent + ". Aiming at " + targets[aim].date;
  setControls();
  resize();
}

function available(t) { return t && t.remaining > t.pending }
function setControls() {
  $("left").disabled = $("right").disabled = !targets.some(available);
  $("fire").disabled = !available(targets[aim]);
  for (const t of targets) {
    t.button.disabled = !available(t);
    t.button.setAttribute("aria-label", "Shoot " + t.date + ", " + t.remaining + " remaining");
  }
}
function move(step) {
  for (let n=1; n<=targets.length; n++) {
    const i = (aim + step*n + targets.length) % targets.length;
    if (available(targets[i])) {
      aim = i;
      setControls();
      $("status").textContent = "Aiming at " + targets[i].date;
      return;
    }
  }
}
function fire(index) {
  const t = targets[index];
  if (finished !== null || !available(t)) return;
  started ??= performance.now();
  queue.push(t);
  t.pending++;
  aim = index;
  setControls();
  tone(260);
}
function finish() {
  const record = !best || finished < best;
  if (record) {
    best = finished;
    try { localStorage.setItem(recordKey, String(best)) } catch {}
  }
  $("best").textContent = seconds(best);
  $("result").textContent = (record ? "New best" : hits + " / " + total) + " · " + seconds(finished);
  $("status").textContent = "All clear in " + seconds(finished);
  $("victory").hidden = false;
  $("again").focus({preventScroll:true});
  tone(880, .45);
}
function impact(t) {
  const y = rowY(bottom(t));
  t.remaining--;
  t.pending--;
  hits++;
  $("hits").textContent = hits + " / " + total;
  $("status").textContent = t.date + " hit. " + hits + " of " + total + " cleared";
  if (!reduced.matches) {
    for (let n=0; n<16; n++) {
      const angle = n * Math.PI / 8;
      const speed = 50 + (n*37 % 97);
      debris.push({x:posX(t), y, vx:Math.cos(angle)*speed,
        vy:Math.sin(angle)*speed, life:.42, color:n % 3 ? t.color : "#fff"});
    }
  }
  if (!t.remaining) t.button.hidden = true;
  else positionButton(t);
  if (!targets.some(t => t.remaining)) {
    if (hits === total) {
      finished = performance.now() - started;
      $("clock").textContent = seconds(finished);
    }
    transition = .5;
  }
  setControls();
  tone(420 + (hits % 7)*45);
}
function advance(now, dt) {
  if (transition !== null && (transition -= dt) <= 0) {
    transition = null;
    if (hits === total) finish();
    else startWave(wave + 1);
  }
  if (started !== null && finished === null) $("clock").textContent = seconds(Math.max(0, now - started));
  const destination = shot?.target ?? queue[0] ?? targets[aim];
  const distance = posX(destination) / width - ship;
  ship += Math.sign(distance) * Math.min(Math.abs(distance), dt * 3.6);
  if (!shot && queue.length && Math.abs(ship * width - posX(destination)) < 1) {
    shot = {target:queue.shift(), progress:0};
  }
  if (shot) {
    shot.progress += dt / (.13 + (6-bottom(shot.target))*.018);
    if (shot.progress >= 1) {
      impact(shot.target);
      shot = null;
    }
  }
  for (const p of debris) {
    p.x += dt * p.vx;
    p.y += dt * p.vy;
    p.vy += 140 * dt;
    p.life -= dt;
  }
  debris = debris.filter(p => p.life > 0);
}

// Cache the layered skyline and grid between resizes.
function drawBackground(scale) {
  background = document.createElement("canvas");
  background.width = canvas.width;
  background.height = canvas.height;
  const c = background.getContext("2d");
  c.scale(scale, scale);
  let seed = 7391;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const sky = c.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#0f0828");
  sky.addColorStop(.56, "#251143");
  sky.addColorStop(.8, "#852d85");
  sky.addColorStop(.86, "#220c37");
  sky.addColorStop(1, "#0b061c");
  c.fillStyle = sky;
  c.fillRect(0,0,width,height);
  const haze = c.createRadialGradient(width*.63,horizon,0,width*.63,horizon,width*.54);
  haze.addColorStop(0,"#ec6aff66");
  haze.addColorStop(1,"#4525ff00");
  c.fillStyle = haze;
  c.fillRect(0,0,width,horizon);
  for (let i=0; i<width/3; i++) {
    c.fillStyle = random() > .7 ? "#fff9" : "#cc99ff80";
    const size = random() * 1.6;
    c.fillRect(random()*width,random()*horizon,size,size);
  }
  // A crescent, high enough to keep the target lanes clear.
  const moon = Math.min(height*.025,13);
  c.save();
  c.translate(width*.95,height*.036);
  c.fillStyle="#ffe49a";
  c.shadowColor="#ffc983";
  c.shadowBlur=12;
  c.beginPath();
  c.arc(0,0,moon,.22*Math.PI,1.47*Math.PI);
  c.bezierCurveTo(-moon*.74,.05*moon,.34*moon,1.05*moon,.77*moon,.64*moon);
  c.fill();
  c.restore();
  for (let layer=0; layer<3; layer++) {
    for (let x=-1; x<width;) {
      const w = Math.floor(10 + random()*19);
      const h = Math.floor((.04 + random()*.13 + (2-layer)*.018)*height);
      const y = horizon-h;
      const accent = colors[Math.floor(random()*3)];
      c.fillStyle = ["#452060","#281440","#100c26"][layer];
      c.fillRect(x,y,w,h);
      c.fillStyle = accent+"80";
      c.fillRect(x,y,w,1);
      if (random() > .76) {
        c.fillRect(x+w/2,y-9,1,9);
        c.fillStyle=accent;
        c.fillRect(x+w/2-1,y-10,3,2);
      }
      for (let j=4;j<w-2;j+=5) for (let k=5;k<h-4;k+=7) {
        if (random()>.59) {
          c.fillStyle = random()>.85 ? "#ffe3b6bb" : accent+"88";
          c.fillRect(x+j,y+k,2,3);
        }
      }
      x+=w+1;
    }
  }
  c.fillStyle = "#130926";
  c.fillRect(0,horizon,width,height-horizon);
  c.beginPath();
  for (let x=-width; x<=width*2; x+=48) {
    c.moveTo(mix(width/2,x,.34),horizon);
    c.lineTo(x,height);
  }
  for (const f of [0,.08,.2,.39,.67]) {
    c.moveTo(0,mix(horizon,height,f));
    c.lineTo(width,mix(horizon,height,f));
  }
  c.strokeStyle = "#9845da59";
  c.stroke();
  c.fillStyle="#d97aff";
  c.fillRect(0,horizon,width,1.2);
  const cell = Math.min(grid.dx,grid.dy)*.77;
  for (let col=0;col<grid.cols;col++) for (let row=0;row<7;row++) {
    if (targets.some(t => laneCol(t) === col && row > 6-t.count)) continue;
    c.beginPath();
    c.roundRect(columnX(col)-cell/2,rowY(row)-cell/2,cell,cell,cell*.19);
    c.fillStyle = "#482367a6";
    c.fill();
    c.strokeStyle="#bd81fd26";
    c.stroke();
  }
}
function positionButton(t) {
  t.button.style.left = posX(t)+"px";
  t.button.style.top = rowY(bottom(t)-(t.remaining-1)/2)+"px";
  t.button.style.width = Math.min(60,grid.dx*(grid.cols-3)/Math.max(1,targets.length-1))+"px";
  t.button.style.height = Math.max(44, t.remaining*grid.dy)+"px";
}
function resize() {
  width = board.clientWidth;
  height = board.clientHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.setTransform(scale,0,0,scale,0,0);
  horizon = Math.round(height*.82);
  shipY = height*.895;
  grid.cols = width < 530 ? 13 : width < 800 ? 23 : 33;
  grid.dx = (width - Math.max(26,width*.04))/(grid.cols-1);
  grid.dy = height*.067;
  grid.top = height*.17;
  for (const t of targets) positionButton(t);
  drawBackground(scale);
}

function drawShip(x, y, time) {
  ctx.save();
  ctx.translate(x,y);
  const scale = Math.min(1.15, height/360, width/390);
  ctx.scale(scale,scale);
  const polygon = (points,fill) => {
    ctx.fillStyle=fill;
    ctx.beginPath();
    for (const [px,py] of points) ctx.lineTo(px,py);
    ctx.closePath();
    ctx.fill();
  };
  ctx.shadowBlur=12;
  ctx.shadowColor="#e56aff";
  polygon([[-5,8],[0,24+Math.sin(time*.025)*4],[5,8]],"#ff62bb");
  polygon([[-3,10],[0,19],[3,10]],"#fff8ff");
  polygon([[0,-25],[13,4],[24,15],[0,7],[-24,15],[-13,4]],"#bc77ff");
  ctx.shadowBlur=0;
  polygon([[0,-25],[10,1],[0,-3],[-10,1]],"#fff6ff");
  polygon([[0,-25],[10,1],[0,-3]],"#f9bfff");
  polygon([[-14,6],[0,0],[14,6],[6,11],[-6,11]],"#7040ba");
  polygon([[0,-9],[4,1],[0,5],[-4,1]],"#78fffb");
  polygon([[-24,15],[-11,5],[-8,9]],"#86f4ff");
  polygon([[24,15],[11,5],[8,9]],"#86f4ff");
  ctx.restore();
}
function draw(now) {
  const time = reduced.matches ? 0 : now;
  ctx.drawImage(background,0,0,width,height);
  if (!reduced.matches) {
    for (let i=0; i<3; i++) {
      const t = (time/7600+i*.346)%1;
      if (t>.18) continue;
      const x = width*(.2+i*.32)-t*width*.72;
      const y = t*height*.7;
      const trail = ctx.createLinearGradient(x,y,x+58,y-22);
      trail.addColorStop(0,"#ffeaff");
      trail.addColorStop(1,"#d9adff00");
      ctx.strokeStyle=trail;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+58,y-22);ctx.stroke();
    }
  }
  const r = Math.min(grid.dx,grid.dy)*.39;
  ctx.save();
  ctx.font = "bold " + Math.min(14, Math.max(9,width/37)) + "px monospace";
  ctx.textAlign = "center";
  for (const [i,t] of targets.entries()) {
    const x = posX(t);
    const selected = i===aim && available(t);
    ctx.fillStyle = t.remaining ? t.color : "#a48aba";
    ctx.fillText(t.label, x, grid.top-grid.dy);
    for (let j=0;j<t.remaining;j++) {
      const y = rowY(bottom(t)-j);
      ctx.save();
      ctx.translate(x,y);
      ctx.shadowBlur=12;
      ctx.shadowColor=t.color;
      ctx.fillStyle=j < t.pending ? "#fff" : t.color;
      ctx.beginPath();
      ctx.roundRect(-r,-r,r*2,r*2,r*.35);
      ctx.fill();
      ctx.shadowBlur=0;
      ctx.fillStyle="#ffffff99";
      ctx.fillRect(-r*.65,-r*.67,1.3*r,2);
      if (selected && j===0) {
        ctx.strokeStyle="#fff";
        ctx.lineWidth=2;
        ctx.beginPath();
        const size = r + 3 + Math.sin(time*.005);
        ctx.roundRect(-size,-size,size*2,size*2,5);
        ctx.stroke();
        ctx.fillStyle="#fff";
        ctx.beginPath();
        ctx.moveTo(-5,r+16); ctx.lineTo(0,r+11); ctx.lineTo(5,r+16);
        ctx.fill();
      }
      ctx.restore();
    }
  }
  if (!shot && !queue.length && available(targets[aim])) {
    const t = targets[aim];
    ctx.setLineDash([3,6]);
    ctx.strokeStyle="#f3dfffbb";
    ctx.beginPath();
    ctx.moveTo(posX(t),rowY(bottom(t))+r+21);
    ctx.lineTo(posX(t),shipY-32);
    ctx.stroke();
  }
  if (shot) {
    const x = posX(shot.target);
    const y = mix(shipY-20,rowY(bottom(shot.target)),shot.progress);
    ctx.shadowColor=shot.target.color;
    ctx.shadowBlur=12;
    ctx.fillStyle="#fff";
    ctx.fillRect(x-2,y,4,20);
  }
  for (const p of debris) {
    ctx.globalAlpha = p.life/.42;
    ctx.fillStyle=p.color;
    ctx.fillRect(p.x,p.y,p.life*13,p.life*13);
  }
  ctx.restore();
  drawShip(ship*width,shipY+Math.sin(time*.003)*2,time);
}
function tick(now) {
  const dt = Math.min(.05,(now-lastFrame)/1000 || 0);
  lastFrame=now;
  if (total) {
    advance(now,dt);
    draw(now);
  }
  requestAnimationFrame(tick);
}

$("left").onclick = () => move(-1);
$("right").onclick = () => move(1);
$("fire").onclick = () => fire(aim);
$("again").onclick = $("reset").onclick = () => total ? reset() : loadCalendar();
document.addEventListener("keydown", e => {
  if (!total || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (transition !== null) {
    if (e.code==="Space" || e.code.startsWith("Arrow")) e.preventDefault();
    return;
  }
  if (finished !== null) {
    if (e.code==="Space" && !e.repeat) { e.preventDefault(); reset(); }
    return;
  }
  if (e.code==="ArrowLeft" || e.code==="ArrowRight") {
    e.preventDefault();
    if (e.target.matches("button")) e.target.blur();
    move(e.code==="ArrowLeft" ? -1 : 1);
  } else if (e.code==="Space") {
    if (e.target.matches("button:focus-visible") && e.target.id !== "fire") return;
    e.preventDefault();
    if (!e.repeat) fire(aim);
  }
});
new ResizeObserver(resize).observe(board);
$("reset").disabled = true;
setControls();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now()-checkedAt >= 60000) loadCalendar();
});
setInterval(() => { if (!document.hidden) loadCalendar(); }, 300000);
loadCalendar();
requestAnimationFrame(tick);
