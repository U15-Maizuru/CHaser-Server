import type {
  LeaguePoints,
  LeagueRules,
  MapPlan,
  MatchRules,
  NameDisplay,
  ParticipantConnection,
  ParticipantDef,
  ParticipantProgram,
  StageRules,
  TournamentDefinition,
  TournamentFormat,
} from '@u15/ws-types';
import {
  DEFAULT_LEAGUE_POINTS, NAME_DISPLAYS, PARTICIPANT_CONNECTIONS, isParticipantCode, normalizeParticipantCode,
} from '@u15/ws-types';

// tournament.json の手書きバリデータ。
// スキーマライブラリは導入せず、運営がそのまま読める日本語のエラーメッセージを返す。

export class DefinitionError extends Error {}

const FORMATS: TournamentFormat[] = [
  'single-elimination', 'league',
];

/**
 * 大会取り込み時のエラーは、大会一覧が名前だけで id を出さないぶん、フォルダ名 (id) しか
 * 分からないと「どの大会データか」が運営から見て特定しづらい。name (無ければ id) を
 * メッセージの頭に付けて、tournament.json を見に行かなくても分かるようにする
 */
function tournamentLabel(o: Record<string, unknown>): string {
  const name = typeof o['name'] === 'string' && o['name'].trim() !== '' ? o['name'].trim() : null;
  const id   = typeof o['id']   === 'string' && o['id'].trim()   !== '' ? o['id'].trim()   : null;
  const label = name ?? id;
  return label ? `${label}: ` : '';
}

/** nameDisplay 省略時は 'affiliation-player' (既存の大会と同じ見え方)。指定するなら既知の値のみ */
function readNameDisplay(o: Record<string, unknown>): NameDisplay {
  const v = o['nameDisplay'];
  if (v === undefined || v === null) return 'affiliation-player';
  if (typeof v !== 'string' || !NAME_DISPLAYS.includes(v as NameDisplay)) {
    throw new DefinitionError(
      `${tournamentLabel(o)}nameDisplay は ${NAME_DISPLAYS.map(r => `"${r}"`).join(' / ')} のどれかを指定してください (実際の値: ${String(v)})`,
    );
  }
  return v as NameDisplay;
}

/** match.connection 省略時は 'process' (既存の大会と同じ — 登録したプログラムを起動する) */
function readMatchRules(o: Record<string, unknown>): MatchRules {
  const m = asRecord(o['match'] ?? {}, 'match');
  const doubleMode = asBool(m['doubleMode'], true);
  const connection = parseConnection(m['connection'], `${tournamentLabel(o)}match.connection`);
  return connection === undefined ? { doubleMode } : { doubleMode, connection };
}

/** 繋ぎ方 (match.connection / participants[i].connection)。省略なら undefined */
function parseConnection(v: unknown, field: string): ParticipantConnection | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !PARTICIPANT_CONNECTIONS.includes(v as ParticipantConnection)) {
    throw new DefinitionError(
      `${field} は ${PARTICIPANT_CONNECTIONS.map(r => `"${r}"`).join(' か ')} を指定してください (実際の値: ${String(v)})`,
    );
  }
  return v as ParticipantConnection;
}

function asRecord(v: unknown, where: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new DefinitionError(`${where} はオブジェクトである必要があります`);
  }
  return v as Record<string, unknown>;
}

/**
 * format はトップレベルに書く運用 (手書きの tournament.json、docs/user-manual.md の例) と
 * stage.format にしか無い運用 (`StageRules` が判別共用体なので、型どおりに組み立てる
 * 大会作成 UI はここにしか書かない) の両方を受け付ける。トップレベルを優先し、
 * 無ければ stage.format を見る。
 */
function readFormat(o: Record<string, unknown>): unknown {
  const stage = o['stage'];
  const nested = typeof stage === 'object' && stage !== null && !Array.isArray(stage)
    ? (stage as Record<string, unknown>)['format']
    : undefined;
  return o['format'] ?? nested;
}

function asString(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.trim() === '') {
    throw new DefinitionError(`${where} は空でない文字列である必要があります`);
  }
  return v.trim();
}

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function asNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** 空文字と未指定を null に寄せる (「指定なし」の表現を1つに保つ) */
function asIdOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/** 表示名から id を作る (id 省略時のフォールバック) */
function slugify(name: string, index: number): string {
  const s = name.trim().toLowerCase().replace(/[^a-z0-9\-_]+/g, '-').replace(/^-+|-+$/g, '');
  return s === '' ? `p${index + 1}` : s;
}

