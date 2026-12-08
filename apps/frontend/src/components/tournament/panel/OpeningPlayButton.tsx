import type { TournamentStatePayload } from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { Button } from '../../../ui';

/**
 * 観戦画面のオープニングを流すボタン。静止画の間は「流す」、流したあとは「頭から流し直す」。
 * 「今やること」と「表示」タブの両方に置くので、文言と出し分けをここに1つにまとめる
 */
export function OpeningPlayButton({ state, commands }: {
  state:    TournamentStatePayload;
  commands: Pick<TournamentCommands, 'playOpening'>;
}) {
  const still = state.openingStartedAt === null;
  return (
    <Button
      // 緑 (primary) は「今やること」の主ボタン (この試合を準備) の色。並んで出るので青にして分ける
      size="sm" variant={still ? 'accent' : 'ghost'} data-testid="play-opening"
      onClick={() => commands.playOpening()}
    >
      {still ? '▶ オープニングを流す' : '頭から流し直す'}
    </Button>
  );
}
