import type { CatalogEntry } from '@u15/ws-types';
import { newParticipant, type DraftParticipant } from './draft';

// 参加者の名簿に対する操作。どれも元の配列を変えずに新しい配列を返す。

/**
 * まとめて追加。1行1人で、**カンマ (または読点・タブ) 区切りで プレイヤー名, 氏名, 所属**
 * の順に読む。
 *
 * 所属を1人ずつ打ち直すのは学校対抗のような大会だと現実的でない — 名簿を貼り付ける
 * のがそもそも「まとめて追加」の用途なので、そこで所属まで入るようにする。
 * 区切りが無い行は名前だけとして読む。プレイヤー名が空の行は読み飛ばす。
 */
export function withBulkAdded(participants: DraftParticipant[], text: string): DraftParticipant[] {
  const rows = text.split('\n')
    .map(line => {
      const [name = '', fullName = '', affiliation = ''] = line.split(/[,、\t]/, 3);
      return { name: name.trim(), fullName: fullName.trim(), affiliation: affiliation.trim() };
    })
    .filter(r => r.name !== '');
  const taken = new Set(participants.map(p => p.id));
  const added = rows.map(r => {
    const p = newParticipant(taken, r.name, r.affiliation, r.fullName);
    taken.add(p.id);
    return p;
  });
  return [...participants, ...added];
}

/** i 番目を delta だけ動かす。範囲の外へ出るなら null */
export function withMoved(
  participants: DraftParticipant[], i: number, delta: number,
): DraftParticipant[] | null {
  const j = i + delta;
  if (j < 0 || j >= participants.length) return null;
  const next = [...participants];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/**
 * プログラムを選び直す。プログラム側に名前が書かれていれば、それをプレイヤー名の
 * 初期値として入れる。対象は「空欄」か「前回そうやって自動で入れた値のまま」のときだけで、
 * 一度手で書いた名前はプログラムを替えても上書きしない。自動で入れた名前は、名前を
 * 書いていないプログラムに替えたら空欄へ戻す。
 */
export function withProgramSelected(
  participants: DraftParticipant[], i: number, program: string, programs: CatalogEntry[],
): DraftParticipant[] {
  const declared = program.startsWith('lib:')
    ? programs.find(pr => pr.id === program.slice(4))?.declaredName
    : undefined;

  return participants.map((p, j) => {
    if (j !== i) return p;
    const autoFilled = p.nameFromProgram !== undefined && p.name === p.nameFromProgram;
    const next: DraftParticipant = {
      ...p, program,
      name: p.name === '' || autoFilled ? declared ?? '' : p.name,
    };
    if (declared === undefined) delete next.nameFromProgram;
    else next.nameFromProgram = declared;
    return next;
  });
}

/** i 番目の予選リーグを決める。undefined なら自動の振り分けに戻す */
export function withGroup(
  participants: DraftParticipant[], i: number, group: number | undefined,
): DraftParticipant[] {
  return participants.map((p, k) => {
    if (k !== i) return p;
    const next = { ...p };
    if (group === undefined) delete next.group;
    else next.group = group;
    return next;
  });
}

/** 全員の予選リーグを自動の振り分けに戻す */
export function withoutGroups(participants: DraftParticipant[]): DraftParticipant[] {
  return participants.map(p => {
    const next = { ...p };
    delete next.group;
    return next;
  });
}