function parseProgram(v: unknown, where: string): ParticipantProgram {
  if (v === null || v === undefined) return null;
  const o = asRecord(v, where);

  if (typeof o['builtin'] === 'string') {
    if (o['builtin'] !== 'cpu') {
      throw new DefinitionError(`${where}.builtin は "cpu" のみ指定できます (実際の値: ${String(o['builtin'])})`);
    }
    return { kind: 'builtin', builtin: 'cpu' };
  }

  if (typeof o['file'] === 'string') {
    const file = asString(o['file'], `${where}.file`);
    if (file.includes('..') || file.startsWith('/') || file.startsWith('\\') || /^[a-zA-Z]:/.test(file)) {
      throw new DefinitionError(`${where}.file は大会フォルダ内の相対パスで指定してください (実際の値: ${file})`);
    }
    const displayName = typeof o['displayName'] === 'string' ? o['displayName'] : undefined;
    return displayName === undefined ? { kind: 'file', file } : { kind: 'file', file, displayName };
  }

  throw new DefinitionError(`${where} には file か builtin のどちらかを指定してください`);
}

/**
 * マップの指定。
 *
 * マップライブラリの ID はこの PC でしか通じないため、存在チェックはしない
 * (別の PC で書かれた tournament.json を読めなくしないため)。見つからない ID は
 * ServerManager.loadMap 側で黙って無視され、ランダム生成にフォールバックする。
 */
function parseMapPlan(v: unknown): MapPlan {
  const o = v === undefined || v === null ? {} : asRecord(v, 'stage.map');
  return {
    catalogId:     asIdOrNull(o['catalogId']),
    bracketStages: parseBracketStages(o['bracketStages']),
  };
}

function parseBracketStages(v: unknown): (string | null)[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    throw new DefinitionError('stage.map.bracketStages は配列である必要があります');
  }
  return v.map((s, i) => {
    if (s === null || s === undefined || s === '') return null;
    if (typeof s !== 'string') {
      throw new DefinitionError(`stage.map.bracketStages[${i}] はマップの ID か null である必要があります`);
    }
    return s;
  });
}

function parseLeagueRules(v: unknown): LeagueRules {
  const o = v === undefined || v === null ? {} : asRecord(v, 'stage.league');
  return {
    points:           parseLeaguePoints(o['points']),
    doubleRoundRobin: asBool(o['doubleRoundRobin'], false),
  };
}

function parseLeaguePoints(v: unknown): LeaguePoints {
  if (v === undefined || v === null) return DEFAULT_LEAGUE_POINTS;
  const p = asRecord(v, 'stage.league.points');
  return {
    win:  asNumber(p['win'],  DEFAULT_LEAGUE_POINTS.win),
    draw: asNumber(p['draw'], DEFAULT_LEAGUE_POINTS.draw),
    loss: asNumber(p['loss'], DEFAULT_LEAGUE_POINTS.loss),
  };
}

/** 形式ごとに意味を持つ設定だけを読む。他の形式の項目が書いてあっても黙って捨てる */
function parseStageRules(format: TournamentFormat, v: unknown): StageRules {
  const o   = v === undefined || v === null ? {} : asRecord(v, 'stage');
  const map = parseMapPlan(o['map']);

  switch (format) {
    case 'single-elimination':
      return { format, map, thirdPlaceMatch: asBool(o['thirdPlaceMatch'], false) };

    case 'league':
      return { format, map, league: parseLeagueRules(o['league']) };
  }
}

function parseParticipants(v: unknown): ParticipantDef[] {
  if (!Array.isArray(v)) {
    throw new DefinitionError('participants は配列である必要があります');
  }
  if (v.length === 0) {
    throw new DefinitionError('participants が空です。参加者を1人以上登録してください');
  }

  const seen  = new Set<string>();
  const seeds = new Set<number>();
  const codes = new Set<string>();

  return v.map((raw, i) => {
    const o    = asRecord(raw, `participants[${i}]`);
    const name = asString(o['name'], `participants[${i}].name`);
    const id   = typeof o['id'] === 'string' && o['id'].trim() !== ''
      ? o['id'].trim()
      : slugify(name, i);

    if (seen.has(id)) {
      throw new DefinitionError(`participants[${i}].id "${id}" が重複しています`);
    }
    seen.add(id);

    let seed: number | undefined;
    if (o['seed'] !== undefined && o['seed'] !== null) {
      if (typeof o['seed'] !== 'number' || !Number.isInteger(o['seed']) || o['seed'] < 1) {
        throw new DefinitionError(`participants[${i}].seed は1以上の整数である必要があります`);
      }
      if (seeds.has(o['seed'])) {
        throw new DefinitionError(`participants[${i}].seed ${o['seed']} が重複しています`);
      }
      seeds.add(o['seed']);
      seed = o['seed'];
    }

    // 所属は任意。**空文字・空白だけは「未入力」に正規化する** (asString を通さないのは、
    // あちらが空文字を弾くため — 名前と違って所属は空でよい)
    let affiliation: string | undefined;
    const rawAff = o['affiliation'];
    if (rawAff !== undefined && rawAff !== null) {
      if (typeof rawAff !== 'string') {
        throw new DefinitionError(`participants[${i}].affiliation は文字列である必要があります`);
      }
      if (rawAff.trim() !== '') affiliation = rawAff.trim();
    }

    // 氏名も任意。所属と同じく、空文字・空白だけは「未入力」に正規化する
    let fullName: string | undefined;
    const rawFull = o['fullName'];
    if (rawFull !== undefined && rawFull !== null) {
      if (typeof rawFull !== 'string') {
        throw new DefinitionError(`participants[${i}].fullName は文字列である必要があります`);
      }
      if (rawFull.trim() !== '') fullName = rawFull.trim();
    }

    const program = parseProgram(o['program'], `participants[${i}].program`);
    const base: ParticipantDef = { id, name, program };
    // 繋ぎ方は任意。省略なら大会の既定 (match.connection) に従う
    const connection = parseConnection(o['connection'], `participants[${i}].connection`);
    if (connection !== undefined) base.connection = connection;
    // 参加コードは任意 (無ければ保存・読み込みのときにサーバーが付ける)。手で書いたものも受け付ける
    if (o['code'] !== undefined && o['code'] !== null) {
      const code = typeof o['code'] === 'string' ? normalizeParticipantCode(o['code']) : '';
      if (!isParticipantCode(code)) {
        throw new DefinitionError(`participants[${i}].code は参加コードの形 (英数字8文字) である必要があります`);
      }
      if (codes.has(code)) {
        throw new DefinitionError(`participants[${i}].code が他の参加者と重複しています`);
      }
      codes.add(code);
      base.code = code;
    }
    if (fullName !== undefined) base.fullName = fullName;
    if (affiliation !== undefined) base.affiliation = affiliation;
    if (seed  !== undefined) base.seed  = seed;
    return base;
  });
}

