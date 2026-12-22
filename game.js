"use strict";

const $ = id => document.getElementById(id);
const board = $("board");
const canvas = board.querySelector("canvas");
const ctx = canvas.getContext("2d");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const colors = ["#fc67c6", "#60edff", "#c18aff"];
const recordKey = "rahique-signal-flight-best-v1";
const grid = { cols: 0, dx: 0, dy: 0, top: 0 };
let width, height, horizon, shipY, background;
let targets, queue, aim, ship, shot, debris, started, finished, hits, best;
let sound, lastFrame;
try { best = Number(localStorage.getItem(recordKey)) } catch {}
const seconds = n => (n / 1000).toFixed(2) + "s";
const columnX = col => width / 2 + (col - (grid.cols - 1) / 2) * grid.dx;
const rowY = row => grid.top + row * grid.dy;
const posX = t => width / 2 + t.lane * grid.dx * ((grid.cols - 1) / 6);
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

function reset() {
  queue = [];
  debris = [];
  started = finished = shot = null;
  aim = 3;
  ship = .5;
  hits = 0;
  $("targets").replaceChildren();
  const rows = [4, 1, 5, 2, 0, 5, 2];
  if (targets) {
    for (let i=rows.length-1; i>0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [rows[i],rows[j]] = [rows[j],rows[i]];
    }
  }
  targets = rows.map((row, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", "Shoot signal " + (index + 1));
    button.addEventListener("click", () => fire(index));
    $("targets").append(button);
    return { lane: index - 3, row, button, color: colors[index % 3], state: "lit" };
  });
  $("victory").hidden = true;
  $("hits").textContent = "0 / 7";
  $("clock").textContent = "0.00s";
  $("best").textContent = best ? seconds(best) : "—";
  $("status").textContent = "Seven signals ready. Aiming at signal 4.";
  setControls();
  resize();
}

function setControls() {
  const disabled = !targets.some(t => t.state === "lit");
  $("left").disabled = $("right").disabled = disabled;
  $("fire").disabled = targets[aim].state !== "lit";
}
function move(step) {
  for (let n = 1; n <= targets.length; n++) {
    const i = (aim + step * n + targets.length) % targets.length;
    if (targets[i].state === "lit") {
      aim = i;
      setControls();
      $("status").textContent = "Aiming at signal " + (i + 1);
      return;
    }
  }
}
function fire(index) {
  const t = targets[index];
  if (finished !== null || t.state !== "lit") return;
  started ??= performance.now();
  t.state = "queued";
  t.button.disabled = true;
  queue.push(t);
  aim = index;
  setControls();
  tone(260);
}
function finish() {
  finished = performance.now() - started;
  const record = !best || finished < best;
  if (record) {
    best = finished;
    try { localStorage.setItem(recordKey, String(best)) } catch {}
  }
  $("best").textContent = seconds(best);
  $("clock").textContent = seconds(finished);
  $("result").textContent = (record ? "New best" : "7 / 7 signals") + " · " + seconds(finished);
  $("status").textContent = "All clear in " + seconds(finished);
  $("victory").hidden = false;
  $("again").focus({preventScroll:true});
  tone(880, .45);
}
function impact(t) {
  t.state = "cleared";
  hits++;
  $("hits").textContent = hits + " / 7";
  $("status").textContent = hits + " of 7 cleared";
  if (!reduced.matches) {
    for (let n = 0; n < 22; n++) {
      const angle = n * Math.PI / 11;
      const speed = 35 + Math.random() * 110;
      debris.push({x:posX(t), y:rowY(t.row), vx:Math.cos(angle)*speed,
        vy:Math.sin(angle)*speed, life:.5, color:n % 3 ? t.color : "#fff"});
    }
  }
  if (hits === targets.length) finish();
  else tone(420 + hits * 45);
}
function advance(now, dt) {
  if (started !== null && finished === null) $("clock").textContent = seconds(Math.max(0, now - started));
  const destination = shot?.target ?? queue[0] ?? targets[aim];
  const distance = posX(destination) / width - ship;
  ship += Math.sign(distance) * Math.min(Math.abs(distance), dt * 3.6);
  if (!shot && queue.length && Math.abs(ship * width - posX(destination)) < 1) {
    shot = {target:queue.shift(), progress:0};
  }
  if (shot) {
    shot.progress += dt / .16;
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
  const moon = Math.min(height*.033,17);
  c.save();
  c.translate(width*.92,height*.057);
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
    c.beginPath();
    c.roundRect(columnX(col)-cell/2,rowY(row)-cell/2,cell,cell,cell*.19);
    c.fillStyle = "#482367a6";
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
  grid.cols = width < 530 ? 13 : width < 800 ? 19 : 25;
  grid.dx = (width - Math.max(56,width*.10))/(grid.cols-1);
  grid.dy = height*.061;
  grid.top = height*.15;
  for (const t of targets) {
    t.button.style.left = posX(t)+"px";
    t.button.style.top = rowY(t.row)+"px";
  }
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
  for (const [i,t] of targets.entries()) {
    if (t.state==="cleared") continue;
    const x = posX(t), y = rowY(t.row);
    const selected = i===aim && t.state==="lit";
    ctx.save();
    ctx.translate(x,y);
    ctx.shadowBlur=14;
    ctx.shadowColor=t.color;
    ctx.fillStyle=t.state==="queued" ? "#fff" : t.color;
    ctx.beginPath();
    ctx.roundRect(-r,-r,r*2,r*2,4);
    ctx.fill();
    ctx.shadowBlur=0;
    ctx.strokeStyle = selected ? "white" : t.color;
    ctx.lineWidth = selected ? 2.25 : 1.25;
    ctx.beginPath();
    ctx.arc(0,0,r+6+Math.sin(time*.003+i)*1.7,0,Math.PI*2);
    ctx.stroke();
    if (selected) {
      ctx.fillStyle="#fff";
      ctx.beginPath();
      ctx.moveTo(-5,r+16); ctx.lineTo(0,r+11); ctx.lineTo(5,r+16);
      ctx.fill();
    }
    ctx.fillStyle="#fff";
    ctx.fillRect(-2,-2,4,4);
    ctx.restore();
  }
  if (!shot && !queue.length && targets[aim].state==="lit") {
    const t = targets[aim];
    ctx.setLineDash([3,6]);
    ctx.strokeStyle="#f3dfff88";
    ctx.beginPath();
    ctx.moveTo(posX(t),rowY(t.row)+r+21);
    ctx.lineTo(posX(t),shipY-32);
    ctx.stroke();
  }
  if (shot) {
    const x = posX(shot.target);
    const y = mix(shipY-20,rowY(shot.target.row),shot.progress);
    ctx.shadowColor=shot.target.color;
    ctx.shadowBlur=12;
    ctx.fillStyle="#fff";
    ctx.fillRect(x-2,y,4,20);
  }
  for (const p of debris) {
    ctx.globalAlpha = p.life*2;
    ctx.fillStyle=p.color;
    ctx.fillRect(p.x,p.y,3,3);
  }
  ctx.restore();
  drawShip(ship*width,shipY+Math.sin(time*.003)*2,time);
}
function tick(now) {
  const dt = Math.min(.05,(now-lastFrame)/1000 || 0);
  lastFrame=now;
  advance(now,dt);
  draw(now);
  requestAnimationFrame(tick);
}

$("left").onclick = () => move(-1);
$("right").onclick = () => move(1);
$("fire").onclick = () => fire(aim);
$("again").onclick = $("reset").onclick = reset;
document.addEventListener("keydown", e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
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
reset();
requestAnimationFrame(tick);
