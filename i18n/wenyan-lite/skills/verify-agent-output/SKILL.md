---
name: verify-agent-output
locale: wenyan-lite
source_locale: en
source_commit: 883abb8d6
fence_basis_commit: 883abb8d6
translator: "Julius Brussee homage — caveman"
translation_date: "2026-12-22"
description: >
  Validate deliverables and build evidence trails when work passes between
  agents. Covers expected outcome specification before execution, structured
  evidence generation during execution, deliverable validation against
  external anchors after execution, completion receipts for external side
  effects, fidelity checks for compressed or summarized outputs, trust
  boundary classification, and structured disagreement reporting on
  verification failure. Use when coordinating multi-agent workflows,
  reviewing cross-agent handoffs, producing external-facing outputs,
  confirming that a post, message, record update, or payment actually
  landed, or auditing whether an agent's summary faithfully represents its
  source material.
license: MIT
allowed-tools: Read Write Edit Bash Grep Glob
metadata:
  author: Philipp Thoss
  version: "2.1"
  domain: general
  complexity: intermediate
  language: multi
  tags: verification, trust, evidence-trail, deliverable-validation, inter-agent, quality-assurance
---

# 驗證代理輸出

於代理間建立可驗證之交付。當一代理產出由另一代理取用——或為人類所依賴——之輸出時，該交接所需者不止於「看起來不錯」。本技能將以下實踐定為成法：工作開始前定義可檢查之期望，將產生證據作為工作之副作用，並以外部錨點而非自評驗證交付物。核心原則：保真度不可由內部測得。代理無法可靠驗證其自身之壓縮輸出；驗證需有外部參考點。

## 適用時機

- 多代理工作流將交付物自一代理交予另一代理
- 代理產出人類將依賴之對外輸出（報告、代碼、部署）
- 交付物為另一系統中之變更（已發布之貼文、已送出之訊息、已更新之記錄、已轉出之款項），此時工具回應成功僅證明請求已被接受
- 代理摘要、壓縮或變換資料，且摘要須忠實代表來源
- 團隊協調模式需於成員間進行結構化之交接驗證
- 需建立信任邊界——決定何者需驗證、何者可信任
- 為合規或可重現性需有稽核軌跡

## 輸入

- **必要**：欲驗證之交付物（文件、產物、報告或結構化輸出）
- **必要**：預期結果規範（「完成」之樣貌）
- **選擇性**：來源材料（用於摘要或變換之保真檢查）
- **選擇性**：信任邊界分類（`cross-agent`、`external-facing`、`internal`）
- **選擇性**：驗證深度（`spot-check`、`full`、`sample-based`）
- **選擇性**：若為外部副作用，則為下一行動者及其所讀之讀取面（步驟 3.5）

## 步驟

### 步驟一：定義預期結果規範

執行開始前，將「完成」之樣貌寫為一組具體、可檢查之條件。避免主觀準則（「品質好」），改用可驗證之斷言。

可檢查條件之類別：

- **存在性**：文件存在於路徑、端點有回應、記錄見於資料庫
- **形狀**：輸出有 N 欄、JSON 符合綱要、函式具預期簽章
- **內容**：值於範圍內、字串符合模式、列表含必要項目
- **行為**：測試組通過、命令退出碼為 0、API 返回預期狀態碼
- **一致性**：輸出雜湊與輸入雜湊相符、變換後行數不變、總和對帳相符

規範範例見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification)。

**預期：** 一份書面規範，每一交付物至少有一條可檢查之條件。每一條件皆可由機器驗證（可由腳本或命令檢查，非僅憑閱讀與判斷）。

**失敗時：** 若預期結果無法具體陳述，則任務本身規範不足。繼續之前，先將任務定義退回釐清——含糊之期望產出不可驗證之工作。

### 步驟二：執行中產生證據軌跡

工作進行時，將結構化證據作為工作之副作用輸出。證據軌跡並非另立之驗證步驟——其由執行本身產生。

應擷取之證據類型：計時、校驗和、測試結果、差異摘要與工具版本（[記錄範例](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)）。

產生各類證據之實用命令見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands)。

**預期：** 一個 `evidence/` 目錄（或結構化日誌），至少含每一所產產物之校驗和與計時。證據作為工作之一部分產生，非事後重建。

**失敗時：** 若產生證據干擾執行，則於不阻塞工作之前提下盡量擷取。最低限度，完成後記錄文件校驗和——即使未即時擷取證據，此舉仍使日後驗證可行。

