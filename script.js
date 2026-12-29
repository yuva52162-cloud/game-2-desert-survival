(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Utilities & Deterministic Hashing
  // ---------------------------------------------------------------------------
  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const distSq = (ax, ay, bx, by) => {
    const dx = ax - bx;
    const dy = ay - by;
    return dx * dx + dy * dy;
  };
  const randRange = (rng, min, max) => min + rng() * (max - min);

  function hashCoords(x, y, seed = 1337) {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function createRng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------------------
  // Audio Engine (synthesized Web Audio SFX, zero external files)
  // ---------------------------------------------------------------------------
  class SoundFX {
    constructor() {
      this.ctx = null;
      this.muted = localStorage.getItem('dune_drifter_muted') === '1';
    }

    unlock() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
      } catch {
        this.ctx = null;
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      try {
        localStorage.setItem('dune_drifter_muted', this.muted ? '1' : '0');
      } catch {}
      return this.muted;
    }

    _tone(freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.08) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    pickupWater() {
      this._tone(420, 740, 0.14, 'sine', 0.08);
      setTimeout(() => this._tone(620, 980, 0.12, 'triangle', 0.05), 55);
    }

    pickupFood() {
      this._tone(340, 560, 0.12, 'triangle', 0.07);
    }

    pickupRelic() {
      this._tone(523.25, 783.99, 0.18, 'triangle', 0.09);
      setTimeout(() => this._tone(783.99, 1046.5, 0.24, 'sine', 0.07), 90);
    }

    dash() {
      this._tone(240, 95, 0.15, 'sawtooth', 0.045);
    }

    hurt() {
      this._tone(160, 62, 0.2, 'sawtooth', 0.09);
    }

    stormWarn() {
      this._tone(220, 180, 0.45, 'triangle', 0.06);
    }
  }

  // ---------------------------------------------------------------------------
  // Input Manager (Keyboard + Touch Virtual Joystick + Action Buttons)
  // ---------------------------------------------------------------------------
  class InputManager {
    constructor(canvas, joystickZone, joystickKnob, sprintBtn, dashBtn) {
      this.keys = new Set();
      this.xDirOrder = []; // last-key-wins horizontal priority (-1 or 1)
      this.yDirOrder = []; // last-key-wins vertical priority (-1 or 1)
      this.dashQueued = false;
      this.touchActive = false;
      this.touchSprint = false;
      this.joyVec = { x: 0, y: 0 };
      this.joyPointerId = null;
      this.joyCenter = { x: 0, y: 0 };
      this.joyMaxRadius = 42;

      this.canvas = canvas;
      this.joystickZone = joystickZone;
      this.joystickKnob = joystickKnob;
      this.sprintBtn = sprintBtn;
      this.dashBtn = dashBtn;

      this.isTouchDevice =
        'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;

      this._bindEvents();
    }

    _bindEvents() {
      const pushDir = (arr, dir) => {
        const idx = arr.indexOf(dir);
        if (idx !== -1) arr.splice(idx, 1);
        arr.push(dir);
      };
      const removeDir = (arr, dir) => {
        const idx = arr.indexOf(dir);
        if (idx !== -1) arr.splice(idx, 1);
      };

      window.addEventListener('keydown', (e) => {
        const code = e.code;
        if (
          code === 'ArrowUp' ||
          code === 'ArrowDown' ||
          code === 'ArrowLeft' ||
          code === 'ArrowRight' ||
          code === 'Space'
        ) {
          e.preventDefault();
        }
        if (code === 'Space' && !e.repeat) {
          this.dashQueued = true;
        }
        if (!this.keys.has(code)) {
          if (code === 'KeyA' || code === 'ArrowLeft') pushDir(this.xDirOrder, -1);
          if (code === 'KeyD' || code === 'ArrowRight') pushDir(this.xDirOrder, 1);
          if (code === 'KeyW' || code === 'ArrowUp') pushDir(this.yDirOrder, -1);
          if (code === 'KeyS' || code === 'ArrowDown') pushDir(this.yDirOrder, 1);
        }
        this.keys.add(code);
      });

      window.addEventListener('keyup', (e) => {
        const code = e.code;
        this.keys.delete(code);
        if (code === 'KeyA' || code === 'ArrowLeft') {
          if (!this.keys.has('KeyA') && !this.keys.has('ArrowLeft')) removeDir(this.xDirOrder, -1);
        }
        if (code === 'KeyD' || code === 'ArrowRight') {
          if (!this.keys.has('KeyD') && !this.keys.has('ArrowRight')) removeDir(this.xDirOrder, 1);
        }
        if (code === 'KeyW' || code === 'ArrowUp') {
          if (!this.keys.has('KeyW') && !this.keys.has('ArrowUp')) removeDir(this.yDirOrder, -1);
        }
        if (code === 'KeyS' || code === 'ArrowDown') {
          if (!this.keys.has('KeyS') && !this.keys.has('ArrowDown')) removeDir(this.yDirOrder, 1);
        }
      });

      window.addEventListener('blur', () => {
        this.keys.clear();
        this.xDirOrder.length = 0;
        this.yDirOrder.length = 0;
        this.resetJoystick();
        this.touchSprint = false;
        if (this.sprintBtn) this.sprintBtn.classList.remove('active');
      });

      // Touch joystick
      if (this.joystickZone) {
        this.joystickZone.addEventListener('pointerdown', (e) => {
          if (this.joyPointerId !== null) return;
          e.preventDefault();
          this.touchActive = true;
          this.joyPointerId = e.pointerId;
          this.joystickZone.setPointerCapture(e.pointerId);
          const rect = this.joystickZone.getBoundingClientRect();
          this.joyCenter.x = rect.left + rect.width / 2;
          this.joyCenter.y = rect.top + rect.height / 2;
          this._updateJoystick(e.clientX, e.clientY);
        });

        this.joystickZone.addEventListener('pointermove', (e) => {
          if (e.pointerId !== this.joyPointerId) return;
          this._updateJoystick(e.clientX, e.clientY);
        });

        const endJoy = (e) => {
          if (e.pointerId !== this.joyPointerId) return;
          this.resetJoystick();
        };
        this.joystickZone.addEventListener('pointerup', endJoy);
        this.joystickZone.addEventListener('pointercancel', endJoy);
      }

      if (this.sprintBtn) {
        this.sprintBtn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.touchSprint = true;
          this.sprintBtn.classList.add('active');
        });
        const endSprint = () => {
          this.touchSprint = false;
          this.sprintBtn.classList.remove('active');
        };
        this.sprintBtn.addEventListener('pointerup', endSprint);
        this.sprintBtn.addEventListener('pointercancel', endSprint);
        this.sprintBtn.addEventListener('pointerleave', endSprint);
      }

      if (this.dashBtn) {
        this.dashBtn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.dashQueued = true;
          this.dashBtn.classList.add('active');
          setTimeout(() => this.dashBtn.classList.remove('active'), 140);
        });
      }
    }

    _updateJoystick(px, py) {
      let dx = px - this.joyCenter.x;
      let dy = py - this.joyCenter.y;
      const dist = Math.hypot(dx, dy);
      if (dist > this.joyMaxRadius) {
        dx = (dx / dist) * this.joyMaxRadius;
        dy = (dy / dist) * this.joyMaxRadius;
      }
      this.joyVec.x = dx / this.joyMaxRadius;
      this.joyVec.y = dy / this.joyMaxRadius;
      if (this.joystickKnob) {
        this.joystickKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      }
    }

    resetJoystick() {
      this.joyPointerId = null;
      this.joyVec.x = 0;
      this.joyVec.y = 0;
      if (this.joystickKnob) {
        this.joystickKnob.style.transform = 'translate(0px, 0px)';
      }
    }

    getMoveVector() {
      let x = this.xDirOrder.length > 0 ? this.xDirOrder[this.xDirOrder.length - 1] : 0;
      let y = this.yDirOrder.length > 0 ? this.yDirOrder[this.yDirOrder.length - 1] : 0;

      if (x === 0 && y === 0) {
        x = this.joyVec.x;
        y = this.joyVec.y;
      }

      const len = Math.hypot(x, y);
      if (len < 0.04) return { x: 0, y: 0, mag: 0 };
      if (len > 1) {
        x /= len;
        y /= len;
      }
      return { x, y, mag: Math.min(1, len) };
    }

    isSprinting() {
      return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint;
    }

    consumeDash() {
      if (!this.dashQueued) return false;
      this.dashQueued = false;
      return true;
    }
  }

  // ---------------------------------------------------------------------------
  // Camera with Smooth Follow, Look-Ahead & Screen Shake
  // ---------------------------------------------------------------------------
  class Camera {
    constructor() {
      this.x = 0;
      this.y = 0;
      this.zoom = 1;
      this.shakeMag = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }

    updateZoom(viewW, viewH) {
      const minSide = Math.min(viewW, viewH);
      this.zoom = clamp(minSide / 680, 0.72, 1.32);
    }

    shake(amount) {
      this.shakeMag = Math.max(this.shakeMag, amount);
    }

    follow(targetX, targetY, velX, velY, dt) {
      const lookAheadX = velX * 0.16;
      const lookAheadY = velY * 0.16;
      const smooth = 1 - Math.exp(-7.5 * dt);
      this.x = lerp(this.x, targetX + lookAheadX, smooth);
      this.y = lerp(this.y, targetY + lookAheadY, smooth);

      if (this.shakeMag > 0.1) {
        this.shakeX = (Math.random() * 2 - 1) * this.shakeMag;
        this.shakeY = (Math.random() * 2 - 1) * this.shakeMag;
        this.shakeMag *= Math.exp(-14 * dt);
      } else {
        this.shakeMag = 0;
        this.shakeX = 0;
        this.shakeY = 0;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Particle & Floating Text System
  // ---------------------------------------------------------------------------
  class EffectsSystem {
    constructor() {
      this.particles = [];
      this.popups = [];
      this.footprints = [];
    }

    clear() {
      this.particles.length = 0;
      this.popups.length = 0;
      this.footprints.length = 0;
    }

    spawnBurst(x, y, count, color, speedMin, speedMax, sizeMin, sizeMax, lifeMin, lifeMax) {
      for (let i = 0; i < count; i++) {
        if (this.particles.length > 260) this.particles.shift();
        const a = Math.random() * Math.PI * 2;
        const s = speedMin + Math.random() * (speedMax - speedMin);
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s,
          size: sizeMin + Math.random() * (sizeMax - sizeMin),
          color,
          life: lifeMin + Math.random() * (lifeMax - lifeMin),
          maxLife: lifeMax,
          drag: 3.5,
        });
      }
    }

    spawnFootprint(x, y, angle) {
      if (this.footprints.length > 60) this.footprints.shift();
      this.footprints.push({ x, y, angle, life: 4.5, maxLife: 4.5 });
    }

    spawnPopup(x, y, text, color = '#fff7e6') {
      if (this.popups.length > 18) this.popups.shift();
      this.popups.push({ x, y, text, color, life: 1.15, maxLife: 1.15 });
    }

    update(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vy *= damp;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.footprints.length - 1; i >= 0; i--) {
        this.footprints[i].life -= dt;
        if (this.footprints[i].life <= 0) this.footprints.splice(i, 1);
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 34 * dt;
        pop.life -= dt;
        if (pop.life <= 0) this.popups.splice(i, 1);
      }
    }

    renderFootprints(ctx) {
      for (let i = 0; i < this.footprints.length; i++) {
        const f = this.footprints[i];
        const alpha = (f.life / f.maxLife) * 0.24;
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.angle);
        ctx.fillStyle = `rgba(110, 62, 26, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 5.2, 3.1, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    renderParticles(ctx) {
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        const alpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    renderPopups(ctx) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 14px Inter, Segoe UI, system-ui, sans-serif';
      for (let i = 0; i < this.popups.length; i++) {
        const pop = this.popups[i];
        const alpha = clamp(pop.life / pop.maxLife, 0, 1);
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(20, 12, 6, 0.72)';
        ctx.strokeText(pop.text, pop.x, pop.y);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------------------
  // Procedural Infinite Chunk World Manager
  // ---------------------------------------------------------------------------
  const CHUNK_SIZE = 720;

  class WorldChunkManager {
    constructor(seed) {
      this.seed = seed;
      this.chunks = new Map();
      this.collected = new Set();
      this.oasisCharges = new Map();
    }

    reset(seed) {
      this.seed = seed;
      this.chunks.clear();
      this.collected.clear();
      this.oasisCharges.clear();
    }

    _key(cx, cy) {
      return `${cx},${cy}`;
    }

    getChunk(cx, cy) {
      const key = this._key(cx, cy);
      let chunk = this.chunks.get(key);
      if (chunk) return chunk;
      chunk = this._generateChunk(cx, cy);
      this.chunks.set(key, chunk);
      return chunk;
    }

    _generateChunk(cx, cy) {
      const rng = createRng(hashCoords(cx, cy, this.seed));
      const baseX = cx * CHUNK_SIZE;
      const baseY = cy * CHUNK_SIZE;
      const isOrigin = cx === 0 && cy === 0;
      const distFromOrigin = Math.hypot(cx, cy);

      const obstacles = [];
      const oases = [];
      const pickups = [];
      const enemies = [];
      const details = [];

      // Subtle dune ripples / shrubs for ground texture
      const detailCount = 14;
      for (let i = 0; i < detailCount; i++) {
        details.push({
          x: baseX + randRange(rng, 24, CHUNK_SIZE - 24),
          y: baseY + randRange(rng, 24, CHUNK_SIZE - 24),
          w: randRange(rng, 45, 115),
          h: randRange(rng, 10, 24),
          rot: randRange(rng, -0.35, 0.35),
          kind: rng() < 0.25 ? 'tuft' : 'ripple',
        });
      }

      // Guaranteed welcoming oasis & scenic cacti/mesas near spawn
      if (isOrigin) {
        oases.push({
          id: 'oasis_origin',
          x: 195,
          y: -75,
          r: 68,
          shadeR: 120,
          palms: 3,
        });
        if (!this.collected.has('init_relic')) {
          pickups.push({ id: 'init_relic', type: 'relic', x: -165, y: -90, r: 15, phase: rng() * 6 });
        }
        if (!this.collected.has('init_water')) {
          pickups.push({ id: 'init_water', type: 'water', x: -120, y: 120, r: 14, phase: rng() * 6 });
        }
        obstacles.push({ kind: 'rock', x: -245, y: 30, r: 36, shadeR: 96, seed: 0.21 });
        obstacles.push({ kind: 'rock', x: 310, y: 80, r: 30, shadeR: 82, seed: 0.67 });
        obstacles.push({ kind: 'cactus', x: -290, y: -60, r: 16, seed: 0.14, variant: 'saguaro', bloom: '#fb7185' });
        obstacles.push({ kind: 'cactus', x: -95, y: -155, r: 15, seed: 0.42, variant: 'saguaro', bloom: '#fde047' });
        obstacles.push({ kind: 'cactus', x: 105, y: 135, r: 17, seed: 0.78, variant: 'saguaro', bloom: '#fb7185' });
        obstacles.push({ kind: 'cactus', x: -215, y: 155, r: 14, seed: 0.31, variant: 'pear', bloom: '#f97316' });
      } else if (rng() < 0.27) {
        const ox = baseX + randRange(rng, 140, CHUNK_SIZE - 140);
        const oy = baseY + randRange(rng, 140, CHUNK_SIZE - 140);
        oases.push({
          id: `oasis_${cx}_${cy}`,
          x: ox,
          y: oy,
          r: randRange(rng, 52, 76),
          shadeR: randRange(rng, 110, 145),
          palms: Math.floor(randRange(rng, 2, 5)),
        });
      }

      const tooCloseToClear = (x, y, pad) => {
        if (isOrigin && Math.hypot(x, y) < 150 + pad) return true;
        for (const o of oases) {
          if (Math.hypot(x - o.x, y - o.y) < o.r + pad + 24) return true;
        }
        return false;
      };

      // Rocks (provide shelter shade!) & Cacti (hazards)
      const rockCount = isOrigin ? 2 : Math.floor(randRange(rng, 2, 5));
      for (let i = 0; i < rockCount; i++) {
        const x = baseX + randRange(rng, 60, CHUNK_SIZE - 60);
        const y = baseY + randRange(rng, 60, CHUNK_SIZE - 60);
        const r = randRange(rng, 22, 42);
        if (tooCloseToClear(x, y, r)) continue;
        obstacles.push({ kind: 'rock', x, y, r, shadeR: r * 2.5, seed: rng() });
      }

      const cactusCount = isOrigin ? 2 : Math.floor(randRange(rng, 4, 8));
      const bloomPalette = ['#fb7185', '#fde047', '#f472b6', '#fb923c', null];
      for (let i = 0; i < cactusCount; i++) {
        const x = baseX + randRange(rng, 55, CHUNK_SIZE - 55);
        const y = baseY + randRange(rng, 55, CHUNK_SIZE - 55);
        const r = randRange(rng, 14, 19);
        if (tooCloseToClear(x, y, r + 20)) continue;
        let overlap = false;
        for (const ob of obstacles) {
          if (Math.hypot(x - ob.x, y - ob.y) < r + ob.r + 36) {
            overlap = true;
            break;
          }
        }
        if (!overlap) {
          obstacles.push({
            kind: 'cactus',
            x,
            y,
            r,
            seed: rng(),
            variant: rng() < 0.72 ? 'saguaro' : 'pear',
            bloom: bloomPalette[Math.floor(rng() * bloomPalette.length)],
          });
        }
      }

      // Collectibles (Water canteens, Dates, Solar Relics)
      const itemCount = Math.floor(randRange(rng, 2, 5));
      for (let i = 0; i < itemCount; i++) {
        const id = `item_${cx}_${cy}_${i}`;
        if (this.collected.has(id)) continue;
        const x = baseX + randRange(rng, 50, CHUNK_SIZE - 50);
        const y = baseY + randRange(rng, 50, CHUNK_SIZE - 50);
        if (tooCloseToClear(x, y, 24)) continue;
        const roll = rng();
        const type = roll < 0.44 ? 'water' : roll < 0.72 ? 'food' : 'relic';
        pickups.push({ id, type, x, y, r: type === 'relic' ? 15 : 13, phase: rng() * Math.PI * 2 });
      }

      // Enemies (Scorpions & Dust Devils) outside origin
      if (!isOrigin && rng() < clamp(0.45 + distFromOrigin * 0.06, 0.45, 0.85)) {
        const count = rng() < 0.35 && distFromOrigin > 1.5 ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const x = baseX + randRange(rng, 100, CHUNK_SIZE - 100);
          const y = baseY + randRange(rng, 100, CHUNK_SIZE - 100);
          if (tooCloseToClear(x, y, 50)) continue;
          const isDevil = rng() < 0.32;
          enemies.push({
            type: isDevil ? 'devil' : 'scorpion',
            x,
            y,
            homeX: x,
            homeY: y,
            vx: 0,
            vy: 0,
            r: isDevil ? 24 : 15,
            angle: rng() * Math.PI * 2,
            patrolAngle: rng() * Math.PI * 2,
            phase: rng() * 10,
          });
        }
      }

      return { cx, cy, obstacles, oases, pickups, enemies, details };
    }

    getActiveChunks(worldX, worldY, radiusChunks = 2) {
      const centerX = Math.floor(worldX / CHUNK_SIZE);
      const centerY = Math.floor(worldY / CHUNK_SIZE);
      const result = [];
      for (let cy = centerY - radiusChunks; cy <= centerY + radiusChunks; cy++) {
        for (let cx = centerX - radiusChunks; cx <= centerX + radiusChunks; cx++) {
          result.push(this.getChunk(cx, cy));
        }
      }
      // Prune far chunks to keep memory flat
      if (this.chunks.size > 48) {
        for (const [k, chunk] of this.chunks.entries()) {
          if (Math.abs(chunk.cx - centerX) > radiusChunks + 2 || Math.abs(chunk.cy - centerY) > radiusChunks + 2) {
            this.chunks.delete(k);
          }
        }
      }
      return result;
    }

    markCollected(id) {
      this.collected.add(id);
    }
  }

  // ---------------------------------------------------------------------------
  // Main Desert Survival Game Engine
  // ---------------------------------------------------------------------------
  class DesertEngine {
    constructor() {
      this.canvas = document.getElementById('gameCanvas');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.shell = document.getElementById('game-shell');

      // UI references
      this.ui = {
        hud: document.getElementById('hud'),
        menuOverlay: document.getElementById('menuOverlay'),
        pauseOverlay: document.getElementById('pauseOverlay'),
        gameOverOverlay: document.getElementById('gameOverOverlay'),
        touchControls: document.getElementById('touchControls'),
        debugBadge: document.getElementById('debugBadge'),
        healthBar: document.getElementById('healthBar'),
        waterBar: document.getElementById('waterBar'),
        waterPill: document.getElementById('waterPill'),
        waterRate: document.getElementById('waterRate'),
        flaskBtn: document.getElementById('flaskBtn'),
        flaskCount: document.getElementById('flaskCount'),
        touchDrinkBtn: document.getElementById('touchDrinkBtn'),
        staminaBar: document.getElementById('staminaBar'),
        healthVal: document.getElementById('healthVal'),
        waterVal: document.getElementById('waterVal'),
        staminaVal: document.getElementById('staminaVal'),
        healthRole: document.getElementById('healthRole'),
        waterRole: document.getElementById('waterRole'),
        staminaRole: document.getElementById('staminaRole'),
        timeIcon: document.getElementById('timeIcon'),
        dayLabel: document.getElementById('dayLabel'),
        scoreLabel: document.getElementById('scoreLabel'),
        relicLabel: document.getElementById('relicLabel'),
        alertChip: document.getElementById('alertChip'),
        muteBtn: document.getElementById('muteBtn'),
        muteIcon: document.getElementById('muteIcon'),
        pauseBtn: document.getElementById('pauseBtn'),
        menuBestScore: document.getElementById('menuBestScore'),
        deathReason: document.getElementById('deathReason'),
        finalScore: document.getElementById('finalScore'),
        finalDays: document.getElementById('finalDays'),
        finalRelics: document.getElementById('finalRelics'),
        finalBest: document.getElementById('finalBest'),
      };

      this.sound = new SoundFX();
      this.input = new InputManager(
        this.canvas,
        document.getElementById('joystickZone'),
        document.getElementById('joystickKnob'),
        document.getElementById('touchSprintBtn'),
        document.getElementById('touchDashBtn')
      );
      this.camera = new Camera();
      this.fx = new EffectsSystem();
      this.world = new WorldChunkManager(Math.floor(Math.random() * 999999));

      // Viewport metrics
      this.viewW = 1280;
      this.viewH = 720;
      this.dpr = 1;

      // Engine loop state
      this.state = 'menu'; // 'menu' | 'playing' | 'paused' | 'gameover'
      this.rafId = null;
      this.lastTime = 0;
      this.accumulator = 0;
      this.fixedDt = 1 / 60;
      this.elapsed = 0;
      this.fps = 60;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.showDebug = false;

      // Ambient wind sand motes (screen-space) + blowing sand ribbons + sunlit sparkles
      this.windMotes = Array.from({ length: 85 }, () => ({
        x: Math.random(),
        y: Math.random(),
        size: 1 + Math.random() * 2.2,
        speed: 0.45 + Math.random() * 1.15,
        alpha: 0.14 + Math.random() * 0.28,
        layer: Math.random() < 0.35 ? 1 : 0,
      }));
      this.sandRibbons = Array.from({ length: 8 }, (_, i) => ({
        x: Math.random(),
        y: 0.08 + (i / 8) * 0.84 + Math.random() * 0.06,
        w: 0.18 + Math.random() * 0.22,
        amp: 6 + Math.random() * 10,
        speed: 0.055 + Math.random() * 0.06,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.08 + Math.random() * 0.1,
      }));
      this.sandSparkles = Array.from({ length: 28 }, () => ({
        x: Math.random(),
        y: Math.random(),
        phase: Math.random() * Math.PI * 2,
        speed: 1.8 + Math.random() * 2.4,
        r: 1 + Math.random() * 1.6,
      }));
      this.heatWaves = Array.from({ length: 7 }, (_, i) => ({
        x: (i / 7) + Math.random() * 0.08,
        y: Math.random(),
        w: 0.14 + Math.random() * 0.14,
        speed: 0.22 + Math.random() * 0.2,
        phase: Math.random() * Math.PI * 2,
      }));
      this.windGust = 1;

      // Offscreen strip buffer for genuine optical horizon heat-wave distortion
      this.shimmerCanvas = document.createElement('canvas');
      this.shimmerCtx = this.shimmerCanvas.getContext('2d');

      // High-altitude wispy cirrus streaks + volumetric cumulus clouds & soaring birds
      this.cirrusClouds = Array.from({ length: 5 }, (_, i) => ({
        x: (i / 5) + Math.random() * 0.12,
        y: 0.1 + Math.random() * 0.26,
        len: 0.11 + Math.random() * 0.11,
        speed: 0.004 + Math.random() * 0.004,
        alpha: 0.22 + Math.random() * 0.18,
      }));
      this.clouds = Array.from({ length: 7 }, (_, i) => ({
        x: (i / 7) + Math.random() * 0.08,
        y: 0.16 + Math.random() * 0.42,
        scale: 0.7 + Math.random() * 0.75,
        speed: 0.008 + Math.random() * 0.011,
        phase: Math.random() * Math.PI * 2,
      }));
      this.birds = Array.from({ length: 4 }, (_, i) => ({
        x: 0.15 + i * 0.22,
        y: 0.28 + Math.random() * 0.28,
        speed: 0.02 + Math.random() * 0.016,
        phase: Math.random() * Math.PI * 2,
      }));
      this.stars = Array.from({ length: 42 }, () => ({
        x: Math.random(),
        y: Math.random() * 0.78,
        r: 0.8 + Math.random() * 1.6,
        phase: Math.random() * Math.PI * 2,
      }));
      this.horizonY = 180;
      this.playOriginY = 420;
      this.boundaryGlow = { left: 0, right: 0, top: 0, bottom: 0 };
      this.boundaryHit = { left: false, right: false, top: false, bottom: false };

      // Game state defaults
      this.bestScore = parseInt(localStorage.getItem('dune_drifter_best') || '0', 10) || 0;
      this.ui.menuBestScore.textContent = String(this.bestScore);
      this._updateMuteUI();
      this._resetRunState();

      this._bindUI();
      this._setupResize();
      this._startLoop();
    }

    _resetRunState() {
      this.world.reset(Math.floor(Math.random() * 999999) + 1);
      this.fx.clear();

      this.player = {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        r: 15,
        angle: 0,
        facing: 1, // 1 = right, -1 = left
        animState: 'idle', // 'idle' | 'walk' | 'run' | 'dash'
        animTime: 0,
        speedNorm: 0, // smoothed 0..1 movement intensity
        lean: 0, // smoothed torso lean
        scarfPhase: 0,
        blinkTimer: 2.8,
        blinking: false,
        dustTimer: 0,
        health: 100,
        water: 100,
        waterRate: -1.5,
        flasks: 1,
        maxFlasks: 3,
        flaskRefillTimer: 0,
        lowWaterWarned: false,
        stamina: 100,
        dashTimer: 0,
        dashCooldown: 0,
        invulnTimer: 0,
        stepDist: 0,
        stepSide: 1,
        sheltered: false,
        inOasis: false,
        bobPhase: 0,
      };

      this.camera.x = 0;
      this.camera.y = 0;
      this.camera.shakeMag = 0;
      this.boundaryGlow = { left: 0, right: 0, top: 0, bottom: 0 };
      this.boundaryHit = { left: false, right: false, top: false, bottom: false };

      // Time & weather
      this.dayDuration = 78; // seconds per full day/night cycle
      this.worldTime = this.dayDuration * 0.36; // start in radiant bright sky daylight
      this.stormState = 'clear'; // 'clear' | 'warning' | 'active'
      this.stormTimer = 34;
      this.stormIntensity = 0;
      this.windAngle = 0.24;

      // Score & progression
      this.survivalTime = 0;
      this.distanceScore = 0;
      this.relics = 0;
      this.score = 0;
      this.deathReason = 'Claimed by the Dunes';
      this.maxDistFromStart = 0;
      this.waterSpawnTimer = 10;
      this.dynamicPickups = [];
      this.dynamicPickupSeq = 0;
    }

    _bindUI() {
      document.getElementById('startBtn').addEventListener('click', () => {
        this.sound.unlock();
        this.startGame();
      });

      document.getElementById('resumeBtn').addEventListener('click', () => this.togglePause());
      document.getElementById('restartFromPauseBtn').addEventListener('click', () => this.startGame());
      document.getElementById('retryBtn').addEventListener('click', () => this.startGame());
      this.ui.pauseBtn.addEventListener('click', () => this.togglePause());
      this.ui.muteBtn.addEventListener('click', () => {
        this.sound.unlock();
        this.sound.toggleMute();
        this._updateMuteUI();
      });
      if (this.ui.flaskBtn) {
        this.ui.flaskBtn.addEventListener('click', () => {
          this.sound.unlock();
          this.drinkFlask();
        });
      }
      if (this.ui.touchDrinkBtn) {
        this.ui.touchDrinkBtn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.sound.unlock();
          this.drinkFlask();
          this.ui.touchDrinkBtn.classList.add('active');
          setTimeout(() => this.ui.touchDrinkBtn.classList.remove('active'), 140);
        });
      }

      window.addEventListener('keydown', (e) => {
        if (e.code === 'KeyM') {
          this.sound.unlock();
          this.sound.toggleMute();
          this._updateMuteUI();
        } else if ((e.code === 'KeyE' || e.code === 'KeyF' || e.code === 'KeyQ') && this.state === 'playing' && !e.repeat) {
          this.sound.unlock();
          this.drinkFlask();
        } else if (e.code === 'F3') {
          e.preventDefault();
          this.showDebug = !this.showDebug;
          this.ui.debugBadge.classList.toggle('hidden', !this.showDebug);
        } else if ((e.code === 'KeyP' || e.code === 'Escape') && (this.state === 'playing' || this.state === 'paused')) {
          e.preventDefault();
          this.togglePause();
        } else if ((e.code === 'Enter' || e.code === 'Space') && (this.state === 'menu' || this.state === 'gameover')) {
          if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
          this.sound.unlock();
          this.startGame();
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden && this.state === 'playing') {
          this.setState('paused');
        }
      });
    }

    _updateMuteUI() {
      this.ui.muteIcon.textContent = this.sound.muted ? '🔇' : '🔊';
    }

    _updateViewportMetrics() {
      this.horizonY = Math.round(clamp(this.viewH * (this.viewW < this.viewH ? 0.24 : 0.27), 120, 250));
      this.playOriginX = this.viewW / 2;
      this.playOriginY = this.horizonY + (this.viewH - this.horizonY) * 0.52;
    }

    _getCanvasPlayBounds() {
      const z = this.camera.zoom || 1;
      const ox = this.playOriginX ?? this.viewW / 2;
      const oy = this.playOriginY ?? this.horizonY + (this.viewH - this.horizonY) * 0.52;
      const padX = 24;
      const padTop = 38; // keeps hat crown safely below the sky horizon
      const padBottom = 22; // keeps boots & shadow inside the bottom edge

      const minX = this.camera.x + (padX * z - ox) / z;
      const maxX = this.camera.x + (this.viewW - padX * z - ox) / z;
      const minY = this.camera.y + (this.horizonY + padTop * z - oy) / z;
      const maxY = this.camera.y + (this.viewH - padBottom * z - oy) / z;

      return {
        minX: Math.min(minX, maxX),
        maxX: Math.max(minX, maxX),
        minY: Math.min(minY, maxY),
        maxY: Math.max(minY, maxY),
      };
    }

    _clampPlayerToBounds(emitFeedback = true) {
      const p = this.player;
      const bounds = this._getCanvasPlayBounds();
      const hit = this.boundaryHit;
      hit.left = false;
      hit.right = false;
      hit.top = false;
      hit.bottom = false;

      if (p.x <= bounds.minX) {
        if (emitFeedback && p.vx < -140) {
          this.fx.spawnBurst(bounds.minX, p.y + 6, 4, '#f7d589', 25, 75, 2, 4, 0.18, 0.34);
        }
        p.x = bounds.minX;
        if (p.vx < 0) p.vx = 0;
        hit.left = true;
        if (emitFeedback) this.boundaryGlow.left = 1;
      } else if (p.x >= bounds.maxX) {
        if (emitFeedback && p.vx > 140) {
          this.fx.spawnBurst(bounds.maxX, p.y + 6, 4, '#f7d589', 25, 75, 2, 4, 0.18, 0.34);
        }
        p.x = bounds.maxX;
        if (p.vx > 0) p.vx = 0;
        hit.right = true;
        if (emitFeedback) this.boundaryGlow.right = 1;
      }

      if (p.y <= bounds.minY) {
        if (emitFeedback && p.vy < -140) {
          this.fx.spawnBurst(p.x, bounds.minY, 4, '#f7d589', 25, 75, 2, 4, 0.18, 0.34);
        }
        p.y = bounds.minY;
        if (p.vy < 0) p.vy = 0;
        hit.top = true;
        if (emitFeedback) this.boundaryGlow.top = 1;
      } else if (p.y >= bounds.maxY) {
        if (emitFeedback && p.vy > 140) {
          this.fx.spawnBurst(p.x, bounds.maxY, 4, '#f7d589', 25, 75, 2, 4, 0.18, 0.34);
        }
        p.y = bounds.maxY;
        if (p.vy > 0) p.vy = 0;
        hit.bottom = true;
        if (emitFeedback) this.boundaryGlow.bottom = 1;
      }
    }

    _setupResize() {
      const resize = () => {
        const rect = this.shell.getBoundingClientRect();
        this.viewW = Math.max(320, Math.round(rect.width));
        this.viewH = Math.max(240, Math.round(rect.height));
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);

        this.canvas.width = Math.round(this.viewW * this.dpr);
        this.canvas.height = Math.round(this.viewH * this.dpr);
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this.camera.updateZoom(this.viewW, this.viewH);
        this._updateViewportMetrics();
        if (this.shimmerCanvas) {
          this.shimmerCanvas.width = this.canvas.width;
          this.shimmerCanvas.height = Math.max(1, Math.round(92 * this.dpr));
        }
        if (this.player) this._clampPlayerToBounds(false);
      };

      resize();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(resize);
        ro.observe(this.shell);
      } else {
        window.addEventListener('resize', resize);
      }
    }

    setState(newState) {
      this.state = newState;
      this.ui.hud.classList.toggle('hidden', newState === 'menu');
      this.ui.menuOverlay.classList.toggle('hidden', newState !== 'menu');
      this.ui.pauseOverlay.classList.toggle('hidden', newState !== 'paused');
      this.ui.gameOverOverlay.classList.toggle('hidden', newState !== 'gameover');

      const showTouch = newState === 'playing' && (this.input.isTouchDevice || this.input.touchActive);
      this.ui.touchControls.classList.toggle('hidden', !showTouch);
      this.ui.touchControls.setAttribute('aria-hidden', showTouch ? 'false' : 'true');

      if (newState !== 'playing') {
        this.input.resetJoystick();
      }
    }

    startGame() {
      this._resetRunState();
      this.input.consumeDash();
      this.setState('playing');
      this._syncHUD();
    }

    drinkFlask() {
      if (this.state !== 'playing') return false;
      const p = this.player;
      if (p.flasks <= 0) {
        this.fx.spawnPopup(p.x, p.y - 26, 'No Flasks — Find an Oasis!', '#fca5a5');
        return false;
      }
      if (p.water >= 99) {
        this.fx.spawnPopup(p.x, p.y - 26, 'Water Full', '#bae6fd');
        return false;
      }
      p.flasks -= 1;
      const gained = Math.round(Math.min(100 - p.water, 42));
      p.water = Math.min(100, p.water + 42);
      if (p.water >= 38) p.lowWaterWarned = false;
      this.fx.spawnBurst(p.x, p.y, 16, '#38bdf8', 35, 130, 2.5, 5.5, 0.28, 0.6);
      this.fx.spawnPopup(p.x, p.y - 26, `+${gained} Water (Flask)`, '#7dd3fc');
      this.sound.pickupWater();
      return true;
    }

    _spawnFreshWaterDrop(chunks) {
      const bounds = this._getCanvasPlayBounds();
      const pad = 42;
      if (bounds.maxX - bounds.minX < pad * 2.5 || bounds.maxY - bounds.minY < pad * 2.5) return;
      for (let attempt = 0; attempt < 18; attempt++) {
        const x = bounds.minX + pad + Math.random() * (bounds.maxX - bounds.minX - pad * 2);
        const y = bounds.minY + pad + Math.random() * (bounds.maxY - bounds.minY - pad * 2);
        if (Math.hypot(x - this.player.x, y - this.player.y) < 95) continue;
        let blocked = false;
        for (const ch of chunks) {
          for (const ob of ch.obstacles) {
            if (Math.hypot(x - ob.x, y - ob.y) < ob.r + 30) {
              blocked = true;
              break;
            }
          }
          if (blocked) break;
          for (const o of ch.oases) {
            if (Math.hypot(x - o.x, y - o.y) < o.r + 28) {
              blocked = true;
              break;
            }
          }
          if (blocked) break;
        }
        if (blocked) continue;
        this.dynamicPickupSeq += 1;
        this.dynamicPickups.push({
          id: `dyn_water_${this.dynamicPickupSeq}`,
          type: 'water',
          x,
          y,
          r: 13,
          phase: Math.random() * Math.PI * 2,
        });
        this.fx.spawnBurst(x, y, 8, '#7dd3fc', 16, 48, 2, 4, 0.25, 0.55);
        return;
      }
    }

    _collectPickup(item) {
      const p = this.player;
      if (item.type === 'water') {
        if (p.water >= 85 && p.flasks < p.maxFlasks) {
          p.water = 100;
          p.flasks += 1;
          this.fx.spawnBurst(item.x, item.y, 14, '#7dd3fc', 40, 125, 2.5, 5.2, 0.3, 0.6);
          this.fx.spawnPopup(item.x, item.y - 16, '+1 Flask Stored!', '#bae6fd');
        } else {
          p.water = Math.min(100, p.water + 36);
          if (p.water >= 38) p.lowWaterWarned = false;
          this.fx.spawnBurst(item.x, item.y, 12, '#38bdf8', 40, 120, 2.5, 5, 0.3, 0.6);
          this.fx.spawnPopup(item.x, item.y - 16, '+36 Water', '#7dd3fc');
        }
        this.sound.pickupWater();
      } else if (item.type === 'food') {
        p.health = Math.min(100, p.health + 24);
        p.stamina = Math.min(100, p.stamina + 35);
        this.fx.spawnBurst(item.x, item.y, 10, '#86efac', 40, 110, 2.5, 5, 0.3, 0.6);
        this.fx.spawnPopup(item.x, item.y - 16, '+24 Health', '#86efac');
        this.sound.pickupFood();
      } else {
        this.relics += 1;
        this.fx.spawnBurst(item.x, item.y, 16, '#fbbf24', 50, 150, 3, 6, 0.35, 0.7);
        this.fx.spawnPopup(item.x, item.y - 18, '+100 Relic!', '#fde047');
        this.sound.pickupRelic();
      }
    }

    togglePause() {
      if (this.state === 'playing') {
        this.setState('paused');
      } else if (this.state === 'paused') {
        this.setState('playing');
        this.lastTime = performance.now();
      }
    }

    endGame(reason) {
      this.deathReason = reason;
      if (this.score > this.bestScore) {
        this.bestScore = this.score;
        try {
          localStorage.setItem('dune_drifter_best', String(this.bestScore));
        } catch {}
      }
      const dayNum = Math.floor(this.worldTime / this.dayDuration) + 1;
      this.ui.deathReason.textContent = reason;
      this.ui.finalScore.textContent = String(this.score);
      this.ui.finalDays.textContent = String(dayNum);
      this.ui.finalRelics.textContent = String(this.relics);
      this.ui.finalBest.textContent = String(this.bestScore);
      this.ui.menuBestScore.textContent = String(this.bestScore);
      this.setState('gameover');
    }

    _startLoop() {
      this.lastTime = performance.now();
      const tick = (now) => {
        const rawDt = (now - this.lastTime) / 1000;
        this.lastTime = now;
        const dt = Math.min(rawDt, 0.05);

        // Track FPS
        this.fpsAccum += rawDt;
        this.fpsFrames += 1;
        if (this.fpsAccum >= 0.4) {
          this.fps = Math.round(this.fpsFrames / this.fpsAccum);
          this.fpsAccum = 0;
          this.fpsFrames = 0;
        }

        if (this.state === 'playing') {
          this.accumulator += dt;
          while (this.accumulator >= this.fixedDt) {
            this._updatePlaying(this.fixedDt);
            this.accumulator -= this.fixedDt;
          }
          this._syncHUD();
        } else if (this.state === 'menu') {
          this._updateAmbientMenu(dt);
        }

        this._render();
        if (this.showDebug) this._updateDebug();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _updateAmbientMenu(dt) {
      this.elapsed += dt;
      // Keep the title screen basking in a bright golden desert sky
      this.worldTime = this.dayDuration * (0.37 + Math.sin(this.elapsed * 0.12) * 0.04);
      const orbitX = Math.cos(this.elapsed * 0.16) * 85;
      const orbitY = Math.sin(this.elapsed * 0.11) * 32;
      this.camera.follow(orbitX, orbitY, 0, 0, dt);
      this._updateWindMotes(dt, 0.55);
      this._updateSkyLife(dt);

      // Animate explorer in calm idle pose on the title screen
      const p = this.player;
      p.animState = 'idle';
      p.animTime += dt * 2.6;
      p.scarfPhase += dt * 4.5;
      p.speedNorm = 0;
      p.lean = 0;
      p.blinkTimer -= dt;
      if (p.blinkTimer <= 0) {
        p.blinking = !p.blinking;
        p.blinkTimer = p.blinking ? 0.14 : 2.6 + Math.random() * 2.4;
      }
    }

    _updateSkyLife(dt) {
      const gust = 0.8 + 0.35 * Math.sin(this.elapsed * 0.72) + 0.2 * Math.sin(this.elapsed * 1.9 + 1.2);
      this.windGust = gust;
      const stormBoost = (1 + this.stormIntensity * 2.2) * (0.85 + gust * 0.2);

      for (let i = 0; i < this.cirrusClouds.length; i++) {
        const cc = this.cirrusClouds[i];
        cc.x += cc.speed * stormBoost * dt;
        if (cc.x > 1.25) cc.x = -0.25;
      }
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        c.x += c.speed * stormBoost * dt;
        c.phase += dt * 0.7;
        if (c.x > 1.24) c.x = -0.24;
      }
      for (let i = 0; i < this.sandRibbons.length; i++) {
        const r = this.sandRibbons[i];
        r.x += r.speed * (1 + this.stormIntensity * 2.8) * gust * dt;
        r.phase += dt * (1.8 + this.stormIntensity * 3.5);
        if (r.x > 1.32) r.x = -r.w - 0.14;
      }
      for (let i = 0; i < this.heatWaves.length; i++) {
        const hw = this.heatWaves[i];
        hw.y -= hw.speed * dt;
        hw.phase += dt * 3.4;
        if (hw.y < -0.15) {
          hw.y = 1.05;
          hw.x = Math.random() * 0.9;
        }
      }
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        b.x += b.speed * dt;
        b.phase += dt * 4.8;
        if (b.x > 1.12) {
          b.x = -0.12;
          b.y = 0.24 + Math.random() * 0.3;
        }
      }
    }

    _updateWindMotes(dt, speedMult = 1) {
      const stormBoost = (1 + this.stormIntensity * 3.8) * (0.78 + this.windGust * 0.32);
      const vx = Math.cos(this.windAngle) * 0.14 * stormBoost * speedMult;
      const vy = Math.sin(this.windAngle) * 0.14 * stormBoost * speedMult;
      for (let i = 0; i < this.windMotes.length; i++) {
        const m = this.windMotes[i];
        const depth = m.layer === 1 ? 1.45 : 0.85;
        m.x += vx * m.speed * depth * dt;
        m.y += vy * m.speed * depth * dt;
        if (m.x > 1.06) m.x -= 1.12;
        if (m.x < -0.06) m.x += 1.12;
        if (m.y > 1.06) m.y -= 1.12;
        if (m.y < -0.06) m.y += 1.12;
      }
    }

    _updatePlaying(dt) {
      this.elapsed += dt;
      this.survivalTime += dt;
      this.worldTime += dt;

      const p = this.player;
      const chunks = this.world.getActiveChunks(p.x, p.y, 1);

      // Day/Night phase: 0=midnight, 0.25=dawn, 0.5=noon, 0.75=dusk
      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;
      const sunHeat = clamp(Math.sin((dayPhase - 0.15) * Math.PI * 1.45), 0, 1);

      // Sandstorm state machine
      this.stormTimer -= dt;
      if (this.stormState === 'clear' && this.stormTimer <= 0) {
        this.stormState = 'warning';
        this.stormTimer = 5.5;
        this.windAngle = Math.random() * 0.6 - 0.3;
        this.sound.stormWarn();
        this.fx.spawnPopup(p.x, p.y - 36, 'Sandstorm Incoming!', '#fbbf24');
      } else if (this.stormState === 'warning' && this.stormTimer <= 0) {
        this.stormState = 'active';
        this.stormTimer = 14 + Math.random() * 7;
      } else if (this.stormState === 'active' && this.stormTimer <= 0) {
        this.stormState = 'clear';
        this.stormTimer = 38 + Math.random() * 20;
        this.fx.spawnPopup(p.x, p.y - 36, 'Skies Clearing', '#fde68a');
      }

      const targetIntensity = this.stormState === 'active' ? 1 : this.stormState === 'warning' ? 0.25 : 0;
      this.stormIntensity = lerp(this.stormIntensity, targetIntensity, 1 - Math.exp(-1.5 * dt));

      // Check shelter (rock shade or oasis canopy)
      p.sheltered = false;
      p.inOasis = false;
      for (const ch of chunks) {
        for (const o of ch.oases) {
          const d = Math.hypot(p.x - o.x, p.y - o.y);
          if (d < o.shadeR) p.sheltered = true;
          if (d < o.r) p.inOasis = true;
        }
        if (!p.sheltered) {
          for (const ob of ch.obstacles) {
            if (ob.kind === 'rock' && Math.hypot(p.x - ob.x, p.y - ob.y) < ob.shadeR) {
              p.sheltered = true;
              break;
            }
          }
        }
      }

      // Movement & Stamina
      const move = this.input.getMoveVector();
      const wantsSprint = this.input.isSprinting() && move.mag > 0.1 && p.stamina > 4 && p.dashTimer <= 0;
      const baseSpeed = 192;
      let speed = baseSpeed;
      if (wantsSprint) {
        speed = 290;
        p.stamina = Math.max(0, p.stamina - 28 * dt);
      } else if (p.dashTimer <= 0) {
        const thirstPenalty = p.water < 20 ? 0.65 : 1;
        const regen = (move.mag < 0.1 ? 30 : 14) * thirstPenalty;
        p.stamina = Math.min(100, p.stamina + regen * dt);
      }

      // Dash trigger (slight water exertion cost)
      p.dashCooldown = Math.max(0, p.dashCooldown - dt);
      if (this.input.consumeDash() && p.dashCooldown <= 0 && p.stamina >= 18) {
        p.stamina -= 18;
        p.water = Math.max(0, p.water - 1.5);
        p.dashTimer = 0.2;
        p.dashCooldown = 0.8;
        p.invulnTimer = Math.max(p.invulnTimer, 0.24);
        const dirX = move.mag > 0.1 ? move.x : Math.cos(p.angle);
        const dirY = move.mag > 0.1 ? move.y : Math.sin(p.angle);
        p.vx = dirX * 560;
        p.vy = dirY * 560;
        this.fx.spawnBurst(p.x, p.y, 12, '#f5d093', 40, 140, 3, 6, 0.25, 0.5);
        this.sound.dash();
      }

      if (p.dashTimer > 0) {
        p.dashTimer -= dt;
      } else {
        const targetVx = move.x * speed;
        const targetVy = move.y * speed;
        // Distinct acceleration, direction-reversal, and deceleration curves for silky feel
        const reversingX = move.x !== 0 && p.vx * move.x < 0;
        const reversingY = move.y !== 0 && p.vy * move.y < 0;
        const rateX = move.x === 0 ? 11 : reversingX ? 22 : 15;
        const rateY = move.y === 0 ? 11 : reversingY ? 22 : 15;
        p.vx = lerp(p.vx, targetVx, 1 - Math.exp(-rateX * dt));
        p.vy = lerp(p.vy, targetVy, 1 - Math.exp(-rateY * dt));
        if (move.x === 0 && Math.abs(p.vx) < 2) p.vx = 0;
        if (move.y === 0 && Math.abs(p.vy) < 2) p.vy = 0;
      }

      // Sandstorm wind push when unsheltered
      if (this.stormIntensity > 0.3 && !p.sheltered) {
        const push = 58 * this.stormIntensity;
        p.vx += Math.cos(this.windAngle) * push * dt * 6;
        p.vy += Math.sin(this.windAngle) * push * dt * 6;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Keep explorer strictly inside the visible playable canvas boundaries
      this._clampPlayerToBounds(true);

      // Decay boundary edge shimmer feedback
      const glowFade = Math.exp(-6.5 * dt);
      this.boundaryGlow.left *= glowFade;
      this.boundaryGlow.right *= glowFade;
      this.boundaryGlow.top *= glowFade;
      this.boundaryGlow.bottom *= glowFade;

      const actualSpeed = Math.hypot(p.vx, p.vy);
      if (actualSpeed > 22) {
        p.angle = Math.atan2(p.vy, p.vx);
        if (Math.abs(p.vx) > 12) p.facing = p.vx >= 0 ? 1 : -1;
        p.bobPhase += dt * (wantsSprint ? 15 : 10);
        p.stepDist += actualSpeed * dt;
        if (p.stepDist >= (wantsSprint ? 22 : 26)) {
          p.stepDist = 0;
          p.stepSide *= -1;
          const sideX = -Math.sin(p.angle) * 5 * p.stepSide;
          const sideY = Math.cos(p.angle) * 5 * p.stepSide;
          this.fx.spawnFootprint(p.x + sideX, p.y + 10 + sideY * 0.35, p.angle);
        }
      }

      // Explorer Animation State Machine: idle / walk / run / dash
      let targetLean = 0;
      let targetSpeedNorm = 0;
      if (p.dashTimer > 0) {
        p.animState = 'dash';
        p.animTime += dt * 18;
        p.scarfPhase += dt * 22;
        targetLean = 0.36;
        targetSpeedNorm = 1;
      } else if (actualSpeed > 215 || (wantsSprint && actualSpeed > 130)) {
        p.animState = 'run';
        p.animTime += dt * 14.5;
        p.scarfPhase += dt * 15;
        targetLean = 0.22;
        targetSpeedNorm = 1;
        p.dustTimer -= dt;
        if (p.dustTimer <= 0) {
          p.dustTimer = 0.085;
          this.fx.spawnBurst(p.x - p.facing * 8, p.y + 12, 2, 'rgba(246, 214, 152, 0.85)', 12, 42, 2.5, 5, 0.22, 0.42);
        }
      } else if (actualSpeed > 22) {
        p.animState = 'walk';
        p.animTime += dt * (7.2 + clamp(actualSpeed / 65, 0, 3.2));
        p.scarfPhase += dt * 9.5;
        targetLean = 0.07;
        targetSpeedNorm = clamp(actualSpeed / 192, 0.2, 0.72);
        p.dustTimer = 0.06;
      } else {
        p.animState = 'idle';
        p.animTime += dt * 2.6;
        p.scarfPhase += dt * (4.2 + this.stormIntensity * 9);
        targetLean = 0;
        targetSpeedNorm = 0;
        p.dustTimer = 0.05;
      }
      const animSmooth = 1 - Math.exp(-12 * dt);
      p.lean = lerp(p.lean, targetLean, animSmooth);
      p.speedNorm = lerp(p.speedNorm, targetSpeedNorm, animSmooth);

      // Natural eye blink timer
      p.blinkTimer -= dt;
      if (p.blinkTimer <= 0) {
        p.blinking = !p.blinking;
        p.blinkTimer = p.blinking ? 0.13 : 2.5 + Math.random() * 2.6;
      }

      // Track exploration distance for score
      const dStart = Math.hypot(p.x, p.y);
      if (dStart > this.maxDistFromStart) {
        this.maxDistFromStart = dStart;
        this.distanceScore = Math.floor(this.maxDistFromStart / 14);
      }

      // Invulnerability timer
      p.invulnTimer = Math.max(0, p.invulnTimer - dt);

      // Water management: gradual environmental drain + oasis refill + flask storage
      if (p.inOasis) {
        const refillRate = 24;
        p.waterRate = refillRate;
        const prev = Math.floor(p.water);
        if (p.water < 100) {
          p.water = Math.min(100, p.water + refillRate * dt);
          if (p.water >= 38) p.lowWaterWarned = false;
        } else if (p.flasks < p.maxFlasks) {
          p.flaskRefillTimer += dt;
          if (p.flaskRefillTimer >= 1.8) {
            p.flaskRefillTimer = 0;
            p.flasks += 1;
            this.fx.spawnBurst(p.x, p.y, 12, '#7dd3fc', 30, 90, 2, 4.5, 0.25, 0.55);
            this.fx.spawnPopup(p.x, p.y - 26, 'Flask Refilled!', '#bae6fd');
            this.sound.pickupWater();
          }
        }
        p.health = Math.min(100, p.health + 4 * dt);
        if ((prev < 100 || p.flasks < p.maxFlasks) && Math.random() < 0.18) {
          this.fx.spawnBurst(p.x, p.y, 1, '#7dd3fc', 15, 40, 2, 4, 0.3, 0.5);
        }
      } else {
        p.flaskRefillTimer = 0;
        let drain = 1.45 + sunHeat * 2.2;
        if (wantsSprint) drain += 1.55;
        if (p.sheltered) drain *= 0.35;
        if (this.stormState === 'active' && !p.sheltered) drain += 1.9;
        p.waterRate = -drain;
        p.water = Math.max(0, p.water - drain * dt);

        if (p.water < 32 && !p.lowWaterWarned) {
          p.lowWaterWarned = true;
          const hint = p.flasks > 0 ? 'Low Water! Press E to Drink' : 'Low Water! Seek the Oasis!';
          this.fx.spawnPopup(p.x, p.y - 34, hint, '#fbbf24');
        }
      }

      // Periodically respawn fresh water drops inside the canvas dunes
      this.waterSpawnTimer -= dt;
      if (this.waterSpawnTimer <= 0) {
        this.waterSpawnTimer = 11.5;
        const bounds = this._getCanvasPlayBounds();
        let visibleWater = 0;
        for (const ch of chunks) {
          for (const item of ch.pickups) {
            if (item.type === 'water' && item.x >= bounds.minX && item.x <= bounds.maxX && item.y >= bounds.minY && item.y <= bounds.maxY) {
              visibleWater += 1;
            }
          }
        }
        for (const item of this.dynamicPickups) {
          if (item.type === 'water') visibleWater += 1;
        }
        if (visibleWater < 2) {
          this._spawnFreshWaterDrop(chunks);
        }
      }

      // Collect dynamic water pickups
      for (let i = this.dynamicPickups.length - 1; i >= 0; i--) {
        const item = this.dynamicPickups[i];
        item.phase += dt * 3;
        if (distSq(p.x, p.y, item.x, item.y) < (p.r + item.r + 6) ** 2) {
          this.dynamicPickups.splice(i, 1);
          this._collectPickup(item);
        }
      }

      // Health drain from dehydration or exposed sandstorm
      if (p.water <= 0) {
        p.health -= 7.5 * dt;
        if (p.health <= 0) {
          this.endGame('Succumbed to Dehydration');
          return;
        }
      }
      if (this.stormState === 'active' && !p.sheltered) {
        p.health -= 3.2 * dt;
        if (p.health <= 0) {
          this.endGame('Lost in a Sandstorm');
          return;
        }
      }

      // Obstacle collisions & Pickups & Enemies
      for (const ch of chunks) {
        for (const ob of ch.obstacles) {
          const dx = p.x - ob.x;
          const dy = p.y - ob.y;
          const minD = p.r + ob.r;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD && d2 > 0.0001) {
            const d = Math.sqrt(d2);
            const nx = dx / d;
            const ny = dy / d;
            p.x = ob.x + nx * minD;
            p.y = ob.y + ny * minD;

            if (ob.kind === 'cactus' && p.invulnTimer <= 0) {
              this._damagePlayer(12, nx * 240, ny * 240, 'Pricked by Desert Cactus');
              if (this.state === 'gameover') return;
            }
          }
        }

        // Pickups
        for (let i = ch.pickups.length - 1; i >= 0; i--) {
          const item = ch.pickups[i];
          item.phase += dt * 3;
          if (distSq(p.x, p.y, item.x, item.y) < (p.r + item.r + 6) ** 2) {
            this.world.markCollected(item.id);
            ch.pickups.splice(i, 1);
            this._collectPickup(item);
          }
        }

        // Enemies
        for (const en of ch.enemies) {
          en.phase += dt * 4.5;
          const dx = p.x - en.x;
          const dy = p.y - en.y;
          const d = Math.hypot(dx, dy);

          if (en.type === 'scorpion') {
            if (d < 210 && !p.inOasis) {
              const chaseSpeed = 108;
              en.vx = lerp(en.vx, (dx / Math.max(1, d)) * chaseSpeed, 4 * dt);
              en.vy = lerp(en.vy, (dy / Math.max(1, d)) * chaseSpeed, 4 * dt);
            } else {
              en.patrolAngle += dt * 0.7;
              const tx = en.homeX + Math.cos(en.patrolAngle) * 75;
              const ty = en.homeY + Math.sin(en.patrolAngle * 1.3) * 55;
              const pdx = tx - en.x;
              const pdy = ty - en.y;
              const pd = Math.hypot(pdx, pdy) || 1;
              en.vx = lerp(en.vx, (pdx / pd) * 52, 3 * dt);
              en.vy = lerp(en.vy, (pdy / pd) * 52, 3 * dt);
            }
            en.x += en.vx * dt;
            en.y += en.vy * dt;
            if (Math.hypot(en.vx, en.vy) > 5) en.angle = Math.atan2(en.vy, en.vx);

            if (d < p.r + en.r && p.invulnTimer <= 0) {
              const nx = d > 0.01 ? dx / d : 1;
              const ny = d > 0.01 ? dy / d : 0;
              this._damagePlayer(18, nx * 270, ny * 270, 'Stung by a Desert Scorpion');
              if (this.state === 'gameover') return;
            }
          } else {
            // Dust devil drifts around home
            en.patrolAngle += dt * 0.5;
            const tx = en.homeX + Math.cos(en.patrolAngle) * 120;
            const ty = en.homeY + Math.sin(en.patrolAngle * 0.8) * 120;
            en.x = lerp(en.x, tx, 1.4 * dt);
            en.y = lerp(en.y, ty, 1.4 * dt);
            en.angle += dt * 5.2;

            if (d < 95 && d > 1) {
              const pull = (1 - d / 95) * 130;
              p.x += (-(dx / d) * 0.35 + -dy / d * 0.65) * pull * dt;
              p.y += (-(dy / d) * 0.35 + dx / d * 0.65) * pull * dt;
            }
            if (d < p.r + en.r - 2 && p.invulnTimer <= 0) {
              const nx = d > 0.01 ? dx / d : 1;
              const ny = d > 0.01 ? dy / d : 0;
              this._damagePlayer(10, nx * 290, ny * 290, 'Torn Apart by a Dust Devil');
              if (this.state === 'gameover') return;
            }
          }
        }
      }

      // Compute score
      this.score = Math.floor(this.survivalTime * 2) + this.distanceScore + this.relics * 100;

      // Gentle camera parallax follow keeps mountains alive while all 4 canvas edges remain reachable
      this.camera.follow(p.x * 0.08, p.y * 0.06, p.vx * 0.08, p.vy * 0.06, dt);
      this._clampPlayerToBounds(false);
      this.fx.update(dt);
      this._updateWindMotes(dt, 1);
      this._updateSkyLife(dt);
    }

    _damagePlayer(amount, knockX, knockY, reason) {
      const p = this.player;
      p.health = Math.max(0, p.health - amount);
      p.vx = knockX;
      p.vy = knockY;
      p.invulnTimer = 0.72;
      this.camera.shake(9);
      this.sound.hurt();
      this.fx.spawnBurst(p.x, p.y, 14, '#f87171', 50, 160, 2.5, 5.5, 0.25, 0.5);
      this.fx.spawnPopup(p.x, p.y - 20, `-${amount}`, '#fda4af');
      if (p.health <= 0) {
        this.endGame(reason);
      }
    }

    _syncHUD() {
      const p = this.player;
      const h = Math.round(p.health);
      const w = Math.round(p.water);
      const s = Math.round(p.stamina);

      this.ui.healthBar.style.width = `${h}%`;
      this.ui.waterBar.style.width = `${w}%`;
      this.ui.staminaBar.style.width = `${s}%`;
      this.ui.healthVal.textContent = String(h);
      this.ui.waterVal.textContent = String(w);
      this.ui.staminaVal.textContent = String(s);
      this.ui.healthRole.setAttribute('aria-valuenow', String(h));
      this.ui.waterRole.setAttribute('aria-valuenow', String(w));
      this.ui.staminaRole.setAttribute('aria-valuenow', String(s));

      // Live water meter state styling & drain/refill rate tag
      if (this.ui.waterBar && this.ui.waterPill && this.ui.waterRate) {
        if (p.inOasis) {
          this.ui.waterBar.className = 'bar-fill bar-water refill';
          this.ui.waterPill.className = 'stat-pill stat-pill-water refill';
          this.ui.waterRate.className = 'rate-tag refill';
          this.ui.waterRate.textContent = p.water < 100 ? `+${Math.round(p.waterRate)}/s` : (p.flasks < p.maxFlasks ? 'FLASK+' : 'FULL');
        } else {
          const isCritical = p.water < 25;
          const isWarn = p.water < 55;
          this.ui.waterBar.className = isCritical
            ? 'bar-fill bar-water critical'
            : isWarn
              ? 'bar-fill bar-water warn'
              : 'bar-fill bar-water';
          this.ui.waterPill.className = isCritical
            ? 'stat-pill stat-pill-water critical'
            : 'stat-pill stat-pill-water';
          if (p.sheltered) {
            this.ui.waterRate.className = 'rate-tag shelter';
            this.ui.waterRate.textContent = `${p.waterRate.toFixed(1)}/s`;
          } else if (p.waterRate < -3.2) {
            this.ui.waterRate.className = 'rate-tag heavy';
            this.ui.waterRate.textContent = `${p.waterRate.toFixed(1)}/s`;
          } else {
            this.ui.waterRate.className = 'rate-tag';
            this.ui.waterRate.textContent = `${p.waterRate.toFixed(1)}/s`;
          }
        }
      }
      if (this.ui.flaskCount && this.ui.flaskBtn) {
        this.ui.flaskCount.textContent = `${p.flasks}/${p.maxFlasks}`;
        const canDrink = p.flasks > 0 && p.water < 99;
        this.ui.flaskBtn.disabled = p.flasks <= 0;
        this.ui.flaskBtn.classList.toggle('ready-glow', canDrink && p.water < 45);
      }

      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;
      const isNight = dayPhase < 0.14 || dayPhase > 0.84;
      const dayNum = Math.floor(this.worldTime / this.dayDuration) + 1;
      this.ui.timeIcon.textContent = this.stormState === 'active' ? '🌪' : isNight ? '🌙' : '☀';
      this.ui.dayLabel.textContent = `Day ${dayNum}`;
      this.ui.scoreLabel.textContent = String(this.score);
      this.ui.relicLabel.textContent = String(this.relics);

      // Dynamic contextual alert badge
      const alert = this.ui.alertChip;
      if (this.stormState === 'active') {
        alert.textContent = p.sheltered ? 'Sheltered from Storm' : 'Sandstorm — Seek Shade!';
        alert.className = p.sheltered ? 'alert-chip shelter' : 'alert-chip';
      } else if (this.stormState === 'warning') {
        alert.textContent = 'Storm Approaching';
        alert.className = 'alert-chip';
      } else if (p.inOasis) {
        alert.textContent = 'Oasis — Refilling Water';
        alert.className = 'alert-chip shelter';
      } else if (p.sheltered) {
        alert.textContent = 'In Shade';
        alert.className = 'alert-chip shelter';
      } else if (p.water < 25) {
        alert.textContent = 'Low Hydration!';
        alert.className = 'alert-chip';
      } else {
        alert.className = 'alert-chip hidden';
      }
    }

    _updateDebug() {
      const p = this.player;
      const b = this.boundaryHit;
      const edges = [b.left && 'L', b.right && 'R', b.top && 'T', b.bottom && 'B'].filter(Boolean).join('') || 'clear';
      this.ui.debugBadge.textContent =
        `FPS: ${this.fps}  Anim: ${p.animState}  Bounds: ${edges}\n` +
        `Viewport: ${this.viewW}x${this.viewH} @${this.dpr.toFixed(1)}x\n` +
        `Zoom: ${this.camera.zoom.toFixed(2)}\n` +
        `Pos: ${Math.round(p.x)}, ${Math.round(p.y)}\n` +
        `Chunks: ${this.world.chunks.size}  Particles: ${this.fx.particles.length}`;
    }

    // -------------------------------------------------------------------------
    // Rendering Pipeline (Bright Sky + Layered Mountains + Golden Dune World)
    // -------------------------------------------------------------------------
    _render() {
      const ctx = this.ctx;
      const w = this.viewW;
      const h = this.viewH;
      const cam = this.camera;

      // Panoramic horizon height adapts smoothly to portrait & landscape screens
      const horizonY = Math.round(clamp(h * (w < h ? 0.24 : 0.27), 120, 250));
      const playOriginX = w / 2;
      const playOriginY = horizonY + (h - horizonY) * 0.52;
      this.horizonY = horizonY;
      this.playOriginY = playOriginY;

      // 1. Bright desert sky, sun/moon, clouds, and parallax mountain ranges
      this._renderSkyAndMountains(ctx, w, h, horizonY);

      // 2. Golden sunlit desert floor clipped smoothly below the horizon
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, horizonY - 2, w, h - horizonY + 4);
      ctx.clip();

      const sandBase = ctx.createLinearGradient(0, horizonY, 0, h);
      sandBase.addColorStop(0, '#f7d589');
      sandBase.addColorStop(0.28, '#edb862');
      sandBase.addColorStop(0.72, '#df9f49');
      sandBase.addColorStop(1, '#c88435');
      ctx.fillStyle = sandBase;
      ctx.fillRect(0, horizonY - 2, w, h - horizonY + 4);

      // Enter world space
      ctx.save();
      ctx.translate(playOriginX + cam.shakeX, playOriginY + cam.shakeY);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const halfWorldW = w / (2 * cam.zoom) + 140;
      const halfWorldH = (h - horizonY) / cam.zoom + 160;
      const radiusChunks = Math.max(1, Math.ceil(Math.max(halfWorldW, halfWorldH) / CHUNK_SIZE));
      const chunks = this.world.getActiveChunks(cam.x, cam.y, radiusChunks);

      // Golden sand dune crests & shadow troughs
      this._renderGroundDunes(ctx, cam.x, cam.y, halfWorldW, halfWorldH);

      // Ground details & oasis pools
      for (const ch of chunks) this._renderChunkGround(ctx, ch);

      // Footprints
      this.fx.renderFootprints(ctx);

      // Shade zones (soft cool shadows under rocks & oases)
      for (const ch of chunks) this._renderShadeZones(ctx, ch);

      // Collectibles (chunk items + respawned dynamic water drops)
      for (const ch of chunks) this._renderPickups(ctx, ch);
      if (this.dynamicPickups.length > 0) {
        this._renderPickups(ctx, { pickups: this.dynamicPickups });
      }

      // Enemies (scorpions below dust devils)
      for (const ch of chunks) this._renderEnemies(ctx, ch, 'scorpion');

      // Player (always rendered so the live idle animation shines on the menu too!)
      this._renderPlayer(ctx);

      // Subtle oasis direction pointer ring when water gets low
      if (this.state === 'playing' && this.player.water < 48 && !this.player.inOasis) {
        let nearestOasis = null;
        let bestD2 = Infinity;
        for (const ch of chunks) {
          for (const o of ch.oases) {
            const d2 = distSq(this.player.x, this.player.y, o.x, o.y);
            if (d2 < bestD2) {
              bestD2 = d2;
              nearestOasis = o;
            }
          }
        }
        if (nearestOasis && bestD2 > nearestOasis.r * nearestOasis.r) {
          const ang = Math.atan2(nearestOasis.y - this.player.y, nearestOasis.x - this.player.x);
          const pulse = 0.65 + 0.35 * Math.sin(this.elapsed * 5);
          ctx.save();
          ctx.translate(this.player.x + Math.cos(ang) * 40, this.player.y + Math.sin(ang) * 40);
          ctx.rotate(ang);
          ctx.fillStyle = `rgba(56, 189, 248, ${(0.85 * pulse).toFixed(3)})`;
          ctx.strokeStyle = `rgba(224, 242, 254, ${(0.9 * pulse).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(9, 0);
          ctx.lineTo(-5, -6);
          ctx.lineTo(-2, 0);
          ctx.lineTo(-5, 6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      // Obstacles (rocks, upright blooming cacti) & oasis palm canopies
      for (const ch of chunks) this._renderObstaclesAndPalms(ctx, ch);

      // Dust devils (above player)
      for (const ch of chunks) this._renderEnemies(ctx, ch, 'devil');

      // Particles & floating popups
      this.fx.renderParticles(ctx);
      this.fx.renderPopups(ctx);

      ctx.restore();

      // Soft golden atmospheric haze right where dunes meet the mountain horizon
      const mistGrad = ctx.createLinearGradient(0, horizonY - 2, 0, horizonY + 64);
      mistGrad.addColorStop(0, 'rgba(255, 232, 178, 0.72)');
      mistGrad.addColorStop(0.45, 'rgba(252, 218, 146, 0.25)');
      mistGrad.addColorStop(1, 'rgba(247, 213, 137, 0)');
      ctx.fillStyle = mistGrad;
      ctx.fillRect(0, horizonY - 2, w, 66);

      // Gentle drifting cloud shadows gliding across the sunlit golden dunes
      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;
      const shadowVis = clamp(1 - (Math.cos(dayPhase * Math.PI * 2) * 0.5 + 0.5) * 1.1, 0, 1) * (1 - this.stormIntensity * 0.7);
      if (shadowVis > 0.08) {
        ctx.fillStyle = `rgba(116, 68, 22, ${(0.07 * shadowVis).toFixed(3)})`;
        for (let i = 0; i < this.clouds.length; i += 2) {
          const c = this.clouds[i];
          const sx = (((c.x * 1.08 + 0.06) % 1.4) + 1.4) % 1.4 - 0.2;
          const sy = horizonY + 80 + ((i * 115) % Math.max(120, h - horizonY - 90));
          ctx.beginPath();
          ctx.ellipse(sx * w, sy, 120 * c.scale, 28 * c.scale, -0.08, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();

      // 3. Realistic optical horizon heat-wave mirage shimmer + screen-space atmosphere
      this._renderHeatWaveShimmer(ctx, w, h, horizonY);
      this._renderAtmosphere(ctx, w, h, playOriginX, playOriginY);
    }

    _renderSkyAndMountains(ctx, w, h, horizonY) {
      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;
      const nightFactor = clamp(Math.cos(dayPhase * Math.PI * 2) * 0.5 + 0.5, 0, 1);
      const dayFactor = clamp(1 - nightFactor * 1.15, 0, 1);
      const goldenFactor = clamp(
        Math.exp(-Math.pow((dayPhase - 0.76) / 0.1, 2)) + Math.exp(-Math.pow((dayPhase - 0.23) / 0.09, 2)),
        0,
        1
      );

      const mixColor = (c1, c2, t) => {
        const k = clamp(t, 0, 1);
        return `rgb(${Math.round(lerp(c1[0], c2[0], k))}, ${Math.round(lerp(c1[1], c2[1], k))}, ${Math.round(lerp(c1[2], c2[2], k))})`;
      };

      // Radiant bright blue sky during day → warm coral-gold at dusk/dawn → deep indigo at night
      let topRGB = [
        lerp(14, 34, dayFactor),
        lerp(24, 132, dayFactor),
        lerp(62, 224, dayFactor),
      ];
      let midRGB = [
        lerp(32, 108, dayFactor),
        lerp(44, 198, dayFactor),
        lerp(92, 248, dayFactor),
      ];
      let horRGB = [
        lerp(62, 255, dayFactor),
        lerp(56, 234, dayFactor),
        lerp(98, 178, dayFactor),
      ];

      // Golden hour warmth blend
      topRGB = [lerp(topRGB[0], 112, goldenFactor * 0.5), lerp(topRGB[1], 118, goldenFactor * 0.35), lerp(topRGB[2], 195, goldenFactor * 0.25)];
      midRGB = [lerp(midRGB[0], 244, goldenFactor * 0.55), lerp(midRGB[1], 162, goldenFactor * 0.4), lerp(midRGB[2], 122, goldenFactor * 0.3)];
      horRGB = [lerp(horRGB[0], 255, goldenFactor * 0.6), lerp(horRGB[1], 204, goldenFactor * 0.4), lerp(horRGB[2], 120, goldenFactor * 0.3)];

      const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY + 18);
      skyGrad.addColorStop(0, mixColor(topRGB, [186, 136, 78], this.stormIntensity * 0.55));
      skyGrad.addColorStop(0.58, mixColor(midRGB, [206, 152, 86], this.stormIntensity * 0.62));
      skyGrad.addColorStop(1, mixColor(horRGB, [218, 162, 92], this.stormIntensity * 0.68));
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, horizonY + 24);

      // Subtle stars at night
      if (nightFactor > 0.25) {
        const starAlpha = (nightFactor - 0.25) * (1 - this.stormIntensity) * 1.1;
        ctx.fillStyle = '#fff9db';
        for (const s of this.stars) {
          const twinkle = 0.55 + 0.45 * Math.sin(this.elapsed * 2.4 + s.phase);
          ctx.globalAlpha = clamp(starAlpha * twinkle, 0, 1);
          ctx.beginPath();
          ctx.arc(s.x * w, s.y * horizonY, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // Radiant Sun arcing across the bright sky (with crepuscular sunbeams!) & crescent moon at night
      const sunProgress = clamp((dayPhase - 0.16) / 0.68, 0, 1);
      const sunVisible = dayPhase > 0.14 && dayPhase < 0.86;
      this.sunScreen = { x: w * 0.5, y: horizonY * 0.35, visible: false, strength: 0 };
      if (sunVisible) {
        const sx = lerp(w * 0.16, w * 0.84, sunProgress);
        const sy = horizonY * (0.76 - Math.sin(sunProgress * Math.PI) * 0.52);
        const sunFade = clamp(1 - this.stormIntensity * 0.72, 0.2, 1);
        this.sunScreen = { x: sx, y: sy, visible: true, strength: sunFade * dayFactor };

        // Volumetric diagonal sunbeams / god rays fanning across the bright sky
        ctx.save();
        ctx.translate(sx, sy);
        const rayCount = 9;
        const rayLen = Math.max(w * 0.52, h * 0.65);
        for (let i = 0; i < rayCount; i++) {
          const baseA = (i / rayCount) * Math.PI * 2 + this.elapsed * 0.045;
          const shimmer = 0.55 + 0.45 * Math.sin(this.elapsed * 0.9 + i * 2.1);
          const spread = 0.055 + (i % 2) * 0.025;
          const rayGrad = ctx.createRadialGradient(0, 0, 14, 0, 0, rayLen);
          rayGrad.addColorStop(0, `rgba(255, 246, 198, ${(0.2 * sunFade * shimmer).toFixed(3)})`);
          rayGrad.addColorStop(0.42, `rgba(255, 228, 148, ${(0.085 * sunFade * shimmer).toFixed(3)})`);
          rayGrad.addColorStop(1, 'rgba(255, 228, 148, 0)');
          ctx.fillStyle = rayGrad;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, rayLen, baseA - spread, baseA + spread);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Outer radiant halo
        const halo = ctx.createRadialGradient(sx, sy, 12, sx, sy, horizonY * 0.92);
        halo.addColorStop(0, `rgba(255, 252, 224, ${(0.92 * sunFade).toFixed(3)})`);
        halo.addColorStop(0.22, `rgba(255, 232, 152, ${(0.48 * sunFade).toFixed(3)})`);
        halo.addColorStop(0.55, `rgba(255, 206, 118, ${(0.18 * sunFade).toFixed(3)})`);
        halo.addColorStop(1, 'rgba(255, 206, 118, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(sx, sy, horizonY * 0.92, 0, Math.PI * 2);
        ctx.fill();

        // Crisp glowing sun disc
        ctx.fillStyle = `rgba(255, 252, 228, ${(0.98 * sunFade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, clamp(horizonY * 0.15, 18, 32), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Crescent Moon at night
        const mx = w * 0.72;
        const my = horizonY * 0.34;
        const mr = clamp(horizonY * 0.11, 12, 22);
        ctx.fillStyle = 'rgba(236, 245, 255, 0.9)';
        ctx.beginPath();
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = mixColor(topRGB, midRGB, 0.35);
        ctx.beginPath();
        ctx.arc(mx + mr * 0.42, my - mr * 0.16, mr * 0.86, 0, Math.PI * 2);
        ctx.fill();
      }

      // High-altitude wispy cirrus cloud streaks
      const cirrusAlpha = lerp(0.08, 0.42, dayFactor) * (1 - this.stormIntensity * 0.65);
      ctx.lineCap = 'round';
      for (const cc of this.cirrusClouds) {
        const cx = (((cc.x - this.camera.x * 0.00002) % 1.5) + 1.5) % 1.5 - 0.25;
        const x = cx * w;
        const y = cc.y * horizonY;
        const len = cc.len * w;
        ctx.strokeStyle = goldenFactor > 0.35
          ? `rgba(255, 214, 170, ${(cc.alpha * cirrusAlpha * 1.4).toFixed(3)})`
          : `rgba(255, 255, 255, ${(cc.alpha * cirrusAlpha * 1.6).toFixed(3)})`;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + len * 0.5, y - 5, x + len, y + 2);
        ctx.stroke();
      }

      // Sculpted volumetric drifting cumulus clouds (sunlit top + shaded underside!)
      const cloudVis = lerp(0.24, 0.86, dayFactor) * (1 - this.stormIntensity * 0.48);
      const topColor = goldenFactor > 0.32
        ? `rgba(255, 232, 198, ${cloudVis.toFixed(3)})`
        : `rgba(255, 255, 255, ${cloudVis.toFixed(3)})`;
      const baseColor = goldenFactor > 0.32
        ? `rgba(226, 152, 128, ${(cloudVis * 0.72).toFixed(3)})`
        : `rgba(176, 214, 244, ${(cloudVis * 0.68).toFixed(3)})`;

      for (const c of this.clouds) {
        const cx = (((c.x - this.camera.x * 0.000045) % 1.48) + 1.48) % 1.48 - 0.24;
        const x = cx * w;
        const puffBob = Math.sin(c.phase) * 2.2;
        const y = c.y * horizonY + puffBob;
        const sc = c.scale * clamp(horizonY / 190, 0.72, 1.24);

        // Cool soft underside shadow layer
        ctx.fillStyle = baseColor;
        ctx.beginPath();
        ctx.arc(x, y + 4 * sc, 15.5 * sc, 0, Math.PI * 2);
        ctx.arc(x + 19 * sc, y + 1 * sc, 19 * sc, 0, Math.PI * 2);
        ctx.arc(x + 42 * sc, y + 3 * sc, 16 * sc, 0, Math.PI * 2);
        ctx.arc(x + 56 * sc, y + 7 * sc, 11.5 * sc, 0, Math.PI * 2);
        ctx.arc(x - 16 * sc, y + 7 * sc, 10.5 * sc, 0, Math.PI * 2);
        ctx.fill();

        // Bright sunlit crown puffs
        ctx.fillStyle = topColor;
        ctx.beginPath();
        ctx.arc(x, y, 16 * sc, 0, Math.PI * 2);
        ctx.arc(x + 18 * sc, y - 7 * sc, 21.5 * sc, 0, Math.PI * 2);
        ctx.arc(x + 41 * sc, y - 3 * sc, 17 * sc, 0, Math.PI * 2);
        ctx.arc(x + 55 * sc, y + 3 * sc, 12 * sc, 0, Math.PI * 2);
        ctx.arc(x - 15 * sc, y + 3 * sc, 11 * sc, 0, Math.PI * 2);
        ctx.fill();
      }

      // Distant soaring desert birds
      if (dayFactor > 0.35 && this.stormIntensity < 0.4) {
        ctx.strokeStyle = 'rgba(72, 48, 34, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        for (const b of this.birds) {
          const bx = b.x * w;
          const by = b.y * horizonY + Math.sin(b.phase * 0.5) * 4;
          const flap = Math.sin(b.phase) * 4.5;
          ctx.beginPath();
          ctx.moveTo(bx - 7, by - flap);
          ctx.quadraticCurveTo(bx - 3, by - 2, bx, by);
          ctx.quadraticCurveTo(bx + 3, by - 2, bx + 7, by - flap);
          ctx.stroke();
        }
      }

      // Parallax Mountain Range 1: Far hazy blue-violet peaks & mesas
      this._drawMountainLayer(
        ctx,
        w,
        horizonY,
        this.camera.x * 0.045,
        0.58,
        0.24,
        1.1,
        mixColor([72, 74, 112], [186, 152, 168], dayFactor),
        mixColor([102, 92, 130], [238, 198, 166], dayFactor),
        0.92
      );

      // Parallax Mountain Range 2: Warm sunlit terracotta desert ridges & flat-top mesas
      this._drawMountainLayer(
        ctx,
        w,
        horizonY + 2,
        this.camera.x * 0.095,
        0.4,
        0.2,
        2.3,
        mixColor([84, 52, 48], [198, 112, 68], dayFactor),
        mixColor([118, 72, 56], [244, 174, 108], dayFactor),
        0.98
      );

      // Parallax Mega-Dunes 3: Sweeping golden-amber rolling dunes meeting the world
      const duneShift = this.camera.x * 0.16;
      const duneBaseGrad = ctx.createLinearGradient(0, horizonY - 38, 0, horizonY + 12);
      duneBaseGrad.addColorStop(0, mixColor([112, 74, 42], [248, 206, 118], dayFactor));
      duneBaseGrad.addColorStop(1, mixColor([92, 58, 32], [242, 196, 110], dayFactor));
      ctx.fillStyle = duneBaseGrad;
      ctx.beginPath();
      ctx.moveTo(0, horizonY + 16);
      const step = 28;
      for (let x = 0; x <= w + step; x += step) {
        const wx = x + duneShift;
        const crest =
          Math.sin(wx * 0.0052) * horizonY * 0.13 +
          Math.sin(wx * 0.011 + 1.4) * horizonY * 0.055 +
          Math.cos(wx * 0.0028) * horizonY * 0.04;
        ctx.lineTo(x, horizonY - 12 - crest);
      }
      ctx.lineTo(w, horizonY + 16);
      ctx.closePath();
      ctx.fill();

      // Sunlit golden ridge highlight along the mega-dunes
      ctx.strokeStyle = `rgba(255, 240, 186, ${(0.25 + dayFactor * 0.55).toFixed(3)})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let x = 0; x <= w + step; x += step) {
        const wx = x + duneShift;
        const crest =
          Math.sin(wx * 0.0052) * horizonY * 0.13 +
          Math.sin(wx * 0.011 + 1.4) * horizonY * 0.055 +
          Math.cos(wx * 0.0028) * horizonY * 0.04;
        const y = horizonY - 12 - crest;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    _drawMountainLayer(ctx, w, horizonY, scrollX, heightRatio, ampRatio, freqMult, shadowColor, sunlitColor, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const step = 26;
      const pts = [];
      for (let x = -step; x <= w + step; x += step) {
        const wx = x + scrollX;
        let hNorm =
          Math.abs(Math.sin(wx * 0.0022 * freqMult + 0.6)) * 0.62 +
          Math.abs(Math.sin(wx * 0.0051 * freqMult + 2.1)) * 0.28 +
          Math.sin(wx * 0.0095 * freqMult) * 0.1;
        // Occasional classic desert flat-top mesa silhouette
        hNorm = Math.min(hNorm, 0.72);
        const y = horizonY - (horizonY * heightRatio * 0.22 + hNorm * horizonY * ampRatio * 2.2);
        pts.push({ x, y });
      }

      // Main silhouette
      ctx.fillStyle = shadowColor;
      ctx.beginPath();
      ctx.moveTo(0, horizonY + 12);
      for (const pt of pts) ctx.lineTo(pt.x, pt.y);
      ctx.lineTo(w, horizonY + 12);
      ctx.closePath();
      ctx.fill();

      // Sunlit west-facing mountain slopes (creates dramatic 3D ridge lighting!)
      ctx.fillStyle = sunlitColor;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (b.y < a.y) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.lineTo(b.x + 12, horizonY + 6);
          ctx.lineTo(a.x, horizonY + 6);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }

    _renderGroundDunes(ctx, cx, cy, hw, hh) {
      const band = 136;
      const startY = Math.floor((cy - hh) / band) * band;
      const endY = cy + hh;
      const leftX = cx - hw;
      const rightX = cx + hw;

      for (let y = startY; y <= endY; y += band) {
        // Warm amber shadow slope beneath each dune ridge
        ctx.fillStyle = 'rgba(182, 114, 38, 0.16)';
        ctx.beginPath();
        ctx.moveTo(leftX, y + 6);
        for (let x = leftX; x <= rightX + 140; x += 140) {
          const wave = Math.sin(x * 0.0042 + y * 0.011) * 28 + Math.cos(x * 0.009 - y * 0.004) * 9;
          ctx.lineTo(x, y + 6 + wave);
        }
        ctx.lineTo(rightX, y + 68);
        for (let x = rightX; x >= leftX - 140; x -= 140) {
          const wave = Math.sin(x * 0.0042 + y * 0.011) * 28 + Math.cos(x * 0.009 - y * 0.004) * 9;
          ctx.lineTo(x, y + 64 + wave);
        }
        ctx.closePath();
        ctx.fill();

        // Bright golden sunlit crest on top of each dune wave
        ctx.fillStyle = 'rgba(255, 232, 166, 0.28)';
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        for (let x = leftX; x <= rightX + 140; x += 140) {
          const wave = Math.sin(x * 0.0042 + y * 0.011) * 28 + Math.cos(x * 0.009 - y * 0.004) * 9;
          ctx.lineTo(x, y + wave);
        }
        ctx.lineTo(rightX, y + 26);
        for (let x = rightX; x >= leftX - 140; x -= 140) {
          const wave = Math.sin(x * 0.0042 + y * 0.011) * 28 + Math.cos(x * 0.009 - y * 0.004) * 9;
          ctx.lineTo(x, y + 24 + wave);
        }
        ctx.closePath();
        ctx.fill();

        // Crisp shimmering highlight ridge line
        ctx.strokeStyle = 'rgba(255, 245, 204, 0.36)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let x = leftX; x <= rightX + 140; x += 140) {
          const wave = Math.sin(x * 0.0042 + y * 0.011) * 28 + Math.cos(x * 0.009 - y * 0.004) * 9;
          if (x === leftX) ctx.moveTo(x, y + wave);
          else ctx.lineTo(x, y + wave);
        }
        ctx.stroke();
      }
    }

    _renderChunkGround(ctx, ch) {
      for (const d of ch.details) {
        ctx.save();
        ctx.translate(d.x, d.y);
        ctx.rotate(d.rot);
        if (d.kind === 'ripple') {
          ctx.strokeStyle = 'rgba(138, 82, 36, 0.16)';
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-d.w / 2, 0);
          ctx.quadraticCurveTo(0, -d.h, d.w / 2, 0);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(116, 108, 48, 0.55)';
          ctx.lineWidth = 2;
          for (let j = -1; j <= 1; j++) {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.quadraticCurveTo(j * 6, -9, j * 11, -14);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      for (const o of ch.oases) {
        // Lush grass rim
        const grassGrad = ctx.createRadialGradient(o.x, o.y, o.r * 0.4, o.x, o.y, o.r + 22);
        grassGrad.addColorStop(0, 'rgba(65, 134, 68, 0.85)');
        grassGrad.addColorStop(0.7, 'rgba(118, 154, 72, 0.65)');
        grassGrad.addColorStop(1, 'rgba(216, 161, 93, 0)');
        ctx.fillStyle = grassGrad;
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r + 22, 0, Math.PI * 2);
        ctx.fill();

        // Shimmering water pool
        const shimmer = Math.sin(this.elapsed * 2.5 + o.x * 0.01) * 2.5;
        const waterGrad = ctx.createRadialGradient(o.x - 10, o.y - 10, 6, o.x, o.y, o.r);
        waterGrad.addColorStop(0, '#7dd3fc');
        waterGrad.addColorStop(0.55, '#0ea5e9');
        waterGrad.addColorStop(1, '#0369a1');
        ctx.fillStyle = waterGrad;
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r - 4 + shimmer * 0.3, 0, Math.PI * 2);
        ctx.fill();

        // Subtle ripple ring
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.42)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(o.x, o.y, ((this.elapsed * 18) % (o.r - 12)) + 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    _renderShadeZones(ctx, ch) {
      ctx.fillStyle = 'rgba(42, 28, 18, 0.16)';
      for (const ob of ch.obstacles) {
        if (ob.kind === 'rock') {
          ctx.beginPath();
          ctx.arc(ob.x + 12, ob.y + 10, ob.shadeR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = 'rgba(18, 62, 52, 0.14)';
      for (const o of ch.oases) {
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.shadeR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderPickups(ctx, ch) {
      for (const item of ch.pickups) {
        const bob = Math.sin(item.phase) * 3.5;
        ctx.save();
        ctx.translate(item.x, item.y + bob);

        // Soft ground shadow
        ctx.fillStyle = 'rgba(30, 18, 10, 0.25)';
        ctx.beginPath();
        ctx.ellipse(0, 12 - bob * 0.6, 10, 4, 0, 0, Math.PI * 2);
        ctx.fill();

        if (item.type === 'water') {
          // Glowing blue canteen/drop
          ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
          ctx.beginPath();
          ctx.arc(0, 0, 18, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#0ea5e9';
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -13);
          ctx.quadraticCurveTo(11, 2, 0, 12);
          ctx.quadraticCurveTo(-11, 2, 0, -13);
          ctx.fill();
          ctx.stroke();
        } else if (item.type === 'food') {
          // Oasis fruit / supply pack
          ctx.fillStyle = 'rgba(74, 222, 128, 0.26)';
          ctx.beginPath();
          ctx.arc(0, 0, 18, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#22c55e';
          ctx.strokeStyle = '#dcfce7';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, 10, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#fff';
          ctx.fillRect(-2, -6, 4, 12);
          ctx.fillRect(-6, -2, 12, 4);
        } else {
          // Solar Relic diamond
          ctx.fillStyle = 'rgba(251, 191, 36, 0.34)';
          ctx.beginPath();
          ctx.arc(0, 0, 22 + Math.sin(item.phase * 1.5) * 2, 0, Math.PI * 2);
          ctx.fill();

          ctx.rotate(Math.sin(item.phase * 0.6) * 0.22);
          ctx.fillStyle = '#fbbf24';
          ctx.strokeStyle = '#fffbeb';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, -15);
          ctx.lineTo(12, 0);
          ctx.lineTo(0, 15);
          ctx.lineTo(-12, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderPlayer(ctx) {
      const p = this.player;
      const state = p.animState;
      const t = p.animTime;
      const facing = p.facing >= 0 ? 1 : -1;

      // Compute per-state kinematics (idle, walk, run, dash)
      let bobY = 0;
      let breath = 0;
      let legA = 0;
      let legB = 0;
      let liftA = 0;
      let liftB = 0;
      let armA = 0;
      let armB = 0;
      let armBend = 0;
      let headNod = 0;
      let scarfStretch = 1;
      let shadowScale = 1;

      if (state === 'idle') {
        breath = Math.sin(t) * 1.4;
        bobY = breath * 0.6;
        armA = Math.sin(t * 0.85) * 0.08 + 0.08;
        armB = -Math.sin(t * 0.85) * 0.06 - 0.06;
        headNod = Math.sin(t * 0.5) * 0.04;
        scarfStretch = 0.85 + this.stormIntensity * 0.9;
        shadowScale = 1 - breath * 0.025;
      } else if (state === 'walk') {
        const s = Math.sin(t);
        bobY = -Math.abs(s) * 2.8;
        legA = s * 0.52;
        legB = -s * 0.52;
        liftA = Math.max(0, Math.cos(t)) * 3.5;
        liftB = Math.max(0, -Math.cos(t)) * 3.5;
        armA = -s * 0.45;
        armB = s * 0.45;
        armBend = 0.25;
        headNod = Math.sin(t * 2) * 0.035;
        scarfStretch = 1.15;
        shadowScale = 0.95 + Math.abs(s) * 0.08;
      } else if (state === 'run') {
        const s = Math.sin(t);
        bobY = -Math.abs(s) * 5.2;
        legA = s * 0.92;
        legB = -s * 0.92;
        liftA = Math.max(0, Math.cos(t)) * 6.8;
        liftB = Math.max(0, -Math.cos(t)) * 6.8;
        armA = -s * 0.88;
        armB = s * 0.88;
        armBend = 0.85;
        headNod = Math.sin(t * 2) * 0.06;
        scarfStretch = 1.55;
        shadowScale = 0.84 + Math.abs(s) * 0.16;
      } else {
        // dash lunge
        bobY = -4.5;
        legA = 0.95;
        legB = -0.82;
        liftA = 5;
        liftB = 3;
        armA = -0.95;
        armB = 0.65;
        armBend = 0.7;
        headNod = 0.12;
        scarfStretch = 1.95;
        shadowScale = 0.78;
      }

      ctx.save();
      ctx.translate(p.x, p.y);

      if (p.invulnTimer > 0 && Math.floor(p.invulnTimer * 18) % 2 === 0) {
        ctx.globalAlpha = 0.55;
      }

      // Ground contact shadow (breathes/scales with jump height during run/walk!)
      ctx.fillStyle = 'rgba(72, 36, 12, 0.30)';
      ctx.beginPath();
      ctx.ellipse(0, 14, 15 * shadowScale, 6.2 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Speed streak lines behind explorer during dash
      if (state === 'dash') {
        ctx.strokeStyle = 'rgba(255, 245, 210, 0.78)';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.moveTo(-facing * 18, i * 9 - 2);
          ctx.lineTo(-facing * 42, i * 9 - 2);
          ctx.stroke();
        }
      }

      // Flip horizontally by facing direction
      ctx.scale(facing, 1);

      // Helper to draw a capsule limb with dark outline for crisp readability
      const drawBootLeg = (hipX, angle, lift, shadeColor, bootColor) => {
        ctx.save();
        ctx.translate(hipX, 1 + bobY * 0.5);
        ctx.rotate(angle);
        // Trousers / leg
        ctx.strokeStyle = '#3b2416';
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 10 - lift * 0.45);
        ctx.stroke();

        ctx.strokeStyle = shadeColor;
        ctx.lineWidth = 5.6;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 10 - lift * 0.45);
        ctx.stroke();

        // Leather explorer boot
        const footY = 12 - lift * 0.55;
        ctx.fillStyle = bootColor;
        ctx.strokeStyle = '#24140b';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-3.8, footY - 2.2, 9.5, 5.2, 2.6);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      };

      const drawArm = (shX, shY, angle, bend, sleeveColor, skinColor) => {
        ctx.save();
        ctx.translate(shX, shY);
        ctx.rotate(angle);
        // Upper arm
        const elbowX = 0;
        const elbowY = 8;
        const handX = Math.sin(bend) * 7.5;
        const handY = elbowY + Math.cos(bend) * 5.2;

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#3b2416';
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(elbowX, elbowY);
        ctx.lineTo(handX, handY);
        ctx.stroke();

        ctx.strokeStyle = sleeveColor;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(elbowX, elbowY);
        ctx.lineTo(handX * 0.72, elbowY + (handY - elbowY) * 0.72);
        ctx.stroke();

        // Hand
        ctx.fillStyle = skinColor;
        ctx.beginPath();
        ctx.arc(handX, handY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      // Body root with dynamic forward lean
      ctx.save();
      ctx.translate(0, bobY);
      ctx.rotate(p.lean);

      // 1. Back leg (slightly darker for 2.5D depth)
      drawBootLeg(-3.5, legB, liftB, '#7c5333', '#4a2b18');

      // 2. Back arm
      drawArm(4.5, -8, armB, armBend, '#d6b687', '#eab689');

      // 3. Flowing multi-segment crimson desert scarf behind neck
      const sf1 = Math.sin(p.scarfPhase) * (3.2 + p.speedNorm * 2.5);
      const sf2 = Math.sin(p.scarfPhase - 1.4) * (5 + p.speedNorm * 3.8);
      ctx.strokeStyle = '#7f1d1d';
      ctx.lineWidth = 7.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4, -12);
      ctx.quadraticCurveTo(-13 * scarfStretch, -12 + sf1, -24 * scarfStretch, -9 + sf2);
      ctx.stroke();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 4.8;
      ctx.beginPath();
      ctx.moveTo(-4, -12);
      ctx.quadraticCurveTo(-13 * scarfStretch, -12 + sf1, -24 * scarfStretch, -9 + sf2);
      ctx.stroke();

      // 4. Canvas explorer backpack & rolled blanket
      ctx.fillStyle = '#8b5a2b';
      ctx.strokeStyle = '#3b2416';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-14.5, -10.5, 9.5, 13.5, 3.5);
      ctx.fill();
      ctx.stroke();
      // Bedroll on top of backpack
      ctx.fillStyle = '#d97706';
      ctx.beginPath();
      ctx.roundRect(-15, -14, 10, 4.8, 2.2);
      ctx.fill();
      ctx.stroke();

      // 5. Front leg
      drawBootLeg(3.5, legA, liftA, '#a16e45', '#5c361d');

      // 6. Torso / expedition linen tunic
      ctx.fillStyle = '#f5e4c3';
      ctx.strokeStyle = '#3b2416';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-7.5, -12 - breath * 0.3, 15, 16.5 + breath * 0.3, 6);
      ctx.fill();
      ctx.stroke();

      // Leather belt & cross-chest strap
      ctx.fillStyle = '#6d3c1f';
      ctx.fillRect(-7.2, -0.5, 14.4, 3.2);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(0.5, -0.9, 3.6, 4);
      ctx.strokeStyle = '#6d3c1f';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-6, -11);
      ctx.lineTo(5.5, -0.5);
      ctx.stroke();

      // Scarf collar wrap
      ctx.fillStyle = '#dc2626';
      ctx.strokeStyle = '#7f1d1d';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-7.5, -14, 15, 4.8, 2.4);
      ctx.fill();
      ctx.stroke();

      // 7. Head & expressive face (with natural eye blink!)
      ctx.save();
      ctx.translate(0.5, -19.5 - breath * 0.25);
      ctx.rotate(headNod);

      ctx.fillStyle = '#f3c396';
      ctx.strokeStyle = '#3b2416';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, 8.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Eyes (blink smoothly during idle/walk/run)
      if (p.blinking) {
        ctx.strokeStyle = '#2d1c12';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(2.4, -0.5);
        ctx.lineTo(5.8, -0.5);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#23160f';
        ctx.beginPath();
        ctx.arc(4.2, -0.6, 1.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(4.6, -1.1, 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      // Rosy sun-kissed cheek
      ctx.fillStyle = 'rgba(239, 108, 76, 0.34)';
      ctx.beginPath();
      ctx.ellipse(2.2, 2.8, 2.2, 1.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // 8. Wide-brimmed desert explorer hat with leather band & gold badge
      ctx.save();
      ctx.translate(-0.5, -5.2 - Math.abs(bobY) * 0.14);
      ctx.rotate(-p.lean * 0.25);
      // Brim
      ctx.fillStyle = '#d4a359';
      ctx.strokeStyle = '#4a2c12';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(0, 1.8, 13.8, 4.4, -0.04, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Crown
      ctx.fillStyle = '#e5b86e';
      ctx.beginPath();
      ctx.moveTo(-7.2, 1.4);
      ctx.quadraticCurveTo(-6.8, -8.5, 0, -8.5);
      ctx.quadraticCurveTo(6.8, -8.5, 7.2, 1.4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Hat band & buckle
      ctx.fillStyle = '#6d3c1f';
      ctx.fillRect(-7, -1.4, 14, 2.9);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(1.5, -1.8, 3.2, 3.6);
      ctx.restore();

      ctx.restore(); // head

      // 9. Front arm (drawn over torso for clear swinging motion)
      drawArm(-2.5, -7.5, armA, armBend, '#f5e4c3', '#f3c396');

      ctx.restore(); // body root
      ctx.restore(); // player transform
    }

    _renderObstaclesAndPalms(ctx, ch) {
      for (const ob of ch.obstacles) {
        ctx.save();
        ctx.translate(ob.x, ob.y);
        if (ob.kind === 'rock') {
          // Layered sandstone mesa boulder with warm sunlit top & cast shadow
          ctx.fillStyle = 'rgba(84, 44, 14, 0.26)';
          ctx.beginPath();
          ctx.ellipse(10, 11, ob.r * 1.15, ob.r * 0.78, 0.14, 0, Math.PI * 2);
          ctx.fill();

          const pts = 7;
          const buildPoly = (scale, ox, oy) => {
            ctx.beginPath();
            for (let i = 0; i < pts; i++) {
              const a = (i / pts) * Math.PI * 2 + ob.seed * 6;
              const rad = ob.r * scale * (0.84 + 0.22 * Math.sin(i * 2.3 + ob.seed * 10));
              const px = ox + Math.cos(a) * rad;
              const py = oy + Math.sin(a) * rad * 0.86;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
          };

          // Terracotta base cliff
          buildPoly(1.0, 0, 2);
          ctx.fillStyle = '#a8572c';
          ctx.fill();
          ctx.strokeStyle = '#6c3416';
          ctx.lineWidth = 2.2;
          ctx.stroke();

          // Mid strata ridge
          buildPoly(0.84, -1, -5);
          ctx.fillStyle = '#c87139';
          ctx.fill();

          // Sunlit flat sandstone top
          buildPoly(0.62, -2.5, -10);
          ctx.fillStyle = '#e69b57';
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 232, 184, 0.35)';
          ctx.beginPath();
          ctx.arc(-ob.r * 0.18, -11, ob.r * 0.28, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // 2.5D Upright Desert Cactus (Saguaro or Prickly Pear)
          const variant = ob.variant || 'saguaro';
          // Directional cast shadow stretched from the bright sun
          ctx.fillStyle = 'rgba(92, 50, 16, 0.25)';
          ctx.beginPath();
          ctx.ellipse(14, 10, ob.r * 1.45, ob.r * 0.56, 0.28, 0, Math.PI * 2);
          ctx.fill();

          if (variant === 'pear') {
            // Prickly Pear pad cluster
            const pads = [
              { x: -10, y: -4, rx: 10, ry: 12, rot: -0.35 },
              { x: 10, y: -5, rx: 10, ry: 12, rot: 0.38 },
              { x: 0, y: -12, rx: 11, ry: 13, rot: 0 },
              { x: 0, y: 1, rx: 11, ry: 11, rot: 0.05 },
            ];
            for (const pad of pads) {
              ctx.save();
              ctx.translate(pad.x, pad.y);
              ctx.rotate(pad.rot);
              ctx.fillStyle = '#317d42';
              ctx.strokeStyle = '#1d4f28';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.ellipse(0, 0, pad.rx, pad.ry, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = 'rgba(134, 214, 128, 0.35)';
              ctx.beginPath();
              ctx.ellipse(-2.5, -3, pad.rx * 0.45, pad.ry * 0.48, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            if (ob.bloom) {
              ctx.fillStyle = ob.bloom;
              ctx.beginPath();
              ctx.arc(-8, -16, 4.2, 0, Math.PI * 2);
              ctx.arc(8, -15, 3.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#fef08a';
              ctx.beginPath();
              ctx.arc(-8, -16, 1.6, 0, Math.PI * 2);
              ctx.arc(8, -15, 1.4, 0, Math.PI * 2);
              ctx.fill();
            }
          } else {
            // Classic Tall Saguaro Cactus with curving arms & vertical ribs
            const h = ob.r * 2.5 + (ob.seed * 12);
            const trunkW = Math.max(9, ob.r * 0.62);
            const flip = ob.seed > 0.5 ? 1 : -1;

            // Left & right arms
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            const drawArm = (side, attachY, outX, upY) => {
              // Dark outline
              ctx.strokeStyle = '#1b4726';
              ctx.lineWidth = trunkW * 0.78 + 3.6;
              ctx.beginPath();
              ctx.moveTo(0, -attachY);
              ctx.quadraticCurveTo(side * outX, -attachY, side * outX, -attachY - upY);
              ctx.stroke();
              // Main sunlit green fill
              ctx.strokeStyle = '#2f7f42';
              ctx.lineWidth = trunkW * 0.78;
              ctx.beginPath();
              ctx.moveTo(0, -attachY);
              ctx.quadraticCurveTo(side * outX, -attachY, side * outX, -attachY - upY);
              ctx.stroke();
              // Bright highlight rib
              ctx.strokeStyle = '#5bb86b';
              ctx.lineWidth = 2.4;
              ctx.beginPath();
              ctx.moveTo(side * 2, -attachY - 1);
              ctx.quadraticCurveTo(side * (outX - 2), -attachY - 2, side * (outX - 2), -attachY - upY);
              ctx.stroke();
            };

            drawArm(-flip, h * 0.42, ob.r * 1.15, h * 0.28);
            drawArm(flip, h * 0.55, ob.r * 1.0, h * 0.22);

            // Main vertical trunk
            ctx.strokeStyle = '#1b4726';
            ctx.lineWidth = trunkW + 4;
            ctx.beginPath();
            ctx.moveTo(0, 4);
            ctx.lineTo(0, -h + 6);
            ctx.stroke();

            ctx.strokeStyle = '#2f7f42';
            ctx.lineWidth = trunkW;
            ctx.beginPath();
            ctx.moveTo(0, 4);
            ctx.lineTo(0, -h + 6);
            ctx.stroke();

            // Sunlit left rib highlight
            ctx.strokeStyle = '#62c272';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(-trunkW * 0.2, 2);
            ctx.lineTo(-trunkW * 0.2, -h + 8);
            ctx.stroke();

            // Blooming desert flower crown!
            if (ob.bloom) {
              ctx.fillStyle = ob.bloom;
              for (let p = 0; p < 5; p++) {
                const pa = (p / 5) * Math.PI * 2;
                ctx.beginPath();
                ctx.arc(Math.cos(pa) * 3.8, -h + 2 + Math.sin(pa) * 3.2, 3, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.fillStyle = '#fef08a';
              ctx.beginPath();
              ctx.arc(0, -h + 2, 2.4, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        ctx.restore();
      }

      // Oasis palm canopies around pool rim
      for (const o of ch.oases) {
        for (let i = 0; i < o.palms; i++) {
          const a = (i / o.palms) * Math.PI * 2 + 0.45;
          const px = o.x + Math.cos(a) * (o.r + 12);
          const py = o.y + Math.sin(a) * (o.r + 12);
          const sway = Math.sin(this.elapsed * 2 + i * 1.7) * 0.08 * (1 + this.stormIntensity * 2.5);

          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(sway);
          const fronds = 6;
          for (let f = 0; f < fronds; f++) {
            const fa = (f / fronds) * Math.PI * 2;
            ctx.save();
            ctx.rotate(fa);
            ctx.fillStyle = f % 2 === 0 ? '#15803d' : '#16a34a';
            ctx.beginPath();
            ctx.ellipse(16, 0, 17, 6.5, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          ctx.fillStyle = '#78350f';
          ctx.beginPath();
          ctx.arc(0, 0, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    _renderEnemies(ctx, ch, filterType) {
      for (const en of ch.enemies) {
        if (en.type !== filterType) continue;
        ctx.save();
        ctx.translate(en.x, en.y);
        ctx.rotate(en.angle);

        if (en.type === 'scorpion') {
          ctx.fillStyle = 'rgba(28, 16, 8, 0.3)';
          ctx.beginPath();
          ctx.ellipse(0, 4, 15, 10, 0, 0, Math.PI * 2);
          ctx.fill();

          // Legs
          ctx.strokeStyle = '#3b1d12';
          ctx.lineWidth = 2;
          for (let i = -1; i <= 1; i++) {
            const w = Math.sin(en.phase + i) * 2.2;
            ctx.beginPath();
            ctx.moveTo(i * 5, -5);
            ctx.lineTo(i * 5 + w, -15);
            ctx.moveTo(i * 5, 5);
            ctx.lineTo(i * 5 - w, 15);
            ctx.stroke();
          }

          // Pincers
          ctx.strokeStyle = '#5c1f16';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(10, -5);
          ctx.quadraticCurveTo(18, -11, 21, -5);
          ctx.moveTo(10, 5);
          ctx.quadraticCurveTo(18, 11, 21, 5);
          ctx.stroke();

          // Body
          ctx.fillStyle = '#6b2019';
          ctx.beginPath();
          ctx.ellipse(0, 0, 12, 7.5, 0, 0, Math.PI * 2);
          ctx.fill();

          // Curled tail & glowing stinger
          ctx.fillStyle = '#991b1b';
          ctx.beginPath();
          ctx.arc(-12, 0, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fb7185';
          ctx.beginPath();
          ctx.arc(-17, 0, 3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Swirling Dust Devil
          for (let ring = 3; ring >= 1; ring--) {
            ctx.strokeStyle = `rgba(180, 112, 52, ${(0.22 * ring).toFixed(2)})`;
            ctx.lineWidth = 5 + ring * 2;
            ctx.beginPath();
            const rr = en.r * (0.45 + ring * 0.32);
            ctx.arc(0, 0, rr, ring * 1.4, ring * 1.4 + Math.PI * 1.45);
            ctx.stroke();
          }
          ctx.fillStyle = 'rgba(120, 68, 28, 0.38)';
          ctx.beginPath();
          ctx.arc(0, 0, en.r * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _renderHeatWaveShimmer(ctx, w, h, horizonY) {
      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;
      const sunHeat = clamp(Math.sin((dayPhase - 0.15) * Math.PI * 1.45), 0, 1);
      const mirageStrength = clamp(sunHeat * 1.15 * (1 - this.stormIntensity * 0.65), 0, 1);
      if (mirageStrength < 0.08 || !this.shimmerCanvas || !this.shimmerCtx) return;

      // Optical pixel-wave distortion across the scorching horizon band
      const bandTop = Math.max(0, Math.round(horizonY - 26));
      const bandH = Math.min(78, h - bandTop);
      if (bandH <= 8) return;

      const sCanvas = this.shimmerCanvas;
      const sCtx = this.shimmerCtx;
      if (sCanvas.width !== this.canvas.width || sCanvas.height < Math.round(bandH * this.dpr)) {
        sCanvas.width = this.canvas.width;
        sCanvas.height = Math.round(bandH * this.dpr);
      }

      // Copy current horizon band into offscreen buffer (artifact-free across browsers)
      sCtx.clearRect(0, 0, sCanvas.width, sCanvas.height);
      sCtx.drawImage(
        this.canvas,
        0,
        bandTop * this.dpr,
        this.canvas.width,
        bandH * this.dpr,
        0,
        0,
        sCanvas.width,
        bandH * this.dpr
      );

      // Redraw horizontal slices with travelling sine-wave horizontal refraction
      const sliceH = 3;
      const ampBase = 1.6 + mirageStrength * 2.8;
      ctx.save();
      ctx.globalAlpha = 0.62 * mirageStrength;
      for (let sy = 0; sy < bandH; sy += sliceH) {
        const edgeFade = Math.sin((sy / bandH) * Math.PI); // 0 at top & bottom of band
        const wave =
          Math.sin(sy * 0.24 - this.elapsed * 6.2) * 0.65 +
          Math.sin(sy * 0.11 - this.elapsed * 3.8 + 1.4) * 0.35;
        const dx = wave * ampBase * edgeFade;
        const srcH = Math.min(sliceH, bandH - sy);
        ctx.drawImage(
          sCanvas,
          0,
          sy * this.dpr,
          sCanvas.width,
          srcH * this.dpr,
          dx,
          bandTop + sy,
          w,
          srcH
        );
      }
      ctx.restore();

      // Delicate rising thermal mirage ripples shimmering upward over the sunlit dunes
      ctx.save();
      ctx.lineCap = 'round';
      for (const hw of this.heatWaves) {
        const wx = hw.x * w;
        const wy = horizonY + hw.y * (h - horizonY) * 0.68;
        const ww = hw.w * w;
        const lifeFade = Math.sin(clamp(hw.y, 0, 1) * Math.PI);
        const alpha = mirageStrength * lifeFade * 0.14;
        if (alpha < 0.01) continue;
        ctx.strokeStyle = `rgba(255, 248, 214, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const t = i / 6;
          const px = wx + t * ww;
          const py = wy + Math.sin(t * Math.PI * 3 + hw.phase) * 3.2;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderAtmosphere(ctx, w, h, playOriginX = w / 2, playOriginY = h / 2) {
      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;

      // Calculate smooth night & golden-hour tint
      const nightFactor = clamp(Math.cos(dayPhase * Math.PI * 2) * 0.5 + 0.5, 0, 1);
      const duskFactor = Math.exp(-Math.pow((dayPhase - 0.76) / 0.1, 2)) + Math.exp(-Math.pow((dayPhase - 0.23) / 0.09, 2));

      // Warm sunlight wash pooling across the golden dunes directly beneath the sun
      if (this.sunScreen && this.sunScreen.visible && this.sunScreen.strength > 0.1) {
        const sx = this.sunScreen.x;
        const sy = this.sunScreen.y;
        const strength = this.sunScreen.strength;

        const sunPool = ctx.createRadialGradient(sx, this.horizonY + 24, 18, sx, this.horizonY + 120, Math.max(w, h) * 0.58);
        sunPool.addColorStop(0, `rgba(255, 242, 184, ${(0.18 * strength).toFixed(3)})`);
        sunPool.addColorStop(0.45, `rgba(255, 218, 128, ${(0.07 * strength).toFixed(3)})`);
        sunPool.addColorStop(1, 'rgba(255, 218, 128, 0)');
        ctx.fillStyle = sunPool;
        ctx.fillRect(0, this.horizonY, w, h - this.horizonY);

        // Subtle atmospheric lens-flare bokeh orbs trailing opposite the sun
        const cx = w / 2;
        const cy = h * 0.45;
        const flares = [
          { t: 0.35, r: 16, col: '255, 238, 178' },
          { t: 0.72, r: 28, col: '255, 214, 146' },
          { t: 1.08, r: 12, col: '190, 236, 255' },
        ];
        for (const f of flares) {
          const fx = lerp(sx, cx + (cx - sx) * 0.55, f.t);
          const fy = lerp(sy, cy + (cy - sy) * 0.45, f.t);
          ctx.fillStyle = `rgba(${f.col}, ${(0.075 * strength).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(fx, fy, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (duskFactor > 0.08) {
        ctx.fillStyle = `rgba(235, 118, 32, ${(duskFactor * 0.14).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }

      // Cool indigo night overlay with warm lantern glow centered on player
      if (nightFactor > 0.18) {
        const px = (this.player.x - this.camera.x) * this.camera.zoom + playOriginX;
        const py = (this.player.y - this.camera.y) * this.camera.zoom + playOriginY;
        const lanternR = Math.min(w, h) * 0.42;
        const grad = ctx.createRadialGradient(px, py, lanternR * 0.12, px, py, lanternR * 1.35);
        const maxAlpha = (nightFactor - 0.18) * 0.68;
        grad.addColorStop(0, 'rgba(255, 200, 110, 0.06)');
        grad.addColorStop(0.55, `rgba(18, 22, 48, ${(maxAlpha * 0.55).toFixed(3)})`);
        grad.addColorStop(1, `rgba(12, 16, 38, ${maxAlpha.toFixed(3)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      // Sandstorm dust haze
      if (this.stormIntensity > 0.02) {
        ctx.fillStyle = `rgba(186, 118, 52, ${(this.stormIntensity * 0.46).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }

      // Ground-skimming blowing sand ribbons drifting organically across the dunes
      const playH = Math.max(120, h - this.horizonY);
      const ribbonBoost = 1 + this.stormIntensity * 1.9;
      ctx.lineCap = 'round';
      for (const r of this.sandRibbons) {
        const rx = r.x * w;
        const ry = this.horizonY + r.y * playH;
        const rw = r.w * w;
        const alpha = r.alpha * (0.55 + this.windGust * 0.35) * ribbonBoost;
        const rg = ctx.createLinearGradient(rx, ry, rx + rw, ry);
        rg.addColorStop(0, 'rgba(255, 232, 178, 0)');
        rg.addColorStop(0.45, `rgba(255, 226, 162, ${clamp(alpha, 0, 0.38).toFixed(3)})`);
        rg.addColorStop(1, 'rgba(255, 232, 178, 0)');
        ctx.strokeStyle = rg;
        ctx.lineWidth = 6 + this.stormIntensity * 12;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.bezierCurveTo(
          rx + rw * 0.33,
          ry + Math.sin(r.phase) * r.amp,
          rx + rw * 0.66,
          ry - Math.cos(r.phase * 0.85) * r.amp,
          rx + rw,
          ry + Math.sin(r.phase + 1.2) * r.amp * 0.6
        );
        ctx.stroke();
      }

      // Sunlit golden mica sand sparkles twinkling across the dunes during bright daylight
      const sparkleVis = clamp(1 - nightFactor * 1.2, 0, 1) * (1 - this.stormIntensity * 0.65);
      if (sparkleVis > 0.1) {
        for (const sp of this.sandSparkles) {
          const tw = Math.pow(Math.max(0, Math.sin(this.elapsed * sp.speed + sp.phase)), 6);
          if (tw < 0.08) continue;
          const sx = sp.x * w;
          const sy = this.horizonY + 12 + sp.y * (playH - 18);
          ctx.fillStyle = `rgba(255, 252, 226, ${(tw * sparkleVis * 0.85).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, sp.r * (0.6 + tw * 0.7), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Multi-layer blowing wind sand streaks & grains
      const moteCount = Math.min(this.windMotes.length, Math.floor(34 + this.stormIntensity * 51));
      const baseStreak = (4 + this.stormIntensity * 30) * (0.85 + this.windGust * 0.25);
      ctx.lineCap = 'round';
      for (let i = 0; i < moteCount; i++) {
        const m = this.windMotes[i];
        const depth = m.layer === 1 ? 1.4 : 0.85;
        const dx = Math.cos(this.windAngle) * baseStreak * depth;
        const dy = Math.sin(this.windAngle) * baseStreak * depth;
        const mx = m.x * w;
        const my = m.y * h;
        ctx.strokeStyle = `rgba(255, 240, 198, ${(m.alpha * (0.58 + this.stormIntensity * 1.4)).toFixed(3)})`;
        ctx.lineWidth = m.size * (m.layer === 1 ? 1.15 : 0.9);
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(mx + dx, my + dy);
        ctx.stroke();
      }

      // Subtle golden rim glow along any canvas edge the explorer touches
      const g = this.boundaryGlow;
      if (g.left > 0.04) {
        const lg = ctx.createLinearGradient(0, 0, 26, 0);
        lg.addColorStop(0, `rgba(255, 226, 146, ${(g.left * 0.55).toFixed(3)})`);
        lg.addColorStop(1, 'rgba(255, 226, 146, 0)');
        ctx.fillStyle = lg;
        ctx.fillRect(0, this.horizonY, 26, h - this.horizonY);
      }
      if (g.right > 0.04) {
        const rg = ctx.createLinearGradient(w, 0, w - 26, 0);
        rg.addColorStop(0, `rgba(255, 226, 146, ${(g.right * 0.55).toFixed(3)})`);
        rg.addColorStop(1, 'rgba(255, 226, 146, 0)');
        ctx.fillStyle = rg;
        ctx.fillRect(w - 26, this.horizonY, 26, h - this.horizonY);
      }
      if (g.top > 0.04) {
        const tg = ctx.createLinearGradient(0, this.horizonY, 0, this.horizonY + 24);
        tg.addColorStop(0, `rgba(255, 226, 146, ${(g.top * 0.55).toFixed(3)})`);
        tg.addColorStop(1, 'rgba(255, 226, 146, 0)');
        ctx.fillStyle = tg;
        ctx.fillRect(0, this.horizonY, w, 24);
      }
      if (g.bottom > 0.04) {
        const bg = ctx.createLinearGradient(0, h, 0, h - 24);
        bg.addColorStop(0, `rgba(255, 226, 146, ${(g.bottom * 0.55).toFixed(3)})`);
        bg.addColorStop(1, 'rgba(255, 226, 146, 0)');
        ctx.fillStyle = bg;
        ctx.fillRect(0, h - 24, w, 24);
      }

      // Subtle low hydration / damage vignette (keep bright daytime edges clean & sunny!)
      const dangerAlpha =
        this.state === 'playing'
          ? clamp((28 - this.player.water) / 28, 0, 1) * 0.34 + clamp((35 - this.player.health) / 35, 0, 1) * 0.26
          : 0;
      if (dangerAlpha > 0.03) {
        const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.72);
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(1, `rgba(155, 28, 28, ${(0.18 + dangerAlpha).toFixed(3)})`);
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      }
    }
  }

  // Boot engine once DOM is ready
  window.addEventListener('DOMContentLoaded', () => {
    window.__desertEngine = new DesertEngine();
  });
})();