export interface ParseOptions {
  /** id 省略時に使うフォルダ名 */
  fallbackId?: string;
}

/** tournament.json をパースして検証する。失敗時は DefinitionError を投げる */
export function parseTournamentDefinition(raw: unknown, opts: ParseOptions = {}): TournamentDefinition {
  const o = asRecord(raw, 'tournament.json');

  const format = readFormat(o) ?? 'single-elimination';
  if (typeof format !== 'string' || !FORMATS.includes(format as TournamentFormat)) {
    throw new DefinitionError(
      `format は ${FORMATS.map(f => `"${f}"`).join(' か ')} を指定してください (実際の値: ${String(format)})`,
    );
  }

  const id = typeof o['id'] === 'string' && o['id'].trim() !== ''
    ? o['id'].trim()
    : opts.fallbackId;
  if (!id) {
    throw new DefinitionError('id が指定されておらず、フォルダ名からも決められません');
  }

  const name         = asString(o['name'] ?? id, 'name');
  const nameDisplay  = readNameDisplay(o);
  const participants = parseParticipants(o['participants']);
  const match        = readMatchRules(o);
  const stage        = parseStageRules(format as TournamentFormat, o['stage']);
  const ids          = new Set(participants.map(p => p.id));

  const def: TournamentDefinition = {
    formatVersion: asNumber(o['formatVersion'], 1),
    id, name, nameDisplay, match, stage, participants,
  };

  if (o['bracket'] !== undefined && o['bracket'] !== null) {
    const b     = asRecord(o['bracket'], 'bracket');
    const slots = b['slots'];
    if (!Array.isArray(slots)) {
      throw new DefinitionError('bracket.slots は配列である必要があります');
    }
    const parsed = slots.map((s, i) => {
      if (s === null) return null;
      if (typeof s !== 'string') {
        throw new DefinitionError(`bracket.slots[${i}] は participant の id か null である必要があります`);
      }
      if (!ids.has(s)) {
        throw new DefinitionError(`bracket.slots[${i}] の "${s}" に一致する participant がいません`);
      }
      return s;
    });
    def.bracket = { size: asNumber(b['size'], parsed.length), slots: parsed };
  }

  if (o['schedule'] !== undefined && o['schedule'] !== null) {
    const s     = asRecord(o['schedule'], 'schedule');
    const pairs = s['pairs'];
    if (!Array.isArray(pairs)) {
      throw new DefinitionError('schedule.pairs は配列である必要があります');
    }
    def.schedule = {
      pairs: pairs.map((p, i) => {
        if (!Array.isArray(p) || p.length !== 2) {
          throw new DefinitionError(`schedule.pairs[${i}] は [id, id] の2要素配列である必要があります`);
        }
        for (const x of p) {
          if (typeof x !== 'string' || !ids.has(x)) {
            throw new DefinitionError(`schedule.pairs[${i}] の "${String(x)}" に一致する participant がいません`);
          }
        }
        if (p[0] === p[1]) {
          throw new DefinitionError(`schedule.pairs[${i}] が同じ participant 同士になっています`);
        }
        return [p[0], p[1]] as [string, string];
      }),
    };
  }

  return def;
}
