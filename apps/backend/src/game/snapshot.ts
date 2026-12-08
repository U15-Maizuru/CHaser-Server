import type { GameEndPayload, GameStateSnapshot, MapObject, ScanInfo } from '@u15/ws-types';
import type { GameResult } from './Game.js';
import type { GameState } from './GameLogic.js';

/** 観戦画面へ流す決着 (game_end) とリプレイに残す結果は、どちらもこの形から作る */
export function toGameEndPayload(result: GameResult, playerNames: [string, string]): GameEndPayload {
  return {
    winner:         result.status.winner,
    reason:         result.status.reason,
    playerNames,
    finalScore:     [...result.state.teamScore] as [number, number],
    remainingTurns: result.state.turnCount,
  };
}

/** 観戦画面へ流す盤面 (game_state) とリプレイの1コマは、どちらもこの形から作る */
export function toSnapshot(
  state:       GameState,
  playerNames: [string, string],
  lastScan:    ScanInfo | null = null,
): GameStateSnapshot {
  return {
    field:       state.map.field.map((row: MapObject[]) => [...row]),
    size:        { ...state.map.size },
    teamPos:     [{ ...state.teamPos[0] }, { ...state.teamPos[1] }],
    teamScore:   [...state.teamScore] as [number, number],
    turnCount:   state.turnCount,
    leaveItems:  state.leaveItems,
    playerNames,
    lastScan,
  };
}
