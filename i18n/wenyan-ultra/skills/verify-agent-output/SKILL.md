---
name: verify-agent-output
locale: wenyan-ultra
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

# 驗客出

立可驗之交付於客間。客所生之出，他客用之或人賴之→交付所須不止「似佳」。此技定法：執前定可察期；執中生證為副效；對外錨驗，非自評。本則：忠不可內測。客不能信驗己壓出；驗須外參。

## 用

- 多客流，客間交付→用
- 客生外向出（報、碼、部署）而人將賴之→用
- 交付乃他系統之變（文已發、訊已送、錄已更、款已轉），工具雖報成，僅證請已受→用
- 客摘、壓、變其數據，摘須忠表源→用
- 團協式須員間結構化交付驗→用
- 須立信界——定何須驗、何可信→用
- 合規或可重現須審跡→用

## 入

- **必**：欲驗之交付（檔、物、報、結構化出）
- **必**：期果規（「成」何似）
- **可**：源材（為摘或變之忠察）
- **可**：信界類（`cross-agent`、`external-facing`、`internal`）
- **可**：驗深（`spot-check`、`full`、`sample-based`）
- **可**：外副效→次行動者及其所讀之讀面（步 3.5）

## 行

### 一：定期果規

執前書「成」何似，為具體可察條集。免主觀標（「質佳」），用可驗斷。

可察條類：

- **存**：檔在徑、端點應、錄在庫
- **形**：出有 N 欄、JSON 合綱、函有期簽
- **容**：值在範、串合式、列含必項
- **為**：試套過、命退 0、API 返期狀態碼
- **一**：出雜湊合入雜湊、變後行數不變、總數相符

例規：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification)。

得：書規，每交付至少一可察條。每條機可驗（腳本或命可察，非僅讀判）。

敗：期果不能具體述→任本身規不足。先還任定求明，後續——期糊→工不可驗。

### 二：執中生證跡

工進時，出結構化證為工之副效。證跡非別立驗步——執自生之。

當捕之證：計時、校驗和、試果、差異摘、工具版（[例錄](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)）。

生各類證之實用命：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands)。

得：`evidence/` 目錄（或結構化日誌），至少含每生物之校驗和與計時。證隨工生，非後構。

敗：生證礙執→捕所能捕，不阻工。至少畢後錄檔校驗和——雖未即時捕，後仍可驗。

### 三：對期果驗交付

執後，按步一規察交付。用外錨——試套、綱驗器、校驗和、行數——非問生者「正乎？」

各類之命：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands)。

得：諸察過。果錄為結構化出（每條 PASS/FAIL），與步二證跡並存。

敗：勿因部分已過而默受。任一 FAIL→啟步六結構化異議。錄何過何敗——部分果亦寶證。

### 3.5：以完成回執驗外副效

交付為他系統之變→無檔可取雜湊，工具雖報成，僅證請已受。凡外行分二段：寫；獨立讀——經次行動者將用之讀面，讀所成狀態。

1. 寫前，按效於步五之信界，擇效所需之階（`target_level`：`visible` 或 `usable_by_actor`，絕不可 `accepted`）；指明次行動者、讀此階所經之讀面、此讀必獨立於外之故障域（寫徑、讀徑、共用依賴）。
2. 設 `effect`：建或更→`write`；刪或撤銷→`removal`。再經此讀面讀目的端，存 `prior_hash`：寫前之正規欄位（移除→將去之物之正規欄位），按子步 3 取雜湊；尚無物→`null`。
3. 寫；存寫回執與 `intent_hash`：所欲寫之正規欄位，按目的端綱正規化後之雜湊。移除不寫欄位→其 `intent_hash` 為 `null`。
4. 經此讀面讀回目的端，同欄位之現狀，同法正規化，取雜湊（`canonical_hash`）。等於 `intent_hash`→目的端存所欲寫者；等於 `prior_hash`→仍示寫前狀態。移除→讀 id 本身：證為目的端直答此 id 已不存（見「察果」），非雜湊；`canonical_hash` 涵此讀仍返之容，無所返→`null`。
5. 證已達之最高階錄為 `claim_level`；最近一讀所見錄為 `check`。

| 階 | 義 | 唯由此達 |
|---|---|---|
| `accepted` | 傳輸層返成，移除亦然 | 寫回執 |
| `visible` | 物及其正規欄位存於目的端；移除→目的端直答此 id 已不存 | 經已名觀者讀面之獨立讀 |
| `usable_by_actor` | 次行動者自身之讀面示其效；移除→此讀面答此 id 已不存 | 經此行動者讀面之讀 |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**察果。** 錄所稱、察其所稱所見，分為二欄。察錄以五果之一，`verify-agent-output` 與 `record-negative-evidence` 同：

| `outcome` | 義 |
|---|---|
| `verified` | 察已行，得所稱之正證 |
| `failed` | 察已行，得悖所稱之證 |
| `unresolvable` | 察已行，不能解析錄所名者（id、讀面、規） |
| `absent` | 察已行於所名處，所稱之效一無所見 |
| `not_checked` | 尚無對行動者自述以外之源之察 |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