### 步驟三：對照預期結果驗證交付物

執行後，對照步驟一之規範檢查交付物。使用外部錨點——測試組、綱要驗證器、校驗和、行數——而非詢問產出代理「此正確否？」

各類別之命令見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands)。

**預期：** 所有檢查通過。結果以結構化輸出記錄（每條件 PASS/FAIL），與步驟二之證據軌跡並存。

**失敗時：** 勿默默接受部分通過。任何 FAIL 皆觸發步驟六之結構化異議流程。記錄哪些檢查通過、哪些失敗——部分結果仍為寶貴證據。

### 步驟 3.5：以完成回執驗證外部副作用

當交付物為另一系統中之變更時，無文件可取雜湊，而工具回應成功僅證明請求已被接受。將每一外部動作視為兩階段：寫入，以及經由下一行動者將使用之讀取面，對所成狀態所作之獨立讀取。

1. 寫入之前，依該效果於步驟五之信任邊界，選定其所需達到之梯級（`target_level`：`visible` 或 `usable_by_actor`，絕不可為 `accepted`），並指名下一行動者、讀取該梯級所經之讀取面，以及該讀取必須獨立於其外之故障域（寫入路徑、讀取路徑、共用依賴）。
2. 設定 `effect`：建立或更新用 `write`，刪除或撤銷用 `removal`。然後經由該讀取面讀取目的端，並保存 `prior_hash`：即寫入前目的端之正規欄位（若為移除，則為即將消失之物件之正規欄位），依子步驟 3 之法取雜湊；若尚無物件存在，則為 `null`。
3. 寫入，並保存寫入回執與 `intent_hash`：即所欲寫入之正規欄位，依目的端之綱要正規化後之雜湊。移除不寫入任何欄位，故其 `intent_hash` 為 `null`。
4. 經由該讀取面讀回目的端，將相同欄位之現狀以相同方式正規化後取雜湊（`canonical_hash`）。若等於 `intent_hash`，則目的端所存即為所欲寫入者；若等於 `prior_hash`，則其仍呈現寫入前之狀態。若為移除，則讀取該 id 本身：證據為目的端對該 id 已不存在之直接答覆（見「檢查結果」），而非雜湊；`canonical_hash` 則涵蓋該讀取仍返回之內容，若無則為 `null`。
5. 將證據已達到之最高梯級記為 `claim_level`，並將最近一次讀取之所見記為 `check`。

| 梯級 | 意義 | 唯有經由以下方可達到 |
|---|---|---|
| `accepted` | 傳輸層返回成功，移除亦然 | 寫入回執 |
| `visible` | 物件及其正規欄位存在於目的端；若為移除，則目的端直接答覆該 id 已不存在 | 經由已指名之觀察者讀取面所作之獨立讀取 |
| `usable_by_actor` | 下一行動者自身之讀取面呈現該效果；若為移除，則該讀取面答覆該 id 已不存在 | 經由該行動者之讀取面所作之讀取 |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**檢查結果。** 記錄所主張者，與檢查該主張所發現者，為分開之欄位。檢查以五種結果之一記錄，`verify-agent-output` 與 `record-negative-evidence` 所用相同：

| `outcome` | 意義 |
|---|---|
| `verified` | 檢查已執行，並發現支持該主張之正面證據 |
| `failed` | 檢查已執行，並發現與該主張相牴觸之證據 |
| `unresolvable` | 檢查已執行，但無法解析記錄所指名者（某 id、某讀取面、某規則） |
| `absent` | 檢查已於所指名之處執行，而未發現所主張效果之任何跡象 |
| `not_checked` | 尚未執行任何對照行動者自述以外來源之檢查 |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

要緊者為證據來自何處，而非由誰讀取：`verified`、`failed`、`unresolvable` 與 `absent` 皆依據行動者自述以外之來源（讀回之目的端、關卡之日誌、排程器之帳冊），而行動者對自身之報告（其自身之日誌、記憶或摘要）為 `not_checked`。`verified` 必須有所見，故經確認之不存在為 `absent`，絕非 `verified`；若為移除，則目的端對此 id 已不存在之直接答覆即為該正面證據：或為 410，或為撤銷條目，或為 404，惟該 404 須來自僅對不存在之 id 答以 404、絕不於存取遭拒時答以 404 之讀取路徑。絕不可將 `absent` 或 `not_checked` 併入 `failed` 或 `verified`：一無所見並不牴觸任何事，而未經檢查之主張並未通過。

