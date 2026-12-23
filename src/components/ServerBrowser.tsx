import { useEffect, useState } from 'react';
import { Film, RefreshCw } from 'lucide-react';
import type { MapId, ServerRoomInfo } from '../shared/types';

function formatUptime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface ServerBrowserProps {
  servers: ServerRoomInfo[];
  loading: boolean;
  playerName: string;
  onNameChange: (name: string) => void;
  onRefresh: () => void;
  onJoin: (roomId: MapId) => void;
  onRecordTrailer: () => void;
  trailerBusy: boolean;
  connecting: boolean;
  error: string | null;
}

export function ServerBrowser({
  servers,
  loading,
  playerName,
  onNameChange,
  onRefresh,
  onJoin,
  onRecordTrailer,
  trailerBusy,
  connecting,
  error,
}: ServerBrowserProps) {
  const [nowMs, setNowMs] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const totalPlayers = servers.reduce((acc, s) => acc + s.players, 0);

  return (
    <div className="absolute inset-0 z-20 flex flex-col justify-between p-6 md:p-10 pointer-events-none">
      {/* Top gradient scrim for crisp legibility over live 3D battlefield */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(180deg, rgba(16,24,34,0.72) 0%, rgba(16,24,34,0.38) 45%, rgba(16,24,34,0.82) 100%)',
        }}
      />

      {/* Header bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 pointer-events-auto">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-blue-600 via-indigo-600 to-slate-900 border border-blue-400/40 flex items-center justify-center shadow-lg shadow-blue-900/40">
            <svg
              width="24"
              height="24"
              viewBox="0 0 38 38"
              fill="none"
              className="shrink-0 drop-shadow"
              aria-hidden="true"
            >
              <path
                d="M19 4C19 4 7 14.2 7 21C7 24.8 9.8 27.5 13.2 27.5C15.1 27.5 16.7 26.6 17.8 25.2C18.4 24.5 19 23.6 19 22.8C19 23.6 19.6 24.5 20.2 25.2C21.3 26.6 22.9 27.5 24.8 27.5C28.2 27.5 31 24.8 31 21C31 14.2 19 4 19 4Z"
                fill="#38bdf8"
              />
              <path d="M15 32H23L20.5 26H17.5L15 32Z" fill="#f8fafc" />
              <rect x="17" y="12" width="4" height="8" rx="1" fill="#0f172a" />
            </svg>
          </div>
          <div>
            <h1 className="font-display text-3xl md:text-4xl font-extrabold tracking-tight leading-none text-white flex items-center gap-2">
              <span>Ironspade</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                TACTICAL
              </span>
            </h1>
            <div className="text-xs text-slate-300 mt-0.5 flex items-center gap-2">
              <span>Voxel Warfare</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{totalPlayers} online</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <label className="sr-only" htmlFor="aos-callsign">
            Player name
          </label>
          <input
            id="aos-callsign"
            type="text"
            maxLength={18}
            value={playerName}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="Your callsign"
            className="h-10 px-3.5 rounded bg-[#0f1722]/90 border border-slate-500/50 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-400 w-44"
          />
          <button
            type="button"
            onClick={() => onJoin(servers[0]?.id ?? 'babel')}
            disabled={connecting}
            className="h-10 px-6 rounded bg-[#2a6fe8] hover:bg-[#3a7ff5] active:bg-[#225dc4] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 shadow-lg shadow-blue-600/30"
          >
            {connecting ? 'Connecting...' : 'Quick Play'}
          </button>
        </div>
      </div>

      {/* Center Server Browser Table */}
      <div className="relative z-10 w-full max-w-4xl mx-auto my-auto pointer-events-auto">
        <div className="bg-[#111923]/92 border border-slate-500/35 rounded-md overflow-hidden shadow-2xl">
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-600/35">
            <h2 className="font-display text-xl font-bold tracking-wide text-slate-100">
              Server List
            </h2>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors px-2.5 py-1.5 rounded hover:bg-slate-700/40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {error && (
            <div className="px-5 py-2.5 text-xs text-red-200 bg-red-950/60 border-b border-red-700/40">
              {error}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-xs font-medium text-slate-400 border-b border-slate-700/50">
                  <th className="py-2.5 px-5">Server Name</th>
                  <th className="py-2.5 px-3">Map</th>
                  <th className="py-2.5 px-3">Mode</th>
                  <th className="py-2.5 px-3">Score</th>
                  <th className="py-2.5 px-3">Uptime</th>
                  <th className="py-2.5 px-3">Players</th>
                  <th className="py-2.5 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/40 text-sm">
                {servers.length === 0 && !loading && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      No servers responded. Click Refresh to retry.
                    </td>
                  </tr>
                )}
                {servers.map((srv) => (
                  <tr
                    key={srv.id}
                    className="hover:bg-slate-700/25 transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-white">{srv.serverName}</div>
                      <div className="text-xs text-slate-400">{srv.region}</div>
                    </td>
                    <td className="py-3.5 px-3 text-slate-200 whitespace-nowrap">
                      {srv.mapName}
                    </td>
                    <td className="py-3.5 px-3 text-slate-300 font-mono text-xs whitespace-nowrap">
                      {srv.mode} · {srv.scoreLimit}
                    </td>
                    <td className="py-3.5 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                      <span className="text-blue-400 font-semibold">{srv.scoreBlue}</span>
                      <span className="text-slate-500 mx-1">–</span>
                      <span className="text-red-400 font-semibold">{srv.scoreGreen}</span>
                    </td>
                    <td className="py-3.5 px-3 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {formatUptime(nowMs - srv.lobbyStartedAt)}
                    </td>
                    <td className="py-3.5 px-3 font-mono text-xs text-slate-200 tabular-nums whitespace-nowrap">
                      {srv.players}/{srv.maxPlayers}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onJoin(srv.id)}
                        disabled={connecting}
                        className="px-4 py-1.5 rounded bg-slate-100 hover:bg-white text-slate-900 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        Join
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Concise bottom controls reference */}
      <div className="relative z-10 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-slate-300/90 pointer-events-auto">
        <span>WASD move</span>
        <span aria-hidden="true">·</span>
        <span>Space jump</span>
        <span aria-hidden="true">·</span>
        <span>Ctrl crouch</span>
        <span aria-hidden="true">·</span>
        <span>1-4 tools</span>
        <span aria-hidden="true">·</span>
        <span>RMB iron sights / 3-dig / drag wall</span>
        <span aria-hidden="true">·</span>
        <span>E pick color</span>
        <span aria-hidden="true">·</span>
        <span>Tab scores</span>
        <span aria-hidden="true">·</span>
        <span>B shop</span>
        <span aria-hidden="true">·</span>
        <span>M map</span>
      </div>
    </div>
  );
}
