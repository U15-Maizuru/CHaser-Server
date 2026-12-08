import { needsParticipantCode, type ParticipantCodeEntry, type TournamentDefinition } from '@u15/ws-types';
import { newParticipantCode } from '../participant/codeStore.js';

// 大会の参加者の参加コード (`ParticipantDef.code`)。
//
// **付けるのは大会を取り込むときだけ** (作成画面の保存・ファイルの読み込み)。tournament.json は
// 「人が書く・アプリは読むだけ」の配布物なので、運営中や読み込みのたびには書き戻さない。
// 取り込みは人が大会データを置く操作そのものなので、そこで書き足すのは書き戻しに当たらない。
// フォルダへ直接置いた大会でコードが無い人は、試合の準備で「大会を編集して保存し直す」よう案内する。

/**
 * 参加アプリで繋ぐのにコードの無い参加者へコードを付ける。取り込む前の生の JSON (raw) に書き足し、
 * 同じコードを入れた定義を返す (書き足さなかったら null)。
 * def は raw を読んだ結果 (parseTournamentDefinition は参加者の並びを保つので、添字で対応する)
 */
export function fillParticipantCodes(raw: unknown, def: TournamentDefinition): TournamentDefinition | null {
  const rows = (raw as { participants?: unknown }).participants;
  if (!Array.isArray(rows)) return null;

  const taken = new Set(def.participants.flatMap(p => (p.code ? [p.code] : [])));
  let changed = false;
  const participants = def.participants.map((p, i) => {
    const row = rows[i] as Record<string, unknown> | undefined;
    if (p.code || !needsParticipantCode(def.match, p) || typeof row !== 'object' || row === null) return p;
    const code = newParticipantCode(c => taken.has(c));
    taken.add(code);
    row['code'] = code;
    changed = true;
    return { ...p, code };
  });
  return changed ? { ...def, participants } : null;
}

/** その大会の参加者のコード (参加アプリの入口が受け付けるもの) */
export function participantCodeEntries(def: TournamentDefinition): ParticipantCodeEntry[] {
  return def.participants.flatMap(p => (p.code && needsParticipantCode(def.match, p)
    ? [{ code: p.code, name: p.name, tournamentId: def.id, participantId: p.id }]
    : []));
}
