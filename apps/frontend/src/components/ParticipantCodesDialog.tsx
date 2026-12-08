import { useState } from 'react';
import type { ParticipantCodeStatus } from '@u15/ws-types';
import { formatParticipantCode as formatCode } from '@u15/ws-types';
import { Button, Callout, ConnectionDot, Dialog, TextArea, TEXT_SECONDARY, FONT_NUM } from '../ui';
import { confirmDialog } from '../lib/nativeDialog';
import { printParticipantCodes } from '../lib/participantCodePrint';

interface Props {
  /** 参加コードの一覧。大会の参加者のぶんも届くが、ここでは練習会のコードだけを扱う */
  entries:   ParticipantCodeStatus[];
  /** 参加アプリが繋ぐ先として案内するアドレス (このPCの IP と WebSocket のポート) */
  address:   string;
  onIssue:   (names: string[]) => void;
  onRevoke:  (code: string) => void;
  onClose:   () => void;
}

// 練習会 (大会を組まないとき) の参加コードの発行・取り消し・印刷。
// 大会の参加者のコードは大会データの中にあり、運営パネルの「大会」タブの「参加コード...」で扱う。
export function ParticipantCodesDialog({ entries, address, onIssue, onRevoke, onClose }: Props) {
  const [names, setNames] = useState('');
  const practice = entries.filter(e => e.tournamentId === undefined);

  const issue = () => {
    const list = names.split(/\r?\n/).map(n => n.trim()).filter(n => n !== '');
    if (list.length === 0) return;
    onIssue(list);
    setNames('');
  };

  const revoke = (e: ParticipantCodeStatus) => {
    const ok = confirmDialog(
      `${e.name} の参加コード ${formatCode(e.code)} を取り消しますか？\n`
      + (e.connected ? '繋がっている参加アプリは切断されます。' : '配ったコードは使えなくなります。'),
    );
    if (ok) onRevoke(e.code);
  };

  return (
    <Dialog
      title="参加コード (練習会)"
      onClose={onClose}
      width={560}
      bodyStyle={body}
      footer={<>
        <Button onClick={() => void printParticipantCodes(practice, address)} disabled={practice.length === 0}>印刷...</Button>
        <Button onClick={onClose}>閉じる</Button>
      </>}
    >
      <Callout>
        大会を組まずに参加アプリ (CHaser Client) で対戦するときのコードです。参加アプリには
        アドレス <b style={mono}>{address}</b> と参加コードを入れてもらいます。
        対戦の枠で「参加アプリ」を選ぶと、その参加者の PC で動くプログラムが呼び出されます。
        大会の参加者のコードは、大会を保存すると付きます (運営パネルの「大会」タブの「参加コード...」)。
      </Callout>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={hint}>名前を1行に1人ずつ入れて発行します</span>
        <TextArea rows={3} value={names} onChange={e => setNames(e.target.value)} placeholder={'たろう\nはなこ'} />
        <div><Button size="sm" onClick={issue} disabled={names.trim() === ''}>発行</Button></div>
      </div>

      <div style={list}>
        {practice.length === 0 && <div style={hint}>まだ参加コードがありません</div>}
        {practice.map(e => (
          <div key={e.code} style={item}>
            <ConnectionDot connected={e.connected} />
            <span style={{ ...mono, width: 96 }}>{formatCode(e.code)}</span>
            <span style={{ flex: 1, minWidth: 0 }}>{e.name}</span>
            <Button size="sm" noShrink onClick={() => revoke(e)}>取り消し</Button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

const body: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 };
const hint: React.CSSProperties = { fontSize: 12, color: TEXT_SECONDARY };
const mono: React.CSSProperties = { fontFamily: FONT_NUM, letterSpacing: 1 };
const list: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 280, overflowY: 'auto' };
const item: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 };
