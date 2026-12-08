import { useState } from 'react';
import type { LobbyMessage, RoomSummary } from '@u15/ws-types';
import { useWsConnection } from './useWsConnection';

export interface LobbyHook {
  rooms:       RoomSummary[];
  isConnected: boolean;
  createRoom:  () => void;
}

export function useLobby(wsUrl: string): LobbyHook {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);

  const { isConnected, send } = useWsConnection<LobbyMessage>(wsUrl, [{ type: 'list_rooms' }], (msg) => {
    switch (msg.type) {
      case 'room_list':
        setRooms(msg.payload.rooms);
        break;
      case 'room_created':
        // 作成者は control モードとして入室
        window.location.href = `?room=${msg.payload.roomId}&mode=control`;
        break;
      case 'room_joined':
        // 観戦者として display モードで入室
        window.location.href = `?room=${msg.payload.roomId}&mode=display`;
        break;
      case 'error':
        console.error('[Lobby]', msg.payload.message);
        break;
    }
  });

  return {
    rooms,
    isConnected,
    createRoom: () => send({ type: 'create_room' }),
  };
}