要在證何自來，非誰讀：`verified`、`failed`、`unresolvable`、`absent` 皆據行動者自述以外之源（讀回之目的端、關卡日誌、排程器帳冊）；行動者自報（己日誌、記憶、摘要）為 `not_checked`。`verified` 須有所見→已確認之不存為 `absent`，絕非 `verified`；移除→目的端直答此 id 已不存，即正證：410，或撤銷錄，或 404——僅限出自唯對不存之 id 答 404、絕不於存取遭拒時答 404 之讀徑。絕不併 `absent` 或 `not_checked` 入 `failed` 或 `verified`：無所見≠相悖；未察≠已過。

此五值與錄所稱分存，從 agent-almanac issue #649 一評所議之列。
<!-- outcome-vocabulary:end -->

唯某階之讀為 `verified`，`claim_level` 方升至該階；等於 `target_level`→回執畢。畢前，回執狀態為 `written_pending_observer_visibility`：察為 `not_checked` 或 `absent`（或經不獨立之徑得 `verified`，見下「敗」）；回執載期限（`expires_at`）與 `expiry_action`：再觀測（`observe`）、草擬更正（`draft`）、問人（`ask`）或中止（`abort`），絕不盲目重寫。

於回執，每果唯一處法，`check` 與 `witness_check` 同。時窗內 `absent` 為待定：讀不見物（所建 id 得 404），或僅見寫前所錄狀態（`canonical_hash` 等於 `prior_hash`，如滯後副本）→皆 `absent`，非 `failed`；移除→唯上述直答為 `verified`，故他讀徑之 404，或見物仍存未變→皆 `absent`。`failed` 為滯後不能解釋之狀態：建或更之後，所讀既不合 `prior_hash`，亦不合所欲寫者（容誤、目的端誤）；或移除之物見已變而未撤銷；或 `prior_hash` 非 null，而其所錄狀態於 `expires_at` 之後仍見。三者皆止而報（步六）。`unresolvable` 為讀全不能行（id 格式誤，或讀面報錯、拒絕存取）：按步六報為元敗，非待定。至 `expires_at` 仍 `absent` 或 `not_checked` 之回執→行其 `expiry_action`，報須明言二者孰是。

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

**見證獨立。** 讀僅獨立於所名之故障域。平台自身諸讀面共有之故障，若能偽示款轉、不可逆刪、身分或存取權變、公開承諾之已成→用平台外之見證。試：平台若於自身諸讀面一致而誑，仍能安全重試或復原否？錄此見證為 `witness_surface` 與 `witness_check`（`check` 之四欄），與 `check` 中平台自答並列：不可逆刪→`check` 存目的端直答此 id 已不存，`witness_check` 存一外讀，按同準示其已不存。唯二者皆 `verified`，`claim_level` 方達 `target_level`；每讀各存其果。

**重試律。** 時窗內，觀測可任意重試。寫唯有新得授權或冪等證明方可重試。`expires_at` 過→行 `expiry_action`，勿重送。詳例：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md)。

得：每外副效有回執，名其 `effect`、次行動者、觀者讀面、故障域；`prior_hash`、`target_level`、`claim_level`、`check`（及須時之 `witness_check`）分錄。

敗：無獨立讀徑→經寫者自徑之讀仍錄所見為 `check`，然 `claim_level` 止於 `accepted`，因更高階須獨立讀。絕不報效已畢；於結構化異議（步六）指明所缺讀面。

### 四：壓出之忠察

客摘、壓、變其數據，出本小於入。僅讀摘不能驗摘——須與源較。以抽樣點察驗忠。

程：

1. 自源材隨機選樣（點察 3-5 項，徹察 10%）
2. 各樣項，驗其於壓出中表之準
3. 察捏造——出中無源之項

三察之 shell 版：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check)。

文摘不能精確比對→驗要稱：

- 引統計合源數據
- 摘所名實體存於源
- 因果稱或排序有底層數據為憑
- 摘無源所無之項

得：諸樣項表之皆準。無捏造。摘中要統計合自源計得之值。

敗：忠察敗→摘不可信。以步六結構化異議式報具體差。生者須自源重摘，非補現出。

### 五：分信界

非皆須驗。過驗自有耗——緩執、增雜、或對驗程本身生虛信。按信級分出，聚驗力於要處。

信界類：

| 界 | 須驗否 | 例 |
|---|---|---|
| **客間交付** | 是——恆 | 客甲生數據、客乙用；員交付予領 |
| **外向出** | 是——恆 | 付人之報、已部署碼、已發包、API 應 |
| **外副效，可逆** | 是——完成回執 | 草稿已存、標籤已加、表情回應已發 |
| **外副效，不可逆** | 是——回執加外見證 | 款已轉出、數據已刪、存取權已授、公開承諾 |
| **壓/摘** | 是——抽樣 | 凡本小於入之出（摘、聚、節錄） |
| **內中物** | 否——錄校驗和即可信 | 暫檔、中算果、步間內態 |
| **冪等操** | 否——驗一次 | 寫配檔、確定變、已知入之純函 |