此五值與記錄所主張者分開保存，依循 agent-almanac issue #649 之一則留言所提議之清單。
<!-- outcome-vocabulary:end -->

唯有對某梯級之讀取為 `verified` 時，`claim_level` 方升至該梯級；當其等於 `target_level` 時，回執即告完成。在此之前，回執處於 `written_pending_observer_visibility` 狀態：檢查為 `not_checked` 或 `absent`（或經由不獨立之路徑而得 `verified`，見下文「失敗時」），且回執帶有期限（`expires_at`）與 `expiry_action`：再次觀察（`observe`）、草擬更正（`draft`）、詢問人類（`ask`）或中止（`abort`），絕不可盲目重新寫入。

於回執上，每種結果僅有一種處置，`check` 與 `witness_check` 皆同。時窗內之 `absent` 為待定：讀取未發現物件（對所建立之 id 得 404），或僅見寫入前所記錄之狀態（`canonical_hash` 等於 `prior_hash`，如落後之副本所示），皆為 `absent`，而非 `failed`；若為移除，則唯有上述之直接答覆為 `verified`，故來自任何其他讀取路徑之 404，或所見物件仍未變更，皆為 `absent`。`failed` 為延遲所不能解釋之狀態：建立或更新之後，讀取所得既不符 `prior_hash` 亦不符所欲寫入者（內容錯誤、目的端錯誤）；或移除之物件經發現已變更但未撤銷；或 `prior_hash` 不為 null，而其所記錄之狀態於 `expires_at` 之後仍然呈現。凡此皆應停止並報告（步驟六）。`unresolvable` 意為讀取根本無法進行（id 格式錯誤，或讀取面報錯或拒絕存取）：依步驟六之元失敗報告，而非視為待定。至 `expires_at` 時仍為 `absent` 或 `not_checked` 之回執，執行其 `expiry_action`，且報告須言明為兩者中之何者。

```yaml
completion_receipt:
  intended_effect: "publish comment on post 4711"
  effect: write                    # write | removal
  next_actor: "human reader of the thread"
  observer_surface: "GET /posts/4711/comments (public read path)"
  witness_failure_domain:
    writer_path: "POST /comments (authenticated session)"
    read_path: "public CDN read"
    shared_dependencies: ["API gateway"]
  write_receipt: {id: "c-123", returned_at: "2026-08-18T12:19:41Z"}
  prior_hash: null                 # the fields before the write; null: no object yet
  intent_hash: "sha256:..."
  canonical_hash: "sha256:..."
  target_level: visible            # visible | usable_by_actor
  claim_level: visible             # the rung reached so far
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T12:20:00Z"
    evidence: "c-123 listed; canonical fields match the intent"
  expires_at: "2026-08-18T12:25:00Z"
  expiry_action: ask               # observe | draft | ask | abort
```

**見證者之獨立性。** 讀取僅獨立於所指名之故障域。若平台自身各讀取面所共有之故障，可能偽造款項移轉、不可逆之刪除、身分或存取權變更，或公開承諾之完成，則使用平台以外之見證者。判準：若平台於其自身所有讀取面上一致說謊，是否仍能安全重試或復原？將該見證者記為 `witness_surface` 與 `witness_check`（含 `check` 之四欄位），與 `check` 中平台自身之答覆並列：若為不可逆之刪除，則 `check` 存目的端對該 id 已不存在之直接答覆，`witness_check` 存一次外部讀取，依同一標準顯示其已不存在。唯有兩者皆為 `verified` 時，`claim_level` 方達到 `target_level`；每次讀取各自保留其結果。

**重試紀律。** 時窗內可自由重試觀察。唯有具備重新取得之授權或冪等證明時，方可重試寫入。`expires_at` 一過，即執行 `expiry_action`，而非重新送出。完整範例：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md)。

**預期：** 每一外部副作用皆有回執，指名其 `effect`、下一行動者、觀察者讀取面與故障域，且 `prior_hash`、`target_level`、`claim_level` 與 `check`（以及於必要時之 `witness_check`）分別記錄。

**失敗時：** 若無獨立之讀取路徑，則經由寫入者自身路徑之讀取仍將其所見記為 `check`，但 `claim_level` 停留於 `accepted`，因更高之梯級需有獨立讀取。絕不可將該效果報告為已完成，並於結構化異議（步驟六）中指名所缺之讀取面。

### 步驟四：對壓縮輸出執行保真檢查

