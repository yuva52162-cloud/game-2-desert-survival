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
        this.keys.add(code);
      });

      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.code);
      });

      window.addEventListener('blur', () => {
        this.keys.clear();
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
      let x = 0;
      let y = 0;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;

      if (x === 0 && y === 0) {
        x = this.joyVec.x;
        y = this.joyVec.y;
      }

      const len = Math.hypot(x, y);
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

      // Guaranteed welcoming oasis near spawn
      if (isOrigin) {
        oases.push({
          id: 'oasis_origin',
          x: 190,
          y: -140,
          r: 68,
          shadeR: 120,
          palms: 3,
        });
        if (!this.collected.has('init_relic')) {
          pickups.push({ id: 'init_relic', type: 'relic', x: -165, y: -120, r: 15, phase: rng() * 6 });
        }
        if (!this.collected.has('init_water')) {
          pickups.push({ id: 'init_water', type: 'water', x: -120, y: 120, r: 14, phase: rng() * 6 });
        }
        obstacles.push({ kind: 'rock', x: -240, y: 40, r: 34, shadeR: 92, seed: rng() });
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

      const cactusCount = isOrigin ? 2 : Math.floor(randRange(rng, 3, 7));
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
        if (!overlap) obstacles.push({ kind: 'cactus', x, y, r, seed: rng() });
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

      // Ambient wind sand motes (screen-space)
      this.windMotes = Array.from({ length: 70 }, () => ({
        x: Math.random(),
        y: Math.random(),
        size: 1 + Math.random() * 2.2,
        speed: 0.4 + Math.random() * 1.1,
        alpha: 0.14 + Math.random() * 0.25,
      }));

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
        angle: -Math.PI / 4,
        health: 100,
        water: 100,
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

      // Time & weather
      this.dayDuration = 72; // seconds per full day/night cycle
      this.worldTime = this.dayDuration * 0.22; // start in crisp morning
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

      window.addEventListener('keydown', (e) => {
        if (e.code === 'KeyM') {
          this.sound.unlock();
          this.sound.toggleMute();
          this._updateMuteUI();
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
      this.worldTime += dt * 1.6;
      const orbitX = Math.cos(this.elapsed * 0.14) * 180;
      const orbitY = Math.sin(this.elapsed * 0.11) * 110;
      this.camera.follow(orbitX, orbitY, 0, 0, dt);
      this._updateWindMotes(dt, 0.65);
    }

    _updateWindMotes(dt, speedMult = 1) {
      const stormBoost = 1 + this.stormIntensity * 3.8;
      const vx = Math.cos(this.windAngle) * 0.14 * stormBoost * speedMult;
      const vy = Math.sin(this.windAngle) * 0.14 * stormBoost * speedMult;
      for (let i = 0; i < this.windMotes.length; i++) {
        const m = this.windMotes[i];
        m.x += vx * m.speed * dt;
        m.y += vy * m.speed * dt;
        if (m.x > 1.05) m.x -= 1.1;
        if (m.x < -0.05) m.x += 1.1;
        if (m.y > 1.05) m.y -= 1.1;
        if (m.y < -0.05) m.y += 1.1;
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
        const regen = move.mag < 0.1 ? 30 : 14;
        p.stamina = Math.min(100, p.stamina + regen * dt);
      }

      // Dash trigger
      p.dashCooldown = Math.max(0, p.dashCooldown - dt);
      if (this.input.consumeDash() && p.dashCooldown <= 0 && p.stamina >= 18) {
        p.stamina -= 18;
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
        const accel = 1 - Math.exp(-12 * dt);
        p.vx = lerp(p.vx, targetVx, accel);
        p.vy = lerp(p.vy, targetVy, accel);
      }

      // Sandstorm wind push when unsheltered
      if (this.stormIntensity > 0.3 && !p.sheltered) {
        const push = 58 * this.stormIntensity;
        p.vx += Math.cos(this.windAngle) * push * dt * 6;
        p.vy += Math.sin(this.windAngle) * push * dt * 6;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const actualSpeed = Math.hypot(p.vx, p.vy);
      if (actualSpeed > 22) {
        p.angle = Math.atan2(p.vy, p.vx);
        p.bobPhase += dt * (wantsSprint ? 15 : 10);
        p.stepDist += actualSpeed * dt;
        if (p.stepDist >= 26) {
          p.stepDist = 0;
          p.stepSide *= -1;
          const sideX = -Math.sin(p.angle) * 5 * p.stepSide;
          const sideY = Math.cos(p.angle) * 5 * p.stepSide;
          this.fx.spawnFootprint(p.x + sideX, p.y + sideY, p.angle);
        }
      }

      // Track exploration distance for score
      const dStart = Math.hypot(p.x, p.y);
      if (dStart > this.maxDistFromStart) {
        this.maxDistFromStart = dStart;
        this.distanceScore = Math.floor(this.maxDistFromStart / 14);
      }

      // Invulnerability timer
      p.invulnTimer = Math.max(0, p.invulnTimer - dt);

      // Oasis hydration restoration
      if (p.inOasis && p.water < 100) {
        const prev = Math.floor(p.water);
        p.water = Math.min(100, p.water + 22 * dt);
        p.health = Math.min(100, p.health + 4 * dt);
        if (prev < 100 && Math.random() < 0.16) {
          this.fx.spawnBurst(p.x, p.y, 1, '#7dd3fc', 15, 40, 2, 4, 0.3, 0.5);
        }
      } else {
        // Hydration drain scales with sun heat, sprinting, and shelter
        let drain = 1.65 + sunHeat * 2.1;
        if (wantsSprint) drain += 1.45;
        if (p.sheltered) drain *= 0.35;
        if (this.stormState === 'active' && !p.sheltered) drain += 1.8;
        p.water = Math.max(0, p.water - drain * dt);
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
            if (item.type === 'water') {
              p.water = Math.min(100, p.water + 34);
              this.fx.spawnBurst(item.x, item.y, 12, '#38bdf8', 40, 120, 2.5, 5, 0.3, 0.6);
              this.fx.spawnPopup(item.x, item.y - 16, '+34 Water', '#7dd3fc');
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

      // Update camera, effects, and wind
      this.camera.follow(p.x, p.y, p.vx, p.vy, dt);
      this.fx.update(dt);
      this._updateWindMotes(dt, 1);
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
      this.ui.debugBadge.textContent =
        `FPS: ${this.fps}\n` +
        `Viewport: ${this.viewW}x${this.viewH} @${this.dpr.toFixed(1)}x\n` +
        `Zoom: ${this.camera.zoom.toFixed(2)}\n` +
        `Pos: ${Math.round(p.x)}, ${Math.round(p.y)}\n` +
        `Chunks: ${this.world.chunks.size}  Particles: ${this.fx.particles.length}`;
    }

    // -------------------------------------------------------------------------
    // Rendering Pipeline
    // -------------------------------------------------------------------------
    _render() {
      const ctx = this.ctx;
      const w = this.viewW;
      const h = this.viewH;
      const cam = this.camera;

      // Base warm desert sand fill
      ctx.fillStyle = '#d8a15d';
      ctx.fillRect(0, 0, w, h);

      // Enter world space
      ctx.save();
      ctx.translate(w / 2 + cam.shakeX, h / 2 + cam.shakeY);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const halfWorldW = w / (2 * cam.zoom) + 120;
      const halfWorldH = h / (2 * cam.zoom) + 120;
      const radiusChunks = Math.max(1, Math.ceil(Math.max(halfWorldW, halfWorldH) / CHUNK_SIZE));
      const chunks = this.world.getActiveChunks(cam.x, cam.y, radiusChunks);

      // 1. Subtle sand dune background stripes
      this._renderGroundDunes(ctx, cam.x, cam.y, halfWorldW, halfWorldH);

      // 2. Ground details & oasis pools
      for (const ch of chunks) this._renderChunkGround(ctx, ch);

      // 3. Footprints
      this.fx.renderFootprints(ctx);

      // 4. Shade zones (soft cool shadows under rocks & oases)
      for (const ch of chunks) this._renderShadeZones(ctx, ch);

      // 5. Collectibles
      for (const ch of chunks) this._renderPickups(ctx, ch);

      // 6. Enemies (scorpions below dust devils)
      for (const ch of chunks) this._renderEnemies(ctx, ch, 'scorpion');

      // 7. Player
      if (this.state !== 'menu') this._renderPlayer(ctx);

      // 8. Obstacles (rocks, cacti) & oasis palm canopies
      for (const ch of chunks) this._renderObstaclesAndPalms(ctx, ch);

      // 9. Dust devils (above player)
      for (const ch of chunks) this._renderEnemies(ctx, ch, 'devil');

      // 10. Particles & floating popups
      this.fx.renderParticles(ctx);
      this.fx.renderPopups(ctx);

      ctx.restore();

      // 11. Screen-space atmosphere (day/night tint, sandstorm fog, wind motes, vignette)
      this._renderAtmosphere(ctx, w, h);
    }

    _renderGroundDunes(ctx, cx, cy, hw, hh) {
      const band = 140;
      const startY = Math.floor((cy - hh) / band) * band;
      const endY = cy + hh;
      const leftX = cx - hw;
      const rightX = cx + hw;

      ctx.fillStyle = 'rgba(246, 214, 155, 0.22)';
      for (let y = startY; y <= endY; y += band) {
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        for (let x = leftX; x <= rightX + 180; x += 180) {
          const wave = Math.sin(x * 0.0045 + y * 0.012) * 26;
          ctx.lineTo(x, y + wave);
        }
        ctx.lineTo(rightX, y + 66);
        for (let x = rightX; x >= leftX - 180; x -= 180) {
          const wave = Math.sin(x * 0.0045 + y * 0.012) * 26;
          ctx.lineTo(x, y + 60 + wave);
        }
        ctx.closePath();
        ctx.fill();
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
      ctx.save();
      ctx.translate(p.x, p.y);

      if (p.invulnTimer > 0 && Math.floor(p.invulnTimer * 18) % 2 === 0) {
        ctx.globalAlpha = 0.55;
      }

      // Shadow
      ctx.fillStyle = 'rgba(32, 18, 8, 0.32)';
      ctx.beginPath();
      ctx.ellipse(2, 10, 15, 8, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(p.angle);
      const bob = Math.sin(p.bobPhase) * 1.6;

      // Flowing desert scarf tail
      const flutter = Math.sin(this.elapsed * 12 + p.bobPhase) * 4;
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.moveTo(-4, -5);
      ctx.quadraticCurveTo(-18, -8 + flutter, -26, -2 + flutter * 0.8);
      ctx.lineTo(-22, 6 + flutter * 0.7);
      ctx.quadraticCurveTo(-14, 4, -4, 5);
      ctx.closePath();
      ctx.fill();

      // Cloak / shoulders
      ctx.fillStyle = '#78350f';
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(-2, bob * 0.3, 12, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Headwrap / turban
      ctx.fillStyle = '#f5e6c8';
      ctx.beginPath();
      ctx.arc(3, 0, 9.5, 0, Math.PI * 2);
      ctx.fill();

      // Scarf band & visor direction
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(2, 0, 9.2, -0.75, 0.75);
      ctx.lineTo(10, 0);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#1f2937';
      ctx.beginPath();
      ctx.arc(8.5, -2.5, 1.5, 0, Math.PI * 2);
      ctx.arc(8.5, 2.5, 1.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    _renderObstaclesAndPalms(ctx, ch) {
      for (const ob of ch.obstacles) {
        ctx.save();
        ctx.translate(ob.x, ob.y);
        if (ob.kind === 'rock') {
          // Sandstone boulder
          ctx.fillStyle = 'rgba(35, 20, 10, 0.3)';
          ctx.beginPath();
          ctx.ellipse(6, 8, ob.r * 1.02, ob.r * 0.88, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#9c5a34';
          ctx.strokeStyle = '#633419';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          const pts = 7;
          for (let i = 0; i < pts; i++) {
            const a = (i / pts) * Math.PI * 2 + ob.seed * 6;
            const rad = ob.r * (0.82 + 0.24 * Math.sin(i * 2.3 + ob.seed * 10));
            const px = Math.cos(a) * rad;
            const py = Math.sin(a) * rad;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Warm sunlit top highlight
          ctx.fillStyle = 'rgba(246, 204, 146, 0.32)';
          ctx.beginPath();
          ctx.arc(-ob.r * 0.24, -ob.r * 0.22, ob.r * 0.45, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Saguaro Cactus
          ctx.fillStyle = 'rgba(30, 18, 8, 0.28)';
          ctx.beginPath();
          ctx.ellipse(5, 7, ob.r * 1.1, ob.r * 0.72, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#2e6f40';
          ctx.strokeStyle = '#1b4326';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, ob.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Arms
          const armA = ob.seed * Math.PI * 2;
          for (let s = -1; s <= 1; s += 2) {
            const ax = Math.cos(armA + s * 1.5) * ob.r * 0.9;
            const ay = Math.sin(armA + s * 1.5) * ob.r * 0.9;
            ctx.beginPath();
            ctx.arc(ax, ay, ob.r * 0.48, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
          // Lighter ribs highlight
          ctx.fillStyle = '#53a665';
          ctx.beginPath();
          ctx.arc(-2, -2, ob.r * 0.42, 0, Math.PI * 2);
          ctx.fill();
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

    _renderAtmosphere(ctx, w, h) {
      const dayPhase = (this.worldTime % this.dayDuration) / this.dayDuration;

      // Calculate smooth night & golden-hour tint
      const nightFactor = clamp(Math.cos(dayPhase * Math.PI * 2) * 0.5 + 0.5, 0, 1);
      const duskFactor = Math.exp(-Math.pow((dayPhase - 0.78) / 0.11, 2)) + Math.exp(-Math.pow((dayPhase - 0.2) / 0.1, 2));

      if (duskFactor > 0.05) {
        ctx.fillStyle = `rgba(217, 94, 24, ${(duskFactor * 0.18).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }

      // Cool indigo night overlay with warm lantern glow centered on player
      if (nightFactor > 0.15) {
        const px = (this.player.x - this.camera.x) * this.camera.zoom + w / 2;
        const py = (this.player.y - this.camera.y) * this.camera.zoom + h / 2;
        const lanternR = Math.min(w, h) * 0.42;
        const grad = ctx.createRadialGradient(px, py, lanternR * 0.12, px, py, lanternR * 1.35);
        const maxAlpha = (nightFactor - 0.15) * 0.72;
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

      // Blowing wind sand motes
      const moteCount = Math.min(this.windMotes.length, Math.floor(28 + this.stormIntensity * 42));
      const streakLen = 4 + this.stormIntensity * 28;
      const dx = Math.cos(this.windAngle) * streakLen;
      const dy = Math.sin(this.windAngle) * streakLen;
      ctx.lineCap = 'round';
      for (let i = 0; i < moteCount; i++) {
        const m = this.windMotes[i];
        const mx = m.x * w;
        const my = m.y * h;
        ctx.strokeStyle = `rgba(255, 232, 186, ${(m.alpha * (0.6 + this.stormIntensity * 1.4)).toFixed(3)})`;
        ctx.lineWidth = m.size;
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(mx + dx, my + dy);
        ctx.stroke();
      }

      // Low hydration / damage vignette
      const dangerAlpha =
        this.state === 'playing'
          ? clamp((28 - this.player.water) / 28, 0, 1) * 0.32 + clamp((35 - this.player.health) / 35, 0, 1) * 0.25
          : 0;
      const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.72);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(
        1,
        dangerAlpha > 0.04
          ? `rgba(155, 28, 28, ${(0.22 + dangerAlpha).toFixed(3)})`
          : 'rgba(30, 16, 6, 0.28)'
      );
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // Boot engine once DOM is ready
  window.addEventListener('DOMContentLoaded', () => {
    window.__desertEngine = new DesertEngine();
  });
})();
