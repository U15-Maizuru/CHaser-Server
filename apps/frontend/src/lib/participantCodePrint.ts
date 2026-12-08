import QRCode from 'qrcode';
import { formatParticipantCode as formatCode, participantJoinLink } from '@u15/ws-types';

// 参加コードを配る紙の印刷。コントロール画面の練習会のコードと、運営パネルの大会の参加者のコードで共用する。

/** 1人1枚に書くもの */
export interface PrintableCode {
  name: string;
  code: string;
  /** 所属。あれば名前の上に小さく添える (同じ名前の人を見分けやすくする) */
  affiliation?: string;
}

/** 参加アプリに案内するアドレス (このPCの IP と、運営画面が繋いでいる WebSocket のポート) */
export function participantAddress(localIP: string, wsUrl: string): string {
  let port = '8765';
  try { port = new URL(wsUrl).port || port; } catch { /* 既定のまま */ }
  return `${localIP}:${port}`;
}

/**
 * 配る用の紙を別の窓で開いて印刷する。1人1枚の切り取り線つき。
 * QR は参加の案内のリンク (participantJoinLink) で、読み取って開くと参加アプリにアドレスと参加コードが入る
 */
export async function printParticipantCodes(entries: PrintableCode[], address: string): Promise<void> {
  // 窓は先に開く (QR を作るのを待ってから開くと、ブラウザにポップアップとして止められる)
  const w = window.open('', '_blank', 'width=800,height=900');
  const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const qrs = await Promise.all(entries.map(e =>
    QRCode.toDataURL(participantJoinLink(address, formatCode(e.code)), { margin: 1, width: 160 })));
  const cards = entries.map((e, i) => `
    <div class="card">
      <img class="qr" src="${qrs[i]}" alt="">
      <div>
        ${e.affiliation ? `<div class="aff">${esc(e.affiliation)}</div>` : ''}
        <div class="name">${esc(e.name)}</div>
        <div class="label">参加コード</div>
        <div class="code">${esc(formatCode(e.code))}</div>
        <div class="label">アドレス</div>
        <div class="addr">${esc(address)}</div>
        <div class="note">参加アプリ (CHaser Client) の「参加コードで繋ぐ」に入れてください。QR を読み取って開いても入ります。ほかの人に見せないでください。</div>
      </div>
    </div>`).join('');
  if (!w) return;
  w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>参加コード</title><style>
    body { font-family: sans-serif; margin: 16px; }
    .card { display: flex; gap: 16px; align-items: center; border: 1px dashed #888; padding: 12px 16px; margin-bottom: 12px; page-break-inside: avoid; }
    .qr { width: 120px; height: 120px; flex-shrink: 0; }
    .aff { font-size: 12px; color: #444; }
    .name { font-size: 20px; font-weight: bold; margin-bottom: 6px; }
    .label { font-size: 11px; color: #666; }
    .code { font-family: monospace; font-size: 28px; letter-spacing: 2px; margin-bottom: 4px; }
    .addr { font-family: monospace; font-size: 14px; margin-bottom: 6px; }
    .note { font-size: 11px; color: #444; }
  </style></head><body>${cards}<script>window.onload = () => window.print();</script></body></html>`);
  w.document.close();
}