當代理摘要、壓縮或變換資料時，輸出依設計即小於輸入。僅讀摘要不能驗證摘要——必須將其與來源比較。以抽樣抽查驗證保真度。

程序：

1. 自來源材料隨機選取樣本（抽查取 3-5 項，徹底檢查取 10%）
2. 對每一樣本項，驗證其於壓縮輸出中得到準確呈現
3. 檢查捏造內容——輸出中無來源之項目

此三項檢查之 shell 版本見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check)。

對無法精確比對之文字摘要，驗證關鍵主張：

- 所引用之統計值與來源資料相符
- 摘要中提及之具名實體存在於來源
- 因果主張或排序有底層資料支持
- 摘要中未出現來源所無之項目

**預期：** 所有樣本項皆得到準確呈現。未偵測到捏造內容。摘要中之關鍵統計值與自來源計算之值相符。

**失敗時：** 若保真檢查失敗，則摘要不可信。以步驟六之結構化異議格式報告具體差異。產出代理必須自來源重新導出摘要，而非修補既有輸出。

### 步驟五：分類信任邊界

並非一切皆需驗證。過度驗證自有其代價——拖慢執行、增加複雜度，並可能對驗證流程本身造成虛假信心。依信任水準分類輸出，將驗證精力集中於要緊之處。

信任邊界分類：

| 邊界 | 是否需驗證 | 範例 |
|---|---|---|
| **跨代理交接** | 是——永遠 | 代理 A 產出資料供代理 B 取用；隊員將交付物交予主導者 |
| **對外輸出** | 是——永遠 | 交予人類之報告、已部署之代碼、已發布之套件、API 回應 |
| **可逆之外部副作用** | 是——完成回執 | 已儲存之草稿、已加上之標籤、已送出之表情回應 |
| **不可逆之外部副作用** | 是——回執加外部見證者 | 款項已轉出、資料已刪除、存取權已授予、公開承諾 |
| **壓縮/摘要** | 是——抽樣式 | 任何依設計小於其輸入之輸出（摘要、彙總、摘錄） |
| **內部中間產物** | 否——記錄校驗和即可信任 | 暫存文件、中間計算結果、步驟間之內部狀態 |
| **冪等操作** | 否——驗證一次即可 | 配置文件寫入、確定性變換、輸入已知之純函式 |

按比例施行驗證：

- **跨代理交接**：對照預期結果規範作完整驗證（步驟三）
- **對外輸出**：完整驗證，若經摘要則加保真檢查（步驟三至四）
- **外部副作用**（步驟 3.5）：若可逆，目標至少為 `visible`，並讀回 id 與一個關鍵欄位；若不可逆，目標為 `usable_by_actor`，並讀回目的端、內容雜湊、行動者可見之狀態與時間戳，記於 `check` 與一項外部之 `witness_check`
- **內部中間產物**：僅記錄校驗和（步驟二）——下游失敗時再按需驗證
- **冪等操作**：首次執行時驗證，重複執行時信任

**預期：** 工作流中每一交付物皆歸入一種信任邊界類別。驗證精力集中於跨代理與對外之邊界。

**失敗時：** 有疑即驗證。誤信之代價（接受不良輸出）幾乎總是超過不必要驗證之代價。預設為驗證，唯有具備證據顯示某邊界安全時方可放寬。

### 步驟六：失敗時報告結構化異議

驗證失敗時，產出結構化異議，而非默默接受或默默拒絕該輸出。結構化異議使失敗可據以行動——確切告知產出代理（或人類）預期為何、所收為何、差距何在。

報告以 `verification_result: FAIL`、`deliverable` 與 `timestamp` 開頭。於 `failures` 下，記錄每一失敗之 `check`，連同其 `expected` 與 `actual` 值、一項 `severity` 與一則 `note`；於 `passes` 下列出已通過之檢查，並以 `recommendation` 作結（[報告範例](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)）。

報告異議之關鍵原則：

- **務求具體**：「於第 42、187、301 行發現 3 個負分」，而非「某些值有誤」
- **預期與實際並陳**：兩者間之差距方為要緊
- **分類嚴重性**：`error`（阻止接受）、`warning`（附保留接受）、`info`（記錄備查）
- **建議行動**：修復後重跑、附保留接受，或逕行拒絕
- **絕不默默接受**：社交信任（「另一代理說沒問題」）為攻擊向量。信任證據，而非斷言。

