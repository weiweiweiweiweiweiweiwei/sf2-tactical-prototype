# SF2 的隨機復活點與 AI 巡邏分配（調查，2026-12-05）

使用者 12-05：
- 沙漠營地的 AI 幾乎都走同樣一兩條路，玩家站在路口就能一直殺，地圖其他地方沒人。
- SF2 正版死了不一定回出生點，會隨機復活在遠離戰區、人少的地方。

## 資料在哪
- `tools/out/sf2/SFGame_dec.upk`：用 `python tools/sf2_decompile.py <類別.函式>` 反編譯，`python tools/sf2_props.py --pkg … Default__<類別>` 讀預設值。
- 看過的函式：
  - 復活：`SFGameInfo.BaseChoosePlayerStart` / `FindPlayerStart`，`SFRandomRespawn.GetPlayerStart` / `GetPlayerStartByDefault` / `GetPlayerStartByAvoidSameTeam` / `CheckPlayerStartByLastSpawnTime` / `ExistPlayerStartOnlyUseToRespawn`。
  - 巡邏：`SFHeadQuarters.GetRecommendNavPoint` / `StockRoamingPoints` / `GetEnemySpawnPoint` / `ReportNewEnemy` / `NotifyKilled` / `RecordKillerPlace` / `IsCampper` / `GetPlaceStandardDeviation`，`SFAIController_Solider.ResetRoamTarget` / `PointRoaming`。
- 地圖自己的復活點：`tools/out/sf2/<地圖>_dec.upk` 的 `SFGamePlayerStart_TDM`（`bOnlyUseToRespawn`、`EnemyRadiusForRespawn`）。用 `python tools/sf2_respawn.py` 印出每張地圖的點。

## SF2 正版：隨機復活（`SFRandomRespawn`）
- **什麼時候用**：地圖有「只給復活用」的出生點（`bOnlyUseToRespawn`），而且這個人已經死過。開局第一次出生一定在自己的基地。
- **預設值**：
  - `FriendRadiusForRespawn` 20 m（800 uu），算距離時高度差 ×8（`HeightWeight`）。
  - `EnemyRadiusForRespawn` 15.24 m（600 uu）。每個點可以自己設，例如沙漠營地的點是 25.4 m（1000 uu）。
  - `LastRespawnDelay` 1.5 秒：剛有人用過的點先跳過。
- **`GetPlayerStartByDefault` 的選法**：
  1. 隊伍超過 4 人時，身邊 30 m 內已經有 4 個以上隊友的人不算，不把人送進人堆。
  2. 對每一組（還活著的隊友, 復活點），只看離隊友 20 m 以內、而且點的半徑內沒有敵人的點。
  3. 分數 = 隊友距離² / 20² − (最近敵人距離² / 點半徑² − 1)，取最小的：靠近隊友、離敵人越遠越好。
  4. 找不到時，隨便挑一個半徑內沒有敵人的點。
  5. 再找不到，就挑離敵人最遠的點。
- **地圖**：
  - 沙漠營地有 41 個復活點（半徑 25.4 m 和 15.24 m 兩種），散在整張地圖。
  - 邊境要塞（Cannon）一個都沒有，所以一律回基地。

## SF2 正版：AI 怎麼分散（`SFHeadQuarters`，每隊一個「總部」）
- **巡邏點**：開場把地圖上的導航點收成一份清單（`StockRoamingPoints`）。
- **推薦目標**（`GetRecommendNavPoint`）：
  - 從清單裡隨機一個位置開始往後找，取第一個離這個 AI 超過 1024 uu（26 m）、而且沒有隊友正要去的點。
  - 選到的點會被這個 AI 佔住（`Targetting`），隊友就不會被派到同一個地方。
  - 找不到時，去敵方的出生區（`GetEnemySpawnPoint`）。
- **敵情回報**（`ReportNewEnemy`）：看到敵人或隊友被殺時，回報敵人位置。
  - 每個 AI 一個人巡邏超過 10 秒（`AloneRoamingLimit`）時，`ResetRoamTarget` 會強制它去最新的回報點。
- **蹲點偵測**（`IsCampper`）：
  - 記下每個真人玩家殺人時站的位置（`RecordKillerPlace`）。
  - 超過 3 筆，而且位置的標準差小於 700 uu（17.8 m），就判定是蹲點的人。SF2 會呼叫空襲炸他。
