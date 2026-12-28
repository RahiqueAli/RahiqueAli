"use strict";

const $ = id => document.getElementById(id);
const board = $("board");
const canvas = board.querySelector("canvas");
const ctx = canvas.getContext("2d");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const colors = ["#fc67c6", "#60edff", "#c18aff"];
let recordKey, total, transition, daysLeft;
const grid = { cols: 0, dx: 0, dy: 0, top: 0 };
let width, height, horizon, shipY, background;
let targets = [], ship, shots, debris, started, finished, hits, best;
let sound, lastFrame;
const steering = new Map();
const moveKeys = new Map([["KeyA",-1], ["ArrowLeft",-1], ["KeyD",1], ["ArrowRight",1]]);
const nudge = .44;
let dragId = null;
const radius = () => Math.min(grid.dx, grid.dy) * .39;
const shipScale = () => Math.min(1.15, height/360, width/390);
const seconds = n => (n / 1000).toFixed(2) + "s";
const columnX = col => grid.left + col * grid.dx;
const rowY = row => grid.top + row * grid.dy;
const posX = t => columnX(t.col);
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
function validCalendar(data) {
  const start = Date.parse(data.start);
  const end = Date.parse(data.through);
  if (new Date(start).getUTCDay() !== 0 || !(end >= start) ||
      data.columns !== Math.floor((end-start)/604800000)+1 ||
      data.lastRow !== new Date(end).getUTCDay() || !Array.isArray(data.months) ||
      !Array.isArray(data.targets)) return false;
  const dates = new Set();
  for (const t of data.targets) {
    const day = Date.parse(t.date);
    if (!(day >= start && day <= end) || dates.has(t.date) ||
        t.col !== Math.floor((day-start)/604800000) || t.row !== new Date(day).getUTCDay() ||
        !Number.isInteger(t.count) || t.count < 1 || !/^#[a-f0-9]{6}$/i.test(t.color)) return false;
    dates.add(t.date);
  }
  return true;
}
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
      if (!validCalendar(data)) continue;
      if (!latest || data.through >= latest.through) {
        latest = JSON.stringify(current) === JSON.stringify(data) ? current : data;
      }
      break;
    } catch { /* Keep an active round intact if GitHub is temporarily offline. */ }
  }
  loading = false;
  if (!current || current !== latest) {
    if (started == null) reset();
    else $("date").textContent = "New calendar next round";
  }
}

function reset() {
  releaseControls();
  if (latest) {
    current = latest;
    total = current.targets.reduce((n, t) => n + t.count, 0);
  }
  $("reset").disabled = false;
  if (!total) {
    targets = [];
    $("victory").hidden = true;
    started = finished = null;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    setControls();
    $("days").textContent = current ? "No contributions yet" : "Calendar unavailable";
    $("date").textContent = "";
    $("hits").textContent = current ? "0 / 0" : "—";
    $("status").textContent = $("days").textContent;
    $("help").textContent = current ? "The next contribution will light up a box." : "Restart to retry the GitHub calendar.";
    return;
  }
  $("help").textContent = help;
  recordKey = "rahique-flight-manual-v1:" + current.targets.map(t => t.col*7+t.row).join("-");
  best = null;
  try { best = Number(localStorage.getItem(recordKey)) } catch {}
  shots = [];
  debris = [];
  started = finished = transition = null;
  ship = .5;
  hits = 0;
  $("victory").hidden = true;
  $("hits").textContent = "0 / " + total;
  $("clock").textContent = "0.00s";
  $("best").textContent = best ? seconds(best) : "—";
  targets = current.targets.map(day => ({...day, cleared:false}));
  daysLeft = targets.length;
  $("status").textContent = daysLeft + " active days. " + help;
  setControls();
  resize();
}

