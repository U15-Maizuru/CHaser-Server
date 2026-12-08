import { BORDER_COLOR } from './tokens';

/** ボタンの並びの中の、性質の切れ目を示す縦線 */
export function ToolbarSep() {
  return <span style={{ width: 1, alignSelf: 'stretch', background: BORDER_COLOR, margin: '0 3px', flexShrink: 0 }} />;
}
