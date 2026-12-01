# v0.10.4 — 横移動の回帰を切り分ける試験版

## 確認できた差分

- v0.10.2とv0.10.3の配管・立方体を配置する距離、中心レイ、位置・姿勢・投影の更新式は同一。初期値は1.3で、配置時の設定・SDKの尺度・実際の端末距離はログで照合する。
- v0.10.3は通常配置前の有効フレームを10から30に増やし、補正オフでも診断URLで `enableWorldPoints:true` を指定する。公開SDK資料では特徴点出力に処理性能への影響があり得る。iPhoneで位置推定が変わったかは未確認。
- v0.10.3の補正が有効なのは立方体・手認識オフ・`reference=correct` の組合せだけ。`shared-map-translation` の `applied:true` がある場合、描画参照が移動する。これが実際の横移動を相殺したかは実機ログを要する。
- v0.10.3の共通平行移動テストは合成した座標変化の相殺を検査した。背景を伴う実際の並進とSDKマップの更新を区別できることは検証していなかった。

## 一条件ずつ比較する

Safariで毎回開き直し、absolute、手認識オフ、距離1.3・高さ0、同じ机の角を基準にして試す。

1. [v0.10.2](../spatial-v0102/?spatialDebug=1&probe=cube&hands=off) または [v0.10.2相当の基準](./?spatialDebug=1&probe=cube&hands=off)。
2. [30フレーム待ちのみ](./?spatialDebug=1&probe=cube&hands=off&experiment=warmup)。
3. [特徴点出力要求のみ](./?spatialDebug=1&probe=cube&hands=off&experiment=points)。
4. [v0.10.3で補正オフ](../spatial-v0103/?spatialDebug=1&probe=cube&hands=off) と [v0.10.3で補正オン](../spatial-v0103/?spatialDebug=1&probe=cube&hands=off&reference=correct)。両者は待ち時間と特徴点出力が同じ。

配置直後・横に50 cm・元の位置で「位置を記録」。まず端末の向きを保ったまま横移動し、机の角と立方体の見え方を録画する。各条件のJSONは `experiment`、配置時の `distance` と `cameraDistance`、各フレームの `sdk.position`、`cameraBeforeRender.worldMatrix`、`cameraAfterRender.worldMatrix`、`anchor`、`relativeCamera` と `horizontalViewAngle` を比較する。約1.3 m正面から横に0.5 m動く理想条件では立方体の観察角が約21°変わる。回転のみでカメラ位置が変わらなければ、観察角も変わらない。

- 実際に横へ動いてもSDKの横位置が変わらなければ、SDK推定または現在の実験条件を調査する。
- SDK位置が変わるのに描画カメラの行列に届かない場合は、描画統合を調査する。
- SDK位置と描画カメラが動いても、補正オンでアンカーも同方向に動くなら、補正が視差を相殺していないか調べる。
- 10と30フレームの差は配置可能になる時点だけ。設置時の姿勢または尺度の差は、配置値と描画行列から区別する。

v0.10.4には描画参照補正を入れていない。診断以外の通常公開版はv0.10.0を継続。添付2録画のフレーム確認とiPhoneでの再現判定は保留。

[8th Wallの設定仕様](https://8thwall.org/docs/api/engine/xrcontroller/configure) · [SDK位置・姿勢・投影](https://8thwall.org/docs/api/engine/xrcontroller/pipelinemodule)
