---
name: verify-agent-output
locale: wenyan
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

# 驗臣之出

立可驗之交於諸臣之間。一臣所生之出，為他臣所用——或人所賴——其交所需者，不止「似可」。此術定其法：工未始，先定可察之期；工行之中，生證為其副效；驗交以外錨，不以自評。核則：忠不可內測。臣不能可信自驗其所壓之出；驗必有外參。

## 用時

- 多臣之流，交物自一臣付他臣
- 臣生外向之出（報、碼、部署）而人將賴之
- 所交者，他系統之變也（文已發、訊已送、錄已更、款已轉）；工具雖應以成，僅證其請已受
- 臣摘、壓、變其數據，而摘必忠表其源
- 團之協作，需員間結構化之交驗
- 需立信界——定何者需驗、何者可信
- 為合規或可重現，需有審跡

## 入

- **必要**：欲驗之交（檔、物、報、結構化之出）
- **必要**：期果之規（「畢」何似）
- **可選**：源材（為摘或變之忠察）
- **可選**：信界分類（`cross-agent`、`external-facing`、`internal`）
- **可選**：驗深（`spot-check`、`full`、`sample-based`）
- **可選**：若為外之副效，則次行動者及其所讀之讀面（第 3.5 步）

## 法

### 第一步：定期果之規

執之前，書「畢」何似，為一組具體可察之條。避主觀之準（「質良」），用可驗之斷。

可察之條，其類：

- **存**：檔存於徑、端點有應、錄見於庫
- **形**：出有 N 欄、JSON 合綱、函有所期之簽
- **容**：值在範內、串合其式、列含必項
- **行**：試套皆過、命退以 0、API 返所期之狀態碼
- **一**：出之雜湊合入之雜湊、變後行數不改、總數相符

規之例見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification)。

得：書成之規，每交至少一可察之條。每條皆機可驗（可由腳本或命察之，非僅讀而判）。

敗則：期果不能具體述者，任本身規有不足。進之前，先還其任之定而求明——期糊則工不可驗。

### 第二步：執中生證跡

工行之際，出結構化之證，為工之副效。證跡非別立之驗步——執自生之。

當捕之證：計時、校驗和、試果、差異之摘、工具之版（[錄例](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)）。

生諸證之實用命，見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands)。

得：`evidence/` 目錄（或結構化之日誌），至少含每所生物之校驗和與計時。證隨工而生，非事後重構。

敗則：生證若礙執，捕所能捕，勿阻其工。至少，畢後錄檔之校驗和——雖未即時捕證，後猶可驗。

### 第三步：對期果驗交

執後，依第一步之規察其交。用外錨——試套、綱驗器、校驗和、行數——勿問生者「正乎？」

各類之命，見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands)。

得：諸察皆過。果錄為結構化之出（每條 PASS/FAIL），與第二步之證跡並存。

敗則：勿因部分已過而默納之。凡有 FAIL，即啟第六步結構化異議之程。錄何察過、何察敗——部分之果亦寶證。

### 第 3.5 步：以完成回執驗外之副效

所交者若為他系統之變，則無檔可取雜湊；工具雖應以成，僅證其請已受。凡外之行，視為二段：一曰寫；二曰獨立之讀，經次行動者將用之讀面，讀所成之狀態。

1. 寫之前，依其效於第五步之信界，擇其效所需之階（`target_level`：`visible` 或 `usable_by_actor`，絕不可為 `accepted`）；並指明次行動者、讀此階所經之讀面，及此讀所必獨立於外之故障域（寫徑、讀徑、共用之依賴）。
2. 設 `effect`：建或更用 `write`，刪或撤銷用 `removal`。繼經此讀面讀目的端，存 `prior_hash`：寫前目的端之正規欄位（移除則為將去之物之正規欄位），依子步 3 之法取雜湊；若尚無物存，則為 `null`。
3. 寫之，存寫之回執與 `intent_hash`：所欲寫之正規欄位，依目的端之綱正規化，而取其雜湊。移除不寫欄位，故其 `intent_hash` 為 `null`。
4. 經此讀面讀回目的端，取同欄位之現狀，以同法正規化而取雜湊（`canonical_hash`）。等於 `intent_hash`，則目的端所存即所欲寫者；等於 `prior_hash`，則所示猶為寫前之狀態。移除則讀其 id 本身：其證乃目的端直答此 id 已不存（見「察果」），非雜湊；`canonical_hash` 則涵此讀所仍返者，無所返則為 `null`。
5. 證所已達之最高階，錄為 `claim_level`；最近一讀之所見，錄為 `check`。

