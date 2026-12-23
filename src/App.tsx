import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Film, X } from 'lucide-react';
import { GameHUD } from './components/GameHUD';
import { ServerBrowser } from './components/ServerBrowser';
import { soundEngine } from './game/audio';
import { GameEngine, type HudSnapshot } from './game/engine';
import {
  startCinematicTrailerRecording,
  type TrailerHandle,
  type TrailerProgress,
} from './game/trailerRecorder';
import { DEFAULT_BLOCK_COLOR_INDEX, AOS_PALETTE } from './shared/constants';
import type {
  ChatMessage,
  ClientMessage,
  IntelState,
  KillFeedEntry,
  KillstreakId,
  MapId,
  PlayerSnapshot,
  ServerMessage,
  ServerRoomInfo,
  TeamId,
  TentState,
  ToolId,
  WeaponId,
} from './shared/types';

const DEFAULT_HUD: HudSnapshot = {
  hp: 100,
  tool: 'weapon',
  weapon: 'pistol',
  ammoMag: 12,
  ammoReserve: 72,
  reloading: false,
  blocks: 50,
  grenades: 3,
  cookingFuse: null,
  paletteIndex: DEFAULT_BLOCK_COLOR_INDEX,
  selectedColor: AOS_PALETTE[DEFAULT_BLOCK_COLOR_INDEX],
  aiming: false,
  crouching: false,
  pointerLocked: false,
  inTentRange: false,
  carryingIntel: false,
  playerX: 64,
  playerZ: 64,
  playerYaw: 0,
  hitMarker: null,
  damageFlashAt: 0,
  attackerAngle: null,
  spreadVisual: 0,
  lineBuildCount: 0,
  cash: 500,
  ownedWeapons: ['pistol'],
  mode: 'orbit',
  targetLookText: '',
  uavActive: false,
  airstrikeTargeting: false,
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const yourIdRef = useRef<string>('');
  const bannerTimerRef = useRef<number | null>(null);

  // Screen & Server Browser state
  const [inGame, setInGame] = useState(false);
  const [servers, setServers] = useState<ServerRoomInfo[]>([]);
  const [loadingServers, setLoadingServers] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState<string>(() => {
    return localStorage.getItem('aos_callsign') || 'Soldier';
  });

  // Live match state
  const [serverName, setServerName] = useState('Ironspade · Babel 24/7');
  const [gameMode, setGameMode] = useState<'CTF' | 'TC'>('CTF');
  const [scores, setScores] = useState({ blue: 0, green: 0, limit: 5 });
  const [intel, setIntel] = useState<IntelState[]>([]);
  const [tents, setTents] = useState<TentState[]>([]);
  const [players, setPlayers] = useState<PlayerSnapshot[]>([]);
  const [kills, setKills] = useState<KillFeedEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [botsEnabled, setBotsEnabled] = useState(true);
  const [yourTeam, setYourTeam] = useState<TeamId>('blue');
  const [yourWeapon, setYourWeapon] = useState<WeaponId>('pistol');
  const [cash, setCash] = useState(500);
  const [ownedWeapons, setOwnedWeapons] = useState<WeaponId[]>(['pistol']);
  const [cashToast, setCashToast] = useState<{ id: number; delta: number; reason?: string } | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(DEFAULT_HUD);
  const [minimapVersion, setMinimapVersion] = useState(0);

  // Overlays
  const [showDeployModal, setShowDeployModal] = useState(false);
  const [showPauseMenu, setShowPauseMenu] = useState(false);
  const [showShopModal, setShowShopModal] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showFullMap, setShowFullMap] = useState(false);
  const [chatOpen, setChatOpen] = useState<'all' | 'team' | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [deployTeam, setDeployTeam] = useState<TeamId>('blue');
  const [deployWeapon, setDeployWeapon] = useState<WeaponId>('pistol');
  const [muted, setMuted] = useState(false);
  const [respawnAt, setRespawnAt] = useState<number | null>(null);
  const [roundOverWinner, setRoundOverWinner] = useState<TeamId | 'draw' | null>(null);
  const [roundResetAt, setRoundResetAt] = useState<number | null>(null);
  const [roundEndsAt, setRoundEndsAt] = useState<number>(Date.now() + 15 * 60 * 1000);
  const [lobbyStartedAt, setLobbyStartedAt] = useState<number>(Date.now());
  const [bannerText, setBannerText] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const cashToastTimerRef = useRef<number | null>(null);
  const [streakCount, setStreakCount] = useState(0);
  const [unlockedStreaks, setUnlockedStreaks] = useState<KillstreakId[]>([]);
  const [usedStreaks, setUsedStreaks] = useState<KillstreakId[]>([]);
  const [multiKill, setMultiKill] = useState<{ label: string; count: number; id: number } | null>(null);
  const [nukeIncoming, setNukeIncoming] = useState<{ callerName: string; team: TeamId; impactAt: number } | null>(null);
  const [nukeFlashAt, setNukeFlashAt] = useState(0);
  const multiKillTimerRef = useRef<number | null>(null);
  const prevUnlockedRef = useRef<KillstreakId[]>([]);
  const [trailerState, setTrailerState] = useState<TrailerProgress | null>(null);
  const trailerHandleRef = useRef<TrailerHandle | null>(null);
  const trailerWsRef = useRef<WebSocket | null>(null);
  const trailerPreviewRef = useRef<HTMLCanvasElement | null>(null);
  const trailerStartTimerRef = useRef<number | null>(null);

  const showBanner = useCallback((text: string) => {
    setBannerText(text);
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setBannerText(null), 3500);
  }, []);

  const sendWs = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const fetchServers = useCallback(async () => {
    setLoadingServers(true);
    try {
      const res = await fetch('/api/servers');
      if (!res.ok) throw new Error('Server list unavailable');
      const data = (await res.json()) as { servers: ServerRoomInfo[] };
      setServers(data.servers);
      setConnError(null);
    } catch {
      setConnError('Could not load live server list.');
    } finally {
      setLoadingServers(false);
    }
  }, []);

  useEffect(() => {
    fetchServers();
    const id = window.setInterval(fetchServers, 5000);
    return () => window.clearInterval(id);
  }, [fetchServers]);

  // Mount Three.js engine once
  useEffect(() => {
    if (!mountRef.current) return;
    const engine = new GameEngine(
      mountRef.current,
      sendWs,
      (snap) => setHud(snap),
      () => setMinimapVersion((v) => v + 1)
    );
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [sendWs]);

  // Keep engine input blocked while menus or chat are open
  useEffect(() => {
    const blocked = !inGame || showDeployModal || showPauseMenu || showShopModal || chatOpen !== null;
    engineRef.current?.setInputBlocked(blocked);
  }, [inGame, showDeployModal, showPauseMenu, showShopModal, chatOpen]);

  // Periodic timer for respawn / nuke / round reset countdowns & killfeed expiry
  useEffect(() => {
    if (!inGame) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      setKills((prev) => prev.filter((k) => t - k.timestamp < 7500));
    }, 100);
    return () => window.clearInterval(id);
  }, [inGame]);

  // Nuke incoming klaxon tick
  useEffect(() => {
    if (!nukeIncoming) return;
    const tick = () => {
      const left = nukeIncoming.impactAt - Date.now();
      if (left > 0) soundEngine.playNukeSirenTick(left < 2800);
    };
    tick();
    const id = window.setInterval(tick, 850);
    return () => window.clearInterval(id);
  }, [nukeIncoming]);

  const handleServerMessage = useCallback(
    (msg: ServerMessage) => {
      const engine = engineRef.current;
      switch (msg.type) {
        case 'init':
        case 'map_reset': {
          const p = msg.payload;
          yourIdRef.current = p.yourId;
          setServerName(p.serverName);
          setGameMode(p.mode);
          setScores(p.scores);
          setIntel(p.intel);
          setTents(p.tents);
          setPlayers(p.players);
          setRoundOverWinner(p.roundOverWinner);
          setRoundResetAt(p.roundResetAt);
          setRoundEndsAt(p.roundEndsAt);
          setLobbyStartedAt(p.lobbyStartedAt);
          setNukeIncoming(p.nukeState ? { callerName: p.nukeState.callerName, team: p.nukeState.team, impactAt: p.nukeState.impactAt } : null);
          setNukeFlashAt(0);
          if (msg.type === 'init') {
            setChatMessages([]);
            setKills([]);
            setShowDeployModal(true);
            setShowPauseMenu(false);
            setInGame(true);
            setConnecting(false);
          }
          setStreakCount(0);
          setUnlockedStreaks([]);
          setUsedStreaks([]);
          setMultiKill(null);
          prevUnlockedRef.current = [];
          const self = p.players.find((pl) => pl.id === p.yourId);
          if (self) {
            setYourTeam(self.team);
            setDeployTeam(self.team);
            setCash(self.cash);
            setOwnedWeapons(self.ownedWeapons);
            setYourWeapon(self.weapon);
            setDeployWeapon(self.weapon);
          }
          engine?.loadMapFromRLE(
            p.roomId,
            p.rle,
            p.intel,
            p.tents,
            p.targets,
            p.targetsEnabled,
            p.yourId
          );
          engine?.syncAircraft(p.aircraft ?? []);
          if (p.nukeState) {
            engine?.spawnNukeIncoming(p.nukeState.team, p.nukeState.impactAt, p.nukeState.targetX, p.nukeState.targetZ);
          } else {
            engine?.clearNukeVisuals();
          }
          if (self && self.alive && msg.type === 'map_reset') {
            engine?.spawnLocalPlayer(self);
          } else {
            engine?.syncPlayers(p.players);
          }
          break;
        }
        case 'player_join': {
          setPlayers((prev) => {
            if (prev.some((x) => x.id === msg.player.id)) return prev;
            const next = [...prev, msg.player];
            engine?.syncPlayers(next);
            return next;
          });
          break;
        }
        case 'player_leave': {
          setPlayers((prev) => {
            const next = prev.filter((x) => x.id !== msg.playerId);
            engine?.syncPlayers(next);
            return next;
          });
          break;
        }
        case 'player_spawn': {
          if (msg.player.id === yourIdRef.current) {
            setYourTeam(msg.player.team);
            setYourWeapon(msg.player.weapon);
            setCash(msg.player.cash);
            setOwnedWeapons(msg.player.ownedWeapons);
            setRespawnAt(null);
            engine?.spawnLocalPlayer(msg.player);
          }
          setPlayers((prev) => {
            const exists = prev.some((x) => x.id === msg.player.id);
            const next = exists
              ? prev.map((x) => (x.id === msg.player.id ? msg.player : x))
              : [...prev, msg.player];
            engine?.syncPlayers(next);
            return next;
          });
          break;
        }
        case 'player_update': {
          setPlayers(msg.players);
          engine?.syncPlayers(msg.players);
          break;
        }
        case 'voxel_batch': {
          engine?.applyVoxelEdits(msg.edits, true);
          if (msg.collapsed) soundEngine.playCollapse();
          break;
        }
        case 'voxel_damage': {
          engine?.applyVoxelDamage(msg.updates);
          break;
        }
        case 'tracer': {
          engine?.spawnTracer(msg.from, msg.to, msg.team, msg.weapon, msg.ownerId);
          break;
        }
        case 'hit_confirm': {
          engine?.handleHitConfirm(msg.headshot, msg.killed, msg.damage);
          break;
        }
        case 'cash_update': {
          setCash(msg.cash);
          setOwnedWeapons(msg.ownedWeapons);
          setYourWeapon(msg.equippedWeapon);
          setDeployWeapon(msg.equippedWeapon);
          engine?.applyCashUpdate(msg.cash, msg.ownedWeapons, msg.equippedWeapon, msg.delta);
          if (msg.delta && msg.delta !== 0) {
            setCashToast({ id: Date.now() + Math.random(), delta: msg.delta, reason: msg.reason });
            if (cashToastTimerRef.current) window.clearTimeout(cashToastTimerRef.current);
            cashToastTimerRef.current = window.setTimeout(() => setCashToast(null), 2400);
          }
          break;
        }
        case 'damage_taken': {
          engine?.handleDamageTaken(msg.hp, msg.attackerX, msg.attackerZ);
          break;
        }
        case 'player_death': {
          setKills((prev) => [...prev.slice(-6), msg.kill]);
          if (msg.victimId === yourIdRef.current) {
            setRespawnAt(msg.respawnAt);
            engine?.setDeadState();
          }
          break;
        }
        case 'grenade_spawn': {
          engine?.addGrenade(msg.grenade);
          break;
        }
        case 'grenade_explode': {
          engine?.explodeGrenadeVisual(msg.id, msg.x, msg.y, msg.z, msg.edits);
          break;
        }
        case 'objective_update': {
          setScores(msg.scores);
          setIntel(msg.intel);
          setTents(msg.tents);
          if (msg.roundEndsAt) setRoundEndsAt(msg.roundEndsAt);
          engine?.updateObjectives(msg.scores, msg.intel, msg.tents);
          if (msg.event) {
            const ev = msg.event;
            const teamLabel = ev.team === 'blue' ? 'BLUE' : 'RED';
            if (ev.kind === 'intel_taken') {
              showBanner(`${ev.actorName ?? 'Player'} stole the ${teamLabel} intel`);
              soundEngine.playObjective('taken');
            } else if (ev.kind === 'intel_dropped') {
              showBanner(`${teamLabel} intel dropped`);
              soundEngine.playObjective('dropped');
            } else if (ev.kind === 'intel_returned') {
              showBanner(`${teamLabel} intel returned`);
              soundEngine.playObjective('returned');
            } else if (ev.kind === 'intel_captured') {
              showBanner(`${teamLabel} team captured the intel!`);
              soundEngine.playObjective('captured');
            } else if (ev.kind === 'tc_captured') {
              showBanner(`${teamLabel} captured ${ev.label ?? 'sector'}`);
              soundEngine.playObjective('captured');
            }
          }
          break;
        }
        case 'resupply': {
          engine?.handleResupply(msg.hp);
          break;
        }
        case 'target_update': {
          engine?.updateTargets(msg.targets, msg.enabled);
          break;
        }
        case 'chat': {
          setChatMessages((prev) => [...prev.slice(-14), msg.message]);
          break;
        }
        case 'round_over': {
          setRoundOverWinner(msg.winner);
          setRoundResetAt(msg.resetAt);
          soundEngine.playObjective('captured');
          break;
        }
        case 'streak_update': {
          setStreakCount(msg.streakCount);
          setUnlockedStreaks(msg.unlockedStreaks);
          setUsedStreaks(msg.usedStreaks);
          const gotNewUnlock = msg.unlockedStreaks.some((s) => !prevUnlockedRef.current.includes(s));
          prevUnlockedRef.current = msg.unlockedStreaks;
          if (gotNewUnlock) {
            soundEngine.playStreakUnlock();
          }
          if (msg.multiKill) {
            setMultiKill({
              label: msg.multiKill.label,
              count: msg.multiKill.count,
              id: Date.now() + Math.random(),
            });
            soundEngine.playMultiKill(msg.multiKill.count);
            if (multiKillTimerRef.current) window.clearTimeout(multiKillTimerRef.current);
            multiKillTimerRef.current = window.setTimeout(() => setMultiKill(null), 2300);
          }
          break;
        }
        case 'aircraft_update': {
          engine?.syncAircraft(msg.aircraft);
          break;
        }
        case 'aircraft_destroy': {
          engine?.handleAircraftDestroy(msg.id, msg.kind, msg.x, msg.y, msg.z);
          break;
        }
        case 'airstrike_bomb': {
          engine?.handleAirstrikeBomb(msg.x, msg.y, msg.z, msg.edits);
          break;
        }
        case 'nuke_incoming': {
          setNukeIncoming({ callerName: msg.callerName, team: msg.team, impactAt: msg.impactAt });
          engine?.spawnNukeIncoming(msg.team, msg.impactAt, msg.targetX, msg.targetZ);
          break;
        }
        case 'nuke_detonate': {
          setNukeIncoming(null);
          setNukeFlashAt(Date.now());
          engine?.detonateNukeVisual(msg.x, msg.y, msg.z, msg.edits);
          break;
        }
        case 'error': {
          setConnError(msg.message);
          setConnecting(false);
          break;
        }
      }
    },
    [showBanner]
  );

  const joinServer = useCallback(
    (roomId: MapId) => {
      soundEngine.unlock();
      const trimmed = playerName.trim().slice(0, 18) || 'Soldier';
      localStorage.setItem('aos_callsign', trimmed);
      setConnecting(true);
      setConnError(null);

      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join', roomId, name: trimmed }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          handleServerMessage(msg);
        } catch {
          // Ignore malformed packet
        }
      };
      ws.onerror = () => {
        setConnError('Connection lost. Please retry.');
        setConnecting(false);
      };
      ws.onclose = () => {
        wsRef.current = null;
      };
    },
    [playerName, handleServerMessage]
  );

  const leaveServer = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setInGame(false);
    setShowDeployModal(false);
    setShowPauseMenu(false);
    setShowShopModal(false);
    setShowScoreboard(false);
    setShowFullMap(false);
    setChatOpen(null);
    setRoundOverWinner(null);
    setRespawnAt(null);
    setStreakCount(0);
    setUnlockedStreaks([]);
    setUsedStreaks([]);
    setMultiKill(null);
    setNukeIncoming(null);
    setNukeFlashAt(0);
    prevUnlockedRef.current = [];
    engineRef.current?.setOrbitMode();
    fetchServers();
  }, [fetchServers]);

  const handleDeployConfirm = useCallback(() => {
    soundEngine.unlock();
    sendWs({ type: 'deploy', team: deployTeam, weapon: deployWeapon });
    setShowDeployModal(false);
    setShowPauseMenu(false);
    setTimeout(() => engineRef.current?.requestPointerLock(), 60);
  }, [deployTeam, deployWeapon, sendWs]);

  const triggerKillstreak = useCallback(
    (streak: KillstreakId) => {
      if (!unlockedStreaks.includes(streak) || usedStreaks.includes(streak)) return;
      if (streak === 'airstrike') {
        engineRef.current?.toggleAirstrikeTargeting();
        if (!document.pointerLockElement) {
          engineRef.current?.requestPointerLock(true);
        }
      } else if (streak === 'heli' || streak === 'nuke') {
        engineRef.current?.startRadioCallIn(streak);
      } else {
        sendWs({ type: 'call_streak', streak });
      }
    },
    [unlockedStreaks, usedStreaks, sendWs]
  );

  // Global in-game keyboard shortcuts (Tab scoreboard, M map, B shop, T/Y chat, , team, Esc menu, Shift+1..4 killstreaks)
  useEffect(() => {
    if (!inGame) return;
    const onDown = (e: KeyboardEvent) => {
      if (chatOpen) return;
      if (e.shiftKey && !showDeployModal && !showPauseMenu && !showShopModal) {
        if (e.code === 'Digit1') {
          e.preventDefault();
          triggerKillstreak('uav');
          return;
        } else if (e.code === 'Digit2') {
          e.preventDefault();
          triggerKillstreak('airstrike');
          return;
        } else if (e.code === 'Digit3') {
          e.preventDefault();
          triggerKillstreak('heli');
          return;
        } else if (e.code === 'Digit4') {
          e.preventDefault();
          triggerKillstreak('nuke');
          return;
        }
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        setShowScoreboard(true);
      } else if (e.code === 'KeyM') {
        setShowFullMap(true);
      } else if (e.code === 'KeyB' && !showDeployModal && !showPauseMenu) {
        e.preventDefault();
        setShowShopModal((prev) => {
          const next = !prev;
          if (next) engineRef.current?.exitPointerLock();
          else setTimeout(() => engineRef.current?.requestPointerLock(), 40);
          return next;
        });
      } else if (e.code === 'KeyT' && !showDeployModal && !showPauseMenu && !showShopModal) {
        e.preventDefault();
        engineRef.current?.exitPointerLock();
        setChatOpen('all');
        setChatDraft('');
      } else if (e.code === 'KeyY' && !showDeployModal && !showPauseMenu && !showShopModal) {
        e.preventDefault();
        engineRef.current?.exitPointerLock();
        setChatOpen('team');
        setChatDraft('');
      } else if (e.code === 'Comma' && !showDeployModal) {
        engineRef.current?.exitPointerLock();
        setShowDeployModal(true);
        setShowPauseMenu(false);
        setShowShopModal(false);
      } else if (e.code === 'Escape') {
        if (showDeployModal) return;
        if (showShopModal) {
          setShowShopModal(false);
          setTimeout(() => engineRef.current?.requestPointerLock(), 40);
          return;
        }
        setShowPauseMenu((prev) => {
          const next = !prev;
          if (next) engineRef.current?.exitPointerLock();
          return next;
        });
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Tab') setShowScoreboard(false);
      else if (e.code === 'KeyM') setShowFullMap(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [inGame, chatOpen, showDeployModal, showPauseMenu, showShopModal, triggerKillstreak]);

  const cleanupTrailerSpectator = useCallback(() => {
    if (trailerStartTimerRef.current) {
      window.clearTimeout(trailerStartTimerRef.current);
      trailerStartTimerRef.current = null;
    }
    if (trailerWsRef.current) {
      trailerWsRef.current.close();
      trailerWsRef.current = null;
      engineRef.current?.setOrbitMode();
    }
  }, []);

  const closeTrailerModal = useCallback(() => {
    if (trailerState?.downloadUrl) {
      URL.revokeObjectURL(trailerState.downloadUrl);
    }
    trailerHandleRef.current?.cancel();
    trailerHandleRef.current = null;
    cleanupTrailerSpectator();
    setTrailerState(null);
  }, [trailerState?.downloadUrl, cleanupTrailerSpectator]);

  const startTrailerCapture = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (trailerState && (trailerState.phase === 'connecting' || trailerState.phase === 'recording' || trailerState.phase === 'encoding')) {
      return;
    }
    if (trailerState?.downloadUrl) {
      URL.revokeObjectURL(trailerState.downloadUrl);
    }
    soundEngine.unlock();
    engine.exitPointerLock();
    setShowPauseMenu(false);
    setShowShopModal(false);

    const beginRecording = () => {
      setTrailerState({
        phase: 'recording',
        progress: 0,
        shotLabel: 'Intro · Ironspade',
      });
      // Give React one tick to mount preview canvas before attaching recorder
      window.setTimeout(() => {
        if (!engineRef.current) return;
        trailerHandleRef.current = startCinematicTrailerRecording(
          engineRef.current,
          (prog) => setTrailerState(prog),
          () => {
            trailerHandleRef.current = null;
            cleanupTrailerSpectator();
          },
          () => trailerPreviewRef.current
        );
      }, 40);
    };

    // If already inside a live match, capture directly from this lobby!
    if (inGame && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      beginRecording();
      return;
    }

    // Otherwise connect a temporary spectator socket to the busiest live lobby
    setTrailerState({
      phase: 'connecting',
      progress: 0.02,
      shotLabel: 'Connecting to live lobby...',
    });
    cleanupTrailerSpectator();
    const busiest = [...servers].sort((a, b) => b.players - a.players)[0];
    const targetRoom: MapId = busiest?.id ?? 'babel';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    trailerWsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join', roomId: targetRoom, name: 'CamBot' }));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        if (msg.type === 'init' || msg.type === 'map_reset') {
          const p = msg.payload;
          engine.loadMapFromRLE(p.roomId, p.rle, p.intel, p.tents, p.targets, p.targetsEnabled, p.yourId);
          engine.syncPlayers(p.players);
          engine.syncAircraft(p.aircraft ?? []);
          if (msg.type === 'init') {
            // Brief warmup so live soldiers & bots spread across the battlefield
            trailerStartTimerRef.current = window.setTimeout(beginRecording, 950);
          }
        } else if (msg.type === 'player_update') {
          engine.syncPlayers(msg.players);
        } else if (msg.type === 'tracer') {
          engine.spawnTracer(msg.from, msg.to, msg.team, msg.weapon, msg.ownerId);
        } else if (msg.type === 'voxel_batch') {
          engine.applyVoxelEdits(msg.edits, true);
        } else if (msg.type === 'aircraft_update') {
          engine.syncAircraft(msg.aircraft);
        } else if (msg.type === 'airstrike_bomb') {
          engine.handleAirstrikeBomb(msg.x, msg.y, msg.z, msg.edits);
        } else if (msg.type === 'grenade_explode') {
          engine.explodeGrenadeVisual(msg.id, msg.x, msg.y, msg.z, msg.edits);
        } else if (msg.type === 'nuke_incoming') {
          engine.spawnNukeIncoming(msg.team, msg.impactAt, msg.targetX, msg.targetZ);
        } else if (msg.type === 'nuke_detonate') {
          engine.detonateNukeVisual(msg.x, msg.y, msg.z, msg.edits);
        }
      } catch {
        // ignore malformed packet
      }
    };
    ws.onerror = () => {
      cleanupTrailerSpectator();
      setTrailerState({
        phase: 'error',
        progress: 0,
        shotLabel: 'Connection failed',
        error: 'Could not connect to a live lobby to record the trailer.',
      });
    };
  }, [inGame, servers, trailerState, cleanupTrailerSpectator]);

  const handleChatSubmit = () => {
    const clean = chatDraft.trim();
    if (clean && chatOpen) {
      sendWs({ type: 'chat', text: clean, teamOnly: chatOpen === 'team' });
    }
    setChatOpen(null);
    setChatDraft('');
    setTimeout(() => engineRef.current?.requestPointerLock(), 40);
  };

  const respawnLeftSec = respawnAt ? Math.max(0, Math.ceil((respawnAt - nowMs) / 1000)) : null;
  const roundResetLeftSec = roundResetAt
    ? Math.max(0, Math.ceil((roundResetAt - nowMs) / 1000))
    : null;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#18222d]">
      {/* Isolated WebGL canvas container (never re-created on React state updates) */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {!inGame ? (
        <ServerBrowser
          servers={servers}
          loading={loadingServers}
          playerName={playerName}
          onNameChange={setPlayerName}
          onRefresh={fetchServers}
          onJoin={joinServer}
          onRecordTrailer={startTrailerCapture}
          trailerBusy={
            trailerState !== null &&
            (trailerState.phase === 'connecting' ||
              trailerState.phase === 'recording' ||
              trailerState.phase === 'encoding')
          }
          connecting={connecting}
          error={connError}
        />
      ) : (
        <GameHUD
          hud={hud}
          serverName={serverName}
          mode={gameMode}
          scores={scores}
          intel={intel}
          tents={tents}
          players={players}
          yourId={yourIdRef.current}
          yourTeam={yourTeam}
          yourWeapon={yourWeapon}
          kills={kills}
          chatMessages={chatMessages}
          chatOpen={chatOpen}
          chatDraft={chatDraft}
          onChatDraftChange={setChatDraft}
          onChatSubmit={handleChatSubmit}
          onChatCancel={() => {
            setChatOpen(null);
            setChatDraft('');
          }}
          showScoreboard={showScoreboard}
          showFullMap={showFullMap}
          showDeployModal={showDeployModal}
          showPauseMenu={showPauseMenu}
          showShopModal={showShopModal}
          cash={cash}
          ownedWeapons={ownedWeapons}
          cashToast={cashToast}
          onBuyWeapon={(w: WeaponId) => {
            sendWs({ type: 'buy_weapon', weapon: w });
          }}
          onOpenShop={() => {
            engineRef.current?.exitPointerLock();
            setShowPauseMenu(false);
            setShowShopModal(true);
          }}
          onCloseShop={() => {
            setShowShopModal(false);
            setTimeout(() => engineRef.current?.requestPointerLock(), 40);
          }}
          deployTeam={deployTeam}
          deployWeapon={deployWeapon}
          onDeployTeamChange={setDeployTeam}
          onDeployWeaponChange={setDeployWeapon}
          onDeployConfirm={handleDeployConfirm}
          onResume={() => {
            setShowPauseMenu(false);
            setTimeout(() => engineRef.current?.requestPointerLock(), 40);
          }}
          onOpenDeploy={() => {
            setShowPauseMenu(false);
            setShowShopModal(false);
            setShowDeployModal(true);
          }}
          onResetMap={() => {
            sendWs({ type: 'reset_map' });
            setShowPauseMenu(false);
          }}
          onLeaveServer={leaveServer}
          botsEnabled={botsEnabled}
          onToggleBots={() => {
            const next = !botsEnabled;
            setBotsEnabled(next);
            sendWs({ type: 'toggle_bots', enabled: next });
          }}
          muted={muted}
          onToggleMute={() => {
            const next = !muted;
            setMuted(next);
            soundEngine.muted = next;
          }}
          nowMs={nowMs}
          respawnLeftSec={respawnLeftSec}
          roundOverWinner={roundOverWinner}
          roundResetLeftSec={roundResetLeftSec}
          roundEndsAt={roundEndsAt}
          lobbyStartedAt={lobbyStartedAt}
          bannerText={bannerText}
          minimapSource={engineRef.current?.minimapCanvas ?? null}
          minimapVersion={minimapVersion}
          onSelectTool={(t: ToolId) => engineRef.current?.selectTool(t)}
          onSelectColor={(idx: number) => engineRef.current?.selectPaletteIndex(idx)}
          streakCount={streakCount}
          unlockedStreaks={unlockedStreaks}
          usedStreaks={usedStreaks}
          multiKill={multiKill}
          nukeIncoming={nukeIncoming}
          nukeFlashAt={nukeFlashAt}
          onTriggerStreak={triggerKillstreak}
          onRecordTrailer={startTrailerCapture}
        />
      )}

      {/* Cinematic Trailer Recorder & MP4 Download Modal */}
      {trailerState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-2xl bg-[#0e1621]/98 border border-slate-500/45 rounded-lg overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-700/60">
              <div className="flex items-center gap-2.5">
                <Film className="w-4 h-4 text-indigo-400" />
                <span className="font-display text-lg font-bold text-white tracking-wide">
                  Ironspade Cinematic Trailer (MP4)
                </span>
              </div>
              <button
                type="button"
                onClick={closeTrailerModal}
                className="text-slate-400 hover:text-white p-1 rounded cursor-pointer"
                aria-label="Close trailer modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative bg-black aspect-video w-full overflow-hidden">
              {trailerState.phase === 'done' && trailerState.downloadUrl ? (
                <video
                  src={trailerState.downloadUrl}
                  controls
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="w-full h-full block bg-black"
                />
              ) : (
                <canvas
                  ref={trailerPreviewRef}
                  width={640}
                  height={360}
                  className="w-full h-full block bg-black"
                />
              )}
              {trailerState.phase === 'connecting' && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/75 text-sm font-mono text-slate-200">
                  {trailerState.shotLabel}
                </div>
              )}
              {trailerState.phase === 'encoding' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 text-sm font-mono text-amber-200">
                  <span>Finalizing MP4...</span>
                  <span className="text-xs text-slate-400">Packaging video for playback &amp; download</span>
                </div>
              )}
              {trailerState.phase === 'error' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 px-6 text-center">
                  <div className="text-sm font-semibold text-red-300">
                    {trailerState.error || 'Could not record trailer.'}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono text-slate-300">{trailerState.shotLabel}</span>
                <span className="font-mono text-slate-400 tabular-nums">
                  {Math.round(trailerState.progress * 100)}%
                </span>
              </div>
              <div className="w-full h-2 bg-slate-800 rounded overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    trailerState.phase === 'done'
                      ? 'bg-emerald-400'
                      : trailerState.phase === 'error'
                        ? 'bg-red-500'
                        : 'bg-indigo-400'
                  }`}
                  style={{ width: `${Math.round(trailerState.progress * 100)}%` }}
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-0.5">
                {trailerState.phase === 'done' && trailerState.downloadUrl && (
                  <a
                    href={trailerState.downloadUrl}
                    download={trailerState.filename ?? 'ironspade-trailer.mp4'}
                    className="inline-flex items-center gap-2 px-4 py-1.5 rounded bg-[#2a6fe8] hover:bg-[#3a7ff5] text-white text-xs font-semibold transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download MP4</span>
                  </a>
                )}
                {trailerState.phase === 'recording' ||
                trailerState.phase === 'connecting' ||
                trailerState.phase === 'encoding' ? (
                  <button
                    type="button"
                    onClick={closeTrailerModal}
                    className="px-4 py-1.5 rounded border border-slate-600 text-slate-200 hover:text-white text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={closeTrailerModal}
                    className="px-4 py-1.5 rounded bg-slate-100 hover:bg-white text-slate-900 text-xs font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
