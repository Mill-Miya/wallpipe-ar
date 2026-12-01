# v0.10.8 — Spatial Recognition Reassessment

v0.10.7までのiPhone報告では、初期の手動配置が近距離で優位、遠距離ではB-2が比較的良好な場合があった。CのURLでも、安定後に通常配置した場合は手動配置と別の操作として記録する。LIMITEDでも視差が自然な事例があり、NORMALは品質の合格条件にしない。

## 何がどこで動くか

WallPipe ARは、配置時だけ、描画カメラの画面中央レイ上の指定距離にアンカーを置く。その位置・姿勢は同じ配置中に追跡処理で更新しない。明示的な再配置やUIでのモデル倍率変更を除く。コードは面へのヒットテスト、平面アンカー、家具へのスナップ、地図の利用、独自座標補正を行わない。Three.jsの描画カメラはSDKの位置、回転、投影を使用する。座標を動かさずに表示可否を変えるゲートは、SDK内部の追跡とは別経路。

8th WallのWorld Tracking資料によれば、内部は画像特徴を使い水平基準面を動的に再推定する。床と机など複数の面は追跡を乱しうる。absoluteは尺度推定完了後に初期X/Z/回転を反映し、Yは床からの物理高さに依存。responsiveは最初のフレームの原点の定義が異なり、メートル比較に使えない。座標跳びや変位の縮みが起きる仕組みとしては整合するが、端末の今回の挙動が基準面の更新によるものか、尺度の変化、特徴喪失、再局在化、投影の変化によるものかはまだ不明。

LIMITED/NORMALと理由は公開APIが返す。SDKが状態ごとに何の最適化を行うか、現在の推定平面、尺度係数、再局在化イベント、内部のマッピング範囲や更新を独立に停止する手段は、公開APIで確認できなかった。使用中のCDNが返す engine-binary 1.0.0 とSLAMチャンクも照合した。SLAMの内部実装は非公開。SDKによる特徴点の出力は無効のまま。内部の位置推定には画像特徴が使われる。

