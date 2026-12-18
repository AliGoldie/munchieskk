import { useEffect, useRef, useState } from 'react';
import { X, Trophy, Flame, Volume2, VolumeX, Award } from 'lucide-react';
import { supabase } from '../config/supabase';
import { useAuth } from '../contexts/AuthContext';
import { isSoundMuted, setSoundMuted, playSfx, vibrate, createParticles, createShake, createMusic, SONGS } from '../utils/gameFx';
import GameTopScore from './GameTopScore';
import { DPad, StickZone } from './MunchManControls';
import MunchManRulesModal from './MunchManRulesModal';
import { LEVELS } from './munchManLevels';
import './MunchManModal.css';

// Share of the burgers on the maze you must eat to clear it: gentle on the first mazes, everything on the last.
const LEVEL_NEED = [0.8, 0.9, 1, 1];
const SWEEP_MS = 6000; // grace after the target is reached on mazes 1-2: eat the rest for a bonus
const SWEEP_BONUS = 300;

export default function MunchManModal({ isOpen, onClose }) {
  const { user, setUser } = useAuth();
  const canvasRef = useRef(null);

  // Game state
  const [gameStarted, setGameStarted] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [gameWon, setGameWon] = useState(false);
  const [gameReason, setGameReason] = useState(null); // 'time' or null
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [levelNum, setLevelNum] = useState(1);
  const [timerDisplay, setTimerDisplay] = useState('01:30');
  const [isUrgent, setIsUrgent] = useState(false);
  const [soundOn, setSoundOn] = useState(() => !isSoundMuted());

  // Daily play state
  const [streak, setStreak] = useState(0);
  const [checkingPlayStatus, setCheckingPlayStatus] = useState(true);

  // Rules modal state
  const [showRules, setShowRules] = useState(false);

  // Reward state
  const [rewardMsg, setRewardMsg] = useState(null);
  const [weekInfo, setWeekInfo] = useState(null);
  const [boostOffer, setBoostOffer] = useState(false); // sideways play: the boost button is on offer
  const [breakdown, setBreakdown] = useState(null);
  const [rankInfo, setRankInfo] = useState(null);

  const gameStateRef = useRef(null);
  const audioCtxRef = useRef(null);
  // The game loop is created once per open, so it reads the live sound setting through a ref.
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;
  const chompRef = useRef(0);
  const musicRef = useRef(null);

  // The game-loop effect below only re-runs on `isOpen` changes, so its closures
  // (endGame in particular) would otherwise see a stale `user` snapshot from
  // whenever the modal was opened. Keep a ref in sync so endGame always reads
  // the live value without needing to restart the game loop on every point change.
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Escape-to-close, matching the shared Modal component's default behavior.
  // Deferred while the rules sub-modal is open so Escape closes that first,
  // not both at once.
  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (e) => {
      if (e.key === 'Escape' && !showRules) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isOpen, showRules, onClose]);

  // Body scroll lock while open, matching the shared Modal component.
  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen]);

  // Sound Utility Functions (Web Audio API)
  const ensureAudio = () => {
    try {
      if (!audioCtxRef.current) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtxRef.current = new AC();
      }
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume();
      }
    } catch (err) {
      console.warn('Audio unavailable:', err);
    }
  };

  const tone = (freq, dur, type = 'square', vol = 0.12, delay = 0) => {
    if (!soundOnRef.current || !audioCtxRef.current) return;
    try {
      const t0 = audioCtxRef.current.currentTime + delay;
      const osc = audioCtxRef.current.createOscillator();
      const gain = audioCtxRef.current.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(audioCtxRef.current.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch (err) {}
  };

  const fx = (name, n) => playSfx(audioCtxRef.current, soundOnRef.current, name, n);
  const sfxEat = () => fx('chomp', chompRef.current++);
  const sfxPower = () => { tone(500, 0.08, 'triangle', 0.15, 0); tone(700, 0.08, 'triangle', 0.15, 0.08); tone(900, 0.12, 'triangle', 0.15, 0.16); };
  const sfxPowerSpawn = () => fx('bonus');
  const sfxGhostEaten = () => fx('ghost');
  const sfxHit = () => tone(140, 0.3, 'sawtooth', 0.2, 0);
  const sfxWin = () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, 'triangle', 0.15, i * 0.15));
  const sfxLose = () => [392, 330, 262].forEach((f, i) => tone(f, 0.25, 'sawtooth', 0.15, i * 0.2));
  const sfxTick = () => tone(1000, 0.08, 'square', 0.13, 0);

  const startMusic = () => {
    stopMusic();
    if (!musicRef.current) musicRef.current = createMusic(SONGS.munch);
    musicRef.current.start(audioCtxRef.current, () => soundOnRef.current && !!gameStateRef.current && gameStateRef.current.running);
  };

  const stopMusic = () => {
    if (musicRef.current) musicRef.current.stop();
  };

  // Check play status on open
  useEffect(() => {
    if (!isOpen) return;

    // Only the daily streak is read here. There is no daily play limit any more.
    const checkDailyStatus = async () => {
      setCheckingPlayStatus(true);
      if (!user) {
        setCheckingPlayStatus(false);
        return;
      }
      try {
        // Time-boxed so a hanging connection can never leave the modal on "Checking play status...".
        const { data, error } = await supabase
          .rpc('check_can_play_munchman')
          .abortSignal(AbortSignal.timeout(6000));
        if (error) throw error;
        if (data) setStreak(data.streak || 0);
      } catch (err) {
        console.error('Error checking daily play status:', err);
      } finally {
        setCheckingPlayStatus(false);
      }
    };

    checkDailyStatus();
  }, [isOpen, user]);

  // Setup Canvas & Game loop
  useEffect(() => {
    if (!isOpen) return;

    const COLS = 17;
    const ROWS = 15;
    const CELL = 24;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = COLS * CELL;
    canvas.height = ROWS * CELL;

    // Load T-Rex image sprite. This is a Munch-Man-only mascot redraw, kept
    // as its own file rather than overwriting /images/Trex.png -- that file
    // is also used by TrexRunnerModal, which isn't part of this restyle.
    const trexImg = new Image();
    trexImg.src = "/images/munchman_trex.png";

    // Ghost sprites, one per ghost identity. Only used for the normal
    // (non-scared) look -- the scared/blinking state stays procedurally
    // drawn (see drawGhosts) since that's a shared visual cue independent
    // of which ghost it is.
    const ghostSprites = {
      dill: new Image(),
      burger: new Image(),
      fries: new Image()
    };
    ghostSprites.dill.src = "/images/ghost_dill.png";
    ghostSprites.burger.src = "/images/ghost_burger.png";
    ghostSprites.fries.src = "/images/ghost_fries.png";

    // Maze background: the yellow T-Rex pattern, tiled via a canvas pattern
    // once loaded (built once on load rather than every frame -- createPattern
    // per-frame is wasteful and unnecessary since the image never changes).
    const patternImg = new Image();
    patternImg.src = "/images/trex_pattern.png";
    let mazePattern = null;
    patternImg.onload = () => {
      mazePattern = ctx.createPattern(patternImg, 'repeat');
    };

    // Four mazes (see munchManLevels.js). Clearing every dot and power-up moves the run on to the
    // next maze; the score, lives and clock carry over.
    const levelMaze = (idx) => LEVELS[idx].rows.map((row) => [...row].map((ch) => ch === '#'));
    let levelIdx = 0;
    let maze = levelMaze(0);

    function isWall(r, c) {
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return true;
      return maze[r][c];
    }

    const PLAYER_START = { r: ROWS - 2, c: Math.floor(COLS / 2) };
    const ghostStartsFor = (idx) => [
      { r: 1, c: 5, color: '#6FBF3E', dark: '#3E7A21', name: 'Dill', sprite: 'dill' },
      { r: 1, c: 11, color: '#E4483C', dark: '#A32E24', name: 'Bun', sprite: 'burger' },
      { r: LEVELS[idx].fry[0], c: LEVELS[idx].fry[1], color: '#3FA9E0', dark: '#1E6F9C', name: 'Fry', sprite: 'fries' }
    ];
    let GHOST_STARTS = ghostStartsFor(0);

    const PELLET_SPOTS = [
      { r: 1, c: 1, type: 'scare' },
      { r: 1, c: COLS - 2, type: 'speed' },
      { r: ROWS - 2, c: 1, type: 'freeze' },
      { r: ROWS - 2, c: COLS - 2, type: 'scare' }
    ];

    // A bonus power pellet at dead center (row 7 has no interior walls, so
    // it's always open) that isn't there from the start like the corner
    // ones -- it appears and disappears on a fixed schedule against the
    // round clock, cycling every CENTER_PELLET_INTERVAL seconds and staying
    // up for CENTER_PELLET_DURATION of that if the player doesn't grab it.
    let CENTER_PELLET = { r: LEVELS[0].fry[0], c: LEVELS[0].fry[1] };
    const CENTER_PELLET_INTERVAL = 20;
    const CENTER_PELLET_DURATION = 8;
    const CENTER_PELLET_TYPES = ['scare', 'speed', 'freeze'];

    const SPEED_BOOST_DURATION = 300;
    const BOOST_OFFER_MS = 5000;      // how long the boost button waits (sideways play only)
    const BOOST_BUTTON_QUERY = '(orientation: landscape) and (max-height: 520px)';
    const FREEZE_DURATION = 240;
    const PLAYER_SPEED = 2;
    const PLAYER_BOOST_SPEED = 3;
    // Ghost speed has to divide the 24 px cell evenly (1.5 or 2), so only the last level is faster;
    // the chase chance and shorter scare timer ramp up on every level.
    const LEVEL_GHOST_SPEED = [1, 1.5, 1.5, 2];
    // Share of frames a ghost actually moves (skipping frames keeps it on the grid and makes it slightly
    // slower than its speed number; 1 = full speed). The first maze is already at the slowest speed.
    const LEVEL_GHOST_PACE = [1, 0.8, 0.8, 0.8];
    const LEVEL_CHASE = [0.55, 0.6, 0.65, 0.7];
    const LEVEL_SCARED = [320, 300, 270, 240];
    const LEVEL_TIME_BONUS = 20;      // seconds added to the clock for each maze cleared
    const MAX_RUN_SCORE = 5000;       // the most one game counts toward Burger XP
    const GHOST_SCARED_SPEED = 1;
    const GRACE_PERIOD = 120;
    const TIME_LIMIT_SECONDS = 90;

    function cellFree(r, c) {
      return !isWall(r, c);
    }

    const DIRS = [
      { dx: 0, dy: -1 },
      { dx: 0, dy: 1 },
      { dx: -1, dy: 0 },
      { dx: 1, dy: 0 }
    ];

    const particles = createParticles();
    const shake = createShake();
    const pops = [];
    const addPop = (x, y, text) => pops.push({ x, y, text, ttl: 0.8 });

    const state = {
      runPhase: 0,
      hurtTimer: 0,
      gulp: 0,
      idleFrames: 0,
      dots: [],
      totalDots: 0,
      timeBonus: 0,
      levelBannerUntil: 0,
      sweepUntil: 0,
      level: 1,
      dotsEaten: 0,
      pelletsEaten: 0,
      ghostsEaten: 0,
      pellets: [],
      centerPellet: null,
      player: {
        x: PLAYER_START.c * CELL,
        y: PLAYER_START.r * CELL,
        dir: { dx: 0, dy: 0 },
        next: { dx: 0, dy: 0 },
        speed: PLAYER_SPEED
      },
      ghosts: [],
      score: 0,
      lives: 3,
      running: false,
      won: false,
      speedBoostTimer: 0,
      boostOfferUntil: 0,
      freezeTimer: 0,
      graceTimer: GRACE_PERIOD,
      roundStartTime: 0,
      lastTickSecond: null,
      animFrameId: null
    };

    gameStateRef.current = state;

    // Sets up one maze: dots, power-ups, the hero and the ghosts. The score, lives and clock are
    // not touched here, so moving up a level keeps them.
    function setupLevel(idx) {
      levelIdx = idx;
      maze = levelMaze(idx);
      GHOST_STARTS = ghostStartsFor(idx);
      CENTER_PELLET = { r: LEVELS[idx].fry[0], c: LEVELS[idx].fry[1] };
      state.level = idx + 1;
      setLevelNum(idx + 1);
      state.dots = [];
      let totalCount = 0;
      for (let r = 0; r < ROWS; r++) {
        const row = [];
        for (let c = 0; c < COLS; c++) {
          const isFree = cellFree(r, c);
          row.push(isFree);
          if (isFree) totalCount++;
        }
        state.dots.push(row);
      }
      state.pellets = PELLET_SPOTS.map(p => ({ ...p, eaten: false }));
      state.centerPellet = null;
      state.pellets.forEach(p => {
        if (state.dots[p.r][p.c]) {
          state.dots[p.r][p.c] = false;
          totalCount--;
        }
      });
      if (state.dots[PLAYER_START.r][PLAYER_START.c]) {
        state.dots[PLAYER_START.r][PLAYER_START.c] = false;
        totalCount--;
      }
      GHOST_STARTS.forEach(g => {
        if (state.dots[g.r][g.c]) {
          state.dots[g.r][g.c] = false;
          totalCount--;
        }
      });
      state.totalDots = totalCount;
      state.speedBoostTimer = 0;
      state.boostOfferUntil = 0;
      setBoostOffer(false);
      state.freezeTimer = 0;
      state.graceTimer = GRACE_PERIOD;
      state.player = {
        x: PLAYER_START.c * CELL,
        y: PLAYER_START.r * CELL,
        dir: { dx: 0, dy: 0 },
        next: { dx: 0, dy: 0 },
        speed: PLAYER_SPEED
      };
      state.ghosts = GHOST_STARTS.map(g => ({
        x: g.c * CELL,
        y: g.r * CELL,
        dir: { dx: 1, dy: 0 },
        color: g.color,
        dark: g.dark,
        name: g.name,
        spriteKey: g.sprite,
        scared: false,
        scaredTimer: 0,
        speed: LEVEL_GHOST_SPEED[idx],
        spawn: { r: g.r, c: g.c },
        respawnFlash: 0
      }));
    }

    function resetGame() {
      state.runPhase = 0;
      state.idleFrames = 0;
      state.hurtTimer = 0;
      state.gulp = 0;
      particles.clear();
      pops.length = 0;
      setupLevel(0);
      state.dotsEaten = 0;
      state.pelletsEaten = 0;
      state.ghostsEaten = 0;
      state.timeBonus = 0;
      state.levelBannerUntil = 0;
      state.sweepUntil = 0;

      state.score = 0;
      state.lives = 3;
      state.running = false;
      state.won = false;
      state.speedBoostTimer = 0;
      state.boostOfferUntil = 0;
      setBoostOffer(false);
      state.freezeTimer = 0;
      state.graceTimer = GRACE_PERIOD;
      state.roundStartTime = performance.now();
      state.lastTickSecond = null;

      setScore(0);
      setLives(3);
      setTimerDisplay('01:30');
      setIsUrgent(false);
    }

    // The Play button calls this: a fresh run from the first maze.
    function beginRun() {
      resetGame();
      state.running = true;
      state.graceTimer = GRACE_PERIOD;
      state.roundStartTime = performance.now();
    }
    state.beginRun = beginRun;

    function activateBoost() {
      if (!state.running || state.boostOfferUntil <= performance.now()) return;
      state.boostOfferUntil = 0;
      setBoostOffer(false);
      state.speedBoostTimer = SPEED_BOOST_DURATION;
      sfxPower();
      vibrate(soundOnRef.current, 30);
      particles.emit(state.player.x + CELL / 2, state.player.y + CELL / 2, { n: 28, color: '255,200,40', speed: 190, life: 0.6, size: 4 });
      shake.kick(4, 0.2);
    }
    state.activateBoost = activateBoost;

    // Cleared a maze: on to the next one. Score, lives and clock carry over, with more time.
    function levelUp() {
      vibrate(soundOnRef.current, [40, 50, 40, 50, 90]);
      state.timeBonus += LEVEL_TIME_BONUS;
      setupLevel(levelIdx + 1);
      state.levelBannerUntil = performance.now() + 2400;
      state.sweepUntil = 0;
      sfxWin();
      particles.emit(state.player.x + CELL / 2, state.player.y + CELL / 2, { n: 24, color: '255,214,80', speed: 160, life: 0.8, size: 3.5 });
      addPop(COLS * CELL / 2, ROWS * CELL / 2, `+${LEVEL_TIME_BONUS}s`);
    }

    function aligned(x, y) {
      return x % CELL === 0 && y % CELL === 0;
    }

    function stepSpeed(entity, desiredSpeed) {
      if (aligned(entity.x, entity.y)) {
        entity.speed = desiredSpeed;
      }
      return entity.speed;
    }

    function tryMove(entity, wantDir, speed) {
      if (aligned(entity.x, entity.y)) {
        const c = entity.x / CELL;
        const r = entity.y / CELL;
        if (wantDir && (wantDir.dx || wantDir.dy) && !isWall(r + wantDir.dy, c + wantDir.dx)) {
          entity.dir = wantDir;
        } else if (isWall(r + entity.dir.dy, c + entity.dir.dx)) {
          entity.dir = { dx: 0, dy: 0 };
        }
      }
      entity.x += entity.dir.dx * speed;
      entity.y += entity.dir.dy * speed;
    }

    function clampToBounds(entity) {
      const maxX = (COLS - 1) * CELL, maxY = (ROWS - 1) * CELL;
      if (entity.x < 0) { entity.x = 0; entity.dir = { dx: 0, dy: 0 }; }
      if (entity.x > maxX) { entity.x = maxX; entity.dir = { dx: 0, dy: 0 }; }
      if (entity.y < 0) { entity.y = 0; entity.dir = { dx: 0, dy: 0 }; }
      if (entity.y > maxY) { entity.y = maxY; entity.dir = { dx: 0, dy: 0 }; }
    }

    function ghostChooseDir(g) {
      if (!aligned(g.x, g.y)) return;
      const r = g.y / CELL;
      const c = g.x / CELL;
      const opts = DIRS.filter(d => {
        if (d.dx === -g.dir.dx && d.dy === -g.dir.dy) return false;
        return !isWall(r + d.dy, c + d.dx);
      });
      let choices = opts.length ? opts : DIRS.filter(d => !isWall(r + d.dy, c + d.dx));
      if (!choices.length) { g.dir = { dx: 0, dy: 0 }; return; }

      const pr = state.player.y / CELL;
      const pc = state.player.x / CELL;
      choices.sort((a, b) => {
        const da = Math.hypot((r + a.dy) - pr, (c + a.dx) - pc);
        const db = Math.hypot((r + b.dy) - pr, (c + b.dx) - pc);
        return g.scared ? db - da : da - db;
      });

      if (Math.random() < LEVEL_CHASE[levelIdx]) {
        g.dir = choices[0];
      } else {
        g.dir = choices[Math.floor(Math.random() * choices.length)];
      }
    }

    function cellOf(entity) {
      return { r: Math.round(entity.y / CELL), c: Math.round(entity.x / CELL) };
    }

    function checkDotEat() {
      const { r, c } = cellOf(state.player);
      if (state.dots[r] && state.dots[r][c]) {
        state.dots[r][c] = false;
        state.score += 10;
        state.dotsEaten++;
        setScore(state.score);
        state.gulp = 4;
        sfxEat();
      }
      state.pellets.forEach(p => {
        if (!p.eaten && p.r === r && p.c === c) {
          p.eaten = true;
          state.score += 50;
          state.pelletsEaten++;
          setScore(state.score);
          sfxPower();
          vibrate(soundOnRef.current, 15);
          particles.emit(state.player.x + CELL / 2, state.player.y + CELL / 2, { n: 12, color: '255,214,80', speed: 100, life: 0.5, size: 3 });
          addPop(state.player.x + CELL / 2, state.player.y, '+50');
          if (p.type === 'speed') {
            if (window.matchMedia && window.matchMedia(BOOST_BUTTON_QUERY).matches) {
              // phone held sideways: the boost becomes a button for a few seconds, used when the player chooses
              state.boostOfferUntil = performance.now() + BOOST_OFFER_MS;
              setBoostOffer(true);
            } else {
              state.speedBoostTimer = SPEED_BOOST_DURATION;
            }
          } else if (p.type === 'freeze') {
            state.freezeTimer = FREEZE_DURATION;
          } else {
            state.ghosts.forEach(g => { g.scared = true; g.scaredTimer = LEVEL_SCARED[levelIdx]; });
          }
        }
      });
    }

    // Adds/expires the center bonus pellet against the round clock. It's
    // just another entry in state.pellets once spawned -- checkDotEat and
    // drawMaze already handle any pellet in that array generically, so
    // this only needs to manage when one is present.
    function updateCenterPellet(elapsed) {
      const cyclePos = elapsed % CENTER_PELLET_INTERVAL;
      const shouldShow = cyclePos < CENTER_PELLET_DURATION;

      if (shouldShow && !state.centerPellet) {
        const type = CENTER_PELLET_TYPES[Math.floor(Math.random() * CENTER_PELLET_TYPES.length)];
        const p = { r: CENTER_PELLET.r, c: CENTER_PELLET.c, type, eaten: false };
        state.pellets.push(p);
        state.centerPellet = p;
        sfxPowerSpawn();
      } else if (!shouldShow && state.centerPellet) {
        // Window closed -- if the player didn't grab it, mark it eaten so
        // drawMaze/checkDotEat both treat it as already-resolved (identical
        // to the eaten path) rather than adding a second "expired" state.
        state.centerPellet.eaten = true;
        state.centerPellet = null;
      }
    }

    function checkWin() {
      const need = LEVEL_NEED[levelIdx];
      let remaining = 0;
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (state.dots[r][c]) remaining++;
        }
      }
      if (need >= 1) return remaining === 0 && state.pellets.every(p => p.eaten);
      // mazes 1-2: target reached opens a short sweep window; every burger eaten inside it pays a bonus
      if (remaining > Math.floor(state.totalDots * (1 - need) + 1e-9)) return false;
      const now = performance.now();
      if (!state.sweepUntil) state.sweepUntil = now + SWEEP_MS;
      if (remaining === 0) {
        state.score += SWEEP_BONUS;
        setScore(state.score);
        addPop(COLS * CELL / 2, ROWS * CELL / 2 - 20, `CLEAN SWEEP +${SWEEP_BONUS}`);
        return true;
      }
      return now >= state.sweepUntil;
    }

    function checkGhostCollision() {
      const pc = cellOf(state.player);
      for (const g of state.ghosts) {
        const gc = cellOf(g);
        if (gc.r === pc.r && gc.c === pc.c) {
          if (g.scared) {
            particles.emit(g.x + CELL / 2, g.y + CELL / 2, { n: 16, color: '120,200,255', speed: 130, life: 0.55, size: 3.5 });
            addPop(g.x + CELL / 2, g.y, '+200');
            shake.kick(4, 0.2);
            vibrate(soundOnRef.current, 25);
            state.score += 200;
            state.ghostsEaten++;
            setScore(state.score);
            g.x = g.spawn.c * CELL;
            g.y = g.spawn.r * CELL;
            g.scared = false;
            g.scaredTimer = 0;
            g.dir = { dx: 0, dy: 0 };
            g.respawnFlash = 40;
            sfxGhostEaten();
          } else {
            state.lives--;
            setLives(state.lives);
            sfxHit();
            shake.kick(7, 0.3);
            vibrate(soundOnRef.current, 60);
            state.hurtTimer = 75;
            if (state.lives <= 0) {
              endGame(false, null);
            } else {
              state.player.x = PLAYER_START.c * CELL;
              state.player.y = PLAYER_START.r * CELL;
              state.player.dir = { dx: 0, dy: 0 };
              state.player.next = { dx: 0, dy: 0 };
              state.player.speed = PLAYER_SPEED;
              state.speedBoostTimer = 0;
              state.boostOfferUntil = 0;
              setBoostOffer(false);
              state.ghosts.forEach(gh => {
                gh.x = gh.spawn.c * CELL;
                gh.y = gh.spawn.r * CELL;
                gh.dir = { dx: 1, dy: 0 };
                gh.scared = false;
                gh.scaredTimer = 0;
              });
              state.graceTimer = GRACE_PERIOD;
            }
            return;
          }
        }
      }
    }

    async function endGame(win, reason) {
      state.running = false;
      state.won = win;
      stopMusic();
      if (win) { sfxWin(); vibrate(soundOnRef.current, [60, 40, 60, 40, 140]); } else { sfxLose(); vibrate(soundOnRef.current, 140); }

      setGameOver(true);
      setGameWon(win);
      setGameReason(reason);
      setGameStarted(false);
      setBreakdown({ dots: state.dotsEaten, pellets: state.pelletsEaten, ghosts: state.ghostsEaten, level: levelIdx + 1 });

      const liveUser = userRef.current;
      if (liveUser && liveUser.id) {
        // The day's score also counts toward the Arcade Score (contest and weekly goal).
        try {
          const { data: scoreData, error: scoreError } = await supabase.rpc('record_munchman_score', { p_score: Math.min(state.score, MAX_RUN_SCORE) });
          if (!scoreError && scoreData) {
            if (scoreData.goal_score) setWeekInfo({ week: scoreData.week_score, goal: scoreData.goal_score, bonus: scoreData.goal_points, done: !!(scoreData.goal && scoreData.goal.done) });
            if (scoreData.message) setRewardMsg(scoreData.message);
            if (scoreData.points_awarded > 0) {
              setUser(prev => prev ? ({ ...prev, points: scoreData.total_points }) : prev);
            }
          }
        } catch (err) {
          console.warn('Could not record the arcade score:', err);
        }

        try {
          const { data: rankData, error: rankError } = await supabase.rpc('get_user_rank');
          if (!rankError && rankData && rankData.rank) {
            setRankInfo(rankData);
          }
        } catch (err) {
          console.warn('Could not fetch rank:', err);
        }
      }
    }

    function drawMaze() {
      const lv = LEVELS[levelIdx];
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = mazePattern || '#FFC72C';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (lv.tint) {
        // the middle levels get their own colour; the dinosaur pattern stays visible
        ctx.globalCompositeOperation = 'color';
        ctx.fillStyle = lv.tint;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(8, 6, 24, 0.20)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      // walls: solid dark cells, with a bright outline only where a wall meets a path
      ctx.fillStyle = '#242320';
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (maze[r][c]) ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
        }
      }
      const open = (r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS && !maze[r][c];
      ctx.strokeStyle = lv.outline;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'butt';
      const e = 3;
      ctx.beginPath();
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (!maze[r][c]) continue;
          const x = c * CELL, y = r * CELL;
          if (open(r - 1, c)) { ctx.moveTo(x, y + e); ctx.lineTo(x + CELL, y + e); }
          if (open(r + 1, c)) { ctx.moveTo(x, y + CELL - e); ctx.lineTo(x + CELL, y + CELL - e); }
          if (open(r, c - 1)) { ctx.moveTo(x + e, y); ctx.lineTo(x + e, y + CELL); }
          if (open(r, c + 1)) { ctx.moveTo(x + CELL - e, y); ctx.lineTo(x + CELL - e, y + CELL); }
        }
      }
      ctx.stroke();

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (state.dots[r] && state.dots[r][c]) {
            drawMiniBurger(c * CELL + CELL / 2, r * CELL + CELL / 2, 5);
          }
        }
      }

      state.pellets.forEach(p => {
        if (!p.eaten) {
          const px = p.c * CELL + CELL / 2;
          const py = p.r * CELL + CELL / 2;
          // Canvas fillStyle/strokeStyle can't resolve CSS custom properties (a
          // var(--x) string here silently no-ops, leaving whatever color was
          // last set), so these need literal hex, not tokens. 'speed' used to
          // be #FFD23F (bright yellow) -- fine on the old dark maze, but it'd
          // vanish against the new yellow T-Rex-pattern background, so it's
          // violet here instead to stay readable against both.
          const ringColor = p.type === 'speed' ? '#6D5EF6' : p.type === 'freeze' ? '#4FC3F7' : '#c73b0f';
          const pulse = 1 + Math.sin(Date.now() / 220) * 0.12;
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = 2;

          ctx.shadowColor = ringColor;
          ctx.shadowBlur = 8;

          ctx.beginPath();
          ctx.arc(px, py, 12 * pulse, 0, Math.PI * 2);
          ctx.stroke();

          ctx.shadowBlur = 0;
          drawMiniBurger(px, py, 9);
        }
      });
    }

    function drawMiniBurger(cx, cy, size) {
      ctx.fillStyle = '#C97A34';
      ctx.beginPath();
      ctx.roundRect(cx - size, cy + size * 0.15, size * 2, size * 0.55, size * 0.3);
      ctx.fill();
      ctx.fillStyle = '#6B3A1F';
      ctx.fillRect(cx - size * 0.95, cy - size * 0.15, size * 1.9, size * 0.4);
      ctx.fillStyle = '#E8A84F';
      ctx.beginPath();
      ctx.arc(cx, cy - size * 0.25, size, Math.PI, 0);
      ctx.fill();
      if (size > 6) {
        ctx.fillStyle = '#FFE9C4';
        ctx.beginPath();
        ctx.arc(cx - size * 0.4, cy - size * 0.55, 1, 0, Math.PI * 2);
        ctx.arc(cx + size * 0.2, cy - size * 0.65, 1, 0, Math.PI * 2);
        ctx.arc(cx + size * 0.6, cy - size * 0.4, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const TREX_ART_FACES_LEFT = true;
    const TREX_DRAW_W = 36;

    // The runner: the body is the mascot picture, but the feet are drawn in code so they
    // really run (they swing and lift in turn). It also leans and bounces while moving,
    // breathes when still, gulps when it eats, glows when the ghosts are scared and sees
    // stars when it is hit.
    const SPRITE_CUT = 258;   // rows of the 300x297 picture kept as the body (the feet are redrawn)
    const LEG = '#F3A21E';
    const OUTLINE = '#2C292B';

    function drawFoot(k, hipX, footX, phase, running) {
      const swing = running ? Math.sin(phase) * 26 : 0;
      const lift = running ? Math.max(0, Math.cos(phase)) * 24 : 0;
      const fx = footX + swing;
      const fy = 285 - lift;
      // leg: dark outline underneath, orange on top
      ctx.lineCap = 'round';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 32 * k;
      ctx.beginPath();
      ctx.moveTo(hipX * k, SPRITE_CUT * k);
      ctx.lineTo(fx * k, (fy - 6) * k);
      ctx.stroke();
      ctx.strokeStyle = LEG;
      ctx.lineWidth = 21 * k;
      ctx.stroke();
      // foot
      ctx.fillStyle = LEG;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 6 * k;
      ctx.beginPath();
      ctx.ellipse(fx * k, fy * k, 19 * k, 11 * k, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    function drawPlayer() {
      const cx = state.player.x + CELL / 2;
      const cy = state.player.y + CELL / 2;
      const facing = (state.player.dir.dx || state.player.dir.dy) ? Math.atan2(state.player.dir.dy, state.player.dir.dx) : 0;
      const faceRight = Math.cos(facing) >= 0;
      let flip = faceRight ? 1 : -1;
      if (TREX_ART_FACES_LEFT) flip *= -1;

      const moving = !!(state.player.dir.dx || state.player.dir.dy);
      if (moving) { state.runPhase += 0.3; state.idleFrames = 0; } else state.idleFrames++;
      // restless when it has been standing still for a while
      const restless = state.idleFrames > 90;
      const ph = state.runPhase;
      const powered = state.ghosts.some((g) => g.scared);
      const bounce = moving ? Math.abs(Math.sin(ph)) * 2.4 : 0;
      const lean = moving ? Math.sin(ph) * 0.07 : (restless ? Math.sin(Date.now() / 55) * 0.13 : 0);
      let sx = 1;
      let sy = 1;
      if (moving) { sy += Math.cos(ph * 2) * 0.035; sx -= Math.cos(ph * 2) * 0.035; }
      else { sy += Math.sin(Date.now() / 420) * 0.02; }
      if (state.gulp > 0) { state.gulp--; sx *= 1.07; sy *= 0.93; }

      // glow while the ghosts are scared
      if (powered) {
        const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 120);
        const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 24);
        glow.addColorStop(0, `rgba(255, 120, 60, ${0.35 + 0.2 * pulse})`);
        glow.addColorStop(1, 'rgba(255, 120, 60, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(cx - 26, cy - 26, 52, 52);
      }

      ctx.save();
      // blink while protected after a hit
      if (state.hurtTimer > 0 && Math.floor(state.hurtTimer / 5) % 2 === 0) ctx.globalAlpha = 0.45;
      ctx.translate(cx, cy - bounce);
      ctx.rotate(lean * flip);
      ctx.scale(flip * sx, sy);

      if (trexImg.complete && trexImg.naturalWidth > 0) {
        const k = TREX_DRAW_W / trexImg.naturalWidth;
        const drawH = trexImg.naturalHeight * k;
        ctx.save();
        ctx.translate(-TREX_DRAW_W / 2, -drawH / 2);
        drawFoot(k, 110, 106, ph, moving);
        drawFoot(k, 158, 160, ph + Math.PI, moving);
        ctx.drawImage(trexImg, 0, 0, trexImg.naturalWidth, SPRITE_CUT, 0, 0, TREX_DRAW_W, SPRITE_CUT * k);
        ctx.restore();
      } else {
        ctx.fillStyle = '#FFC72C';
        ctx.beginPath();
        ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // dizzy stars circling above the head after a hit
      if (state.hurtTimer > 0) {
        state.hurtTimer--;
        ctx.fillStyle = '#FFD23F';
        for (let i = 0; i < 3; i++) {
          const a = Date.now() / 160 + (i * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * 9, cy - 17 + Math.sin(a) * 3, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // a little speech bubble with how it feels
      let mood = null;
      const nearGhost = state.graceTimer <= 0 && state.ghosts.some((g) => !g.scared && Math.hypot(g.x - state.player.x, g.y - state.player.y) < CELL * 2.6);
      if (nearGhost) mood = { text: '!', color: '#e0301e' };
      else if (powered) mood = { text: '💢', color: '#e0301e' };
      else if (state.speedBoostTimer > 0) mood = { text: '⚡', color: '#e8a400' };
      else if (restless && !moving) mood = { text: '…', color: '#555' };
      if (mood && state.hurtTimer <= 0) {
        const bx = cx + 6;
        const by = cy - 27 + Math.sin(Date.now() / 140) * 1;
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.beginPath();
        ctx.roundRect(bx - 8, by - 8, 16, 15, 5);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(bx - 4, by + 6);
        ctx.lineTo(bx - 7, by + 11);
        ctx.lineTo(bx, by + 6);
        ctx.fill();
        ctx.fillStyle = mood.color;
        ctx.font = '900 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(mood.text, bx, by + 4);
      }
    }

    function drawGhosts() {
      state.ghosts.forEach(g => {
        const cx = g.x + CELL / 2;
        const cy = g.y + CELL / 2;

        if (g.respawnFlash > 0) {
          const t = g.respawnFlash / 40;
          ctx.save();
          ctx.globalAlpha = t;
          ctx.strokeStyle = '#FFD23F';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, 16 * (1.6 - t), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        const scaredLook = g.scared;

        if (scaredLook) {
          // Scared state stays the original procedurally-drawn look -- it's
          // a shared gameplay cue (all ghosts look the same when scared),
          // not a per-ghost identity, so it doesn't need the new sprites.
          const blink = g.scaredTimer < 90 && Math.floor(Date.now() / 150) % 2 === 0;
          const base = blink ? '#fff' : '#4FC3F7';

          ctx.fillStyle = base;
          ctx.beginPath();
          ctx.roundRect(cx - 7, cy - 10, 14, 20, 7);
          ctx.fill();

          ctx.strokeStyle = '#0a3a52';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(cx - 3.5, cy - 2); ctx.lineTo(cx - 1.5, cy);
          ctx.moveTo(cx - 1.5, cy - 2); ctx.lineTo(cx - 3.5, cy);
          ctx.moveTo(cx + 1.5, cy - 2); ctx.lineTo(cx + 3.5, cy);
          ctx.moveTo(cx + 3.5, cy - 2); ctx.lineTo(cx + 1.5, cy);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy + 4, 2.5, Math.PI * 0.15, Math.PI * 0.85);
          ctx.stroke();
          return;
        }

        const sprite = ghostSprites[g.spriteKey];
        if (sprite && sprite.complete && sprite.naturalWidth > 0) {
          const GHOST_DRAW_W = 22;
          const drawH = GHOST_DRAW_W * (sprite.naturalHeight / sprite.naturalWidth);
          ctx.drawImage(sprite, cx - GHOST_DRAW_W / 2, cy - drawH / 2, GHOST_DRAW_W, drawH);
          return;
        }

        // Fallback while the sprite is still loading (or fails to load):
        // the original procedural body, using this ghost's own color.
        ctx.fillStyle = g.color;
        ctx.beginPath();
        ctx.roundRect(cx - 7, cy - 10, 14, 20, 7);
        ctx.fill();
        ctx.fillStyle = g.dark;
        const bumps = [[-3, -5], [3, -1], [-2, 3], [3, 7]];
        bumps.forEach(([bx, by]) => {
          ctx.beginPath();
          ctx.arc(cx + bx, cy + by, 1.2, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(cx - 3, cy - 3, 2.4, 0, Math.PI * 2);
        ctx.arc(cx + 3, cy - 3, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#14140f';
        ctx.beginPath();
        ctx.arc(cx - 3, cy - 2.3, 1.1, 0, Math.PI * 2);
        ctx.arc(cx + 3, cy - 2.3, 1.1, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    function drawFreezeOverlay() {
      ctx.save();
      ctx.globalAlpha = 0.10;
      ctx.fillStyle = '#4FC3F7';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }

    function handleKeyDown(e) {
      const map = {
        ArrowUp: { dx: 0, dy: -1 }, w: { dx: 0, dy: -1 }, W: { dx: 0, dy: -1 },
        ArrowDown: { dx: 0, dy: 1 }, s: { dx: 0, dy: 1 }, S: { dx: 0, dy: 1 },
        ArrowLeft: { dx: -1, dy: 0 }, a: { dx: -1, dy: 0 }, A: { dx: -1, dy: 0 },
        ArrowRight: { dx: 1, dy: 0 }, d: { dx: 1, dy: 0 }, D: { dx: 1, dy: 0 }
      };
      if (map[e.key]) {
        e.preventDefault();
        state.player.next = map[e.key];
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    function drawPops() {
      ctx.font = '800 14px Archivo, system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (let i = pops.length - 1; i >= 0; i--) {
        const p = pops[i];
        p.ttl -= 1 / 60;
        if (p.ttl <= 0) { pops.splice(i, 1); continue; }
        const k = p.ttl / 0.8;
        ctx.fillStyle = `rgba(255, 214, 80, ${Math.min(1, k * 1.5)})`;
        ctx.fillText(p.text, p.x, p.y - (1 - k) * 22);
      }
    }

    function drawSweepBanner() {
      if (!state.sweepUntil) return;
      const left = Math.max(0, Math.ceil((state.sweepUntil - performance.now()) / 1000));
      const label = `ALMOST! Eat the rest for +${SWEEP_BONUS}  ·  ${left}s`;
      ctx.save();
      ctx.font = '900 13px sans-serif';
      const w = ctx.measureText(label).width + 24;
      ctx.fillStyle = 'rgba(20, 16, 12, 0.85)';
      ctx.beginPath();
      ctx.roundRect(canvas.width / 2 - w / 2, canvas.height / 2 - 34, w, 28, 10);
      ctx.fill();
      ctx.fillStyle = '#7CFC9A';
      ctx.textAlign = 'center';
      ctx.fillText(label, canvas.width / 2, canvas.height / 2 - 15);
      ctx.restore();
    }
    function drawLevelBanner() {
      drawSweepBanner();
      const left = state.levelBannerUntil - performance.now();
      if (left <= 0) return;
      const lv = LEVELS[levelIdx];
      ctx.save();
      ctx.globalAlpha = Math.min(0.9, left / 500);
      const label = `LEVEL ${levelIdx + 1}  ·  ${lv.name}`;
      ctx.font = '900 14px sans-serif';
      const w = ctx.measureText(label).width + 28;
      ctx.fillStyle = 'rgba(20, 16, 12, 0.85)';
      ctx.beginPath();
      ctx.roundRect(canvas.width / 2 - w / 2, canvas.height / 2 - 34, w, 30, 10);
      ctx.fill();
      ctx.fillStyle = '#FFC72C';
      ctx.textAlign = 'center';
      ctx.fillText(label, canvas.width / 2, canvas.height / 2 - 14);
      ctx.restore();
    }

    function drawScene() {
      const off = shake.step(1 / 60);
      particles.update(1 / 60);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.translate(off.x, off.y);
      drawMaze();
      drawPlayer();
      drawGhosts();
      particles.draw(ctx);
      drawPops();
      ctx.restore();
      drawLevelBanner();
    }

    function loop() {
      if (import.meta.env.DEV) window.__munch = state;
      try {
        if (state.running) {
          const desiredPlayerSpeed = state.speedBoostTimer > 0 ? PLAYER_BOOST_SPEED : PLAYER_SPEED;
          const usedPlayerSpeed = stepSpeed(state.player, desiredPlayerSpeed);
          tryMove(state.player, state.player.next, usedPlayerSpeed);
          clampToBounds(state.player);
          checkDotEat();
          if (musicRef.current) musicRef.current.setIntensity(state.ghosts.some((g) => g.scared) ? 1 : 0);

          if (state.speedBoostTimer > 0) {
            state.speedBoostTimer--;
            // speed trail behind the player while boosted
            if (state.speedBoostTimer % 3 === 0) {
              particles.emit(state.player.x + CELL / 2, state.player.y + CELL / 2, { n: 2, color: '255,210,60', speed: 30, life: 0.35, size: 3 });
            }
          }
          if (state.boostOfferUntil && performance.now() > state.boostOfferUntil) {
            state.boostOfferUntil = 0;
            setBoostOffer(false);
          }
          if (state.freezeTimer > 0) state.freezeTimer--;

          if (state.graceTimer > 0) {
            state.graceTimer--;
          } else {
            state.ghosts.forEach(g => {
              if (g.scared) {
                g.scaredTimer--;
                if (g.scaredTimer <= 0) g.scared = false;
              }
              if (g.respawnFlash > 0) g.respawnFlash--;
              if (state.freezeTimer > 0) return;
              const desiredGhostSpeed = g.scared ? GHOST_SCARED_SPEED : LEVEL_GHOST_SPEED[levelIdx];
              const usedGhostSpeed = stepSpeed(g, desiredGhostSpeed);
              ghostChooseDir(g);
              // scared ghosts (already slow) and the first maze keep full pace
              const pace = g.scared ? 1 : LEVEL_GHOST_PACE[levelIdx];
              g.pace = (g.pace || 0) + pace;
              if (g.pace >= 1) {
                g.pace -= 1;
                tryMove(g, g.dir, usedGhostSpeed);
                clampToBounds(g);
              }
            });
            checkGhostCollision();
          }

          const elapsed = (performance.now() - state.roundStartTime) / 1000;
          updateCenterPellet(elapsed);
          const timeLeft = Math.max(0, TIME_LIMIT_SECONDS + state.timeBonus - elapsed);
          const urgent = timeLeft <= 10 && timeLeft > 0;

          const s = Math.max(0, Math.ceil(timeLeft));
          const m = Math.floor(s / 60);
          const sec = s % 60;
          const formatted = String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
          setTimerDisplay(formatted);
          setIsUrgent(urgent);

          const wholeSec = Math.ceil(timeLeft);
          if (urgent && wholeSec !== state.lastTickSecond && wholeSec >= 1) {
            state.lastTickSecond = wholeSec;
            sfxTick();
          }

          if (timeLeft <= 0) {
            endGame(false, 'time');
          }

          if (state.running && checkWin()) {
            if (levelIdx < LEVELS.length - 1) levelUp(); else endGame(true, null);
          }

          drawScene();
          if (state.freezeTimer > 0) drawFreezeOverlay();
        } else {
          drawScene();
        }
      } catch (err) {
        console.error('Munch-Man frame error:', err);
      }
      state.animFrameId = requestAnimationFrame(loop);
    }

    resetGame();
    loop();

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      stopMusic();
      if (state.animFrameId) cancelAnimationFrame(state.animFrameId);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handlePlayButtonClick = () => {
    const todayStr = new Date().toISOString().split('T')[0];
    const savedDate = localStorage.getItem('munchman_rules_date');
    const savedCount = parseInt(localStorage.getItem('munchman_rules_count') || '0', 10);

    let currentCount = savedCount;
    if (savedDate !== todayStr) {
      currentCount = 0;
    }

    if (currentCount < 2) {
      setShowRules(true);
    } else {
      executeStartGameSession();
    }
  };

  const handleConfirmRules = () => {
    const todayStr = new Date().toISOString().split('T')[0];
    const savedDate = localStorage.getItem('munchman_rules_date');
    const savedCount = parseInt(localStorage.getItem('munchman_rules_count') || '0', 10);

    let nextCount = savedCount + 1;
    if (savedDate !== todayStr) {
      nextCount = 1;
    }

    localStorage.setItem('munchman_rules_date', todayStr);
    localStorage.setItem('munchman_rules_count', nextCount.toString());

    setShowRules(false);
    executeStartGameSession();
  };

  const executeStartGameSession = async () => {
    setRewardMsg(null);
    setWeekInfo(null);
    setBreakdown(null);
    setRankInfo(null);

    if (user) {
      try {
        const { data, error } = await supabase.rpc('start_munchman_session');
        if (!error && data) {
          setStreak(data.streak || 0);
        } else {
          await supabase.from('game_plays').insert([{
            user_id: user.id,
            game_name: 'munch_man',
            played_at: new Date().toISOString()
          }]);
        }
      } catch (err) {
        console.error('Error starting game session:', err);
      }
    }

    ensureAudio();
    startMusic();

    if (gameStateRef.current && gameStateRef.current.beginRun) {
      gameStateRef.current.beginRun();
    }

    setScore(0);
    setLives(3);
    setTimerDisplay('01:30');
    setIsUrgent(false);
    setGameStarted(true);
    setGameOver(false);
  };

  const setDir = (dir) => {
    if (gameStateRef.current) {
      gameStateRef.current.player.next = dir;
    }
  };

  const toggleSound = () => {
    ensureAudio();
    const nextSound = !soundOn;
    setSoundOn(nextSound);
    setSoundMuted(!nextSound);
    if (!nextSound) {
      stopMusic();
    } else if (gameStateRef.current && gameStateRef.current.running) {
      startMusic();
    }
  };

  return (
    <>
      <div className="munchman-modal-overlay" onClick={onClose}>
        <div className="munchman-modal-content" onClick={(e) => e.stopPropagation()}>
          <button className="munchman-close-btn" onClick={onClose}>
            <X size={20} />
          </button>

          <div className="munchman-container">
            <h1>Munch-Man</h1>

            <div className="munchman-hud">
              <span id="score">Score: {score}</span>
              <span className="munchman-level">Lv {levelNum}/4 · {LEVEL_NEED[levelNum - 1] >= 1 ? 'eat all' : `eat ${Math.round(LEVEL_NEED[levelNum - 1] * 100)}%`}</span>
              <span className={`munchman-timer ${isUrgent ? 'urgent-text' : ''}`}>
                {timerDisplay}
              </span>
              {streak > 0 && (
                <span style={{ color: 'var(--munchies-yellow)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 3 }}>
                  <Flame size={14} color="#FF9800" /> {streak}d Streak
                </span>
              )}
              <div className="munchman-lives">
                {Array.from({ length: lives }).map((_, i) => (
                  <div key={i} className="munchman-life"></div>
                ))}
              </div>
            </div>

            <div className={`munchman-canvas-wrap ${isUrgent ? 'urgent' : ''}`}>
              <button
                className="munchman-mute-btn"
                onClick={toggleSound}
                aria-label="Toggle sound"
              >
                {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
              </button>

              <canvas ref={canvasRef}></canvas>

              {(!gameStarted || gameOver) && (
                <div className="munchman-overlay-screen">
                  {checkingPlayStatus ? (
                    <p style={{ color: '#ccc' }}>Checking play status...</p>
                  ) : !gameOver ? (
                    <>
                      <h2>Ready to Munch?</h2>
                      <p>Gobble every mini burger before the Pickle Bunch catches your T-Rex! Grab a giant burger power-up to turn the tables. You've got 90 seconds on the clock — the last 10 get tense.</p>
                      <button className="munchman-btn" onClick={handlePlayButtonClick}>
                        Play Now
                      </button>
                    </>
                  ) : (
                    <>
                      <h2>
                        {gameWon
                          ? '🎉 Victory!'
                          : gameReason === 'time'
                          ? "⏰ Time's up!"
                          : '💥 Game Over'}
                      </h2>
                      <p>
                        {gameWon
                          ? `Every burger munched! Score: ${score}. Solid run.`
                          : gameReason === 'time'
                          ? `The clock beat you this time. Score: ${score}. Try to move faster next round!`
                          : `The Pickle Bunch caught your T-Rex. Score: ${score}. Give it another go!`}
                      </p>

                      {rewardMsg && (
                        <div style={{
                          background: 'rgba(255, 199, 44, 0.2)',
                          border: '1px solid var(--munchies-yellow)',
                          color: 'var(--munchies-yellow)',
                          padding: '8px 16px',
                          borderRadius: '8px',
                          fontWeight: 700,
                          fontSize: 14,
                          marginBottom: 12
                        }}>
                          <Trophy size={16} style={{ display: 'inline', marginRight: 6, verticalAlign: 'middle' }} />
                          {rewardMsg}
                        </div>
                      )}

                      <button className="munchman-btn" onClick={handlePlayButtonClick}>
                        Play Again
                      </button>

                      {weekInfo && (
                        <p style={{ fontSize: 12, color: '#ccc', marginTop: 0, marginBottom: 10 }}>
                          Burger XP this week: <b>{weekInfo.week.toLocaleString()}</b>
                          {weekInfo.done ? ' · weekly Monsta Coins maxed out!' : ` · next +${weekInfo.bonus} Monsta Coins at ${weekInfo.goal.toLocaleString()} XP`}
                        </p>
                      )}

                      {breakdown && (breakdown.dots > 0 || breakdown.pellets > 0 || breakdown.ghosts > 0) && (
                        <div style={{
                          display: 'flex',
                          justifyContent: 'center',
                          gap: 14,
                          fontSize: 12,
                          color: '#ccc',
                          marginBottom: 10
                        }}>
                          <span>🍔 x{breakdown.dots}</span>
                          <span>⚡ x{breakdown.pellets}</span>
                          <span>👻 x{breakdown.ghosts}</span>
                          <span>🏁 Level {breakdown.level}/4</span>
                        </div>
                      )}

                      {rankInfo && rankInfo.rank && (
                        <p style={{ fontSize: 13, color: 'var(--munchies-yellow)', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 0, marginBottom: 6 }}>
                          <Award size={14} /> You'd rank #{rankInfo.rank} of {rankInfo.total} (top {rankInfo.percentile}%)
                        </p>
                      )}

                      <GameTopScore game="munch_man" refreshKey={`${score}-${weekInfo ? weekInfo.week : ''}`} />


                    </>
                  )}
                </div>
              )}
            </div>

            {/* upright phone: Game Boy style pad. Sideways phone: one floating joystick zone on the left; the boost button sits on the right. */}
            <DPad onDir={setDir} />
            <StickZone side="left" onDir={setDir} />
            {boostOffer && (
              <button
                type="button"
                className="mm-boost-btn"
                aria-label="Speed boost"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (gameStateRef.current && gameStateRef.current.activateBoost) gameStateRef.current.activateBoost();
                }}
              >
                <span className="mm-boost-ring" />
                <span className="mm-boost-icon">⚡</span>
                <span className="mm-boost-label">BOOST</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <MunchManRulesModal
        isOpen={showRules}
        onClose={() => setShowRules(false)}
        onConfirm={handleConfirmRules}
        streak={streak}
      />
    </>
  );
}
