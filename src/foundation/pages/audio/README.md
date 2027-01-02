# オーディオの3D表示

- 3D ビューアーと機器タブは `src/foundation/shared/ui/audio/`、機器情報とモデルの型はその `definitions/` に配置する。オーディオページと MDX で同じ実装を使う。
- 描画は視点・機器・表示の大きさが変わったときだけ行う。影は模型の中身が変わったときだけ描き直す。
- 製品タブは同じキャンバスとレンダラーを使い、直近2製品のシーンを保持する。キャッシュから外れたシーンとページ離脱時のGPU資源は解放する。

以下、ファイル名だけを挙げたものは `src/foundation/shared/ui/audio/` とその `scene/` にある。

## 形の細かさ

画面で見分けられない細かさの形は作らない。長さの単位は mm。

- 曲面と、それを近似する面との隙間の上限を許容誤差と呼び、`curve-detail.ts` で管理する。許容誤差 0 の形が見た目の基準になる。
- 模型は、概観の1画素に写る長さの1/4を許容誤差として作る。近づいて隙間が0.35画素を超えた機器は、`viewer-precision.ts` が操作の合間に細かい形へ作り直す。できあがるまでは、今の形のまま描き続ける。1台の中では精度をそろえる。精度が食い違うと、重なった部品が突き抜けて見える。
- 曲面は `round-geometry.ts`・`extrude-geometry.ts`・`tube-geometry.ts`・`rounded-box-geometry.ts`・`grid-geometry.ts` の関数で作る。three.js の形状と同じ引数を取るものは、渡した分割数を上限として、必要な数まで減らす。
- 頂点を自分で計算する形状は `adaptiveGeometry` で包み、作った後の加工は `reshapeGeometry` を通す。通さないと、近づいても粗いまま残る。拡大・縮小して使う形は `withScale` の中で作る。
- 近づいて初めて見える細部（HD 800 S のグリルと繊維、Clear Mg の繊維と通気孔、NODE の通気板の面取り）は、大きく写ったときに `detail-levels.ts` で作る。
- `viewer-model-loader.test.ts` が、全機種の粗い形の外形と、細かい形へ作り直した結果を確かめる。

## 材質とガラス

- 色や粗さの値だけが違う材質は、`viewer-palette.ts` が1つの材質にまとめ、値を表から引く。同じ材質になった部品は、`viewer-mesh-batches.ts` が機器ごとに1つの形状へ結合する。
- 画像か異方性の反射を使う材質では、UV のある形状を使う。丸みのある箱では `roundedBoxGeometry` に UV がなく、`texturedBoxGeometry` にある。
- ガラスの背後は、three.js の透過に任せず、`viewer-glass.ts` が窓の写る範囲だけを描く。窓とみなすのは、`transmission` が0より大きい `MeshPhysicalMaterial` の部品。窓のある機器の部品には、`glass-visibility.ts` の関数で見え方の印を付ける。印のない部品と半透明の部品は、背後に描かない（印が1つもない機器では、不透明な部品をすべて描く）。
  - `showThroughGlass`: 窓の縁や内壁など、じかにもガラス越しにも見える部品
  - `showOnlyThroughGlass`: 基板や表示など、ガラス越しにしか見えない部品
  - `sealedGlass`: 奥がふさがれ、背景まで見通せない窓の材質
- `glass-visibility.test.ts` が、窓のある機器を80の向きから描き、ガラスの奥に見える部品とじかに見える部品の印を調べる。窓の位置と向きは模型から読み取るので、設定は要らない。80の向きのどれからも見えない部品と、すべての向きを合わせて3画素（1画素は0.3mm四方）に満たない部品は、見えないものとして扱う。

## 画像

- 印字は canvas に描き、文字のある範囲だけを詰めた画像にする（`print-image.ts`）。元の画像は縦横いずれも指定解像度以内に収める。
- 印字の記号は図形で描く。書体にない文字を使うと、代わりの書体を探す間に表示が止まり、字形も環境で変わる。
- 木目・起毛・編組・つまみの加工目は、`texture-sources/painters.ts` が端末側で描く。初回は幅128pxの縮小画像で描画し、描き終えた模様に差し替える。差し替えに失敗しても、縮小画像で操作を続ける。
- 金網や布のように小さなタイルを繰り返す模様は、`texture-sources/compact-patterns.ts` で作り、元の大きさの画像を配る。
- 凹凸は赤チャンネル、粗さや金網の被覆率は緑チャンネルに格納する。使うチャンネルだけを GPU に置く（`prepared-textures.ts`）。
- `npm run build:audio-textures` で、配る画像と `audio-textures.json` を再生成する。`texture-sources/`・`value-noise.ts`・`hd-800s-grille-layout.ts` を変えたら必要になる。初回は `npx playwright install chromium` が必要。別の Chromium は `AUDIO_TEXTURE_BROWSER` で指定できる。
- `npm run check:audio-textures` は生成元のハッシュと配信用画像を検証する。通常の dev/build でも実行し、ブラウザーは不要。

## 機器を足す手順

1. `definitions/viewer.ts` の `audioModels` と `modelViews` に ID と視点を、`viewer-camera-presets.ts` にカメラの位置を加える。
2. `scene/` に模型を作り、`viewer-model-loader.ts` から読み込む。曲面は「形の細かさ」の関数で作り、部品は `parts.ts` の `createModelParts` でグループに加える。このグループを1台の機器とみなして、部品の結合と精度の切り替えを行う。
3. 窓のある機器では、ガラス越しに見える部品に印を付ける。窓を斜めにのぞくと見える、端子やつまみの裏側なども含める。足りない部品の名前は、手順5のテストの失敗に出る。
4. 新しい模様は、元の大きさで配るなら `compact-patterns.ts`、端末側で描くなら `painters.ts` と `texture-images.ts` の `painterOf` に加え、`npm run build:audio-textures` を実行する。機器が使う画像の名前の先頭は、`texture-images.ts` の `groups` に書く。
5. `npx vp test run src/foundation/shared/ui/audio` を実行する。形の精度とガラスの印は、`audioModels` にある機器をすべて自動で調べる。

## MDX への埋め込み

記事内では import なしで使用できる。`AudioSystem` は接続全体、`AudioEquipment` は指定した機器の 3D モデルを表示する。回転・ズーム・視点切り替えはオーディオページと共通。埋め込みを使う記事だけでコンポーネントを読み込み、モデルと Three.js は表示領域に近づいてから読み込む。

```mdx
<AudioSystem />

<AudioEquipment model="hd-800s" />

<AudioEquipment model="ie-600" locale="en" />
```

`locale` の既定値は `ja`。英語では `en` を指定する。`model` には次の ID を指定できる。

- `node-n130`
- `ud-505`
- `cg-10m`
- `ha-1a-mk2`
- `sigma-pro`
- `btr17`
- `hd-800s`
- `clear-mg-pro`
- `ie-600`
- `kantof-headphone-stand`
- `audioquest-cinnamon`
- `cybershaft-bnc`