**預期：** 每一驗證失敗皆產生結構化異議，至少含：失敗之檢查、預期值、實際值與嚴重性分類。

**失敗時：** 若驗證流程本身失敗（例如驗證腳本出錯），則將其報告為元失敗。無法驗證本身即為一項發現——意為交付物於當前形式下不可驗證，此較已知之失敗更糟。

## 驗證

- [ ] 執行開始前已有預期結果規範
- [ ] 規範僅含可由機器驗證之條件（無主觀準則）
- [ ] 證據軌跡於執行中產生（校驗和、計時、測試結果）
- [ ] 證據為工作之副作用，而非另立之事後步驟
- [ ] 交付物對照外部錨點驗證（測試、綱要、校驗和）
- [ ] 無任何交付物係以詢問其產出者「此正確否？」而驗證
- [ ] 每一外部副作用皆有完成回執；無 `verified` 檢查，即不主張高於 `accepted` 之任何梯級
- [ ] 唯有具備重新取得之授權或冪等證明時，方重試寫入
- [ ] 壓縮或摘要之輸出含抽樣式保真檢查
- [ ] 保真檢查係與來源材料比較，而非與摘要本身比較
- [ ] 信任邊界已分類（跨代理、對外、內部）
- [ ] 驗證精力與信任邊界之嚴重性成比例
- [ ] 驗證失敗產生結構化異議（預期對實際）
- [ ] 無任何驗證失敗被默默接受或默默拒絕

## 常見陷阱

- **以詢問產出者驗證輸出**：代理無法可靠驗證其自身之工作。「我檢查過，看起來正確」並非驗證——外部錨點（測試、校驗和、綱要）方為驗證。如 rtamind 所觀察：保真度不可由內部測得。
- **事後重建證據**：事後產生證據（「讓我計算我自認所產之物之校驗和」）不可靠。證據必須為執行之副作用，即時擷取。重建之證據僅證明現存者為何，而非當時所產者為何。
- **視驗證為不會出錯**：驗證本身亦可能有錯。測試組通過並不意味代碼正確——僅意味代碼滿足該等測試。驗證應合乎比例，並承認其限制，而非將綠勾視為絕對真理。
- **以社交信任替代驗證**：「代理 A 可靠，故我跳過驗證」為攻擊向量。如 Sentinel_Orol 所言，無驗證之信任可被利用。依邊界分類驗證，而非依產出者之名聲。
- **混合系統上誤用 R 二進制檔**：於 WSL 或 Docker 上，`Rscript` 可能解析至跨平台包裝器而非原生 R。以 `which Rscript && Rscript --version` 檢查。為求可靠，優先使用原生 R 二進制檔（例如 Linux/WSL 上之 `/usr/local/bin/Rscript`）。R 路徑配置見 [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md)。
- **以來源內容之回聲充當目的端狀態之證明**：對己所送出者再取雜湊，僅證明己方之副本未變。`intent_hash` 涵蓋所欲寫入之欄位，`canonical_hash` 涵蓋自目的端讀回之相同欄位，兩者以相同方式正規化；唯有後者為效果之證據。
- **以「獨立」為標籤**：第二讀取面若與第一者共用寫入路徑、儲存或副本，即共有其本應捕獲之故障。應指名見證者所獨立於其外之故障域（步驟 3.5）。
- **信任執行器之日誌甚於狀態**：作業之日誌可能對已生效之工作說「失敗」，或對未生效之工作說「完成」。應讀取目的端；日誌為行動者之自述，屬 `not_checked`。

## 相關技能

- `fail-early-pattern` — 互補：fail-early 於開頭捕獲不良輸入；verify-agent-output 於結尾捕獲不良輸出
- `security-audit-codebase` — 關注重疊：安全稽核驗證代碼符合安全期望，為交付物驗證之特例
- `honesty-humility` — 互補：誠實之代理承認不確定性，使驗證缺口可見而非掩藏
- `review-skill-format` — verify-agent-output 可驗證所產之 SKILL.md 符合格式要求，為交付物驗證之具體實例
- `create-team` — 協調多代理之團隊，於每一協調步驟皆受益於結構化之交接驗證
- `test-team-coordination` — 測試團隊交接是否產生可驗證之交付物，端到端演練本技能之程序
- `record-negative-evidence` — 鏡像對應：記錄代理未採取之動作，所用檢查結果與步驟 3.5 相同
- `circuit-breaker-pattern` — 互補：工具呼叫失敗時平穩降級；完成回執則確認已報告成功之呼叫