function playing() {
  return !!total && finished === null;
}
function setControls() {
  $("left").disabled = $("right").disabled = $("fire").disabled = !playing();
  if (!targets.length) return;
  $("days").textContent = daysLeft + (daysLeft === 1 ? " day left" : " days left");
  $("date").textContent = latest !== current ? "New calendar next round" : "Through " + current.through;
}
function releaseControls() {
  steering.clear();
  dragId = null;
}
function steer(x) {
  const edge = 25 * shipScale() / width;
  ship = Math.max(edge, Math.min(1-edge, x));
}
function beginMove(key, direction) {
  if (!playing() || steering.has(key)) return;
  // A short press nudges by a fraction of a cell. Hold to cruise.
  if (![...steering.values()].some(input => input.direction === direction)) {
    steer(ship + direction * grid.dx * nudge / width);
  }
  steering.set(key, {direction, held:0});
}
function fire(point) {
  if (!playing()) return;
  const x = ship * width, y = shipY - 25 * shipScale();
  const dx = point ? point.x - x : 0, dy = point ? point.y - y : -1;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  started ??= performance.now();
  // Keep the launch line independent of later ship movement and resizes.
  const speed = Math.max(height * 1.75, width * 1.05);
  shots.push({x:ship, y:y/height, vx:dx/length*speed/width, vy:dy/length*speed/height});
  tone(260);
}

// Segment versus a lit cell. Clip against both axes so fast shots cannot
// jump a row, and return the entry time to resolve only the nearest hit.
function entryTime(x, y, dx, dy, t) {
  const r = radius();
  let lo = 0, hi = 1;
  for (const [offset, delta] of [[posX(t)-x,dx],[rowY(t.row)-y,dy]]) {
    if (delta === 0) {
      if (Math.abs(offset) > r) return Infinity;
    } else {
      const a = (offset-r)/delta, b = (offset+r)/delta;
      lo = Math.max(lo, Math.min(a,b));
      hi = Math.min(hi, Math.max(a,b));
      if (lo > hi) return Infinity;
    }
  }
  return lo;
}

