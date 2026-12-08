import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import {
  normalizeParticipantCode, PARTICIPANT_CODE_ALPHABET, PARTICIPANT_CODE_LENGTH, type ParticipantCodeEntry,
} from '@u15/ws-types';

// 練習会の参加コードの発行・取り消しと保存。大会を組まないときに、名前ごとに発行する。
//
// **大会の参加者のコードはここには無い。** 大会データの参加者の行 (`ParticipantDef.code`) に
// 入っていて、大会を保存・読み込むときに付く (tournament/participantCodes.ts)。ここに大会の
// 参加者ぶんを置いていた頃は、大会データとの対応が「大会 ID + 参加者 ID」だけで、参加者を
// 消して足すと新しい人が古いコードを引き継ぐ・大会 ID を変えると外れる、といったずれが起きた。

const DEFAULT_CODE_FILE = path.resolve('server/participant-codes.json');

/** 新しい参加コードを1つ作る。taken に当たるものは作り直す */
export function newParticipantCode(taken: (code: string) => boolean): string {
  for (;;) {
    let code = '';
    for (let i = 0; i < PARTICIPANT_CODE_LENGTH; i++) {
      code += PARTICIPANT_CODE_ALPHABET[randomInt(PARTICIPANT_CODE_ALPHABET.length)];
    }
    if (!taken(code)) return code;
  }
}

export class ParticipantCodeStore {
  private entries: ParticipantCodeEntry[] = [];

  constructor(private readonly file: string = DEFAULT_CODE_FILE) {
    this.load();
  }

  list(): ParticipantCodeEntry[] {
    return [...this.entries];
  }

  /**
   * 名前ごとに1つ発行する。空の名前は飛ばす。
   * taken は保存先の外で使われているコード (大会の参加者のコード) と重ねないため
   */
  issue(names: string[], taken: (code: string) => boolean = () => false): ParticipantCodeEntry[] {
    const issued = names
      .map(n => n.trim())
      .filter(n => n !== '')
      .map(name => {
        const code = newParticipantCode(c => taken(c) || this.entries.some(e => e.code === c));
        const entry: ParticipantCodeEntry = { code, name, createdAt: new Date().toISOString() };
        this.entries.push(entry);
        return entry;
      });
    this.save();
    return issued;
  }

  revoke(input: string): boolean {
    const code = normalizeParticipantCode(input);
    const before = this.entries.length;
    this.entries = this.entries.filter(e => e.code !== code);
    if (this.entries.length === before) return false;
    this.save();
    return true;
  }

  private load(): void {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { entries?: unknown };
      if (Array.isArray(raw.entries)) {
        // 大会の参加者に発行した行 (tournamentId 付き) は、大会データへ移す前の形の名残なので読まない
        this.entries = raw.entries.filter(isEntry).filter(e => e.tournamentId === undefined);
      }
    } catch {
      // 無い・壊れているなら空から始める (発行し直せば済む)
      this.entries = [];
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ entries: this.entries }, null, 2), 'utf8');
  }
}

function isEntry(v: unknown): v is ParticipantCodeEntry {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o['code'] === 'string' && typeof o['name'] === 'string' && typeof o['createdAt'] === 'string';
}
