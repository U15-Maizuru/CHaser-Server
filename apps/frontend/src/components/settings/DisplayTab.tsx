import { VEIL_ALPHA_MAX, VEIL_ALPHA_MIN, type DisplayPrefs, type SoloScoringMode } from '@u15/ws-types';
import { Checkbox, Select, TextInput } from '../../ui';
import { Row, s } from './layout';

// 設定ダイアログの「表示」タブ。観戦画面の見た目で、操作した時点で全観戦画面に反映される。

const THEMES = ['Jewel', 'Light', 'Heavy', 'RPG', 'BCH'] as const;

export interface DisplayTabProps {
  displayPrefs:      DisplayPrefs;
  darkMode:          boolean;
  onSetDisplayPrefs: (patch: Partial<DisplayPrefs>) => void;
  onSetDarkMode:     (enabled: boolean) => void;
}

export function DisplayTab({ displayPrefs, darkMode, onSetDisplayPrefs, onSetDarkMode }: DisplayTabProps) {
  return (
    <table style={s.table}>
      <tbody>
        <Row label="観戦画面のタイトル">
          <TextInput
            value={displayPrefs.displayTitle}
            onChange={e => onSetDisplayPrefs({ displayTitle: e.target.value })}
            placeholder="CHaser Server"
            style={{ width: '100%' }}
          />
        </Row>
        <Row label="テクスチャテーマ">
          <Select value={displayPrefs.theme} onChange={e => onSetDisplayPrefs({ theme: e.target.value })}>
            {THEMES.map(t => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Row>
        <Row label="ダークモード (視界のみ表示)">
          <Checkbox checked={darkMode} onChange={e => onSetDarkMode(e.target.checked)} />
        </Row>
        <Row label="ダーク幕の濃さ">
          <div style={s.sliderRow}>
            <input
              type="range"
              min={VEIL_ALPHA_MIN} max={VEIL_ALPHA_MAX} step={0.05}
              value={displayPrefs.veilAlpha}
              onChange={e => onSetDisplayPrefs({ veilAlpha: Number(e.target.value) })}
              style={s.range}
            />
            <span style={s.rangeValue}>{Math.round(displayPrefs.veilAlpha * 100)}%</span>
          </div>
          <span style={s.hint}>
            {darkMode ? '明るい会場ほど濃くします。' : 'ダークモード ON 時の暗さです。'}
          </span>
        </Row>
        <Row label="スコアの表示モード">
          <Select
            value={displayPrefs.scoreDisplayMode}
            onChange={e => onSetDisplayPrefs({ scoreDisplayMode: e.target.value as SoloScoringMode })}
          >
            <option value="maizuru">標準 (舞鶴大会)</option>
            <option value="koryu">交流大会 (決勝)</option>
            <option value="koryu-bot">交流大会 (BOT対戦)</option>
          </Select>
          {/* 選択欄の横に並べると、狭い列で1字ずつ折り返して読めない。行を分ける */}
          <span style={{ ...s.hint, display: 'block', marginTop: 4 }}>大会運営中は大会側のルールセットが優先されます。</span>
        </Row>
      </tbody>
    </table>
  );
}