function fly(shot, dt) {
  if (!playing()) return false;
  let first = Infinity, hit;
  for (const t of targets) {
    if (t.cleared) continue;
    const at = entryTime(shot.x*width, shot.y*height, shot.vx*width*dt, shot.vy*height*dt, t);
    if (at < first) { first = at; hit = t; }
  }
  if (hit) {
    impact(hit);
    return false;
  }
  shot.x += shot.vx * dt;
  shot.y += shot.vy * dt;
  return shot.x >= 0 && shot.x <= 1 && shot.y >= 0 && shot.y <= 1;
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
  const y = rowY(t.row);
  t.cleared = true;
  daysLeft--;
  hits += t.count;
  $("hits").textContent = hits + " / " + total;
  $("status").textContent = t.date + " hit. " + hits + " of " + total + " cleared";
  if (!reduced.matches) {
    debris.push({x:posX(t),y,vx:0,vy:-52,life:.7,points:t.count});
    for (let n=0; n<16; n++) {
      const angle = n * Math.PI / 8;
      const speed = 50 + (n*37 % 97);
      debris.push({x:posX(t), y, vx:Math.cos(angle)*speed,
        vy:Math.sin(angle)*speed, life:.42, color:n % 3 ? t.color : "#fff"});
    }
  }
  if (!daysLeft) {
    finished = performance.now() - started;
    $("clock").textContent = seconds(finished);
    releaseControls();
    transition = .5;
  }
  setControls();
  tone(420 + (hits % 7)*45);
}
function advance(now, dt) {
  if (transition !== null && (transition -= dt) <= 0) {
    transition = null;
    finish();
  }
  if (started !== null && finished === null) $("clock").textContent = seconds(Math.max(0, now - started));
  let left = 0, right = 0;
  for (const input of steering.values()) {
    input.held += dt;
    if (input.held <= .12) continue;
    const speed = Math.min(.91, input.held * 2.02);
    if (input.direction < 0) left = Math.max(left, speed);
    else right = Math.max(right, speed);
  }
  if (right !== left) steer(ship + (right-left)*dt);
  shots = shots.filter(shot => fly(shot, dt));
  for (const p of debris) {
    p.x += dt * p.vx;
    p.y += dt * p.vy;
    if (!p.points) p.vy += 140 * dt;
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
  if (!current) return;
  const cell = Math.min(grid.dx,grid.dy)*.78;
  c.fillStyle = "#e9d7ff";
  c.font = (width < 580 ? 10 : 12) + "px monospace";
  c.textAlign = "right";
  for (const [row,label] of [[1,"Mon"],[3,"Wed"],[5,"Fri"]]) {
    c.fillText(label,grid.left - cell/2 - 7,rowY(row)+4);
  }
  c.textAlign = "left";
  let previous = -Infinity;
  for (const month of current.months) {
    const x = columnX(month.col)-cell/2;
    if (x-previous < (width < 580 ? 22 : 26)) continue;
    c.fillText(month.label,x,grid.top-cell/2-12);
    previous=x;
  }
  // Draw the full calendar beneath the removable contribution layer.
  for (let col=0;col<grid.cols;col++) for (let row=0;row<7;row++) {
    if (col===grid.cols-1 && row>current.lastRow) continue;
    c.beginPath();
    c.roundRect(columnX(col)-cell/2,rowY(row)-cell/2,cell,cell,cell*.19);
    c.fillStyle = "#392052";
    c.fill();
    c.strokeStyle="#bd81fd26";
    c.stroke();
  }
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
  grid.cols = current?.columns || 0;
  grid.left = width < 580 ? 38 : 56;
  grid.dx = (width-grid.left-32)/Math.max(1,grid.cols-1);
  grid.dy = Math.min(height*.057,Math.max(13,grid.dx*1.1));
  grid.top = height*.34-grid.dy*3;
  if (total && width) steer(ship);
  drawBackground(scale);
}

function drawShip(x, y, time) {
  ctx.save();
  ctx.translate(x,y);
  const scale = shipScale();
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
  const r = radius();
  ctx.save();
  ctx.font = "bold 15px monospace";
  ctx.textAlign = "center";
  for (const t of targets) {
    if (t.cleared) continue;
    ctx.shadowColor=t.color;
    ctx.shadowBlur=8;
    ctx.fillStyle=t.color;
    ctx.beginPath();
    ctx.roundRect(posX(t)-r,rowY(t.row)-r,r*2,r*2,r*.35);
    ctx.fill();
    ctx.shadowBlur=0;
  }
  for (const shot of shots) {
    const x=shot.x*width, y=shot.y*height;
    const angle=Math.atan2(shot.vy*height,shot.vx*width);
    ctx.save();
    ctx.shadowColor="#bc9cff";
    ctx.shadowBlur=10;
    ctx.strokeStyle="#fff";
    ctx.lineWidth=3;
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(x-16*Math.cos(angle),y-16*Math.sin(angle));
    ctx.stroke();
    ctx.restore();
  }
  for (const p of debris) {
    if (p.points) {
      ctx.globalAlpha = Math.min(1,p.life*3);
      ctx.fillStyle="#ebfff0";
      ctx.fillText("+"+p.points,p.x,p.y-10);
      continue;
    }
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

function pointerPosition(e) {
  const rect = canvas.getBoundingClientRect();
  return {x:e.clientX-rect.left, y:e.clientY-rect.top};
}
canvas.onpointerdown = e => {
  if (!playing() || e.button !== 0) return;
  const point = pointerPosition(e);
  if (point.y >= horizon) {
    canvas.setPointerCapture(e.pointerId);
    dragId = e.pointerId;
    steer(point.x/width);
  } else {
    fire(point);
  }
};
canvas.onpointermove = e => {
  if (playing() && dragId === e.pointerId) steer(pointerPosition(e).x/width);
};
canvas.onlostpointercapture = e => { if (dragId === e.pointerId) dragId = null; };
for (const [id, direction] of [["left",-1],["right",1]]) {
  const button = $(id);
  button.onpointerdown = e => {
    if (e.button !== 0) return;
    button.setPointerCapture(e.pointerId);
    beginMove(e.pointerId, direction);
  };
  button.onlostpointercapture = e => steering.delete(e.pointerId);
  button.onclick = e => {
    if (e.detail === 0 && playing()) steer(ship + direction*grid.dx*nudge/width);
  };
}
$("fire").onclick = () => fire();
window.addEventListener("blur", releaseControls);
document.addEventListener("keyup", e => steering.delete(e.code));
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
  if (moveKeys.has(e.code)) {
    e.preventDefault();
    if (e.target.matches("button")) e.target.blur();
    if (!e.repeat) beginMove(e.code, moveKeys.get(e.code));
  } else if (e.code==="Space") {
    if (e.target.matches("button:focus-visible") && e.target.id !== "fire") return;
    e.preventDefault();
    if (!e.repeat) fire();
  }
});
new ResizeObserver(resize).observe(board);
$("reset").disabled = true;
setControls();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseControls();
  if (!document.hidden && Date.now()-checkedAt >= 60000) loadCalendar();
});
setInterval(() => { if (!document.hidden) loadCalendar(); }, 300000);
loadCalendar();
requestAnimationFrame(tick);
