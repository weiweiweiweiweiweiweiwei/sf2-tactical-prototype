# SF2 建房流程與模式分類（調查，2026-12-05）

使用者 12-05：建立房間時先選模式，再依模式決定能玩的地圖；虛擬對戰只是其中一種模式，不是每個模式都有 AI。另外房間預設公開，想擋人再手動上鎖設四位數密碼，上鎖後一樣列在大廳。

## 資料在哪
- `tools/out/sf2/SFGame_dec.upk`（`SFGame.u` 解開）。
  - `python tools/sf2_decompile.py <類別.函式>` 反編譯。
  - `python tools/sf2_props.py --pkg … Default__<類別>` 讀預設值。
- 看過的：
  - `SFGFxLobby_CreateRoom.SetModeList` / `OnChangedLeftModeTab` / `ASSetModeListData`
  - `SFGFxDialog_CreateRoom.SetModeList`
  - `SFUIDataStore_RoomSetting`：`GetGameModeDispType`、`GetChannelGameModeNameArray`、`IsDisablePassword…`，以及它的預設值。

## SF2 正版的做法
- **建房畫面**：左邊是模式分頁，中間是該分頁的模式清單，右邊是選中模式的說明、地圖、房名和密碼，最後按「建立」（F2）。
- **分頁**（`CustomModeListTitle`）共四個：經典模式／休閒模式／AI模式／所有模式。
- **每個分頁有哪些模式**（`GameModeByCreateRoomArray`）：

| 分頁 | 模式 |
|---|---|
| 經典 | 16vs16、Blasting（爆破）、SeizureSpy、Death（個人戰）、TeamDeath（團隊死鬥）、Escape、Seizure（奪取）、HardCore、Survival、Defence、PvE、ThirdPerson、RocketJump |
| 休閒 | Party、SnowBall、CaptureMode（佔領）、16vs16、OnetoOne、Convoyance、RoundTDM（回合殲滅）、ZombieHideSeek、Glass、Beast、Warrior |
| AI | AITDMVs16、AITDM（虛擬對戰）、PvE、Zombie、ShooterDefence、AITDMThirdPerson |

- **地圖**：選了模式才列地圖，清單是該模式的 `SupportMaps`。
- **AI**：只有 AI 分頁的模式（`SFAITeamDeathGame` 這一系，`bUseAI`）會有機器人，其他都是真人對真人。
- **等待房**：依模式換版型，例如 `gfx_waitroom_new`、`…16vs16`、`…AITDM`、`…zombie`。
- **密碼**：建房時就能填，可以留空；OnetoOne 不能設密碼（`DisableCreatePasswordModeName`）。
  - 有密碼的房間照樣出現在房間列表，旁邊有鎖頭，加入時要輸入密碼。
- **自訂模式下拉選單**：「一般戰／狙擊戰」，限制的是武器，不是另一種模式。

## 我們遊戲目前（v68p）
- 模式表在 `src/01_core.js` 的 `MODE_TABS`、`PLAY_MODES`。每個模式記錄：比賽規則（`RULES`）、有沒有 AI、能玩的地圖、對應的 SF2 類別。

| 分頁 | 模式 | 規則 | AI | 地圖 |
|---|---|---|---|---|
| 經典 | 團隊死鬥 | tdm | 無 | 全部 |
| 經典 | 回合殲滅 | rounds | 無 | 全部 |
| 經典 | 奪取戰 | relic | 無 | 全部 |
| 休閒 | 佔領模式（SF2 原版單據點） | tower | 無 | 只有有據點的地圖（邊境要塞） |
| 休閒 | 佔領戰（A/B/C，我們自己的） | dom | 無 | 全部 |
| AI | 虛擬對戰 | tdm | 有 | 全部 |

- **流程**：
  - 大廳「建立房間」會打開選模式視窗（`#hubModeModal`），左邊分頁、中間模式清單、右邊說明、可玩地圖和選填的四位數密碼。
  - 按「建立房間」（或 F2）才開房。房間裡的「規則」下拉選單改列模式；換模式時，如果目前的地圖不支援，會換到第一張支援的地圖。
- **真人模式**：
  - 不放機器人；隊伍欄位顯示「空位」和「x / 人數 人」。
  - 加入的人自動補人少的一隊，滿了就拒絕。
  - AI 難易度選單關閉（點了會提示「無 AI（真人對戰）」）。
- **公開與上鎖**：
  - 房間一開就列在大廳；房間頂端的「🔓 公開」按鈕可以設四位數密碼上鎖，或解鎖。
  - 上鎖的房間在列表照樣顯示，多一個 🔒；加入時跳出輸入密碼的視窗。
  - 房主邀請的好友不用密碼。
  - 30 秒內猜錯 5 次，接下來 30 秒不接受任何人加入。
- **線上**：
  - 大廳的房間資訊多帶模式名、有沒有 AI、有沒有上鎖。伺服器的大廳狀態接受任何 ≤ 2048 bytes 的 JSON，所以伺服器不用改。
  - 加入時密碼放在 `rhello`。房主換人時，密碼跟著新房主。
  - `NET_VERSION` 33 → 34。

## 沒做（等使用者決定）
- AI 分頁只有虛擬對戰。SF2 的 AI 分頁還有 PvE、殭屍等，我們沒有那些玩法；要不要把回合殲滅、奪取戰等也做一個「AI 版」放進 AI 分頁，見最後的決定清單。
- 一般戰／狙擊戰這種武器限制：我們的房間已經有武器模式選項，不另外做。
