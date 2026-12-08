import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import {
  normalizeParticipantCode, PARTICIPANT_CODE_ALPHABET, PARTICIPANT_CODE_LENGTH, type ParticipantCodeEntry,
} from '@u15/ws-types';

// 参加コードの発行・取り消しと保存。運営が参加者の名前ごとに発行する。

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

  /** 名前ごとに1つ発行する。空の名前は飛ばす */
  issue(names: string[]): ParticipantCodeEntry[] {
    const issued = names
      .map(n => n.trim())
      .filter(n => n !== '')
      .map(name => {
        const code = newParticipantCode(c => this.entries.some(e => e.code === c));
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
        this.entries = raw.entries.filter(isEntry);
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