| 階 | 義 | 唯由此可達 |
|---|---|---|
| `accepted` | 傳輸層返成，移除亦然 | 寫之回執 |
| `visible` | 物及其正規欄位存於目的端；移除則目的端直答此 id 已不存 | 經已名之觀者讀面，為獨立之讀 |
| `usable_by_actor` | 次行動者自身之讀面示其效；移除則此讀面答此 id 已不存 | 經此行動者之讀面而讀 |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**察果。** 錄之所稱，與察其所稱之所見，各為一欄，不相混。察以五果之一錄之，`verify-agent-output` 與 `record-negative-evidence` 皆同：

| `outcome` | 義 |
|---|---|
| `verified` | 察已行，得所稱之正證 |
| `failed` | 察已行，得與所稱相悖之證 |
| `unresolvable` | 察已行，而不能解析錄之所名（某 id、某讀面、某規） |
| `absent` | 察已行於所名之處，而於所稱之效一無所見 |
| `not_checked` | 尚無察行於行動者自述以外之源 |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

所重者，證之所自來，非讀之者誰：`verified`、`failed`、`unresolvable`、`absent` 皆本於行動者自述以外之源（讀回之目的端、關卡之日誌、排程器之帳冊）；行動者之自報（其自身之日誌、記憶、摘要）則為 `not_checked`。`verified` 必有所見，故已確認之不存為 `absent`，絕非 `verified`；移除則以目的端直答此 id 已不存為正證：或 410，或撤銷之錄，或 404——然此 404 必出於唯對不存之 id 答 404、絕不於存取遭拒時答 404 之讀徑。絕不可併 `absent` 或 `not_checked` 入 `failed` 或 `verified`：無所見者，無所悖；未察之稱，不為已過。

此五值，與錄之所稱分存，本於 agent-almanac issue #649 一評所議之列。
<!-- outcome-vocabulary:end -->

唯對某階之讀為 `verified`，`claim_level` 方升至其階；等於 `target_level`，則回執畢。未畢之前，回執之狀態為 `written_pending_observer_visibility`：其察為 `not_checked` 或 `absent`（或經不獨立之徑而得 `verified`，見下「敗則」）；回執並載期限（`expires_at`）與 `expiry_action`：再觀測（`observe`）、草擬更正（`draft`）、問人（`ask`）或中止（`abort`），絕不可盲目重寫。

於回執，每果唯一處之之法，`check` 與 `witness_check` 皆同。時窗之內，`absent` 為待定：讀而不見其物（所建之 id 得 404），或僅見寫前所錄之狀態（`canonical_hash` 等於 `prior_hash`，如滯後之副本），皆為 `absent`，非 `failed`；移除則唯上述之直答為 `verified`，故他讀徑之 404，或見其物猶存而未變，皆為 `absent`。`failed` 者，滯後所不能解釋之狀態也：建或更之後，所讀既不合 `prior_hash`，亦不合所欲寫者（內容誤、目的端誤）；或移除之物，見其已變而未撤銷；或 `prior_hash` 非 null，而其所錄之狀態於 `expires_at` 之後猶見。凡此皆止而報之（第六步）。`unresolvable` 者，讀全不能行也（id 格式誤，或讀面報錯、拒絕存取）：依第六步報為元敗，不為待定。至 `expires_at` 而猶為 `absent` 或 `not_checked` 之回執，行其 `expiry_action`，報中並明言二者孰是。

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