按比施驗：

- **客間交付**：對期果規全驗（步三）
- **外向出**：全驗，若摘加忠察（步三至四）
- **外副效**（步 3.5）：可逆→目標至少 `visible`，讀回 id 與一要欄；不可逆→目標 `usable_by_actor`，讀回目的端、內容雜湊、行動者可見狀態、時戳，錄於 `check` 與一外 `witness_check`
- **內中物**：僅錄校驗和（步二）——下游敗則按需驗
- **冪等操**：首執驗，重執信

得：流中每交付歸一信界類。驗力聚於客間與外向界。

敗：疑→驗。誤信耗（受劣出）幾恆超無謂驗耗。以驗為常，唯有證示界安方寬。

### 六：敗時報結構化異議

驗敗→生結構化異議，非默受或默拒。結構化異議使敗可據以行——確告生者（或人）期何、得何、差在何。

報首：`verification_result: FAIL`、`deliverable`、`timestamp`。`failures` 下錄每敗 `check`，附 `expected` 與 `actual` 值、一 `severity`、一 `note`；`passes` 下列已過之察；終以 `recommendation`（[例報](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)）。

報異議要則：

- **具體**：「行 42、187、301 見 3 負分」，非「某值誤」
- **附期與實**：差為要
- **分嚴**：`error`（阻受）、`warning`（受附保留）、`info`（錄備考）
- **薦行**：修後重行、受附保留、或直拒
- **絕不默受**：社信（「他客曰可」）為攻徑。信證，非斷言。

得：每驗敗生結構化異議，至少：敗之察、期值、實值、嚴類。

敗：驗程本身敗（如驗腳本出錯）→報為元敗。不能驗本身即發現——示交付現形不可驗，劣於已知敗。

## 驗

- [ ] 期果規於執前存
- [ ] 規僅含機可驗條（無主觀標）
- [ ] 證跡生於執中（校驗和、計時、試果）
- [ ] 證為工之副效，非別立後步
- [ ] 交付對外錨驗（試、綱、校驗和）
- [ ] 無交付以問生者「正乎？」為驗
- [ ] 每外副效有完成回執；無 `verified` 之察，不稱高於 `accepted` 之階
- [ ] 唯有新得授權或冪等證明，方重試寫
- [ ] 壓或摘出含抽樣忠察
- [ ] 忠察與源材較，非與摘本身
- [ ] 信界已分（客間、外、內）
- [ ] 驗力與信界嚴重成比
- [ ] 驗敗生結構化異議（期對實）
- [ ] 無驗敗默受或默拒

## 忌

- **問生者為驗**：客不能信驗己工。「我察，似正」非驗——外錨（試、校驗和、綱）為驗。如 rtamind 觀：忠不可內測。
- **後構證**：事後生證（「容我算我自以為所生者之校驗和」）不可靠。證須為執之副效，即時捕。後構證僅證今存，非證昔所生。
- **以驗為無誤**：驗自亦或有誤。試套過≠碼正——僅謂碼合試。驗按比，認其限，勿以綠勾為絕真。
- **以社信代驗**：「客甲可靠，故免驗」為攻徑。如 Sentinel_Orol 注：無驗之信可被乘。按界類驗，非按生者譽。
- **混合系統誤 R 二進制檔**：WSL 或 Docker 上，`Rscript` 或解至跨平台包裝，非原生 R。以 `which Rscript && Rscript --version` 察。求可靠→先用原生 R 二進制檔（如 Linux/WSL 之 `/usr/local/bin/Rscript`）。R 徑設見 [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md)。
- **以源容回聲充目的端狀態之證**：己所送者再取雜湊，僅證己副本未變。`intent_hash` 涵所欲寫之欄位，`canonical_hash` 涵自目的端讀回之同欄位，同法正規化；唯後者為效之證。
- **「獨立」為虛名**：第二讀面若同寫徑、同儲存或同副本→共有其所當捕之故障。須指明見證所獨立於外之故障域（步 3.5）。
- **信執行器日誌過於狀態**：日誌或於已成之工言「敗」，或於未成之工言「畢」。讀目的端；日誌為行動者自述，屬 `not_checked`。

## 參

- `fail-early-pattern` — 補：fail-early 捕劣入於始；verify-agent-output 捕劣出於終
- `security-audit-codebase` — 重疊：安審驗碼合安全期，為交付驗特例
- `honesty-humility` — 補：誠客認不確，使驗隙顯而不掩
- `review-skill-format` — verify-agent-output 可驗所生 SKILL.md 合式要，為交付驗具例
- `create-team` — 協多客之團，每協步得益於結構化交付驗
- `test-team-coordination` — 試團交付是否生可驗之物，端到端行此技之程
- `record-negative-evidence` — 鏡像：錄客所未為之行，察果與步 3.5 同
- `circuit-breaker-pattern` — 補：工具呼叫敗則從容降級；完成回執確認已報成之呼