- 結果：同一隊的 AI 被派到地圖上不同的點，每趟目的地都不一樣，所以不會都走同一條路。

## 我們遊戲目前（v68p）
### 復活（`src/16_match.js` 的 `makeRespawns`、`_randomRespawn`、`pickSpawn`）
- **規則**：照 SF2 的 `GetPlayerStartByDefault`（上面 1–5 步）。另外加兩項：
  - 最多檢查 50 m 內 4 個敵人能不能直接看到這個點，看得到就不選。
  - 0.95 m 內有人就不選，不會兩個人疊在一起。
- **開局**：第一次出生和回合制每回合開始，一律在基地。
- **SF2 地圖**：用原版自己的復活點（`src/07x_sf2maps.js` 的 `respawnKinds`，由 `tools/sf2_respawn.py` 產生）。
  - 沙漠營地 41 個點。
  - 邊境要塞沒有復活點，回基地（和 SF2 一樣，見決定清單）。
- **其他地圖**：從導航圖自動產生復活點。
  - 只用兩邊基地都走得到的地方，而且離兩邊基地中心都超過 12 m。
  - 只挑空曠的地面：3.2 m 內的鄰居數要有全圖中位數的 75 %。
  - 用「最遠點取樣」平均撒開，大約每 10 個 4 m 格子一個點，最少 12 個、最多 72 個；每個點都要站得下一個人。
  - 面向挑 8 個方向裡最空曠的一個。
  - 廢棄倉庫 12 個、骷髏鎮 72 個、峽谷 30 個。
- **線上**：中途加入的人一律從基地出生。

### AI 路線（`src/13_bots.js` 的 `TeamHQ`、`_searchGoal`，`src/08_nav_input.js` 的 `findPath`）
- **巡邏點**（`Match.makeRoamPoints`）：
  - 地圖設計的巡邏點，再加上從導航圖「最遠點取樣」平均撒開的點。
  - 大約每 6 個能走的 4 m 格子一個，最少 16 個、最多 120 個。
- **每隊一個 `TeamHQ`**，AI 要決定下一個去哪時問它：
  - 從隨機位置開始，看最多 10 個「夠遠而且沒人佔」的巡邏點。
    - 夠遠 = 26 m，或戰場半長的 45 %，取小的。
  - 分數 = 隨機 + 這區多久沒人搜過 + 開局 45 秒內稍微往前推 − 最近隊友被殺的地方。
  - 選中的點會被佔住，直到 AI 走到或死掉。
  - 每趟都換一組「路線偏好」，同一個 AI 每次走的路也不一樣。
- **敵情回報**：
  - AI 看到敵人，或隊友被殺時，記下凶手位置，保留 8 秒。
  - 每個 AI 每 10 秒會被派去一個回報點。同一個回報最多 2 個 AI 去，其他的照樣散開。
- **繞開危險**：
  - 40 秒內隊友被殺的地點，6 m 內的路走起來算 3 倍遠。
  - 蹲點的人所在處，12 m 內算 4 倍遠。
  - 所以 AI 會換條路，不會一直從同一個路口送上去。
- **蹲點偵測**：
  - 判定規則和 SF2 的 `IsCampper` 一樣，只看真人玩家。
  - 我們沒有空襲，改成派最多 3 個正在巡邏的 AI，從間隔至少 70° 的不同方向包抄（巡邏點選在他 14–32 m 外）。

## 量測（`tools/_botspread.mjs`）
- **設定**：沙漠營地，8 對 8 只有 AI，每場跑 240 秒，種子 1、2、3 平均。
- **指標**：
  - 覆蓋率：AI 站過的可走 4 m 格子佔多少。
  - 前 10 % 佔比：AI 時間花在最擠的 10 % 格子的比例，越低越分散。
  - 熵：時間分布有多平均，1 = 每個格子一樣多。

| 指標 | v68o | v68p |
|---|---|---|
| 覆蓋率 | 0.676 | 0.761 |
| 前 10 % 格子佔的時間 | 0.52 | 0.397 |
| 熵 | 0.818 | 0.874 |
| 發生擊殺的 8 m 格子數 | 26 | 29 |
| 擊殺位置的分散（m） | 17.6 | 21.0 |
| 復活離自己基地中心（m） | 3.8 | 57.1 |
| 復活用到的 8 m 格子數 | 6.3 | 16.3 |
