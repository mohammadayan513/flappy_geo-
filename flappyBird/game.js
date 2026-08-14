/* ==========================================================================
   Flappy Geo — original geometric Flappy-Bird-style game
   Pure HTML5 Canvas + vanilla JS. No external assets, no frameworks.
   ========================================================================== */

(() => {
  'use strict';

  /* ---------------------------------------------------------------------
     CONFIG
     --------------------------------------------------------------------- */
  const CONFIG = {
    width: 400,
    height: 600,
    gravity: 1400,          // px/s^2
    flapVelocity: -380,     // px/s (upward)
    maxFallSpeed: 620,      // px/s
    birdX: 110,
    birdRadius: 14,
    groundHeight: 80,
    pipeWidth: 62,
    pipeGapMin: 150,
    pipeGapMax: 170,
    pipeSpeed: 165,         // px/s
    pipeSpawnInterval: 1450, // ms
    bgSpeed: 30,
    groundStripeSpeed: 165,
  };

  const STORAGE_KEY = 'flappyGeoBestScore';

  /* ---------------------------------------------------------------------
     DOM references
     --------------------------------------------------------------------- */
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');

  const scoreDisplay = document.getElementById('score-display');
  const startScreen = document.getElementById('start-screen');
  const gameoverScreen = document.getElementById('gameover-screen');
  const startBtn = document.getElementById('start-btn');
  const restartBtn = document.getElementById('restart-btn');
  const finalScoreEl = document.getElementById('final-score');
  const bestScoreEl = document.getElementById('best-score');
  const startBestEl = document.getElementById('start-best');

  /* ---------------------------------------------------------------------
     Audio — synthesized with Web Audio API (no external files needed)
     --------------------------------------------------------------------- */
  const AudioFX = (() => {
    let ctxAudio = null;

    function ensureCtx() {
      if (!ctxAudio) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) ctxAudio = new AC();
      }
      if (ctxAudio && ctxAudio.state === 'suspended') {
        ctxAudio.resume();
      }
      return ctxAudio;
    }

    function tone(freq, duration, type = 'sine', startGain = 0.15, glideTo = null) {
      const ac = ensureCtx();
      if (!ac) return;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ac.currentTime);
      if (glideTo !== null) {
        osc.frequency.exponentialRampToValueAtTime(glideTo, ac.currentTime + duration);
      }
      gain.gain.setValueAtTime(startGain, ac.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start();
      osc.stop(ac.currentTime + duration);
    }

    return {
      unlock() { ensureCtx(); },
      flap() { tone(520, 0.09, 'square', 0.08, 700); },
      score() { tone(880, 0.12, 'triangle', 0.12, 1200); },
      hit() { tone(140, 0.35, 'sawtooth', 0.18, 60); },
      swoosh() { tone(300, 0.2, 'sine', 0.05, 120); },
    };
  })();

  /* ---------------------------------------------------------------------
     Utility
     --------------------------------------------------------------------- */
  const rand = (min, max) => Math.random() * (max - min) + min;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  function loadBest() {
    const v = parseInt(localStorage.getItem(STORAGE_KEY), 10);
    return Number.isFinite(v) ? v : 0;
  }
  function saveBest(v) {
    localStorage.setItem(STORAGE_KEY, String(v));
  }

  /* ---------------------------------------------------------------------
     Background — soft scrolling hills + drifting clouds (parallax)
     --------------------------------------------------------------------- */
  class Background {
    constructor() {
      this.hillOffset = 0;
      this.clouds = [];
      for (let i = 0; i < 5; i++) {
        this.clouds.push({
          x: rand(0, CONFIG.width),
          y: rand(30, 180),
          r: rand(16, 30),
          speed: rand(8, 18),
        });
      }
    }
    update(dt) {
      this.hillOffset = (this.hillOffset + CONFIG.bgSpeed * dt) % 80;
      for (const c of this.clouds) {
        c.x -= c.speed * dt;
        if (c.x < -50) {
          c.x = CONFIG.width + 50;
          c.y = rand(30, 180);
        }
      }
    }
    draw() {
      // Sky gradient
      const g = ctx.createLinearGradient(0, 0, 0, CONFIG.height);
      g.addColorStop(0, '#8fd6f0');
      g.addColorStop(1, '#c9ecf7');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, CONFIG.width, CONFIG.height);

      // Clouds
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (const c of this.clouds) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.arc(c.x + c.r * 0.8, c.y + 4, c.r * 0.7, 0, Math.PI * 2);
        ctx.arc(c.x - c.r * 0.8, c.y + 6, c.r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Distant hills (scrolling)
      ctx.fillStyle = '#a3ddb0';
      const hillY = CONFIG.height - CONFIG.groundHeight;
      ctx.beginPath();
      ctx.moveTo(-80, hillY);
      for (let x = -80; x <= CONFIG.width + 80; x += 40) {
        const off = x - this.hillOffset;
        const h = 18 * Math.sin(off / 40) + 10;
        ctx.lineTo(x, hillY - h);
      }
      ctx.lineTo(CONFIG.width + 80, hillY + 40);
      ctx.lineTo(-80, hillY + 40);
      ctx.closePath();
      ctx.fill();
    }
  }

  /* ---------------------------------------------------------------------
     Ground — scrolling striped strip at bottom, also the death boundary
     --------------------------------------------------------------------- */
  class Ground {
    constructor() {
      this.offset = 0;
    }
    update(dt) {
      this.offset = (this.offset + CONFIG.groundStripeSpeed * dt) % 28;
    }
    get topY() {
      return CONFIG.height - CONFIG.groundHeight;
    }
    draw() {
      const y = this.topY;
      ctx.fillStyle = '#deb887';
      ctx.fillRect(0, y, CONFIG.width, CONFIG.groundHeight);

      ctx.fillStyle = '#c9a066';
      for (let x = -28; x < CONFIG.width + 28; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x - this.offset, y);
        ctx.lineTo(x - this.offset + 14, y);
        ctx.lineTo(x - this.offset + 8, y + 10);
        ctx.lineTo(x - this.offset - 6, y + 10);
        ctx.closePath();
        ctx.fill();
      }

      ctx.fillStyle = '#8fbf5f';
      ctx.fillRect(0, y, CONFIG.width, 6);
    }
  }

  /* ---------------------------------------------------------------------
     Bird — original geometric design (circle body + triangle beak + wing)
     --------------------------------------------------------------------- */
  class Bird {
    constructor() {
      this.reset();
    }
    reset() {
      this.x = CONFIG.birdX;
      this.y = CONFIG.height / 2;
      this.vy = 0;
      this.rotation = 0;
      this.wingPhase = 0;
    }
    flap() {
      this.vy = CONFIG.flapVelocity;
    }
    update(dt) {
      this.vy += CONFIG.gravity * dt;
      this.vy = clamp(this.vy, CONFIG.flapVelocity, CONFIG.maxFallSpeed);
      this.y += this.vy * dt;
      // Rotation follows velocity: nose-up on flap, nose-down on fall
      const targetRot = clamp(this.vy / CONFIG.maxFallSpeed, -0.5, 1) * 0.9;
      this.rotation += (targetRot - this.rotation) * clamp(dt * 10, 0, 1);
      this.wingPhase += dt * 14;
    }
    draw() {
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.rotation);

      // Wing (flaps up/down using sine)
      const wingLift = Math.sin(this.wingPhase) * 6;
      ctx.fillStyle = '#f4a11d';
      ctx.beginPath();
      ctx.ellipse(-4, 2 + wingLift * 0.3, 9, 5, -0.3, 0, Math.PI * 2);
      ctx.fill();

      // Body
      const bodyGrad = ctx.createRadialGradient(-4, -4, 2, 0, 0, CONFIG.birdRadius + 2);
      bodyGrad.addColorStop(0, '#ffe08a');
      bodyGrad.addColorStop(1, '#ffc93c');
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, CONFIG.birdRadius + 2, CONFIG.birdRadius, 0, 0, Math.PI * 2);
      ctx.fill();

      // Eye
      ctx.fillStyle = '#1a1a1a';
      ctx.beginPath();
      ctx.arc(6, -5, 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Beak
      ctx.fillStyle = '#ef476f';
      ctx.beginPath();
      ctx.moveTo(CONFIG.birdRadius, -2);
      ctx.lineTo(CONFIG.birdRadius + 10, 1);
      ctx.lineTo(CONFIG.birdRadius, 5);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }
    get hitCircle() {
      return { x: this.x, y: this.y, r: CONFIG.birdRadius - 2 };
    }
  }

  /* ---------------------------------------------------------------------
     Pipes — pairs with random gap, move right-to-left
     --------------------------------------------------------------------- */
  class PipePair {
    constructor(x) {
      this.x = x;
      this.width = CONFIG.pipeWidth;
      const gap = rand(CONFIG.pipeGapMin, CONFIG.pipeGapMax);
      const margin = 60;
      const maxTop = CONFIG.height - CONFIG.groundHeight - margin - gap;
      this.gapTop = rand(margin, Math.max(margin, maxTop));
      this.gapHeight = gap;
      this.passed = false;
    }
    update(dt) {
      this.x -= CONFIG.pipeSpeed * dt;
    }
    get topRect() {
      return { x: this.x, y: 0, w: this.width, h: this.gapTop };
    }
    get bottomRect() {
      const y = this.gapTop + this.gapHeight;
      return { x: this.x, y, w: this.width, h: CONFIG.height - CONFIG.groundHeight - y };
    }
    offscreen() {
      return this.x + this.width < 0;
    }
    drawPipeSegment(x, y, w, h, flip) {
      const capH = 18;
      ctx.fillStyle = '#5fb85f';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#4a9c4a';
      ctx.fillRect(x, y, 5, h);

      // Cap
      const capY = flip ? y + h - capH : y;
      ctx.fillStyle = '#6fcf6f';
      ctx.fillRect(x - 4, capY, w + 8, capH);
      ctx.fillStyle = '#4a9c4a';
      ctx.fillRect(x - 4, capY, 5, capH);
      ctx.strokeStyle = 'rgba(0,0,0,0.15)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 4, capY, w + 8, capH);
    }
    draw() {
      const top = this.topRect;
      const bottom = this.bottomRect;
      this.drawPipeSegment(top.x, top.y, top.w, top.h, true);
      this.drawPipeSegment(bottom.x, bottom.y, bottom.w, bottom.h, false);
    }
  }

  /* ---------------------------------------------------------------------
     Particles — small puffs emitted on flap
     --------------------------------------------------------------------- */
  class ParticleSystem {
    constructor() {
      this.particles = [];
    }
    emit(x, y, count = 6) {
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x, y,
          vx: rand(-60, -10) - 20,
          vy: rand(-30, 30),
          r: rand(1.5, 3.5),
          life: rand(0.3, 0.6),
          age: 0,
        });
      }
    }
    update(dt) {
      for (const p of this.particles) {
        p.age += dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 40 * dt;
      }
      this.particles = this.particles.filter(p => p.age < p.life);
    }
    draw() {
      for (const p of this.particles) {
        const t = 1 - p.age / p.life;
        ctx.fillStyle = `rgba(255,255,255,${(0.6 * t).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * t, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /* ---------------------------------------------------------------------
     Collision helpers
     --------------------------------------------------------------------- */
  function circleRectCollide(circle, rect) {
    const closestX = clamp(circle.x, rect.x, rect.x + rect.w);
    const closestY = clamp(circle.y, rect.y, rect.y + rect.h);
    const dx = circle.x - closestX;
    const dy = circle.y - closestY;
    return (dx * dx + dy * dy) < (circle.r * circle.r);
  }

  /* ---------------------------------------------------------------------
     Main Game controller
     --------------------------------------------------------------------- */
  const Game = {
    state: 'start', // 'start' | 'playing' | 'gameover'
    bird: new Bird(),
    background: new Background(),
    ground: new Ground(),
    particles: new ParticleSystem(),
    pipes: [],
    score: 0,
    best: loadBest(),
    lastSpawn: 0,
    lastTime: 0,
    flashAlpha: 0,

    init() {
      startBestEl.textContent = this.best;
      bestScoreEl.textContent = this.best;
      this.bindInput();
      requestAnimationFrame(this.loop.bind(this));
    },

    bindInput() {
      const onFlapInput = (e) => {
        if (e) e.preventDefault();
        AudioFX.unlock();
        if (this.state === 'playing') {
          this.doFlap();
        }
      };

      // Keyboard
      window.addEventListener('keydown', (e) => {
        if (e.code === 'Space' || e.code === 'ArrowUp') {
          e.preventDefault();
          AudioFX.unlock();
          if (this.state === 'playing') this.doFlap();
        }
      }, { passive: false });

      // Mouse
      canvas.addEventListener('mousedown', (e) => {
        onFlapInput(e);
      });

      // Touch
      canvas.addEventListener('touchstart', (e) => {
        onFlapInput(e);
      }, { passive: false });

      // Prevent page scroll/zoom on mobile while interacting with game area
      document.getElementById('game-wrapper').addEventListener('touchmove', (e) => {
        e.preventDefault();
      }, { passive: false });

      // Buttons
      startBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        AudioFX.unlock();
        this.startGame();
      });
      restartBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        AudioFX.unlock();
        this.startGame();
      });
    },

    doFlap() {
      this.bird.flap();
      this.particles.emit(this.bird.x - 14, this.bird.y + 4);
      AudioFX.flap();
    },

    startGame() {
      this.state = 'playing';
      this.bird.reset();
      this.pipes = [];
      this.particles.particles = [];
      this.score = 0;
      this.lastSpawn = 0;
      this.flashAlpha = 0;
      scoreDisplay.textContent = '0';
      startScreen.classList.add('hidden');
      gameoverScreen.classList.add('hidden');
    },

    endGame() {
      if (this.state !== 'playing') return;
      this.state = 'gameover';
      AudioFX.hit();
      this.flashAlpha = 0.6;
      if (this.score > this.best) {
        this.best = this.score;
        saveBest(this.best);
      }
      finalScoreEl.textContent = this.score;
      bestScoreEl.textContent = this.best;
      setTimeout(() => {
        gameoverScreen.classList.remove('hidden');
      }, 400);
    },

    spawnPipeIfNeeded(dtMs, elapsed) {
      this.lastSpawn += dtMs;
      if (this.lastSpawn >= CONFIG.pipeSpawnInterval) {
        this.lastSpawn = 0;
        this.pipes.push(new PipePair(CONFIG.width + 20));
      }
    },

    updatePlaying(dt, dtMs) {
      this.bird.update(dt);
      this.background.update(dt);
      this.ground.update(dt);
      this.particles.update(dt);

      this.spawnPipeIfNeeded(dtMs);

      const hit = this.bird.hitCircle;

      for (const pipe of this.pipes) {
        pipe.update(dt);

        if (!pipe.passed && pipe.x + pipe.width < this.bird.x) {
          pipe.passed = true;
          this.score++;
          scoreDisplay.textContent = this.score;
          AudioFX.score();
        }

        if (circleRectCollide(hit, pipe.topRect) || circleRectCollide(hit, pipe.bottomRect)) {
          this.endGame();
        }
      }

      this.pipes = this.pipes.filter(p => !p.offscreen());

      // Ground / ceiling collision
      if (this.bird.y + CONFIG.birdRadius >= this.ground.topY) {
        this.bird.y = this.ground.topY - CONFIG.birdRadius;
        this.endGame();
      }
      if (this.bird.y - CONFIG.birdRadius <= 0) {
        this.bird.y = CONFIG.birdRadius;
        this.bird.vy = 0;
      }
    },

    updateGameover(dt) {
      // Let bird settle if still above ground; keep background/ground static-ish
      if (this.bird.y + CONFIG.birdRadius < this.ground.topY) {
        this.bird.vy += CONFIG.gravity * dt;
        this.bird.y += this.bird.vy * dt;
      }
      this.particles.update(dt);
      if (this.flashAlpha > 0) {
        this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.5);
      }
    },

    draw() {
      ctx.clearRect(0, 0, CONFIG.width, CONFIG.height);
      this.background.draw();

      for (const pipe of this.pipes) pipe.draw();

      this.particles.draw();
      this.ground.draw();

      if (this.state !== 'start') {
        this.bird.draw();
      } else {
        // gentle bob on start screen handled by CSS preview; still show bird on canvas
        this.bird.y = CONFIG.height / 2 + Math.sin(performance.now() / 300) * 10;
        this.bird.draw();
      }

      if (this.flashAlpha > 0) {
        ctx.fillStyle = `rgba(255,255,255,${this.flashAlpha})`;
        ctx.fillRect(0, 0, CONFIG.width, CONFIG.height);
      }
    },

    loop(timestamp) {
      if (!this.lastTime) this.lastTime = timestamp;
      const dtMs = Math.min(timestamp - this.lastTime, 40); // clamp to avoid huge jumps
      const dt = dtMs / 1000;
      this.lastTime = timestamp;

      if (this.state === 'playing') {
        this.updatePlaying(dt, dtMs);
      } else if (this.state === 'gameover') {
        this.updateGameover(dt);
      } else if (this.state === 'start') {
        this.background.update(dt);
        this.ground.update(dt);
      }

      this.draw();
      requestAnimationFrame(this.loop.bind(this));
    },
  };

  Game.init();
})();