**見證之獨立。** 讀之獨立，僅對所名之故障域而言。平台自身諸讀面所共之故障，若能偽示款之轉移、不可逆之刪、身分或存取權之變、公開之諾為已成，則用平台以外之見證。其試：若平台於其自身諸讀面一致而誑，猶能安然重試或復原乎？錄此見證為 `witness_surface` 與 `witness_check`（具 `check` 之四欄），與 `check` 中平台之自答並列：不可逆之刪，`check` 存目的端直答此 id 已不存，`witness_check` 存一外讀，依同一準示其已不存。唯二者皆為 `verified`，`claim_level` 方達 `target_level`；每讀各存其果。

**重試之律。** 時窗之內，觀測可任意重試。寫則唯有新得之授權或冪等之證明，方可重試。`expires_at` 既過，行 `expiry_action`，勿重送。詳例：[references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md)。

得：每外之副效皆有回執，名其 `effect`、次行動者、觀者讀面與故障域；`prior_hash`、`target_level`、`claim_level` 與 `check`（及所需時之 `witness_check`）各自分錄。

敗則：若無獨立之讀徑，經寫者自徑之讀，仍錄其所見為 `check`，然 `claim_level` 止於 `accepted`，蓋更高之階需獨立之讀。絕不可報其效為已畢；並於結構化異議（第六步）中指明所缺之讀面。

### 第四步：行壓出之忠察

臣摘、壓、變其數據，出本小於入。僅讀其摘，不能驗其摘——必與源較。以抽樣點察驗其忠。

程：

1. 自源材隨機選樣（點察 3-5 項，徹察 10%）
2. 每樣項，驗其於壓出中所表準確
3. 察捏造之容——出中無源之項

此三察之 shell 版，見 [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check)。

文摘不能精確比對者，驗其要稱：

- 所引之統計合於源數據
- 摘中所名之實體存於源
- 因果之稱或排序，有底層數據為憑
- 摘中無源所無之項

得：諸樣項所表皆準。未見捏造。摘中要統計，合於自源計得之值。

敗則：忠察若敗，摘不可信。以第六步結構化異議之式，報其具體之差。生之之臣必自源重摘，勿補現有之出。

### 第五步：分信界

非皆需驗。過驗自有其費——緩其執，增其複，且或使人於驗程本身生虛信。依信之度分其出，聚驗力於要處。

信界之分：

| 界 | 需驗否 | 例 |
|---|---|---|
| **跨臣之交** | 是——恆 | 臣甲生數據而臣乙用之；員以交付其領 |
| **外向之出** | 是——恆 | 付人之報、已部署之碼、已發之包、API 之應 |
| **外之副效，可逆** | 是——完成回執 | 草稿已存、標籤已加、表情回應已發 |
| **外之副效，不可逆** | 是——回執並外之見證 | 款已轉出、數據已刪、存取權已授、公開之諾 |
| **所壓/所摘** | 是——抽樣 | 凡本小於其入之出（摘、聚、節錄） |
| **內之中物** | 否——錄校驗和即可信 | 暫檔、中算之果、步間之內態 |
| **冪等之操** | 否——驗一次即可 | 寫設檔、確定之變、知其入之純函 |

依比施驗：

- **跨臣之交**：對期果之規全驗（第三步）
- **外向之出**：全驗；若經摘，加忠察（第三至四步）
- **外之副效**（第 3.5 步）：可逆者，目標至少為 `visible`，讀回其 id 與一要欄；不可逆者，目標為 `usable_by_actor`，讀回目的端、內容雜湊、行動者可見之狀態與時戳，錄於 `check` 與一外之 `witness_check`
- **內之中物**：僅錄校驗和（第二步）——下游敗則按需而驗
- **冪等之操**：首執則驗，重執則信

得：流中每交皆歸一信界之類。驗力聚於跨臣與外向之界。

敗則：有疑則驗。誤信之費（納劣出）幾恆逾無謂驗之費。以驗為常，唯有證示其界安，方可寬之。

### 第六步：敗時報結構化異議

驗敗，則生結構化異議，勿默納其出，亦勿默拒之。結構化異議使敗可據以行——確告生之之臣（或人）所期為何、所得為何、差在何處。

報首書 `verification_result: FAIL`、`deliverable` 與 `timestamp`。`failures` 之下，錄每一敗之 `check`，附其 `expected` 與 `actual` 之值、一 `severity`、一 `note`；`passes` 之下，列已過之察；終以 `recommendation`（[報例](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)）。

