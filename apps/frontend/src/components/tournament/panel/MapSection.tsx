import type { MapCatalogEntry, TournamentMapGuide, TournamentStatePayload } from '@u15/ws-types';
import { isListDisplayView } from '@u15/ws-types';
import { TEXT_MUTED, TEXT_PRIMARY, TEXT_SECONDARY, Badge, Button, Hint, Section } from '../../../ui';

// 観戦画面へ映すマップ (運営パネル「表示」タブの1節)。
//
// **一度に映すのは1枚だけ。** 大会は回戦・リーグ・3位決定戦ごとにマップが変わるが、複数を
// まとめて見せることはしないので、選んだ1枚を映し、選び直すか解除するまでそのまま出す。
// 候補は backend が解決して配る (`state.mapGuide`) — 回戦ごと・リーグごと・再試合の差し替えを
// ここで再現しない。毎回ランダムのマップは試合を準備するまで決まらないので映せない。
//
// 映した状態は大会ではなく部屋の状態 (`previewMapId`、マップ管理の手動プレビューと同じもの)。
// 「この試合を準備」を押すと backend が自動で外す (名簿と同じ理由 — 消し忘れを残さない)。

const NO_GUIDE: TournamentMapGuide = { next: null, usages: [], randomUses: [] };

export interface MapPreviewControl {
  /** いま観戦画面に映しているマップ (マップライブラリの ID)。映していなければ null */
  id:   string | null;
  set:  (id: string | null) => void;
  /** マップライブラリ (名前を出す) */
  maps: MapCatalogEntry[];
}

export function MapSection({ state, mapPreview, announcementVisible }: {
  state:               TournamentStatePayload;
  mapPreview:          MapPreviewControl;
  announcementVisible: boolean;
}) {
  // 古いバックエンド (mapGuide を配らない) に繋がっても運営パネルごと落とさない
  const { next, usages, randomUses } = state.mapGuide ?? NO_GUIDE;
  const nameOf = (id: string): string | null => mapPreview.maps.find(m => m.id === id)?.displayName ?? null;
  const showing = mapPreview.id;

  // 映していても、運営アナウンスと名簿のほうが優先される (表示の優先順は観戦画面側で決まる)
  const outranked = showing !== null && (announcementVisible || isListDisplayView(state.displayView));

  /** 1枚を映す / 外す。映している行をもう一度押すと外れる */
  const toggle = (id: string) => mapPreview.set(showing === id ? null : id);

  return (
    <Section
      title="マップを映す"
      actions={showing !== null ? (
        <>
          <Badge>映しています</Badge>
          <Button size="sm" variant="ghost" onClick={() => mapPreview.set(null)}>解除</Button>
        </>
      ) : undefined}
    >
      {next && next.catalogId === null && (
        <p style={note} data-testid="map-next-random">
          次の試合 ({next.matchLabel}) のマップは毎回ランダムで、準備すると決まります。
        </p>
      )}

      {usages.map(u => {
        const name = nameOf(u.catalogId);
        return (
          <div key={u.catalogId} style={row} data-testid="map-usage">
            <div style={info}>
              <span style={nameLine}>
                <span style={rowLabel} title={name ?? undefined}>{name ?? '(ライブラリに無いマップ)'}</span>
                {/* 次の試合で使うマップには印を付ける (行を分けると同じマップが2行光る) */}
                {next?.catalogId === u.catalogId && <Badge>次の試合</Badge>}
              </span>
              <span style={sub}>{u.uses.join('・')}</span>
            </div>
            <Button
              size="sm" variant="choice" selected={showing === u.catalogId}
              onClick={() => toggle(u.catalogId)} disabled={name === null}
              // 「映す / 映しています」で幅が変わらないように
              style={{ minWidth: 96 }} noShrink
            >
              {showing === u.catalogId ? '映しています' : '映す'}
            </Button>
          </div>
        );
      })}

      {usages.length === 0 && randomUses.length === 0 && !next && (
        <Hint>これから使うマップはありません。</Hint>
      )}

      <Hint>
        説明 (サイズ・ターン数・アイテム数・ブロック数・凡例) を添えて、待機中の観戦画面に<strong>1枚だけ</strong>出します。
        「この試合を準備」で自動で外れます。
        {randomUses.length > 0 && (
          <> 毎回ランダム ({randomUses.join('・')}) は準備するまで決まらないので映せません。</>
        )}
        {outranked && (
          <> いまは{announcementVisible ? 'アナウンス' : '名簿'}を出しているので、そちらが先に表示されます。</>
        )}
      </Hint>
    </Section>
  );
}

const row: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0,
};
const info: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 };
const rowLabel: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, color: TEXT_PRIMARY,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};
const sub: React.CSSProperties = {
  fontSize: 11, color: TEXT_SECONDARY,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};
const note: React.CSSProperties = { margin: 0, fontSize: 11, color: TEXT_MUTED };
const nameLine: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 };