- [設定 API](https://8thwall.org/docs/api/engine/xrcontroller/configure) · [フレーム仕様](https://8thwall.org/docs/api/engine/xrcontroller/pipelinemodule) · [World Tracking の挙動](https://8thwall.org/docs/troubleshooting/world-tracking-issues) · [配布バイナリとSLAM](https://8thwall.org/docs/open-source/)

## 方式比較

| 方式 | 6DoF・投影 | 壁や床への依存 | 更新判断 |
| --- | --- | --- | --- |
| A・従来のB-2とC | SDKの6DoFと投影。配置操作と表示ゲートに差 | アプリは吸着なし。SDK内部は基準面を推定 | v0.10.7をそのまま保存 |
| B・最小限の認識 | アプリ層の平面認識はすでに未使用 | SDKの基準面・尺度更新のみを止める公開設定は確認できない。disableWorldTrackingはSLAMを無効化し、正規の並進追跡も失う | エンジンを変更せず、SDKカメラとアンカーの変化を計測 |
| C・配置原点の相対追跡 | 相対姿勢は配置行列の逆行列×カメラのワールド変換で既に算出可能 | 同じSDK姿勢なら座標換算で画面上の視差は変わらず、姿勢のドリフトや座標系の変化も残る | 描画の基準を変更せず、診断で利用 |
| D・代替方式 | 下記参照 | 手法ごとに別 | 既存配管への置換前に、独立した立方体で実機比較 |

### 代替方式

- **Zappar Instant World Tracking**。Safari対応を掲げ、カメラからの指定位置をアンカーにするThree.js APIを提供する。比較しやすいWeb候補。APIの座標系も表面ベースで、SDK内部の面や尺度補正を切り離せる保証はない。ライセンス、回り込み、視野外からの復帰、同一経路での誤差の実測が必要。[Instant World Tracking](https://docs.zap.works/universal-ar/threejs/tracking/instant-world-tracking/) · [対応ブラウザ](https://docs.zap.works/universal-ar/a-frame/getting-started/compatibility/)
- **Apple ARKit**。ネイティブのワールド追跡は6DoFを提供し、平面検出は設定でオフにできる。内部の自己位置推定は引き続き行う。iPhone上での比較基準にできるが、ネイティブアプリになる。一般的なiPhone SafariではWebXRに置き換える前提を置けない。[ARKit](https://developer.apple.com/documentation/arkit/arworldtrackingconfiguration) · [平面検出](https://developer.apple.com/documentation/arkit/arworldtrackingconfiguration/planedetection-swift.struct) · [WebXR対応表](https://caniuse.com/webxr)
- **VO / VIO**。VOは単眼映像だけでは絶対尺度を決められず、局所的な追跡でもドリフトが残る。VIOはカメラとIMUを融合し、平面形状をアプリに提供せず6DoFを推定できる。Safari上で採用するには時刻同期、センサーアクセス、キャリブレーション、追跡喪失時の対策と端末負荷を検証する必要がある。今回の候補に新しい追跡エンジンは入れない。[OpenVINSの推定器](https://docs.openvins.com/namespaceov__msckf)

## 実機候補

| 条件 | 用途 |
| --- | --- |
| [1. C・手動・absolute・静止診断](https://mill-miya.github.io/wallpipe-ar/spatial-v0108/?spatialDebug=1&probe=cube&hands=off&placement=manual&stationary=1) | 最初に試す条件。SDKの床高さと尺度を使う既存設定で測る |
| [2. C・手動・responsive・静止診断](https://mill-miya.github.io/wallpipe-ar/spatial-v0108/?spatialDebug=1&probe=cube&hands=off&placement=manual&stationary=1&scale=responsive) | 1との比較では尺度モードだけを変更。画角、変位の傾向、画面上のずれを比較し、SDK単位をメートル換算しない |
| [3. B-2・早期・absolute・静止診断](https://mill-miya.github.io/wallpipe-ar/spatial-v0108/?spatialDebug=1&probe=cube&hands=off&placement=early&visibility=pose&stationary=1) | 1で異常が再現した後、配置操作と表示区間の差を比較するための従来基準 |
| [v0.10.7・B-2/Cの50 cm試験と距離比較](https://github.com/Mill-Miya/wallpipe-ar/blob/main/spatial-v0107/README.md) | 0.8、1.3、2.0 mの既存比較。比較用URLはv0.10.7で維持 |
| [配管候補版](https://mill-miya.github.io/wallpipe-ar/spatial-v0108/) | 診断オフ。既存の配管・流体・バルブ・手認識・遮蔽 |

CのリンクではNORMALを待たず手動ボタンを使う。同じ配置距離、照明、向きで端末を支え、背景の動かない目印と立方体を画面録画する。配置の直後に「静止試験を開始」を押し、端末に触れず5〜10秒待つ。「静止試験を終了」「ログを保存」を押す。静止中にNORMALへ遷移しなかった試行も残す。1と2は両方とも同じ机・床条件で各3回以上。次に環境を変えるときは、尺度、距離と配置方法を固定する。

区間全体と状態・理由が切り替わった近傍で、SDK姿勢、描画カメラ、投影、アンカー行列、立方体中心の画面正規化座標、表示状態を記録する。状態遷移の前は直近の約10 Hzのサンプルで、厳密な前フレームではない。サンプルの時刻差もログに入る。前後いずれかで姿勢が無効なら連続した遷移差を作らない。静止が保てた試行でアンカー一定・SDK姿勢跳び・投影一定なら、アプリの配置動作よりSDK姿勢出力の変化を疑える。SDK出力が一定で描画だけ変わる場合は描画カメラ、投影、表示ゲートを切り分ける。単発の状態遷移や中心の動きだけで、基準面や尺度が変わったと断定しない。

模擬SDKのChromium試験では、LIMITED→NORMALに合わせてY方向に0.25の変化を注入すると、アンカーは固定のままカメラと投影された中心の変化が記録された。その後の実際のコード経路に模擬の横並進を与え、カメラが移動することを確認。iPhone実機での原因特定と固定精度は保留。
