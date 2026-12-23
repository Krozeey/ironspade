import { useEffect, useRef } from 'react';
import { Crosshair, DollarSign, Film, Flag, Flame, Heart, Plane, Radar, Radiation, ShoppingBag, Volume2, VolumeX } from 'lucide-react';
import {
  AOS_PALETTE,
  MAP_X,
  MAP_Z,
  NUKE_COUNTDOWN_MS,
  STREAK_AIRSTRIKE_KILLS,
  STREAK_HELI_KILLS,
  STREAK_NUKE_KILLS,
  STREAK_UAV_KILLS,
  WEAPON_ORDER,
  WEAPONS,
} from '../shared/constants';
import type {
  ChatMessage,
  IntelState,
  KillFeedEntry,
  KillstreakId,
  PlayerSnapshot,
  TeamId,
  TentState,
  ToolId,
  WeaponId,
} from '../shared/types';
import type { HudSnapshot } from '../game/engine';

interface GameHUDProps {
  hud: HudSnapshot;
  serverName: string;
  mode: 'CTF' | 'TC';
  scores: { blue: number; green: number; limit: number };
  intel: IntelState[];
  tents: TentState[];
  players: PlayerSnapshot[];
  yourId: string;
  yourTeam: TeamId;
  yourWeapon: WeaponId;
  kills: KillFeedEntry[];
  chatMessages: ChatMessage[];
  chatOpen: 'all' | 'team' | null;
  chatDraft: string;
  onChatDraftChange: (v: string) => void;
  onChatSubmit: () => void;
  onChatCancel: () => void;
  showScoreboard: boolean;
  showFullMap: boolean;
  showDeployModal: boolean;
  showPauseMenu: boolean;
  showShopModal: boolean;
  cash: number;
  ownedWeapons: WeaponId[];
  cashToast: { id: number; delta: number; reason?: string } | null;
  onBuyWeapon: (w: WeaponId) => void;
  onOpenShop: () => void;
  onCloseShop: () => void;
  deployTeam: TeamId;
  deployWeapon: WeaponId;
  onDeployTeamChange: (t: TeamId) => void;
  onDeployWeaponChange: (w: WeaponId) => void;
  onDeployConfirm: () => void;
  onResume: () => void;
  onOpenDeploy: () => void;
  onResetMap: () => void;
  onLeaveServer: () => void;
  botsEnabled: boolean;
  onToggleBots: () => void;
  muted: boolean;
  onToggleMute: () => void;
  nowMs: number;
  respawnLeftSec: number | null;
  roundOverWinner: TeamId | 'draw' | null;
  roundResetLeftSec: number | null;
  roundEndsAt: number;
  lobbyStartedAt: number;
  bannerText: string | null;
  minimapSource: HTMLCanvasElement | null;
  minimapVersion: number;
  onSelectTool: (t: ToolId) => void;
  onSelectColor: (idx: number) => void;
  streakCount: number;
  unlockedStreaks: KillstreakId[];
  usedStreaks: KillstreakId[];
  multiKill: { label: string; count: number; id: number } | null;
  nukeIncoming: { callerName: string; team: TeamId; impactAt: number } | null;
  nukeFlashAt: number;
  onTriggerStreak: (s: KillstreakId) => void;
  onRecordTrailer: () => void;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatUptime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function MinimapView({
  source,
  version,
  size,
  playerX,
  playerZ,
  playerYaw,
  yourTeam,
  players,
  intel,
  tents,
  showFull,
  uavActive,
}: {
  source: HTMLCanvasElement | null;
  version: number;
  size: number;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  yourTeam: TeamId;
  players: PlayerSnapshot[];
  intel: IntelState[];
  tents: TentState[];
  showFull: boolean;
  uavActive: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const height = Math.round(size * (MAP_Z / MAP_X));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !source) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scaleX = size / MAP_X;
    const scaleZ = height / MAP_Z;
    ctx.clearRect(0, 0, size, height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, 0, 0, size, height);

    // Subtle grid lines matching chunk borders
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    const stepX = 16 * scaleX;
    const stepZ = 16 * scaleZ;
    for (let i = stepX; i < size; i += stepX) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, height);
      ctx.stroke();
    }
    for (let j = stepZ; j < height; j += stepZ) {
      ctx.beginPath();
      ctx.moveTo(0, j);
      ctx.lineTo(size, j);
      ctx.stroke();
    }

    // Tents / TC sectors
    for (const t of tents) {
      const x = t.x * scaleX;
      const z = t.z * scaleZ;
      ctx.fillStyle = t.team === 'blue' ? '#2563eb' : t.team === 'green' ? '#dc2626' : '#cbd5e1';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, z, showFull ? 7 : 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (showFull) {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px "DM Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t.label, x, z - 10);
      }
    }

    // Intel briefcases
    for (const item of intel) {
      const x = item.x * scaleX;
      const z = item.z * scaleZ;
      ctx.fillStyle = item.team === 'blue' ? '#60a5fa' : '#f87171';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      const r = showFull ? 6 : 3.5;
      ctx.fillRect(x - r, z - r, r * 2, r * 2);
      ctx.strokeRect(x - r, z - r, r * 2, r * 2);
    }

    // Teammates on minimap (enemies visible when carrying intel or while friendly UAV is active)
    for (const p of players) {
      if (!p.alive) continue;
      if (p.team !== yourTeam && !p.carryingIntel && !uavActive) continue;
      const x = p.x * scaleX;
      const z = p.z * scaleZ;
      const isEnemy = p.team !== yourTeam;
      ctx.fillStyle = isEnemy ? '#ef4444' : p.team === 'blue' ? '#3b82f6' : '#f87171';
      ctx.strokeStyle = isEnemy ? '#fef08a' : '#0f172a';
      ctx.lineWidth = isEnemy ? 1.4 : 1;
      ctx.beginPath();
      ctx.arc(x, z, showFull ? (isEnemy ? 5.2 : 4.5) : isEnemy ? 3.2 : 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Self heading triangle
    const sx = playerX * scaleX;
    const sz = playerZ * scaleZ;
    ctx.save();
    ctx.translate(sx, sz);
    ctx.rotate(-playerYaw);
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, showFull ? -9 : -5.5);
    ctx.lineTo(showFull ? 6 : 3.8, showFull ? 6 : 4);
    ctx.lineTo(showFull ? -6 : -3.8, showFull ? 6 : 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }, [source, version, size, height, playerX, playerZ, playerYaw, yourTeam, players, intel, tents, showFull, uavActive]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={height}
      className="block pixelated"
      style={{ width: size, height }}
    />
  );
}

