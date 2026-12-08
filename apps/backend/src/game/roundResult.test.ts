import { describe, expect, it } from 'vitest';
import { Reason, Winner } from '@u15/ws-types';
import { buildRoundResult } from './roundResult.js';

const status = { winner: Winner.COOL, reason: Reason.SCORE };
const build = (replayFile?: string | null) =>
  buildRoundResult(0, status, [3, 1], 0, 0, ['A', 'B'], replayFile);

describe('buildRoundResult — リプレイのファイル名', () => {
  it('渡したファイル名を結果に持たせる', () => {
    expect(build('replay-x-local-round0.json').replayFile).toBe('replay-x-local-round0.json');
  });

  it('無い・記録できなかったときはキーごと省く (undefined のキーを残さない)', () => {
    expect('replayFile' in build()).toBe(false);
    expect('replayFile' in build(null)).toBe(false);
  });
});
