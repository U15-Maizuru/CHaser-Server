import { useCallback, useEffect, useRef, useState } from 'react';
import type { FrontendMessage } from '@u15/ws-types';

const RETRY_MS = 2000;

/**
 * バックエンドとの WebSocket 接続を1本保つ。切れたら繋ぎ直し、画面を閉じたら繋ぎ直しもやめる。
 *
 * greeting は繋がるたびに最初に送るメッセージ (部屋への入室など)。中身が変わると接続を張り直す。
 */
export function useWsConnection<Incoming>(
  wsUrl: string, greeting: FrontendMessage[], onMessage: (msg: Incoming) => void,
): { isConnected: boolean; send: (msg: FrontendMessage) => void } {
  const [isConnected, setIsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  // 呼び出し側が毎回新しい関数を渡しても、接続を張り直さずに最新のものを呼ぶ
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  // 呼び出し側が毎回新しい配列を渡すので、参照ではなく中身で比べる
  const greetingJson = JSON.stringify(greeting);

  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      ws.onopen = () => {
        if (disposed) return;
        setIsConnected(true);
        for (const msg of JSON.parse(greetingJson) as FrontendMessage[]) ws.send(JSON.stringify(msg));
      };
      ws.onmessage = (event: MessageEvent) => {
        if (!disposed) onMessageRef.current(JSON.parse(event.data as string) as Incoming);
      };
      // close の通知は後始末のあとに遅れて届くので、片付けた接続のものは無視する
      ws.onclose = () => {
        if (disposed) return;
        setIsConnected(false);
        retry = setTimeout(connect, RETRY_MS);
      };
    };
    connect();

    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      wsRef.current?.close();
    };
  }, [wsUrl, greetingJson]);

  const send = useCallback((msg: FrontendMessage) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  return { isConnected, send };
}
