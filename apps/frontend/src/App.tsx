import { readAppLocation } from './lib/appMode';
import { ControlMode }     from './components/ControlMode';
import { TournamentMode }  from './components/tournament/TournamentMode';
import { DisplayMode }     from './components/DisplayMode';
import { ManualMode }      from './components/ManualMode';
import { ReplayMode }      from './components/ReplayMode';
import { MapEditorMode }   from './components/MapEditorMode';
import { ErrorBoundary }   from './components/ErrorBoundary';
import { Lobby }           from './components/Lobby';

// WS URL: 環境変数 > window.location.hostname (自動検出) の優先順位
// file:// で読み込む Electron 本番ビルドでは hostname が空文字になるため localhost にフォールバック
const WS_URL    = (import.meta as { env?: { VITE_WS_URL?: string } }).env?.VITE_WS_URL
  ?? `ws://${window.location.hostname || 'localhost'}:8765`;
const HTTP_BASE = WS_URL.replace(/^ws/, 'http');

export default function App() {
  const { roomId, mode, slot, mapId } = readAppLocation(window.location.search);

  // room パラメータなし → ロビー (Web サービスモード)
  if (!roomId) return <Lobby wsUrl={WS_URL} />;

  switch (mode) {
    case 'display':
      return <ErrorBoundary><DisplayMode wsUrl={WS_URL} roomId={roomId} httpBase={HTTP_BASE} /></ErrorBoundary>;
    case 'manual':
      return <ErrorBoundary><ManualMode wsUrl={WS_URL} roomId={roomId} slot={slot} /></ErrorBoundary>;
    case 'tournament':
      return <ErrorBoundary><TournamentMode wsUrl={WS_URL} roomId={roomId} httpBase={HTTP_BASE} /></ErrorBoundary>;
    case 'mapEditor':
      return <ErrorBoundary><MapEditorMode httpBase={HTTP_BASE} roomId={roomId} mapId={mapId} /></ErrorBoundary>;
    case 'replay':
      return <ErrorBoundary><ReplayMode wsUrl={WS_URL} httpBase={HTTP_BASE} roomId={roomId} /></ErrorBoundary>;
    case 'control':
      return <ErrorBoundary><ControlMode wsUrl={WS_URL} httpBase={HTTP_BASE} roomId={roomId} /></ErrorBoundary>;
  }
}