export function GameHUD(props: GameHUDProps) {
  const {
    hud,
    serverName,
    mode,
    scores,
    intel,
    tents,
    players,
    yourId,
    yourTeam,
    yourWeapon,
    kills,
    chatMessages,
    chatOpen,
    chatDraft,
    onChatDraftChange,
    onChatSubmit,
    onChatCancel,
    showScoreboard,
    showFullMap,
    showDeployModal,
    showPauseMenu,
    showShopModal,
    cash,
    ownedWeapons,
    cashToast,
    onBuyWeapon,
    onOpenShop,
    onCloseShop,
    deployTeam,
    deployWeapon,
    onDeployTeamChange,
    onDeployWeaponChange,
    onDeployConfirm,
    onResume,
    onOpenDeploy,
    onResetMap,
    onLeaveServer,
    botsEnabled,
    onToggleBots,
    muted,
    onToggleMute,
    nowMs,
    respawnLeftSec,
    roundOverWinner,
    roundResetLeftSec,
    roundEndsAt,
    lobbyStartedAt,
    bannerText,
    minimapSource,
    minimapVersion,
    onSelectTool,
    onSelectColor,
    streakCount,
    unlockedStreaks,
    usedStreaks,
    multiKill,
    nukeIncoming,
    nukeFlashAt,
    onTriggerStreak,
    onRecordTrailer,
  } = props;

  const chatInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (chatOpen) {
      setTimeout(() => chatInputRef.current?.focus(), 0);
    }
  }, [chatOpen]);

  const bluePlayers = players
    .filter((p) => p.team === 'blue')
    .sort((a, b) => b.score - a.score || b.kills - a.kills);
  const greenPlayers = players
    .filter((p) => p.team === 'green')
    .sort((a, b) => b.score - a.score || b.kills - a.kills);

  const blueIntel = intel.find((i) => i.team === 'blue');
  const greenIntel = intel.find((i) => i.team === 'green');
  const hurtAge = performance.now() - hud.damageFlashAt;

  const weaponSpec = WEAPONS[hud.weapon];
  const toolSlots: Array<{ id: ToolId; key: string; label: string }> = [
    { id: 'weapon', key: '1', label: weaponSpec.shortName },
    { id: 'spade', key: '2', label: 'Spade' },
    { id: 'block', key: '3', label: 'Block' },
    { id: 'grenade', key: '4', label: 'Grenade' },
  ];

  const spreadPx = Math.round((hud.aiming ? 2 : 7) + hud.spreadVisual * 14);
  const showCrosshair =
    hud.mode === 'play' && !showDeployModal && !showPauseMenu && !showShopModal && !showFullMap;
  const sniperScoped =
    showCrosshair && hud.tool === 'weapon' && hud.weapon === 'sniper' && hud.aiming;

  return (
    <div className="absolute inset-0 z-10 pointer-events-none select-none overflow-hidden">
      {/* Subtle low-HP vignette & hurt flash */}
      {hud.mode === 'play' && hud.hp < 40 && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 110px rgba(185, 28, 28, ${Math.min(0.65, (40 - hud.hp) / 55)})`,
          }}
        />
      )}
      {hurtAge < 260 && (
        <div
          key={hud.damageFlashAt}
          className="absolute inset-0 pointer-events-none aos-hurt-flash"
          style={{ boxShadow: 'inset 0 0 140px rgba(220, 38, 38, 0.75)' }}
        />
      )}

      {/* Top-Left Score Bar + Killstreak Counter */}
      <div className="absolute top-3 left-3 flex items-center gap-2">
        <div className="flex items-center gap-3 bg-[#0f1722]/85 border border-slate-500/35 rounded px-3.5 py-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-blue-400 uppercase tracking-wide">Blue</span>
            <span className="font-mono text-lg font-bold text-white tabular-nums leading-none">
              {scores.blue}
            </span>
          </div>
          <span className="text-slate-500 text-xs">/ {scores.limit}</span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-lg font-bold text-white tabular-nums leading-none">
              {scores.green}
            </span>
            <span className="text-xs font-semibold text-red-400 uppercase tracking-wide">Red</span>
          </div>
          <span className="text-slate-600">·</span>
          <span
            className={`font-mono text-sm font-bold tabular-nums leading-none ${
              roundEndsAt - nowMs < 30000
                ? 'text-red-400'
                : roundEndsAt - nowMs < 120000
                  ? 'text-amber-300'
                  : 'text-slate-100'
            }`}
          >
            {formatClock(roundEndsAt - nowMs)}
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-xs text-slate-300 font-mono">{mode}</span>

          {mode === 'CTF' && (blueIntel?.carrierId || greenIntel?.carrierId) && (
            <div className="flex items-center gap-1.5 pl-1 border-l border-slate-600/50 text-xs text-amber-300">
              <Flag className="w-3.5 h-3.5" />
              <span>
                {blueIntel?.carrierId && greenIntel?.carrierId
                  ? 'Both intel taken'
                  : blueIntel?.carrierId
                    ? 'Blue intel taken'
                    : 'Red intel taken'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Top-Middle Killstreak Station (anchored center so top-left HUD updates never shift it) */}
      {hud.mode === 'play' && (
        <div
          className={`absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded px-4 py-2 border shadow-lg transition-colors ${
            streakCount >= STREAK_NUKE_KILLS
              ? 'bg-rose-950/95 border-rose-400/90 text-rose-100 animate-pulse'
              : streakCount >= STREAK_HELI_KILLS
                ? 'bg-red-950/92 border-red-400/80 text-red-200'
                : streakCount >= STREAK_AIRSTRIKE_KILLS
                  ? 'bg-amber-950/92 border-amber-400/75 text-amber-200'
                  : streakCount >= STREAK_UAV_KILLS
                    ? 'bg-sky-950/92 border-sky-400/70 text-sky-200'
                    : 'bg-[#0f1722]/90 border-slate-500/40 text-slate-300'
          }`}
        >
          <Flame
            className={`w-4 h-4 ${
              streakCount >= STREAK_NUKE_KILLS
                ? 'text-rose-400'
                : streakCount >= STREAK_HELI_KILLS
                  ? 'text-red-400'
                  : streakCount >= STREAK_AIRSTRIKE_KILLS
                    ? 'text-amber-400'
                    : streakCount >= STREAK_UAV_KILLS
                      ? 'text-sky-400'
                      : 'text-slate-400'
            }`}
          />
          <span className="text-[11px] font-mono uppercase tracking-wider opacity-90">Killstreak</span>
          <span className="font-mono text-xl font-extrabold leading-none tabular-nums text-white">
            {streakCount}
          </span>
        </div>
      )}

      {/* Left-Side Vertical Killstreak Bar (Shift+1 / Shift+2 / Shift+3 / Shift+4) */}
      {hud.mode === 'play' && !showDeployModal && !showPauseMenu && !showShopModal && (
        <div className="absolute left-3 top-1/2 -translate-y-1/2 flex flex-col gap-2 pointer-events-auto">
          {(
            [
              {
                id: 'uav' as KillstreakId,
                keybind: '⇧1',
                name: 'UAV',
                req: STREAK_UAV_KILLS,
                Icon: Radar,
                active: hud.uavActive,
              },
              {
                id: 'airstrike' as KillstreakId,
                keybind: '⇧2',
                name: 'Strike',
                req: STREAK_AIRSTRIKE_KILLS,
                Icon: Plane,
                active: hud.airstrikeTargeting,
              },
              {
                id: 'heli' as KillstreakId,
                keybind: '⇧3',
                name: 'Heli',
                req: STREAK_HELI_KILLS,
                Icon: Crosshair,
                active: false,
              },
              {
                id: 'nuke' as KillstreakId,
                keybind: '⇧4',
                name: 'Nuke',
                req: STREAK_NUKE_KILLS,
                Icon: Radiation,
                active: Boolean(nukeIncoming),
              },
            ] as const
          ).map(({ id, keybind, name, req, Icon, active }) => {
            const unlocked = unlockedStreaks.includes(id);
            const used = usedStreaks.includes(id);
            const ready = unlocked && !used;
            const progress = used ? 100 : Math.min(100, Math.round((streakCount / req) * 100));
            return (
              <button
                key={id}
                type="button"
                disabled={!ready}
                onClick={() => onTriggerStreak(id)}
                className={`relative w-[68px] h-[68px] rounded border overflow-hidden flex flex-col items-center justify-center gap-0.5 transition-all ${
                  active
                    ? 'bg-amber-500/25 border-amber-300 text-amber-100 ring-2 ring-amber-300/80 cursor-pointer'
                    : ready
                      ? id === 'nuke'
                        ? 'bg-[#2a0f18]/92 border-rose-400/90 text-white hover:bg-[#3f1422] cursor-pointer aos-streak-ready'
                        : 'bg-[#102131]/92 border-amber-400/85 text-white hover:bg-[#19324a] cursor-pointer aos-streak-ready'
                      : used
                        ? 'bg-[#0b1119]/65 border-slate-700/50 text-slate-500 cursor-default'
                        : 'bg-[#0f1722]/82 border-slate-500/35 text-slate-300 cursor-default'
                }`}
                title={`${name} (${req} kills) · Shift+${keybind[1]}`}
              >
                {/* Progress fill from bottom */}
                {!used && (
                  <div
                    className={`absolute bottom-0 left-0 right-0 transition-all duration-200 ${
                      ready ? (id === 'nuke' ? 'bg-rose-500/25' : 'bg-amber-400/20') : 'bg-sky-500/18'
                    }`}
                    style={{ height: `${progress}%` }}
                  />
                )}
                <span className="absolute z-10 top-1 left-1.5 font-mono text-[9px] font-bold text-slate-300/90">
                  {keybind}
                </span>
                <span className="absolute z-10 top-1 right-1.5 font-mono text-[9px] font-bold tabular-nums opacity-80">
                  {used ? '✓' : req}
                </span>
                <Icon
                  className={`relative z-10 w-5 h-5 mt-1 ${
                    active
                      ? 'text-amber-300'
                      : ready
                        ? id === 'nuke'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                        : used
                          ? 'text-slate-600'
                          : 'text-slate-300'
                  }`}
                />
                <span className="relative z-10 text-[10px] font-semibold uppercase tracking-wide leading-none">
                  {name}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Top-Right Minimap & Killfeed */}
      <div className="absolute top-3 right-3 flex flex-col items-end gap-2.5">
        <div className="bg-[#0f1722]/85 border border-slate-500/35 rounded p-1 relative">
          {hud.uavActive && (
            <div className="absolute -top-0.5 -left-0.5 z-10 bg-sky-500/90 text-[#04121f] font-mono text-[9px] font-extrabold px-1.5 py-0.5 rounded-br rounded-tl tracking-wider">
              UAV
            </div>
          )}
          <MinimapView
            source={minimapSource}
            version={minimapVersion}
            size={124}
            playerX={hud.playerX}
            playerZ={hud.playerZ}
            playerYaw={hud.playerYaw}
            yourTeam={yourTeam}
            players={players}
            intel={intel}
            tents={tents}
            showFull={false}
            uavActive={hud.uavActive}
          />
        </div>

        {/* Killfeed */}
        <div className="flex flex-col items-end gap-1 max-w-xs">
          {kills.slice(-5).map((k) => (
            <div
              key={k.id}
              className="bg-[#0f1722]/80 px-2.5 py-1 rounded text-xs flex items-center gap-1.5"
            >
              {k.killerName && (
                <span
                  className={`font-semibold ${
                    k.killerTeam === 'blue' ? 'text-blue-400' : 'text-red-400'
                  }`}
                >
                  {k.killerName}
                </span>
              )}
              <span className="text-slate-400 font-mono text-[11px]">
                [{k.weapon}
                {k.headshot ? ' HS' : ''}]
              </span>
              <span
                className={`font-semibold ${
                  k.victimTeam === 'blue' ? 'text-blue-400' : 'text-red-400'
                }`}
              >
                {k.victimName}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Tactical Nuke Detonation Screen Flash */}
      {nukeFlashAt > 0 && nowMs - nukeFlashAt < 2000 && (
        <div
          className="absolute inset-0 pointer-events-none z-40"
          style={{
            background:
              'radial-gradient(circle at center, rgba(255,255,245,0.98) 0%, rgba(253,224,71,0.85) 38%, rgba(249,115,22,0.5) 75%, rgba(0,0,0,0.1) 100%)',
            opacity: Math.max(0, 1 - (nowMs - nukeFlashAt) / 2000),
          }}
        />
      )}

      {/* Tactical Nuke Incoming Top Alert Banner */}
      {nukeIncoming && !roundOverWinner && (() => {
        const leftMs = Math.max(0, nukeIncoming.impactAt - nowMs);
        const pct = Math.max(0, Math.min(100, (leftMs / NUKE_COUNTDOWN_MS) * 100));
        return (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none w-[380px] max-w-[92vw] bg-[#21090c]/95 border-2 border-amber-400/90 rounded-md px-4 py-2.5 shadow-[0_0_32px_rgba(239,68,68,0.55)]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Radiation className="w-5 h-5 text-amber-300 animate-spin" style={{ animationDuration: '3s' }} />
                <div>
                  <div className="font-display text-lg font-extrabold tracking-wider text-amber-200 uppercase leading-none">
                    Tactical Nuke Incoming
                  </div>
                  <div className="text-[11px] font-mono text-rose-200/90 mt-0.5">
                    Launched by {nukeIncoming.callerName} ({nukeIncoming.team === 'blue' ? 'Blue' : 'Red'})
                  </div>
                </div>
              </div>
              <div className="font-mono text-2xl font-black text-white tabular-nums leading-none">
                {(leftMs / 1000).toFixed(1)}s
              </div>
            </div>
            <div className="mt-2 w-full h-2 bg-black/70 rounded overflow-hidden border border-amber-400/35">
              <div
                className="h-full bg-gradient-to-r from-red-500 via-orange-400 to-amber-300 transition-all duration-100"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })()}

      {/* Objective / Event Banner */}
      {bannerText && !roundOverWinner && !nukeIncoming && (
        <div className="absolute top-[64px] left-1/2 -translate-x-1/2 bg-[#0f1722]/88 border border-slate-500/40 px-4 py-1.5 rounded text-sm font-semibold text-amber-200 tracking-wide">
          {bannerText}
        </div>
      )}

      {/* Unreal Tournament Multi-Kill Announcement */}
      {multiKill && !roundOverWinner && (
        <div
          key={multiKill.id}
          className="absolute top-28 left-1/2 pointer-events-none aos-multikill-slam text-center whitespace-nowrap z-20"
        >
          <div
            className={`font-display text-5xl md:text-6xl font-black italic uppercase tracking-wider drop-shadow-[0_4px_12px_rgba(0,0,0,0.95)] ${
              multiKill.count >= 7
                ? 'text-red-500'
                : multiKill.count >= 5
                  ? 'text-orange-400'
                  : multiKill.count >= 3
                    ? 'text-amber-300'
                    : 'text-yellow-200'
            }`}
            style={{
              WebkitTextStroke: '1.5px rgba(10, 12, 16, 0.9)',
              textShadow:
                multiKill.count >= 7
                  ? '0 0 28px rgba(239,68,68,0.85), 0 4px 12px rgba(0,0,0,0.95)'
                  : multiKill.count >= 5
                    ? '0 0 22px rgba(249,115,22,0.8), 0 4px 12px rgba(0,0,0,0.95)'
                    : '0 0 18px rgba(251,191,36,0.65), 0 4px 12px rgba(0,0,0,0.95)',
            }}
          >
            {multiKill.label}
          </div>
        </div>
      )}

      {/* Full-screen Sniper Scope Reticle */}
      {sniperScoped && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at center, rgba(18,28,36,0.06) 0%, rgba(18,28,36,0.12) 28vmin, rgba(0,0,0,0.96) 29.2vmin, rgba(0,0,0,0.98) 100%)',
            }}
          />
          <div
            className="relative rounded-full border-2 border-slate-900/90"
            style={{ width: '57vmin', height: '57vmin' }}
          >
            {/* Horizontal hairline */}
            <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[1px] bg-black/85" />
            {/* Vertical hairline */}
            <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[1px] bg-black/85" />
            {/* Thick lower/side stadia posts */}
            <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[16%] h-[3px] bg-black" />
            <div className="absolute right-0 top-1/2 -translate-y-1/2 w-[16%] h-[3px] bg-black" />
            <div className="absolute bottom-0 left-1/2 -translate-x-1/2 h-[22%] w-[3px] bg-black" />
            {/* Subtle mil-dot ticks */}
            {[-2, -1, 1, 2].map((n) => (
              <div
                key={`mx-${n}`}
                className="absolute top-1/2 -translate-y-1/2 w-[2px] h-2 bg-black/90"
                style={{ left: `calc(50% + ${n * 5}vmin)` }}
              />
            ))}
            {[-2, -1, 1, 2].map((n) => (
              <div
                key={`my-${n}`}
                className="absolute left-1/2 -translate-x-1/2 h-[2px] w-2 bg-black/90"
                style={{ top: `calc(50% + ${n * 5}vmin)` }}
              />
            ))}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-red-500" />
          </div>
        </div>
      )}

      {/* Center Crosshair + Hitmarker + Fuse indicator */}
      {showCrosshair && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
          {/* Dynamic crosshair ticks */}
          {!hud.aiming && (
            <div className="relative w-12 h-12">
              <div
                className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 bg-white/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                style={{ bottom: `calc(50% + ${spreadPx}px)` }}
              />
              <div
                className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 bg-white/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                style={{ top: `calc(50% + ${spreadPx}px)` }}
              />
              <div
                className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2.5 bg-white/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                style={{ right: `calc(50% + ${spreadPx}px)` }}
              />
              <div
                className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2.5 bg-white/95 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                style={{ left: `calc(50% + ${spreadPx}px)` }}
              />
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] h-[2px] bg-white" />
            </div>
          )}
          {hud.aiming && !sniperScoped && (
            <div className="w-1 h-1 rounded-full bg-red-400/90 shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
          )}

          {/* High-contrast Hitmarker X with dark outline & damage popup */}
          {hud.hitMarker && (
            <div
              key={hud.hitMarker.at}
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
            >
              <svg
                width={hud.hitMarker.killed ? 42 : 34}
                height={hud.hitMarker.killed ? 42 : 34}
                viewBox="0 0 36 36"
              >
                {/* Dark outline for readability against bright sky/sand */}
                <g stroke="rgba(0,0,0,0.85)" strokeWidth="5.2" strokeLinecap="round">
                  <line x1="6" y1="6" x2="13" y2="13" />
                  <line x1="30" y1="6" x2="23" y2="13" />
                  <line x1="6" y1="30" x2="13" y2="23" />
                  <line x1="30" y1="30" x2="23" y2="23" />
                </g>
                <g
                  stroke={
                    hud.hitMarker.killed
                      ? '#ef4444'
                      : hud.hitMarker.headshot
                        ? '#facc15'
                        : '#ffffff'
                  }
                  strokeWidth="2.8"
                  strokeLinecap="round"
                >
                  <line x1="6" y1="6" x2="13" y2="13" />
                  <line x1="30" y1="6" x2="23" y2="13" />
                  <line x1="6" y1="30" x2="13" y2="23" />
                  <line x1="30" y1="30" x2="23" y2="23" />
                </g>
              </svg>
              {(hud.hitMarker.damage > 0 || hud.hitMarker.killed) && (
                <div
                  className={`absolute top-8 left-7 font-mono text-xs font-extrabold whitespace-nowrap drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)] ${
                    hud.hitMarker.killed
                      ? 'text-red-400'
                      : hud.hitMarker.headshot
                        ? 'text-amber-300'
                        : 'text-white'
                  }`}
                >
                  {hud.hitMarker.killed
                    ? hud.hitMarker.headshot
                      ? 'HEADSHOT KILL'
                      : 'KILL'
                    : hud.hitMarker.headshot
                      ? `HS -${hud.hitMarker.damage}`
                      : `-${hud.hitMarker.damage}`}
                </div>
              )}
            </div>
          )}

          {/* Grenade cook fuse bar */}
          {hud.cookingFuse !== null && (
            <div className="absolute top-9 left-1/2 -translate-x-1/2 w-24 h-1.5 bg-black/70 rounded overflow-hidden">
              <div
                className="h-full bg-amber-400"
                style={{ width: `${Math.round(hud.cookingFuse * 100)}%` }}
              />
            </div>
          )}

          {/* Line-build count readout */}
          {hud.lineBuildCount > 1 && (
            <div className="absolute top-8 left-1/2 -translate-x-1/2 text-xs font-mono bg-black/75 px-2 py-0.5 rounded text-white whitespace-nowrap">
              {hud.lineBuildCount} blocks
            </div>
          )}

          {/* Airstrike Targeting Prompt */}
          {hud.airstrikeTargeting && (
            <div className="absolute top-10 left-1/2 -translate-x-1/2 text-xs font-mono font-bold bg-amber-950/90 border border-amber-400/70 px-3 py-1 rounded text-amber-200 whitespace-nowrap tracking-wide">
              AIRSTRIKE · LMB CALL · RMB CANCEL
            </div>
          )}

          {/* Directional damage indicator */}
          {hud.attackerAngle !== null && (
            <div
              className="absolute top-1/2 left-1/2 w-20 h-20 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              style={{ transform: `translate(-50%, -50%) rotate(${-hud.attackerAngle}rad)` }}
            >
              <div className="mx-auto w-6 h-1.5 bg-red-500/90 rounded-full" />
            </div>
          )}
        </div>
      )}

      {/* Pointer Lock prompt while alive & not in menus */}
      {hud.mode === 'play' &&
        !hud.pointerLocked &&
        !showDeployModal &&
        !showPauseMenu &&
        !showShopModal &&
        !chatOpen && (
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 translate-y-14 bg-[#0f1722]/90 border border-slate-500/45 px-5 py-2.5 rounded text-sm font-medium text-white whitespace-nowrap">
            Click screen to aim and play
          </div>
        )}

      {/* Bottom-Left: Chat & Health */}
      <div className="absolute bottom-3 left-3 flex flex-col gap-2.5 w-80 max-w-[44vw]">
        {/* Chat log (fades away smoothly after 5.5s, stays visible while chat input is open) */}
        <div className="flex flex-col gap-1 max-h-40 overflow-hidden">
          {chatMessages.slice(-6).map((m) => {
            const ageMs = nowMs - m.timestamp;
            const visibleWhenClosed = ageMs < 7500;
            if (!chatOpen && !visibleWhenClosed) return null;
            const fadeOpacity = chatOpen
              ? 1
              : ageMs < 5500
                ? 1
                : Math.max(0, 1 - (ageMs - 5500) / 2000);
            return (
              <div
                key={m.id}
                className="text-xs leading-snug bg-[#0f1722]/65 px-2 py-0.5 rounded break-words transition-opacity duration-300"
                style={{ opacity: fadeOpacity }}
              >
                {m.system ? (
                  <span className="text-amber-300 font-medium">{m.text}</span>
                ) : (
                  <>
                    {m.teamOnly && <span className="text-slate-400 mr-1">[Team]</span>}
                    <span
                      className={`font-semibold mr-1.5 ${
                        m.senderTeam === 'blue' ? 'text-blue-400' : 'text-red-400'
                      }`}
                    >
                      {m.senderName}:
                    </span>
                    <span className="text-slate-100">{m.text}</span>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Chat input when open */}
        {chatOpen && (
          <form
            className="pointer-events-auto flex items-center gap-1.5 bg-[#0f1722]/95 border border-slate-400/50 rounded px-2.5 py-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              onChatSubmit();
            }}
          >
            <span className="text-[11px] font-mono text-slate-400 uppercase shrink-0">
              {chatOpen === 'team' ? 'Team' : 'All'}
            </span>
            <input
              ref={chatInputRef}
              type="text"
              value={chatDraft}
              maxLength={140}
              onChange={(e) => onChatDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onChatCancel();
                }
              }}
              className="flex-1 bg-transparent text-xs text-white focus:outline-none"
              placeholder="Type message..."
            />
          </form>
        )}

        {/* Cash & Health Bar */}
        {hud.mode === 'play' && (
          <div className="flex flex-col gap-1.5">
            {cashToast && (
              <div
                key={cashToast.id}
                className={`text-xs font-mono font-bold px-2.5 py-1 rounded bg-[#0f1722]/85 w-fit ${
                  cashToast.delta >= 0 ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {cashToast.delta >= 0 ? `+$${cashToast.delta}` : `-$${Math.abs(cashToast.delta)}`}
                {cashToast.reason ? ` ${cashToast.reason}` : ''}
              </div>
            )}
            <div className="flex items-stretch gap-2">
              <div className="bg-[#0f1722]/85 border border-slate-500/35 rounded px-3.5 py-2.5 w-48">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5 text-slate-300 text-xs font-medium">
                    <Heart className="w-3.5 h-3.5 text-red-400" />
                    <span>Health</span>
                  </div>
                  <span className="font-mono text-xl font-bold text-white tabular-nums leading-none">
                    {hud.hp}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-800 rounded overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      hud.hp > 50 ? 'bg-emerald-500' : hud.hp > 25 ? 'bg-amber-400' : 'bg-red-500'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, hud.hp))}%` }}
                  />
                </div>
                {hud.inTentRange && (
                  <div className="text-[11px] text-emerald-300 mt-1">Resupplying at tent</div>
                )}
                {hud.carryingIntel && (
                  <div className="text-[11px] text-amber-300 mt-1 font-semibold">
                    Carrying enemy flag — return to base
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={onOpenShop}
                className="pointer-events-auto bg-[#0f1722]/85 hover:bg-[#162231] border border-amber-400/40 rounded px-3 py-2 flex flex-col justify-center items-start transition-colors cursor-pointer shrink-0"
              >
                <div className="flex items-center gap-1 text-[10px] font-mono text-amber-300/90 uppercase tracking-wide">
                  <DollarSign className="w-3 h-3" />
                  <span>Cash</span>
                </div>
                <div className="font-mono text-lg font-bold text-emerald-300 tabular-nums leading-tight">
                  ${cash}
                </div>
                <div className="flex items-center gap-1 text-[10px] text-slate-400 mt-0.5">
                  <ShoppingBag className="w-2.5 h-2.5" />
                  <span>B Shop</span>
                </div>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Center: Tool Strip & Block Color Palette */}
      {hud.mode === 'play' && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-auto">
          {hud.tool === 'block' && (
            <div className="bg-[#0f1722]/88 border border-slate-500/35 rounded p-1.5">
              <div className="grid grid-cols-8 gap-0.5">
                {AOS_PALETTE.map((hex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onSelectColor(i)}
                    className={`w-4 h-4 rounded-[2px] cursor-pointer ${
                      hud.paletteIndex === i ? 'ring-2 ring-white scale-110 z-10' : ''
                    }`}
                    style={{ backgroundColor: `#${hex.toString(16).padStart(6, '0')}` }}
                    title={`Color ${i + 1}`}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-1 bg-[#0f1722]/85 border border-slate-500/35 rounded p-1">
            {toolSlots.map((slot) => {
              const active = hud.tool === slot.id;
              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => onSelectTool(slot.id)}
                  className={`px-3 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-slate-100 text-slate-900 font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-slate-700/45'
                  }`}
                >
                  <span className="font-mono opacity-65">{slot.key}</span>
                  <span>{slot.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom-Right: Ammo / Blocks / Grenades */}
      {hud.mode === 'play' && (
        <div className="absolute bottom-3 right-3 bg-[#0f1722]/85 border border-slate-500/35 rounded px-4 py-2.5 text-right min-w-[136px]">
          {hud.tool === 'weapon' && (
            <>
              <div className="text-[11px] text-slate-400">
                {hud.reloading ? 'Reloading' : weaponSpec.name}
              </div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums leading-tight">
                {hud.ammoMag}
                <span className="text-sm text-slate-400 font-normal ml-1">/ {hud.ammoReserve}</span>
              </div>
            </>
          )}
          {hud.tool === 'block' && (
            <>
              <div className="text-[11px] text-slate-400">Blocks</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums leading-tight">
                {hud.blocks}
              </div>
            </>
          )}
          {hud.tool === 'grenade' && (
            <>
              <div className="text-[11px] text-slate-400">Grenades</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums leading-tight">
                {hud.grenades}
              </div>
            </>
          )}
          {hud.tool === 'spade' && (
            <>
              <div className="text-[11px] text-slate-400">Entrenching Spade</div>
              <div className="text-xs text-slate-200 mt-0.5">LMB Dig · RMB 3-Dig</div>
            </>
          )}
        </div>
      )}

      {/* Full Tactical Map Overlay (Hold M) */}
      {showFullMap && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55">
          <div className="bg-[#0f1722]/95 border border-slate-500/50 rounded-md p-3">
            <div className="flex items-center justify-between mb-2 px-1">
              <span className="font-display text-lg font-bold text-white">{serverName}</span>
              <span className="text-xs text-slate-400">Release M to close</span>
            </div>
            <MinimapView
              source={minimapSource}
              version={minimapVersion}
              size={440}
              playerX={hud.playerX}
              playerZ={hud.playerZ}
              playerYaw={hud.playerYaw}
              yourTeam={yourTeam}
              players={players}
              intel={intel}
              tents={tents}
              showFull={true}
              uavActive={hud.uavActive}
            />
          </div>
        </div>
      )}

      {/* Tab Scoreboard */}
      {showScoreboard && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-3xl mx-4 bg-[#101824]/95 border border-slate-500/45 rounded-md overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-700/60 flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold text-white">{serverName}</h2>
              <span className="text-xs font-mono text-slate-300 tabular-nums">
                {mode} · First to {scores.limit} · {formatClock(roundEndsAt - nowMs)} left · Up {formatUptime(nowMs - lobbyStartedAt)}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-700/60">
              {(['blue', 'green'] as TeamId[]).map((t) => {
                const list = t === 'blue' ? bluePlayers : greenPlayers;
                return (
                  <div key={t} className="p-4">
                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-700/60">
                      <span
                        className={`font-display text-lg font-bold ${
                          t === 'blue' ? 'text-blue-400' : 'text-red-400'
                        }`}
                      >
                        {t === 'blue' ? 'Blue Team' : 'Red Team'}
                      </span>
                      <span className="font-mono text-xl font-bold text-white tabular-nums">
                        {t === 'blue' ? scores.blue : scores.green}
                      </span>
                    </div>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-slate-400 text-left">
                          <th className="py-1">Player</th>
                          <th className="py-1 text-right">K</th>
                          <th className="py-1 text-right">D</th>
                          <th className="py-1 text-right">Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {list.map((p) => (
                          <tr key={p.id} className={p.id === yourId ? 'text-amber-200 font-semibold' : 'text-slate-200'}>
                            <td className="py-1.5">{p.name}</td>
                            <td className="py-1.5 text-right font-mono tabular-nums">{p.kills}</td>
                            <td className="py-1.5 text-right font-mono tabular-nums">{p.deaths}</td>
                            <td className="py-1.5 text-right font-mono tabular-nums">{p.score}</td>
                          </tr>
                        ))}
                        {list.length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-3 text-slate-500 text-center">
                              No players
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Respawn countdown */}
      {hud.mode === 'dead' && !showDeployModal && !roundOverWinner && respawnLeftSec !== null && (
        <div className="absolute bottom-14 left-1/2 -translate-x-1/2 bg-[#0f1722]/92 border border-slate-500/45 px-6 py-3 rounded text-center">
          <div className="text-xs text-slate-400 uppercase tracking-wider">Respawning in</div>
          <div className="font-mono text-3xl font-bold text-white tabular-nums mt-0.5">
            {respawnLeftSec}s
          </div>
        </div>
      )}

      {/* Round Over Banner */}
      {roundOverWinner && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55">
          <div className="bg-[#101824]/95 border border-slate-500/50 rounded-md px-10 py-8 text-center">
            <h2
              className={`font-display text-4xl font-extrabold ${
                roundOverWinner === 'blue'
                  ? 'text-blue-400'
                  : roundOverWinner === 'green'
                    ? 'text-red-400'
                    : 'text-white'
              }`}
            >
              {roundOverWinner === 'draw'
                ? 'Round Draw'
                : `${roundOverWinner === 'blue' ? 'Blue' : 'Red'} Team Wins`}
            </h2>
            <p className="text-sm text-slate-300 mt-2 tabular-nums">
              Map resets in {roundResetLeftSec ?? 0}s
            </p>
          </div>
        </div>
      )}

      {/* Deploy Team & Weapon Modal */}
      {showDeployModal && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 pointer-events-auto">
          <div className="w-full max-w-md mx-4 bg-[#101824]/96 border border-slate-500/45 rounded-md p-6 shadow-2xl">
            <h2 className="font-display text-3xl font-bold text-white leading-none">
              Select Team & Loadout
            </h2>
            <p className="text-xs text-slate-400 mt-1">{serverName}</p>

            <div className="mt-5">
              <div className="text-xs font-medium text-slate-300 mb-2">Team</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onDeployTeamChange('blue')}
                  className={`py-3 rounded border text-sm font-semibold transition-colors cursor-pointer ${
                    deployTeam === 'blue'
                      ? 'bg-[#2a6fe8] border-blue-400 text-white'
                      : 'bg-slate-800/70 border-slate-600/50 text-slate-300 hover:text-white'
                  }`}
                >
                  Blue ({bluePlayers.length})
                </button>
                <button
                  type="button"
                  onClick={() => onDeployTeamChange('green')}
                  className={`py-3 rounded border text-sm font-semibold transition-colors cursor-pointer ${
                    deployTeam === 'green'
                      ? 'bg-[#dc2626] border-red-400 text-white'
                      : 'bg-slate-800/70 border-slate-600/50 text-slate-300 hover:text-white'
                  }`}
                >
                  Red ({greenPlayers.length})
                </button>
              </div>
            </div>

            <div className="mt-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-300">Primary Weapon</span>
                <span className="font-mono text-xs font-bold text-emerald-300">
                  Cash: ${cash}
                </span>
              </div>
              <div className="flex flex-col gap-1.5 max-h-64 overflow-y-auto pr-0.5">
                {WEAPON_ORDER.map((wId) => {
                  const spec = WEAPONS[wId];
                  const owned = ownedWeapons.includes(wId);
                  const affordable = cash >= spec.price;
                  const active = deployWeapon === wId;
                  return (
                    <button
                      key={wId}
                      type="button"
                      disabled={!owned && !affordable}
                      onClick={() => onDeployWeaponChange(wId)}
                      className={`px-3.5 py-2 rounded border text-left flex items-center justify-between transition-colors ${
                        active
                          ? 'bg-slate-100 border-white text-slate-900 cursor-pointer'
                          : !owned && !affordable
                            ? 'bg-slate-900/50 border-slate-700/40 text-slate-500 cursor-not-allowed'
                            : 'bg-slate-800/70 border-slate-600/50 text-slate-200 hover:bg-slate-700/70 cursor-pointer'
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-sm leading-tight">{spec.name}</div>
                        <div className={`font-mono text-[11px] ${active ? 'text-slate-600' : 'text-slate-400'}`}>
                          {spec.magSize} rd · {spec.damageTorso} DMG · {spec.damageHead} HS
                        </div>
                      </div>
                      <span
                        className={`font-mono text-xs font-bold shrink-0 ml-2 ${
                          owned
                            ? active
                              ? 'text-emerald-700'
                              : 'text-emerald-400'
                            : affordable
                              ? active
                                ? 'text-amber-700'
                                : 'text-amber-300'
                              : 'text-slate-500'
                        }`}
                      >
                        {owned ? 'OWNED' : `$${spec.price}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={onDeployConfirm}
                className="flex-1 h-11 rounded bg-[#2a6fe8] hover:bg-[#3a7ff5] text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                Deploy
              </button>
              <button
                type="button"
                onClick={onLeaveServer}
                className="h-11 px-4 rounded border border-slate-600/60 text-slate-300 hover:text-white text-sm transition-colors cursor-pointer"
              >
                Back
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Weapon Shop Modal (B) */}
      {showShopModal && !showDeployModal && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 pointer-events-auto">
          <div className="w-full max-w-md mx-4 bg-[#101824]/96 border border-slate-500/45 rounded-md p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-3xl font-bold text-white leading-none">
                  Armory
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Earn cash from kills & flags
                </p>
              </div>
              <div className="bg-slate-900/90 border border-emerald-500/35 rounded px-3 py-1.5 text-right">
                <div className="text-[10px] font-mono text-slate-400 uppercase">Balance</div>
                <div className="font-mono text-xl font-bold text-emerald-300 tabular-nums leading-none">
                  ${cash}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {WEAPON_ORDER.map((wId) => {
                const spec = WEAPONS[wId];
                const owned = ownedWeapons.includes(wId);
                const equipped = yourWeapon === wId;
                const affordable = cash >= spec.price;
                return (
                  <button
                    key={wId}
                    type="button"
                    disabled={!owned && !affordable}
                    onClick={() => onBuyWeapon(wId)}
                    className={`px-4 py-2.5 rounded border text-left flex items-center justify-between transition-colors ${
                      equipped
                        ? 'bg-slate-100 border-white text-slate-900 cursor-pointer'
                        : owned
                          ? 'bg-slate-800/85 border-emerald-500/40 text-white hover:bg-slate-700/85 cursor-pointer'
                          : affordable
                            ? 'bg-slate-800/75 border-amber-400/40 text-slate-100 hover:bg-slate-700/80 cursor-pointer'
                            : 'bg-slate-900/50 border-slate-700/40 text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    <div>
                      <div className="font-semibold text-sm leading-tight">{spec.name}</div>
                      <div
                        className={`font-mono text-[11px] ${equipped ? 'text-slate-600' : 'text-slate-400'}`}
                      >
                        {spec.magSize} rd · {spec.damageTorso} DMG · {spec.damageHead} HS
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-bold shrink-0 ml-3 px-2 py-0.5 rounded ${
                        equipped
                          ? 'bg-slate-900 text-white'
                          : owned
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : affordable
                              ? 'bg-amber-400/20 text-amber-300'
                              : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      {equipped ? 'EQUIPPED' : owned ? 'EQUIP' : `BUY $${spec.price}`}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onCloseShop}
              className="mt-5 w-full h-10 rounded bg-[#2a6fe8] hover:bg-[#3a7ff5] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Done (B / Esc)
            </button>
          </div>
        </div>
      )}

      {/* Pause Menu (Esc) */}
      {showPauseMenu && !showDeployModal && !showShopModal && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 pointer-events-auto">
          <div className="w-full max-w-sm mx-4 bg-[#101824]/96 border border-slate-500/45 rounded-md p-6 shadow-2xl">
            <h2 className="font-display text-3xl font-bold text-white leading-none">{serverName}</h2>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              {yourTeam === 'blue' ? 'Blue' : 'Red'} · {WEAPONS[yourWeapon].name} ·{' '}
              <span className="text-emerald-300 font-mono">${cash}</span> · Up {formatUptime(nowMs - lobbyStartedAt)}
            </p>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={onResume}
                className="w-full h-10 rounded bg-[#2a6fe8] hover:bg-[#3a7ff5] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Resume Game
              </button>
              <button
                type="button"
                onClick={onOpenShop}
                className="w-full h-10 rounded bg-amber-500/90 hover:bg-amber-400 text-slate-950 text-sm font-semibold transition-colors cursor-pointer"
              >
                Weapon Shop (B)
              </button>
              <button
                type="button"
                onClick={onOpenDeploy}
                className="w-full h-10 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium transition-colors cursor-pointer"
              >
                Change Team / Weapon
              </button>
              <button
                type="button"
                onClick={onToggleBots}
                className="w-full h-10 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium transition-colors cursor-pointer"
              >
                AI Bots: {botsEnabled ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                onClick={onToggleMute}
                className="w-full h-10 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                <span>Audio: {muted ? 'Muted' : 'On'}</span>
              </button>
              <button
                type="button"
                onClick={onResetMap}
                className="w-full h-10 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium transition-colors cursor-pointer"
              >
                Reset Map
              </button>
              <button
                type="button"
                onClick={onRecordTrailer}
                className="w-full h-10 rounded bg-indigo-600/90 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Film className="w-4 h-4" />
                <span>Download Trailer (MP4)</span>
              </button>
              <button
                type="button"
                onClick={onLeaveServer}
                className="w-full h-10 rounded border border-red-500/45 text-red-300 hover:bg-red-950/40 text-sm font-medium transition-colors cursor-pointer mt-1"
              >
                Leave Server
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
