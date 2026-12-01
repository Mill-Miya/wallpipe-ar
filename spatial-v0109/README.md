# WallPipe AR v0.10.9 — Relative Motion Tracking Experiment

[v0.10.9 独立VIO立方体](https://mill-miya.github.io/wallpipe-ar/spatial-v0109/) · [比較用 v0.10.8 C-2](https://mill-miya.github.io/wallpipe-ar/spatial-v0108/?spatialDebug=1&probe=cube&hands=off&placement=manual&stationary=1&scale=responsive) · [通常版](https://mill-miya.github.io/wallpipe-ar/)

v0.10.8 C-2のiPhone試験では近距離で視差が比較的良好で、遠距離ではブレと意図しない移動があった。今回のページは別の推定器を使う立方体実験。配管アプリへは統合していない。

## 技術の比較

| 方式 | 尺度、ドリフト、復帰 | 処理と公開条件 |
| --- | --- | --- |
| A・8th Wall | 基準面を動的に再推定。absoluteとresponsiveは初期座標の意味が異なる。公開APIから基準面更新・尺度補正・再局在化を個別に制御できず、切替の内部理由も取得できない | iPhone Safariの従来基準。SLAMは配布バイナリの条件で利用。[設定](https://8thwall.org/docs/api/engine/xrcontroller/configure) · [基準面](https://8thwall.org/docs/troubleshooting/world-tracking-issues) · [ライセンス](https://8thwall.org/docs/open-source/) |
| B・単眼VO | 画像間の並進は推定できる。カメラだけでは絶対尺度が観測できず、既知距離や他のセンサーが必要。大域補正を省くと累積ドリフトと視野喪失からの復帰が課題 | 特徴抽出・照合・最適化の負荷は実装次第。ブラウザ用のAlvaARはGPLv3のSLAMで、地図を排除した対照向きのVOではない。[VOの基礎](https://rpg.ifi.uzh.ch/visual_odometry_tutorial.html) · [AlvaAR](https://github.com/alanross/AlvaAR) |
| C・VIO | 視覚とIMUでメートル尺度を推定できる。初期化に並進が必要で、校正・同期の誤差や累積ドリフトは残る。局所推定器は視野を戻しても以前の大域位置に再局在する保証がない | visloc-rsの単眼Basalt系VIOをWebAssemblyワーカーで利用。CPU単一スレッド、短辺360 px。上流コードはMIT/Apache-2.0。OpenVINSはGPLv3で別途ブラウザ移植が必要。[visloc-rs](https://github.com/rsasaki0109/visloc-rs) · [Basalt](https://github.com/VladyslavUsenko/basalt) · [OpenVINS](https://docs.openvins.com/) |
| D・直接法 | 画像の明るさが対応すると仮定する。単眼では尺度の問題が残り、露出変化・低テクスチャ・ブレに影響される。DSO単体は大域再局在を目的としない | DSOはGPLv3のネイティブ実装。光度校正と移植・性能評価が必要。今回のVIOにも局所パッチを追う直接KLTが入っているが、目立つ局所点は使う。[DSO](https://github.com/JakobEngel/dso) · [VIO実装](https://github.com/rsasaki0109/visloc-rs/blob/5a1390822a46212687877df0bef9e06a6927e271/bindings/wasm/src/vio.rs) |
| E・Zappar | Instant World Trackingは指定距離のアンカーを利用する。表面に沿う座標系で、内部の面・尺度補正や復帰の詳細は公開情報から判断できない | iOS Safari対応を表明。自己ホストのライセンス確認にはホスト名登録が必要。実機CPU負荷は未計測。[追跡方式](https://docs.zap.works/universal-ar/threejs/tracking/instant-world-tracking/) · [公開条件](https://zappar-xr.github.io/zappar-threejs/index.html) |

特徴点は視覚オドメトリのための局所的な追跡と短い時間窓内のランドマークに使う。アプリは平面検出、部屋の大域地図、ループ閉合、実空間の物体へのヒットテストを利用しない。局所最適化では過去の姿勢や尺度推定が変わり得るため、地図を使わないことはドリフトが無いことを保証しない。

## 試作の動作とトレードオフ

- 配置時に、推定器のカメラ前方の選択距離に原点を一度設定する。立方体は描画空間の原点に固定。カメラだけを相対位置と姿勢で動かす。
- VIOに送ったフレームと同じカメラ画像に推定結果を重ねる。推定器が処理中は次の画像を省く。外挿や平滑化による見かけの補正は入れていない。遅延はログで確認できる。
- 映像の観測が無効なときは立方体を表示しない。推定器が再初期化したときは、旧座標との対応が不明なため再配置を求める。大きな方向転換後の相対位置維持と、喪失後の再配置の頻度は受入試験項目。
- iPhone Safariの縦向きを対象とする。35 mm換算焦点距離24 mm、カメラ–IMU間の初期値、時刻補正−25 msは近似。端末・レンズ・ブラウザが違うと精度も変わる。映像やIMUを送信せず、保存するのは数値ログ。カメラとセンサーには明示的な許可が必要。
- 配布WebAssemblyは上流HTTPSから取得し、SHA-256で使用する版を固定する。上流がそのファイルを入れ替えた場合は起動時にエラーが出る。結合するJavaScriptは保存済み。Three.jsは従来版と同じバージョン。

## 実機試験

1. iPhone Safariで候補を開き、縦向きで端末を立てて一度静止。カメラ・モーションの許可後、模様のある方向を映しながらゆっくり横へ動かして初期化する。
2. 0.8、1.3、2.0 mで試験。机の縁など固定物と立方体を同時録画し、支えを使って5〜10秒静止。静止区間の最初と最後で「測定点を記録」する。C-2は同じ物理配置の距離を目印で揃え、SDK内部単位をメートルとみなさない。
3. 床に50 cmの目印を付け、向きを保った横移動、その場の回転、側面・背面・上方への移動、大きな方向転換からの復帰を別々に行う。各条件を両方式で最低3回、同じ順序・照明で行う。
4. 静止画の背景と立方体中心の差、目印までの移動量、回り込みで面が変わるか、元の位置に戻ったときのずれ、追跡喪失・再初期化の回数、体感遅延を記録する。数値ログを録画とセットで保存する。

遠距離で画面上の同程度の揺れが続くなら、角度または投影の変化を優先して調べる。微小な横並進によるピクセルずれは奥行きの逆数に比例する一方、画面中央に近い対象への微小なカメラ回転の影響は一次近似で奥行きに依存しない。尺度・前後位置・焦点距離の変化は物体の見かけの大きさにも現れる。ログの姿勢、位置、投影、追跡状態、画面中心、背景を合わせて見る。単発の変化で特徴点喪失・再局在化・尺度変化の原因を断定しない。新しい試験版で投影はセッション内固定。レンズ校正が正しいかは別の問題。

## 検証した範囲

- Chromiumで本物のWebAssemblyがモジュールワーカーで起動することを確認。模擬カメラと姿勢による別試験で、並進時に固定アンカーの投影が移動すること、視覚喪失とリセット時の扱い、保存、停止時のカメラ解放を確認。
- 上流のADVIO advio-02の録画とIMUを使い、同じWebAssemblyをNode上で再生。冒頭420フレームで待機12、初期化17、追跡391。推定器が初回追跡位置から最大約5.96 m移動を出力した。この値は真値誤差でもiPhone Safariの処理時間でもない。データはCortésほか、ECCV 2018、CC BY-NC 4.0。候補版への転載はしていない。[上流の録画条件](https://github.com/rsasaki0109/visloc-rs/blob/5a1390822a46212687877df0bef9e06a6927e271/bindings/wasm/web/demo/README.md)
- iPhone実機での精度・安定性・遅延と、従来方式への優位性は未確認。
