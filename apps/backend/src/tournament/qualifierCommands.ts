import type { TournamentMatch } from '@u15/ws-types';
import { groupLabel, hasQualifying, isGroupStageDone } from '@u15/ws-types';
import {
  TournamentError, commit, ctxOf, decide, disarmIfCleared, nameOf,
  type Binding, type CommandEnv,
} from './binding.js';
import { reopenMatch as reopenInGraph } from './progress.js';
import { qualifierKey } from './qualifiers.js';
import { saveState } from './TournamentStore.js';
import { groupsOf } from './matchGraph.js';
import { qualifiersOf } from './payload.js';

// 予選 → 決勝トーナメントの受け渡し。
//
// 予選が終わっても自動では決勝へ進ませない。観戦画面は確定するまで予選の最終結果を
// 出し続けるので、観客が順位と勝ち上がりを見る時間になり、同時に運営が同点の枠を
// 見直す機会にもなる。同点の直し方は、枠 (リーグ・順位) ごとに誰を入れるか指定する (setQualifier)。

/**
 * 決勝進出者を運営が差し替える。`participantId: null` で自動判定に戻す。
 *
 * 公式ルールの同点処理 (勝ち点 → 合計ポイント → 直接対決) でも並びが決まらないことは
 * 通常運用で起こる。自動判定は必ず枠を埋めるので決勝は始められるが、その中身を人が
 * 最終的に決め直せるようにするための操作。
 */
export function setQualifier(
  env: CommandEnv, b: Binding,
  group: number, rank: number, participantId: string | null, cascade = false,
): void {
  requireQualifying(b);

  const slots = qualifiersOf(b.loaded) ?? [];
  const slot  = slots.find(s => s.group === group && s.rank === rank);
  if (!slot) throw new TournamentError('その枠は存在しません');

  if (participantId !== null) {
    const groupIds = groupsOf(b.loaded.def)[group] ?? [];
    if (!groupIds.includes(participantId)) {
      throw new TournamentError(`${nameOf(b, participantId)} は${groupLabel(group)}リーグの参加者ではありません`);
    }
    // 差し替えた「あと」の決勝進出者で重複を見る。自動判定は順位表の位置で埋まるので、
    // 手動で1人繰り上げると別の枠の自動値と衝突することがある
    const after = slots.map(s => (
      s.group === group && s.rank === rank ? participantId : s.participantId
    ));
    if (after.filter(id => id === participantId).length > 1) {
      throw new TournamentError(
        `${nameOf(b, participantId)} は既に別の枠に入っています。先にそちらを変更してください`,
      );
    }
  }

  // その枠を使う1回戦が動いていたら、結果と食い違うので先に巻き戻す必要がある
  const first = firstRoundMatchOf(b, group, rank);
  if (first) requireRewindable(b, [first], cascade);

  decide(b, d => {
    const qualifiers = { ...d.qualifiers };
    if (participantId === null) delete qualifiers[qualifierKey(group, rank)];
    else qualifiers[qualifierKey(group, rank)] = participantId;
    return { ...d, qualifiers };
  });

  // 差し替えで決勝進出者が変わる試合と、その下流の結果は捨てる。
  // 残すと「戦っていない相手に勝った」という記録ができてしまう
  commit(b, first
    ? reopenInGraph(b.loaded.state.matches, first.id, ctxOf(b))
    : b.loaded.state.matches);
  if (first) disarmIfCleared(b, first.id);
  env.publish(b.roomId);
}

/** 決勝進出者を確定する / 確定を取り消す */
export function confirmQualifiers(env: CommandEnv, b: Binding, confirmed: boolean): void {
  requireQualifying(b);
  if (confirmed && !isGroupStageDone(b.loaded.state.matches)) {
    throw new TournamentError('予選がまだ終わっていません');
  }
  // **同点のボーダーが残っていても通す。** 自動判定は必ず決定的に枠を埋めるので決勝は
  // 始められるし、ここで弾くとオートプレイ (順位表の並び順で自動確定する) が止まる

  decide(b, d => ({ ...d, qualifiersConfirmed: confirmed }));
  saveState(b.loaded.state);
  env.publish(b.roomId);
}

function requireQualifying(b: Binding): void {
  if (!hasQualifying(b.loaded.def.stage.format)) {
    throw new TournamentError('この大会には予選がありません');
  }
}

/**
 * これらの試合を巻き戻してよいか確かめる。
 *
 * 準備中・対戦中は問答無用で断り、実施済みは cascade で明示的に了承させる。
 * 黙って消すと「戦った記録が理由も分からず消えた」になる。
 */
function requireRewindable(b: Binding, affected: TournamentMatch[], cascade: boolean): void {
  const running = affected.find(m =>
    m.status === 'armed' || m.status === 'in_progress' || m.status === 'awaiting_confirm');
  if (running) {
    throw new TournamentError(
      `「${running.label}」が準備中・対戦中です。先にリセットしてから変更してください`,
    );
  }
  const played = affected.find(m => m.status === 'done' && !(m.byeA || m.byeB));
  if (played && !cascade) {
    throw new TournamentError(
      `「${played.label}」は実施済みです。この変更でその結果も取り消されます。確認のうえ実行してください`,
    );
  }
}

/** その枠 (リーグ・順位) を参照している1回戦の試合 */
function firstRoundMatchOf(b: Binding, group: number, rank: number): TournamentMatch | undefined {
  return b.loaded.state.matches.find(m =>
    [m.slotA, m.slotB].some(r =>
      r.kind === 'group-rank' && r.group === group && r.rank === rank));
}