報異議之要則：

- **務具體**：「行 42、187、301 見 3 負分」，非「某值有誤」
- **期與實並陳**：二者之差為要
- **分嚴重**：`error`（阻其納）、`warning`（納而附注）、`info`（錄以備考）
- **薦其行**：修而重行、納而附注，或逕拒之
- **絕不默納**：社交之信（「他臣云可」）為攻徑。信證，勿信斷言。

得：每驗敗必生結構化異議，至少含：所敗之察、期值、實值、嚴重之分。

敗則：驗程自身若敗（如驗之腳本出錯），報為元敗。不能驗，本身即一發現——謂其交於現形不可驗，劣於已知之敗。

## 驗

- [ ] 期果之規，執前已存
- [ ] 規僅含機可驗之條（無主觀之準）
- [ ] 證跡生於執中（校驗和、計時、試果）
- [ ] 證為工之副效，非別立之事後步
- [ ] 交對外錨而驗（試、綱、校驗和）
- [ ] 無一交以問其生者「正乎？」為驗
- [ ] 每外之副效皆有完成回執；無 `verified` 之察，不稱高於 `accepted` 之階
- [ ] 唯有新得之授權或冪等之證明，方重試其寫
- [ ] 所壓或所摘之出，含抽樣忠察
- [ ] 忠察與源材較，非與摘自身較
- [ ] 信界已分（跨臣、外、內）
- [ ] 驗力與信界之嚴重成比
- [ ] 驗敗生結構化異議（期對實）
- [ ] 無一驗敗默納或默拒

## 陷

- **以問生者為驗**：臣不能可信自驗其工。「我察之，似正」非驗也——外錨（試、校驗和、綱）方為驗。如 rtamind 所觀：忠不可內測。
- **事後重構其證**：事後生證（「容我計我自以為所生者之校驗和」）不可信。證必為執之副效，即時而捕。重構之證，僅證今之所存，非證昔之所生。
- **視驗為無誤**：驗自身亦或有誤。試套過，不謂碼正——謂碼合其試耳。驗當合比，並認其限，勿視綠勾為絕真。
- **以社交之信代驗**：「臣甲可靠，故我免驗」為攻徑。如 Sentinel_Orol 所注，無驗之信可為人所乘。依界之分而驗，勿依生者之譽。
- **混合系統誤用 R 二進制檔**：於 WSL 或 Docker，`Rscript` 或解至跨平台之包裝，而非原生之 R。以 `which Rscript && Rscript --version` 察之。求其可靠，先用原生 R 二進制檔（如 Linux/WSL 之 `/usr/local/bin/Rscript`）。R 徑之設，見 [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md)。
- **以源容之回聲充目的端狀態之證**：於己所送者再取雜湊，僅證己之副本未變。`intent_hash` 涵所欲寫之欄位，`canonical_hash` 涵自目的端讀回之同欄位，二者以同法正規化；唯後者為效之證。
- **以「獨立」為虛名**：第二讀面若與第一者同寫徑、同儲存或同副本，則共有其所當捕之故障。當指明見證所獨立於外之故障域（第 3.5 步）。
- **信執行器之日誌過於狀態**：工作之日誌，或於已成者言「敗」，或於未成者言「畢」。當讀目的端；日誌乃行動者之自述，為 `not_checked`。

## 參

- `fail-early-pattern` — 互補：fail-early 捕劣入於始；verify-agent-output 捕劣出於終
- `security-audit-codebase` — 所關相疊：安審驗碼合安全之期，為交驗之特例
- `honesty-humility` — 互補：誠臣自承不確，使驗之缺顯而不掩
- `review-skill-format` — verify-agent-output 可驗所生之 SKILL.md 合其格式，為交驗之具例
- `create-team` — 協多臣之團，每協作之步皆益於結構化之交驗
- `test-team-coordination` — 試團之交是否生可驗之物，端到端行此術之法
- `record-negative-evidence` — 鏡像相對：錄臣所未為之行，其察果與第 3.5 步同
- `circuit-breaker-pattern` — 互補：工具呼叫敗則從容降級；完成回執則確認已報成之呼
