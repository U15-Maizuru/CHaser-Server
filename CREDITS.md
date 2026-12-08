# 同梱している音源のクレジット

## BGM (`apps/backend/src/assets/default-music/`)

いずれも mp3 (128kbps) に変換し、曲どうしの音量差を統合ラウドネス -17 LUFS にそろえています (`peace-at-last` は音量を上げるためにソフトリミッターを掛けています)。

| ファイル | 曲名 | 作者 | ライセンス | 出典 |
|---|---|---|---|---|
| `calm-track-loop.mp3` | Calm Track (loop) | pmiller | パブリックドメイン | https://opengameart.org/content/calm-track |
| `menu-chill.mp3` | Menu Chill Music | etrock | CC0 | https://opengameart.org/content/menu-chill-music |
| `peace-at-last.mp3` | Peace At Last (Loop) | Trex0n | CC0 | https://opengameart.org/content/peace-at-last-loop |
| `fight.mp3` | Fast Fight Battle Music | (未記入) | CC0 | https://opengameart.org/content/fast-fight-battle-music |
| `space-battle.mp3` | Space Battle (BPM130) | MintoDog | CC0 | https://opengameart.org/content/space-battle |
| `transformansion-ending.mp3` | Transformansion ending | Emma_MA | CC0 | https://opengameart.org/content/transformansion-ending |

## 効果音 (`apps/frontend/src/assets/Sound/`)

音量は、鳴っている区間のラウドネスを -12 LUFS (カウントダウンとアイテム取得は -15 LUFS) にそろえています。

| ファイル | 出典 |
|---|---|
| `players-ready` `countdown` `game-start` `end-score` `end-decisive` `end-blunder` | このアプリのために合成した自作の音 |
| `item-cool` `item-hot` `award-fanfare` | Juhani Junkala 氏「512 Sound Effects (8-bit style)」(パブリックドメイン) https://opengameart.org/content/512-sound-effects-8-bit-style |
