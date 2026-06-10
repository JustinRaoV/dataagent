# 数据智能体平台 — 项目介绍

> 关键词：LangGraph · 多 Agent 协商 · 知识工程 · NL2SQL
>
> 阅读时间：约 15 分钟

## 1. 业务背景与系统定位

### 1.1 业务问题

Momenta 是一家自动驾驶公司，数仓存的是车队产生的多源异构数据——**行车与泊车的秒级遥测**（车速、加速度、油门刹车力度、档位、车门/安全带状态、地理位置等每秒一帧的车辆状态）、**障碍物感知数据**（行车与泊车场景下检测到的每个障碍物的位置/类别/置信度，可用于回放与仿真）、**基于秒级数据加工的各种汇总与特征表**（单次泊车的耗时与参数、急刹车/急加速事件、车队级日报、版本对比等）。业务还在持续扩展，新场景（如车队 OTA 升级日志、新车型路测验证）会不断加入。

**运营、产品、算法评测、PM 等非技术同学**每天都有大量临时取数需求——"上周自动泊车成功率按车型对比""v2.4 版本急刹车频次环比""周末晚高峰行车数据中障碍物漏报最多的场景"。这些问题不复杂，但**业务方自己写不出 SQL**：数仓里有数千张 Doris 表、跨多个业务场景、同一术语在秒级原表和汇总表里的口径完全不同。

### 1.2 现有路径的不足

传统流程是 **提需求 → BI 排期 → 数据/前端/后端/测试协作 → 接口上线**，周期以天甚至周计。即便走 Ad-hoc SQL 工单，BI 同学也要先与业务方对齐口径（"你说的急刹车是减速度 > 4m/s² 还是用户主观感受的紧急制动？""泊车成功率分母是发起次数还是完整 session？"），再人工写 SQL，**单次取数平均 4-8 小时**。这种延迟让数据驱动决策退化为"事后复盘"，业务方逐渐失去主动探索的意愿。

直接套用开源 NL2SQL 工具（如 Vanna、DB-GPT）也不行：它们能处理几十张表的玩具场景，**面对数千张表 + 业务场景歧义 + 严格口径要求时准确率断崖式下降**——同一个词在秒级原表和汇总表里指代不同粒度（"急刹车"在秒级数据里是某一帧的减速度值，在事件汇总表里是一次完整的减速事件），通用 Embedding 检索无法消歧。

### 1.3 本系统的定位

构建一个**深度绑定自动驾驶业务数仓**的 ToB Agent 平台：理解业务术语、知道每张表的分区与口径、能在歧义时主动澄清、能在结果返回时附完整口径说明。目标是把"提数"从工单流程压缩为自助即时查询。

| 指标 | 传统工单 | 本系统目标 |
|---|---|---|
| 单次取数耗时 | 平均 4 小时（简单查询 30min，复杂跨表 1 天） | P50 ~5s / P99 ~15s |
| 业务方介入次数 | 提需求 + 反复对齐口径 + 验收 | 1 次提问（必要时 1 轮澄清） |
| 准确率 | 接近 100%（人工写） | **目标 90%+**（按 Golden Set 评测，下文 4.4 节给出基线） |
| 口径可追溯 | 依赖 BI 同学的口头确认 | 每条结果附 `(来源表, 公式, 分区, 过滤条件)` |

> 准确率目标定 90% 而不是更高，是因为剩余 10% 主要来自口径歧义和长尾业务场景——这些情况下系统的正确反应是触发澄清而不是硬猜。**"不生成错误 SQL" 比 "生成所有 SQL" 更重要**——业务方一旦被错误结果误导一次，对系统的信任要花数月才能恢复。

### 1.4 双 Agent 架构

| 系统 | 职责 | 运行方式 |
|------|------|---------|
| **Serving Agent** | 接收自然语言查询，与知识库交互后由多个 Agent 协作生成 SQL 并返回结果 | 实时 HTTP API，无状态多副本 |
| **Background Agent** | 知识库维护、评测进化、中间表治理建议 | 单副本 + 内部定时调度 |

---

## 2. Serving Agent — 工作流核心

> Serving Agent 的核心不是"分级路由"，而是 **(a) 与异构知识库的交互方式** 和 **(b) 多 Agent 围绕检索结果的协作**。三级路由（Simple/Medium/Expert）只是建立在这两件事之上的复杂度匹配层——简单查询走简单路径、复杂归因走完整协商，避免给简单问题做过度推理。这部分放在 2.6 简单介绍。

### 2.1 整体流程与状态

```
用户提问
  → 入口节点（意图判断 + BusinessRule 注入 + 改写 + 特征提取）
  → 与 KB 交互（Schema 层级加载 + Experience/FewShot 混合检索）
  → SQL Agent 生成 + 执行
  → [Reflect Agent 评估，需要时与 SQL Agent 协商迭代]
  → 分析 + 报告
```

整个 Serving Agent 基于 **LangGraph StateGraph** 实现，所有节点共享一个 TypedDict 状态：

```python
class AgentState(TypedDict):
    raw_query: str                  # 原始输入
    rewritten_query: str            # 改写后的标准化查询
    mode: Literal["simple", "medium", "expert"]
    features: dict                  # 路由特征位（needs_aggregation 等，详见 2.2）
    schema_context: list[dict]      # 检索到的表卡片
    experience_hits: list[dict]     # 经验库匹配结果
    business_rules: list[dict]      # 命中的业务指标定义
    generated_sql: str
    sql_result: Any
    analysis: str
    confidence: Literal["high", "medium", "low", "very_low", "unknown"]
    budget_usage: dict              # {tokens_used, cost_usd, llm_calls}
    iteration_count: int            # 当前反思轮次（仅 Expert）
    feedback_history: list[ReflectFeedback]   # 反思/协商时的结构化反馈记录
    error: Optional[str]            # 失败时的可读说明（透传给用户）
```

### 2.2 入口节点：意图判断 + BusinessRule 注入 + 改写 + 特征提取

入口节点用**一次 Tier3 LLM 调用**同时完成意图判断、查询改写、结构化特征提取——但调用前先做一步**BusinessRule 关键词扫描**，把命中的指标定义注入到 prompt 上下文里，让改写阶段就拿到规范口径。Function Calling 强约束输出 schema：

```
原始: "看下上周各车型急刹车多不多"

[调用前] BusinessRule 关键词扫描: 命中 "急刹车" → 取出 hard_brake_count 规则
        (formula, 口径: event_type='HARD_BRAKE', 不要在秒级原表卡阈值)

[LLM 输出]: {
  pass: true,
  rewritten_query: "对比上周各车型的急刹车事件（event_type='HARD_BRAKE'）总次数",
  features: {
    needs_aggregation:  true,    // 含 GROUP BY / 聚合
    needs_comparison:   true,    // 多维度对比
    needs_attribution:  false,   // 归因/根因分析
    needs_multi_table:  true,    // 估计 ≥2 表
    needs_cross_domain: false    // 跨业务域
  }
}
state.business_rules = [hard_brake_count 规则]   // 命中条目透传给下游
```

**为什么 BusinessRule 在入口注入，而不是最后塞给 SQL Agent**：业务指标的口径是改写阶段就必须知道的——"急刹"到底对应"急刹车次数"还是"急刹车率"（一个分母是里程，一个不是），决定了改写后 query 的形态，进而决定选表方向。如果留到 SQL Agent 临生成前再注入，改写阶段拿不到规范口径就只能产出模糊的"急刹车多不多"，下游检索 Schema 和 Experience 时命中的全是基于模糊词的相似度，准确率从根上就掉了一档。**口径必须先于检索消解**——把指标识别这件事在入口节点一次性做掉，下游所有节点都基于"已经识别好指标 + 口径已锁定"的前提工作。

BusinessRule 入口注入的具体机制：维护一份**指标关键词倒排索引**（约 30–50 个指标名 + 别名，例如 `急刹/急刹车/HARD_BRAKE → hard_brake_count`），对 raw_query 做确定性关键词匹配（无 LLM 参与），命中条目的完整公式与口径约束随 raw_query 一起注入 Tier3 LLM 的 prompt，同时写入 `state.business_rules` 供下游直接读取，避免 SQL Agent 再做一次冗余的指标查询。

**意图判断（pass 字段）**：当 LLM 无法识别明确查询意图（"随便看看""那个东西"），`pass: false`，直接返回澄清——遵循"**不问开放问题，只给 2-3 个候选选项**"。例如检测到"急刹车"歧义时反馈"A. 秒级原表中减速度 > 4m/s² 的帧 / B. 事件汇总表里聚合后的急刹车 session"，而不是反问"你说的急刹是什么"。候选选项把认知负担压到最低，也避免二次输入仍然模糊的死循环。

**改写做两件事**：术语标准化（"急刹"→"急刹车事件"，规范名直接取自 BusinessRule 命中条目）和表达归一化（消除同义问法差异，使相同意图在 embedding 空间距离更近——这一步直接决定了 Experience KB 的命中率）。BusinessRule 注入让前者从"LLM 自己猜规范术语"变成"LLM 照命中条目改写"，标准化质量大幅提升。

**路由用规则而非概率**：放弃了"LLM 直接吐 0-1 浮点 complexity"的设计——单一标量不可解释、无法定向调试。改成**结构化 bool 特征 + 确定性映射**：LLM 只负责识别布尔特征位（每个字段都易于强约束），路由由固定规则决定。任何错误路由都能定位到具体特征字段被识别错了，调阈值改一行规则即可。详细路由表见 2.6。

### 2.3 与知识库的交互（核心一）

这是系统第一个真正区别于通用 NL2SQL 的地方：**四个 KB 的访问方式互不相同，访问方式与知识性质对齐**。

| KB | 访问方式 | 何时触发 | 注入到 SQL Agent prompt 的形式 |
|---|---|---|---|
| **Schema** | 层级化 markdown 文档加载（DOMAIN.md → 单表卡片 → 关联维度/规则） | 每次查询的 Retrieval 阶段 | `schema_context`：1-3 张表卡片的完整 6 节内容 |
| **Experience** | 向量 + BM25 混合检索 + RRF 融合 | 每次查询的 Retrieval 第一步 | `experience_hits`：**由 Agent 看分数自主决定** 0~3 条历史，低分时为空 |
| **FewShot** | 向量检索取 Top-3，固定 3 槽位 | SQL 生成节点固定注入 | 3 条精选的 query→SQL 示范 |
| **BusinessRule** | 关键词倒排索引精确匹配（指标名/别名 → 规则） | **入口节点改写阶段**（命中时随 raw_query 一同注入 Tier3 prompt） | `business_rules`：命中的公式与口径约束，由入口节点写入 state，下游直读 |

**只有 Experience 与 FewShot 走 RAG**——Schema 走层级化文档加载、BusinessRule 在入口走精确匹配。这是有意为之，下面展开为什么。

#### a) Schema KB：把"选表"建模成一个闭合的 LangGraph 子图

Schema 查找是推理任务（FK / JOIN / 粒度匹配 / 选表优先级），embedding 不擅长。但如果走另一个极端、把它做成 ReAct + 一堆 tool（`list_tables` / `get_table_card` / `find_join` / …），就把 Schema 检索的拓扑彻底交给模型——它可以反复跳来跳去、可以漏调关键 tool、trace 难复盘。**我们走的是中间路径：Retrieval Agent 在 Schema KB 上跑的是一个由我们预先定义好节点和跳转条件的 LangGraph 子图，每个节点对应"读一份特定文档 / 解析其中的指引区块 / 决定下一跳"**。子图状态合并进主 AgentState，trace 和 checkpoint 复用整套 LangSmith 基础设施。

子图的节点定义（按典型流转顺序，非线性 — `read_extra` 可跳过、跨域时 `read_domain` 会被多次进入）：

```
domain_routing  ─►  read_domain  ─►  read_table  ─►  (read_extra)  ─►  done
                       │  │           │  │              │
                       │  └── 候选>3   └─ S4 指向       └─ 多数 Simple/Medium
                       │     无法收窄      兄弟表则           查询直接跳过
                       │     → 触发澄清    返回 read_table
                       │
                       └── 多域命中 (≤3) 时该节点会被多次进入，
                           各域 schema_context 在 done 节点合并
```

- `domain_routing`：用入口 features 做确定性域路由（无 LLM）；多域命中时为每个域开一条子分支。
- `read_domain`：加载 `{domain}/DOMAIN.md`，LLM 在文档自身写好的"问题类型 → 推荐表 / 选表优先级"区块里完成第一次收窄。若候选 > 3 且无法进一步定向，**不硬选，直接退回入口节点触发澄清**。
- `read_table`：拉 1–2 张 `{domain}/tables/{table}.md`，重点读 S4（适用/不适用 — 可能反向指向兄弟表）和 S5（JOIN 提示）。这一节点偶尔回跳自己（S4 把当前表否决、改读兄弟表）。
- `read_extra`：仅在 S5 指向维度表、或 S4 标注口径有歧义时进入。加载 `common/dim/{dim}.md` 或 `{domain}/RULES.md`。

**关键性质：子图拓扑是封闭的。** LLM 看着 `read_domain` 加载到的文档内容选下一份读什么、看 `read_table` 加载到的 S4/S5 决定要不要 `read_extra` —— 这些是真正的 Agent 决策。但它**不能在子图外面发明跳转**：节点集合、节点之间的可达性、每个节点能消费什么文档、能往 schema_context 里写什么字段，都是子图编译期固定的。和 ReAct 形成对照：ReAct 把"下一个 tool 是什么"完全交给模型，子图把"下一个节点是什么"约束在我们写好的条件分支里，**自由度收在跳转条件、不收在节点拓扑**。

收益沿三个维度展开：

- **诊断性**：任何一次查询，主 graph trace 里都能展开 Schema 子图的节点序列，每个节点带着它读了哪个文件、解析出了什么、为什么选下一跳。出错时不用猜，看 trace 就行。
- **预算可控**：子图跳数硬性上限 5 跳、单次查询累计文档数 ≤ 6 份，包括跨域多分支。模型不能因为"想多看看"就把上下文撑爆。
- **域可热插拔**：新业务域只新增一个 `{domain}/` 目录 + 写一份 DOMAIN.md，再在 `domain_routing` 的映射表里加一条规则。子图本身不动、SQL Agent 不动、Reflect Agent 不动。

#### b) Experience KB：混合检索 + Agent 自主决定是否注入

```
最终分数 = 1/(60 + rank_vector) + 1/(60 + rank_bm25)        (RRF, k=60)
```

ChromaDB 向量检索（bge-m3 dense 1024 维）+ `rank_bm25` 关键词检索两路并行，RRF 融合后取 Top-K。**关键设计：Retrieval Agent 看到分数后自主决定要不要注入给 SQL Agent**，并不是无脑塞 Top-3：

| 命中分数 | Retrieval Agent 的决策 | SQL Agent 拿到的 `experience_hits` |
|---|---|---|
| ≥ 0.95 且 verified | **直接复用历史 SQL**，跳过 SQL 生成 | — （不进 SQL Agent） |
| 0.85 - 0.95 | **作为强参考注入**：保留 SQL 结构，参数由 LLM 重生成 | Top-1 ~ Top-3 高分历史 |
| 0.7 - 0.85 | **作为弱参考注入**，明确标记"仅供风格参考，不要照抄" | Top-1 高分历史 |
| < 0.7 | **不注入**，明确告知 `no_history_available` | `[]` + 标记位 |

> **为什么低分要主动选择不注入而不是当 few-shot 用**：低相似度的"历史"是噪音——它看起来像参考，但口径、表选、聚合维度都可能与当前问题不同。塞给 SQL Agent 反而会**误导生成方向**——模型倾向于模仿可见的 SQL 结构，即便那个结构不对。明确告诉模型"没有历史可参考，从 Schema 卡片 + FewShot 风格示范出发独立生成"，比给它一个似是而非的伪参考更稳。这是把 Retrieval Agent 真正当成 Agent 用，而不是把它降级成一个固定 Top-K 检索器。

阈值不是写死的。Retrieval Agent 还会看检索结果的**分数分布**做二次决策：如果 Top-3 分数分别是 [0.92, 0.91, 0.90]，会全部注入；如果是 [0.92, 0.65, 0.40]，只注入第一条——避免高质量样本被低质量样本稀释。

#### c) FewShot KB：固定槽位的"教科书"

每次 SQL 生成都从 FewShot KB 检索最相关的 3 条精选示范注入 prompt。与 Experience 的关键区别：**FewShot 是"少而精的人工审核版"**（<50 条），Experience 是"多而广的自动积累版"（千级）。两者并存的逻辑：FewShot 提供风格基线，Experience 提供同类查询的具体参考。

#### d) BusinessRule KB：入口节点的关键词精确匹配

BusinessRule 的访问发生在**入口节点**（2.2 节），不在 Retrieval 阶段——指标识别是改写的前置条件，留到 SQL 生成时再补就晚了。具体机制：维护一份"指标名/别名 → 规则 ID"倒排索引，对 raw_query 做确定性子串匹配（无 LLM 参与），命中即取出完整公式 + 口径约束，写入 `state.business_rules` 并随 raw_query 一起进入 Tier3 LLM 的改写 prompt。下游 SQL Agent 直接从 state 读取，不再二次查询。

**不走向量检索，因为公式是精确知识，模糊匹配是引入错误的最快通道**——"急刹车率"和"急刹车次数"向量相似度高但口径完全不同（一个分母是里程一个不是）。**也不走 tool 调用，因为关键词倒排比 LLM 决定"要不要查一下"更确定、更便宜**。

#### 为什么不一刀切走 RAG

> 系统名字曾经叫 "Agentic RAG"，后来去掉 RAG 字样，因为只有 Experience+FewShot 真正在做 RAG，其他两个 KB 完全不是 RAG。强行统一到 RAG 会牺牲准确性：Schema 的"选哪张表 / 是否要 JOIN"是层级化的领域选择问题，硬塞进向量空间会把粒度差三个数量级的两张表挤到一起；BusinessRule 的口径定义是精确事实，模糊匹配等于主动制造口径错配。**访问方式应当与知识性质对齐，而不是与流行架构对齐。**

#### 一个完整的 Retrieval trace

用户问"上周各车型急刹车次数对比"，从入口到 Retrieval 的实际 trace：

0. **入口节点 — BusinessRule 关键词命中**：raw_query 含"急刹车" → 倒排索引命中 `hard_brake_count` 规则，取出"event_type='HARD_BRAKE'，需 JOIN 维度表按车型分组，不要在秒级原表卡阈值"等口径约束注入 Tier3 prompt
1. **入口节点 — 改写 + 特征**：输出 `rewritten_query="对比上周各车型的急刹车事件（event_type='HARD_BRAKE'）总次数"`、`features={needs_aggregation, needs_comparison, needs_multi_table}`、`state.business_rules=[hard_brake_count]`
2. **路由分发** → Medium 模式 → 进入 Retrieval 阶段
3. **Experience KB 混合检索**（向量+BM25 → RRF） → Top-3 分数 [0.86, 0.82, 0.74]
   - Retrieval Agent 看分数分布：第一、二条 ≥ 0.85 划入"强参考"区间，第三条 < 0.85 不注入
   - 决策：注入 Top-2 高分历史，标记为 `reference_only`
4. **Schema KB 子图**（基于 features 选定 driving 域）：
   - `domain_routing`：features 命中 driving 域（确定性映射，无 LLM）
   - `read_domain`：读 `driving/DOMAIN.md` → 命中规则"急刹车类问题用 `drive_event_summary`，不要用秒级表卡阈值"
   - `read_table`：读 `driving/tables/drive_event_summary.md` → S4 确认本表适用、S5 指明按车型分组需 JOIN `common/dim/vehicle_dim`
   - `read_extra`：读 `common/dim/vehicle_dim.md`
5. **FewShot KB** 向量取 Top-3"GROUP BY 维度 + 时间过滤 + ORDER BY"风格示范

SQL Agent 收到的上下文：1 张主表卡片 + 1 张维度表卡片 + 1 条 BusinessRule（来自入口 state，已影响过改写）+ 2 条 Experience（强参考）+ 3 条 FewShot。**如果 Experience 检索全部低于 0.7**，第 3 步不会注入，SQL Agent 收到 `experience_hits=[]` 并附 `no_history_available` 标记，依靠 Schema 卡片的 S6 SQL 模板和 FewShot 从零生成——比注入低分误导更稳。

### 2.4 多 Agent 协作（核心二）

Serving Agent 不是单一智能体，是**多个职责清晰的 Agent 围绕共享状态协作**。系统中的 4 类节点里，**真正具备自主决策能力**的 Agent 有三个：

| Agent | Tier | 职责 | 能力边界 |
|---|---|---|---|
| **Retrieval Agent** | Tier3 | 按"DOMAIN.md → 表卡片 → 维度/规则"层级阅读 Schema 文档，决定每层下钻哪些；同时看 Experience 检索分数决定注入策略 | 选哪些表、是否要 JOIN，但不写 SQL |
| **SQL Agent** | Tier2 | 基于检索结果生成 SQL，做**机械层自校验**（语法、引用合法、分区命中） | 写 SQL、执行 SQL；不评估语义正确性 |
| **Reflect Agent**（仅 Expert） | Tier1 | 从语义层评估"SQL+结果是否真正回答了用户问题"，输出结构化反馈 | 判断对错，但不直接重写 SQL |

> 入口的"意图判断+改写+特征提取"也是 LLM 调用，但它没有自主回合（一次输出即结束），算工作流节点而非 Agent。

#### 为什么把"写 SQL"和"评估 SQL"拆给两个 Agent

让同一个 Agent 既写又评，它会**确认偏误**——刚生成的 SQL 倾向于自我肯定。SQL Agent 的自校验只能抓机械错误（语法报错、引用了不存在的字段、未命中分区），抓不到**语义错误**：

- 用了对的表但缺了关键 GROUP BY 维度（"对比"问题写成了总和）
- 公式与 BusinessRule 不一致（用错指标定义）
- 粒度错配（用秒级表跑事件级查询）

这些都需要从用户问题的语义出发反推 SQL 是否真正回答了它。Reflect Agent 看到的输入是 `(用户原始问题, SQL, 执行结果, schema_context)` 一起，能做端到端的语义验证。**用 Tier1 是因为这一步对推理质量最敏感**（Tier2 模型经常做不出"看似对但语义偏"的判断）。

#### Reflect → SQL 的协商循环

Reflect Agent 输出**结构化反馈**而不是自由文本——自由文本会让 SQL Agent 没法定向修正，结构化字段才能驱动可控迭代：

```python
class ReflectFeedback(TypedDict):
    verdict: Literal["pass", "retry", "abort"]
    error_type: Literal[
      "sql_error",          # SQL 报错
      "empty_result",       # 结果为空但应该有
      "wrong_granularity",  # 粒度错（用了秒级表查事件）
      "missing_dimension",  # 缺分组维度
      "metric_mismatch",    # 指标定义对不上 BusinessRule
      "incomplete_answer"   # 部分回答
    ]
    missing_evidence: list[str]   # 例: ["未按车型分组", "未过滤系统接管"]
    suggested_fix: str            # 例: "GROUP BY vehicle_model; event_type='HUMAN_TAKEOVER'"
    retry_targets: list[str]      # 例: ["retry_sql_only"] | ["retry_with_more_tables"]
```

`retry_targets` 字段决定**重试粒度**：
- `retry_sql_only`：仅 SQL Agent 重写 SQL（不再加载新文档），廉价
- `retry_with_more_tables`：先回到 Retrieval Agent 在 Schema KB 中下钻更多表卡片（或加载之前跳过的维度表/RULES.md），再重写 SQL，贵

这把"反思"从一个笼统的 retry 拆成两种成本不同的修复路径，避免每次反思都重跑完整 pipeline。

**协商循环的终止条件**：`verdict="pass"` / `verdict="abort"` / `iteration_count` 达到 3。3 轮上限的依据来自小规模实测——第 1 轮命中率 ~70%、第 2 轮累计 ~88%、第 3 轮 ~93%、第 4 轮收益 < 2pp 但成本翻倍，3 轮是 cost/quality 拐点。

**失败兜底**：3 轮仍未通过时**不抛错也不无限循环**，返回最后一轮 SQL 与结果，`confidence` 标记为 "low"，把 `feedback_history` 中最后一轮的 `missing_evidence` 附在分析报告里——明确告诉用户"这是当前最佳结果，存在以下未消解的不确定性"。**把"失败"做成可观测、可解释的输出**。

#### 为什么不是单个 Agent + 一个超长 prompt

| 单 Agent 长 prompt | 多 Agent 协作 |
|---|---|
| 一个 prompt 同时承载"理解问题 / 选表 / 写 SQL / 自评估" | 每个 Agent 只负责一件事，prompt 短而聚焦 |
| 失败原因混在一起，归因困难（"是表选错还是 SQL 写错？"） | `error_type + retry_targets` 直接定位失败环节 |
| 全程必须用 Tier1（否则任一环节翻车） | Retrieval/Tier3 + SQL/Tier2 + Reflect/Tier1，单点用最适合的模型 |
| Token 占用大（>30K），延迟高 | 每个节点 <15K，总延迟反而更低 |

### 2.5 LangGraph 编排

```mermaid
flowchart TD
    U[用户提问] --> RW{意图清晰?}
    RW -->|否| FB[返回澄清提示]
    RW -->|是| Cond{路由分发}
    Cond -->|Simple| S[轻量检索]
    Cond -->|Medium| M[完整检索]
    Cond -->|Expert| E[深度检索]
    S --> SQL[SQL Agent 生成 + 执行]
    M --> SQL
    E --> SQL
    SQL --> Mode{当前模式?}
    Mode -->|Simple/Medium: 失败| Up[升级一档]
    Up --> Cond
    Mode -->|Simple/Medium: 成功| Ana[分析 + 报告]
    Mode -->|Expert| Reflect[Reflect Agent 评估]
    Reflect -->|pass| Ana
    Reflect -->|retry, retry_sql_only, ≤3 次| SQL
    Reflect -->|retry, retry_with_more_tables, ≤3 次| E
    Reflect -->|abort 或 ≥3 次| Ana
    Ana --> End[返回结果]
```

**关键编排逻辑**：
- 意图拦截：`pass=false` 直接跳到澄清，不进入检索
- 失败升级：Simple/Medium 的 SQL 失败不进 Reflect 循环，直接升级一档重新跑（升级也是一种廉价反思）
- Reflect 协商：Expert 模式下 Reflect 的 `retry_targets` 决定 SQL Agent 还是 Retrieval Agent 接手
- 预算守卫：每个 LLM 节点在执行前检查 `state.budget_usage`，超限则跳过本节点直接输出已有结果

**节点的 State 读写**：

| 节点 | 读取 | 写入 |
|------|------|------|
| **入口节点** | raw_query, 短期记忆（最近 2 轮 Q+A）, BusinessRule 关键词索引 | rewritten_query, mode, features, **business_rules** |
| **Retrieval Agent** | rewritten_query, mode, business_rules, feedback_history | schema_context, experience_hits |
| **SQL Agent** | schema_context, experience_hits, business_rules, rewritten_query, feedback_history | generated_sql, sql_result |
| **Reflect Agent**（Expert） | rewritten_query, sql_result, schema_context, generated_sql, iteration_count | feedback_history, iteration_count, confidence |
| **升级逻辑** | mode, sql_result | mode（升级一档） |
| **分析 + 报告** | sql_result, schema_context, rewritten_query, raw_query, confidence | analysis, confidence（若未由 Reflect 设置） |

每个 LLM 调用节点在调用后累加 `budget_usage`。

**`confidence` 字段语义**：
- **Expert 模式**：由 Reflect Agent 写入。`pass` → high；`retry` 但已达上限 → low；`abort` → very_low
- **Simple / Medium**：由分析+报告节点根据后置启发式给出——结果非空 + 命中 Experience 高相似度（≥0.95）→ high；走完整生成且 SQL 通过 EXPLAIN → medium；其余 → unknown（不假装高置信）

**为什么选 LangGraph**：

| 候选方案 | 不选的原因 |
|---|---|
| **LangChain Agents** | 状态管理与条件路由都要手写；早期 AgentExecutor 黑盒难调试；多 Agent 协商场景需要自己造编排器 |
| **LlamaIndex** | RAG-first 设计，Agent 编排能力弱；适合"检索+合成"的单链路场景，对带反思循环的多 Agent 协商支持有限 |
| **AutoGen / CrewAI** | 偏对话式多 Agent，强项是角色扮演与协作生成；本系统需要的是"确定性状态机 + 局部 LLM 智能" |
| **自研编排器** | 要从零做 trace 可视化、checkpoint、流式输出——重复造轮子且没有 LangSmith 生态 |
| **LangGraph（最终选择）** | StateGraph 原生支持条件边与循环；TypedDict 让状态流清晰可审计；LangSmith trace 回放对调试多 Agent 协商至关重要 |

### 2.6 三级模式：复杂度匹配层

三级路由不是系统的核心创新，而是建在前两者之上的工程层——根据查询本身的复杂度选择处理深度，避免给简单问题做过度推理。流量分布大致 40% / 40% / 20%：

| 模式 | 触发条件（features） | 与 KB 交互 | 多 Agent 协作 | 延迟 P50 / P99 |
|---|---|---|---|---|
| **Simple** | 单表 + 无对比 + 无归因 | Experience 命中 ≥0.95 直接复用；否则 Schema 只读 DOMAIN.md + 1 张表卡片，不下钻维度/规则 | 仅 SQL Agent | ~1.5s / 5s |
| **Medium** | 多维聚合 / 多表 JOIN，但**不需要归因** | 全部四个 KB 完整流程 | Retrieval + SQL，无 Reflect | ~5s / 15s |
| **Expert** | 需要归因/根因 ("为什么…下降"/"找出异常原因") 或跨域 ≥3 域 | 全部四个 KB + 反思驱动的二次定向检索 | Retrieval + SQL + **Reflect 协商循环** | ~12s / 45s |

**升级机制**：Simple/Medium 的 SQL 执行失败（报错或结果空）时不做 Reflect 反思，直接升级一档重新走完整流程——这是一种**廉价的元反思**，避免在低复杂度模式上叠加昂贵的协商循环。失败升级最多发生一次，不会循环触发（Expert 不会再升级）。

---

## 3. 四层知识库与 Background Agent

第 2 章描述了 Serving Agent **怎么用**这些知识库；这一章描述四个 KB **本身长什么样**——存什么、怎么组织、谁来维护。Background Agent 作为系统的自我进化引擎，统一负责四个 KB 的持续维护和质量提升。

四个 KB 的全景一表：

| KB | 角色 | 数据来源 | 组织形式 | 维护频率 | 访问方式 |
|---|---|---|---|---|---|
| **Schema** | Agent 看到数据的唯一窗口 | 业务方+数据团队编写，Doris `INFORMATION_SCHEMA` 校准结构 | 按业务域分目录，每域一份 DOMAIN.md + 每张表一个 md 卡片 + 域级 RULES.md + 公共维度表卡片 | 每小时同步结构 + 人工编辑业务含义 | 层级化 markdown 加载（DOMAIN.md → 表卡片 → 维度/规则） |
| **Experience** | 历史成功查询的可复用记忆 | Serving Agent 执行成功后自动写入 | 单条 `query → SQL` 记录 | 实时 | 向量 + BM25 混合检索，**Agent 自主决定是否注入** |
| **FewShot** | SQL 风格基线的精选教科书 | Experience 自动晋升候选 + 人工编写 | 精选 `query → SQL` 三元组（<50 条） | 周级（人工审核） | 固定 3 槽位注入 SQL Agent prompt |
| **BusinessRule** | 跨表业务指标的权威定义 | 业务方+数据团队人工编写 | 按指标名键值 + 关键词倒排索引（别名 → 规则 ID） | 按业务变更 | **入口节点**关键词倒排精确匹配 |

**一条贯穿四个 KB 的设计思路：访问方式必须与知识性质对齐。** 表结构与选表优先级是分层领域知识 → 按文档目录层级加载；指标公式需要权威唯一且必须在改写阶段就锁定 → 入口节点精确匹配；同类历史查询可模糊关联 → 向量+BM25 检索。把它们硬塞进同一个 RAG 框架是档次最低的简化。

> Doris 方言差异（如 `DATE_FORMAT` 占位符、不支持 `LATERAL VIEW EXPLODE` 等）只有 5–10 条全局规则，直接预置在 SQL Agent 的 system prompt 里，不再作为独立 KB——比方言差异重要 10 倍的是**每张表的分区分桶策略**，那部分作为 Schema 卡片的固定一节随表加载。

---

### 3.1 Schema KB — Agent 的"数据地图"

**定位**：Schema KB 是 Serving Agent 唯一的"看见数据"的窗口。Doris 上有数千张表，但 SQL Agent 不直接接触 `INFORMATION_SCHEMA`——所有关于"有哪些表 / 字段叫什么 / 怎么 JOIN / 分区怎么裁剪"的知识，都通过这个 KB 暴露。

**存储形态**：按业务域分目录，每个域目录下放一份 `DOMAIN.md`（域内选表路由）+ 一个 `tables/` 子目录（每张表一份 md 卡片）+ 可选的 `RULES.md`（域内特殊口径规则）。公共维度表统一放到 `common/dim/` 下，被多个域复用。

```
schema_kb/
├── driving/                       # 行车场景：秒级遥测 + 行车特征/事件汇总
│   ├── DOMAIN.md                 # 选表路由：问题类型 → 推荐表 + 优先级链
│   ├── RULES.md                  # 域内特殊口径（按需读取）
│   └── tables/
│       ├── drive_sec_telemetry.md     # 行车秒级原表
│       ├── drive_event_summary.md     # 急刹/急加速/急转向事件汇总
│       └── ...
├── parking/                       # 泊车场景：秒级遥测 + 单次 session 汇总
│   ├── DOMAIN.md
│   └── tables/
│       ├── parking_sec_telemetry.md
│       ├── parking_session_summary.md # 单次泊车耗时/成功标志/参数
│       └── ...
├── obstacle/                      # 障碍物感知（行车/泊车场景共用）
│   ├── DOMAIN.md
│   └── tables/
│       ├── obstacle_frame.md          # 帧级障碍物位置/类别/置信度
│       └── obstacle_event_agg.md      # 漏报/误报事件汇总
├── derived/                       # 基于秒级加工的派生宽表与特征表
│   └── ...
├── common/
│   └── dim/                       # 公共维度表卡片（被多个域 JOIN）
│       ├── vehicle_dim.md
│       └── ...
└── ...                            # 随业务扩展继续加（OTA 升级日志、车型质检...）
```

**为什么按域拆分**：业务域边界来自数据团队的现有划分，每域 50–100 张表是可枚举规模。同一域内的字段命名、口径约定、JOIN 习惯高度一致，把"域路由"做成确定性规则（用户提到"泊入耗时"必然落到 parking 域、提到"急刹"落到 driving 或 derived 域）能消除大量跨域歧义，比单纯靠 embedding 在数百张表里相似度排序稳得多。**域数量是开放的**——新增一个业务场景只需新建一个目录、写一份 `DOMAIN.md`，路由表里加一条规则即可，架构层无需改动。

**跨域查询的处理**：用户也会问"对比急刹车事件（driving 域）与同期障碍物漏报情况（obstacle 域）"这类跨域问题。路由层支持**多域命中（上限 3 个域）**，依次加载各域的 `DOMAIN.md` 与候选卡片，由 SQL Agent 决定 JOIN 路径（通常用 `vehicle_id + 时间窗`关联）。如果路由层判定"跨域过深"（≥4 域，或域间无可信关联键），直接降级为澄清——把问题拆成两个独立查询让用户确认，避免生成"看起来合理但口径混乱"的 SQL。

**为什么走层级化 markdown 加载而非纯 RAG**：Schema 查找是推理任务——"查某车型上周急刹车多不多"意味着要选事件汇总表（不是秒级原表），并按 `vehicle_model + 时间窗`聚合。Embedding 无法推理粒度匹配与 JOIN 路径。基于 50 条人工标注的多表测试集，早期纯 embedding 方案 Recall@5 约 35%（典型错误是把"急刹车次数"召回到秒级原表），改为"域路由 + 按层级阅读 DOMAIN.md / 表卡片"后 Recall@final 提升到 90%+ 区间（具体数字随测试集扩充会变化，仅作量级参考）。

**单表 md 卡片的 6 节结构**：

| 节 | 内容 | 维护方 |
|---|---|---|
| **S1 表元数据** | 全名、数仓层级（ODS/DWD/DWS/ADS）、粒度、Owner、更新频率、出数时间 | 自动从 Doris 校准 |
| **S2 分区与分桶策略** | `PARTITION BY` 字段+格式、`DISTRIBUTED BY HASH` 桶字段与桶数、是否动态分区、典型分区裁剪示例 | 自动从 Doris 校准 |
| **S3 字段列表** | 每字段标注 `KEY` / `DIM` / `IDX` 前缀 + 类型 + 中文注释 | 自动结构 + 人工补注释 |
| **S4 业务含义与适用场景** | 这张表回答什么类型的问题、不适合什么场景（避免选错表） | 人工撰写 |
| **S5 关联方式** | 与维度表 / 其他事实表的 JOIN 键、关系类型（1:N / N:1） | 人工撰写 + 自动校验 |
| **S6 SQL 模板** | 2-3 个高频查询的参考 SQL（含分区裁剪示范） | 人工撰写 |

> **为什么 S2 单独成节而非合并到字段注释**：Doris 上未做分区裁剪等同于全表扫描，是 OLAP 性能崩盘的头号原因。把分区/分桶信息提到与字段并列的位置、并在 S6 模板里强制示范，比塞进字段注释里指望 LLM 自己发现要可靠 10 倍。SQL Agent 的 system prompt 也硬性要求生成的 SQL 必须命中分区，否则触发 Reflect Agent 反馈。

**文档自身就是"路由表"**：这是 Schema KB 设计上和"把文档当被检索语料"最大的区别。我们刻意让上层文档承担"告诉 Retrieval Agent 下一步去读什么"的责任——`DOMAIN.md` 列出本域可用表、写明每类问题该用哪张表、明确"什么时候要降级到 DWS 层"，表卡片 S5 节直接写"按车型分组请 JOIN `common/dim/vehicle_dim`"。Retrieval Agent 只需要"读完上一份文档、按其中的指引选下一份"，决策点是收敛的、跳转目标是 owner 审核过的，不依赖检索召回的相似度排名。

完整加载示例（用户问"上周各车型急刹车次数"）：

```
入口 features.needs_aggregation/needs_multi_table = true
     │
     ▼ (确定性域路由)
读 driving/DOMAIN.md
     │   命中规则："急刹车类问题 → drive_event_summary（事件汇总表）
     │            禁止用 drive_sec_telemetry 自己卡阈值"
     ▼
读 driving/tables/drive_event_summary.md（完整 6 节卡片，~80 行）
     │   S5 节："按车型分组需 JOIN common/dim/vehicle_dim"
     │   S4 节：本表确认适用于本问题（不指向兄弟表）
     ▼
读 common/dim/vehicle_dim.md（维度表卡片）
     │   schema_context 完成
     ▼
SQL Agent 进场
```

整条路径只读了 3 份文档（DOMAIN.md + 主表卡片 + 维度卡片），累计 200–300 行，且每一跳的依据都能被反向追问 ——"为什么读了 `drive_event_summary` 而不是 `drive_sec_telemetry`？" 答案就在 DOMAIN.md 的某一行，不是模型自由发挥。

**为什么 JOIN 关系不做成独立 tool（如 `find_related_tables`）**：因为它已经写在每张表卡片的 S5 节里，是表 owner 在编写文档时显式审核过的关联路径。tool 形式意味着"由模型来发起一次查询"，结果可能包含多条无关候选 JOIN（噪音）；文档形式是"上一步的产出直接指向下一步"，是 owner 标注过的最佳路径（信号）。Schema KB 的设计哲学是：能写在文档里的指引，就不要降级成 tool 调用。

**Background 维护**：
- 每小时：拉取 Doris `INFORMATION_SCHEMA` 校准 S1/S2/S3 三节——结构差异自动写入，**分区策略变更触发高优先级告警**（影响所有引用该表的 SQL 模板）
- 每天：数据质量扫描（关键表 null 率、行数趋势、时间戳新鲜度），异常则在 S1 标记该表为"数据不可信"并告警
- S4/S5/S6 三节为人工撰写，Background 仅做引用校验（如 S5 中提到的 JOIN 键是否仍存在于 S3、S6 模板能否通过 EXPLAIN）

---

### 3.2 Experience KB — 历史成功查询的可复用记忆

**定位**：系统每跑出一条成功的 SQL，都会自动落到这里。它是一个**自我积累的"做过的题库"**——同类问题再来时，可以直接复用，也可以作为参考。

**存储形态**：`(rewritten_query, SQL, 执行结果摘要, verified, hit_count, last_hit_at)`

**示例条目**：
```
query:    "对比上周各车型的急刹车事件总次数"
sql:      "SELECT v.model_name, COUNT(*) AS hard_brake_cnt
           FROM driving.drive_event_summary e
           JOIN dim.vehicle_dim v ON e.vehicle_id = v.vehicle_id
           WHERE e.event_type = 'HARD_BRAKE'
             AND e.event_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
             AND e.event_date <  CURDATE()
           GROUP BY v.model_name
           ORDER BY hard_brake_cnt DESC"
summary:  "返回 6 行，6 个车型上周的急刹车总次数"
verified: true
hit_count: 7
```

**检索方式**：ChromaDB 向量检索（bge-m3 dense 1024 维）+ `rank_bm25` 关键词检索，RRF 融合后取 Top-K。**注入决策由 Retrieval Agent 根据分数与分布自主判断，详见 2.3 节 b)**——核心原则是 0.7 以下不注入而非强行作为 few-shot，避免低分历史误导 SQL Agent。

**Background 维护**：
- Serving Agent 每次成功执行后写入新条目（初始 unverified）
- 验证晋升：被不同 session 复用且执行成功累计 ≥ 3 次 → verified → hit_count ≥ 5 → 成为 FewShot KB 候选（需人工审核后入库）
- 清洗：连续 21 天未被成功复用 + unverified 的条目删除（新条目有 7 天宽限期）

> "成功复用"的判定：SQL 执行成功 + 结果非空 + Background 事后校验通过即算。我们不引入用户主观反馈——对非技术用户而言系统是黑盒，很难获得可靠的显式反馈信号，强行让用户标"对/错"会引入更大噪音。

---

### 3.3 FewShot KB — 风格基线的精选教科书

**定位**：少而精的人工审核示范，给 SQL Agent 提供**风格基线**（什么样的 SQL 是"好"的写法）。与 Experience KB 的关系——Experience 是"做过这道题的具体答案"，FewShot 是"通用的好答案模板"。

**存储形态**：`(prompt, sql, note)` 的精选三元组，规模 < 50 条。

**与 Experience KB 的关键区别**：

| 维度 | FewShot KB | Experience KB |
|---|---|---|
| 规模 | 少（<50，人工精选） | 多（千级，自动积累） |
| 质量 | 全部人工审核，确保 SQL 最优 | 自动写入，质量参差 |
| 注入策略 | **固定 3 槽位**，每次 SQL 生成都注入（按 query 相关性挑） | **由 Retrieval Agent 决策**，低分时不注入 |
| 角色 | 风格教科书（"应该长这样"） | 同类问题的具体参考（"上次是怎么写的"） |

**示例条目**：
```
prompt:  "查询上周各城市车队的总行驶里程"
sql:     "SELECT v.city, SUM(d.mileage_km) AS total_km
          FROM driving.drive_daily_summary d
          JOIN dim.vehicle_dim v ON d.vehicle_id = v.vehicle_id
          WHERE d.stat_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
            AND d.stat_date <  CURDATE()
          GROUP BY v.city
          ORDER BY total_km DESC"
note:    "典型 聚合+时间过滤+维度 JOIN+分组排序 模式；注意走日汇总表而非秒级原表"
```

**Background 维护**：
- 自动晋升候选：Experience KB 中 `hit_count ≥ 5 + verified` 的条目自动生成晋升候选 → 人工审核后入库
- 失效检测：当 Schema 变更导致 FewShot SQL 中的字段/分区写法不再有效时，Background 标记为"待修订"等待人工处理

---

### 3.4 BusinessRule KB — 业务指标定义的权威源

**定位**：所有跨表的业务指标（接管率、急刹车率、泊车成功率…）的**唯一权威定义**。这些指标涉及多张表的字段组合，无法只放在某张 Schema 卡片里——它们需要一个独立的、可被精确命中的定义层。

**存储形态**：以指标名作为 key 的字典，每条包含 `formula / unit / note`。

**示例条目**：
```
metric:  "takeover_rate（接管率）"
formula: "human_takeover_count / total_mileage_km * 1000"
unit:    "次/千公里"
note:    "分母必须用行驶总里程，不是时长；只统计 event_type='HUMAN_TAKEOVER'，
         排除 SYSTEM_TAKEOVER 与 PASSIVE_DISENGAGE"

metric:  "hard_brake_rate（急刹车率）"
formula: "hard_brake_count / total_mileage_km * 100"
unit:    "次/百公里"
note:    "急刹车定义为 drive_event_summary 中 event_type='HARD_BRAKE'，
         即减速度 > 4 m/s² 持续 ≥ 0.3s。不要直接拿秒级原表自己卡阈值，
         那样会和事件汇总口径不一致"

metric:  "parking_success_rate（自动泊车成功率）"
formula: "success_session_count / total_session_count"
unit:    "%"
note:    "分母只算用户主动发起的泊车 session（exclude 系统自检），
         分子要求 parking_session_summary.result='SUCCESS' 且无中途接管"
```

**访问方式与时机**：**入口节点的关键词倒排精确匹配**（指标名/别名 → 规则 ID → 完整定义），不走向量检索。维护一份倒排索引（如 `急刹/急刹车/急刹车率/急刹车次数 → hard_brake_count`），对 raw_query 做确定性子串匹配——无 LLM 参与匹配过程，命中即取完整规则随 raw_query 一起进入入口节点的 Tier3 prompt（参见 2.2 节）。

**为什么必须在入口注入而不是 SQL 生成前注入**：业务指标的口径是改写阶段就必须知道的——"急刹车"对应 `hard_brake_count` 还是 `hard_brake_rate`（一个分母是里程一个不是），决定了改写后 query 的形态、进而决定下游 Schema 检索的选表方向。如果留到 SQL Agent 临生成前才取规则，改写阶段拿到的只是模糊词，下游 Experience 检索命中的是模糊词的相似度，整条链路从根上就掉一档准确率。**公式是精确知识，且口径必须先于检索消解**——这两点共同决定了 BusinessRule 既不走向量、也不放在 Retrieval 阶段。

**Background 维护**：
- 每周分析：扫描近期生成的 SQL 中涉及指标计算的部分，对比 BusinessRule KB 中的公式定义，发现不一致则告警（避免 LLM 偷偷用了错误公式而没人知道）
- 覆盖率缺口检测：新指标在查询中频繁出现但 KB 里没有定义 → 自动列入"待补充"清单，提醒数据团队 owner 撰写

---

### 3.5 混合检索实现

Experience KB 和 FewShot KB 的检索均使用此方案：ChromaDB 负责 embedding 向量检索（bge-m3），`rank_bm25` Python 库负责关键词检索（基于倒排索引），两路结果通过 Reciprocal Rank Fusion (RRF) 合并排序：

```
最终分数 = 1/(k + rank_vector) + 1/(k + rank_bm25)，k=60
```

---

### 3.6 Background Agent 附加职责

> **命名约定澄清**：Background "Agent" 实质是一个**带 LLM 能力的批处理任务系统**——大部分任务（DDL 同步、命中率统计、版本切换）是确定性脚本，仅在挖掘新规则、生成测试用例时调用 LLM。叫 "Agent" 是为了与 Serving Agent 对仗，不要理解成持续运行的对话式智能体。

以 K8s Deployment 单副本部署，APScheduler 触发各类定时任务，互斥锁保证同一任务不并发执行。

**KB 并发安全**：Background 重写 KB 内容时，Serving 可能正在读。所有 KB 以 **Git 版本管理 + 原子切换**隔离读写——Background 把新版本写入 `kb_v{N+1}/`，校验通过后原子更新软链接 `kb_current → kb_v{N+1}`；Serving 在每个查询开始时 snapshot 当前 `kb_current` 版本号，整个查询周期内只读该版本，避免读到半成品。回滚把软链接指回旧版本即可。

**中间表治理（人工 confirm 流程）**：分析近 30 天查询日志中的 SQL 模式，自动产出治理建议：

- 同一组 GROUP BY + 聚合函数被多个查询反复使用 → 建议创建物化中间表
- 复杂多表 JOIN 路径被频繁命中 → 建议创建宽表
- 中间表连续 30 天无查询命中 → 建议下线
- 每天早上生成建议清单推送给数据开发工程师

> **Background 不自动执行 DDL，决策权在数据团队**。这条边界很重要——自动化越界改 DDL 是事故的高发区。

**评测与挖掘**（详细评测系统见 4.4 节）：
- 每日全量 eval 对比 rolling baseline，回归超阈值告警
- 成功率 < 70% 的查询模式自动生成相似测试用例 → 人工审核 → 入 Golden Set
- 每周挖掘高频需求模式推送产品/开发，可转化为前端固定功能

> **一个跨越 Serving 与 Background 的观察**：LangSmith 里每条 trace 同时承担两个身份——对用户是答案的可追溯凭据（哪个节点、读了哪份文档、生成了哪条 SQL），对 Background 是挖掘原料（失败 trace → 表卡片缺漏 / Golden Set 候选 / FewShot 晋升提名）。Serving 跑出来的 trace 不用做额外加工就能直接喂给 Background，**一次执行 = 一次答案 + 一份运维素材**——这是把 LangGraph 选作编排底座最大的副产品收益。

---

## 4. 工程关键设计

### 4.1 Context Engineering：Prompt 的动态组装

每次 LLM 调用前，系统按 **Write → Select → Compress** 流程动态组装 Context，而非使用固定 Prompt。SQL Agent 是 token 预算最紧的节点，下面以它为例：

| 组成 | 预算 | 说明 |
|---|---:|---|
| `system` + Doris 方言规则 | ~1,500 | 固定前缀（含 5–10 条方言全局规则），命中 Prompt Cache |
| Schema 表卡片 | ~3,500 | Retrieval Agent 层级阅读后选定的 1–2 张表卡片（含 S2 分区策略、S6 SQL 模板） |
| BusinessRule 命中条目 | ~500 | 由入口节点写入 state 后透传，不再二次查询 |
| Experience 强参考 | 0 ~ 2,500 | 由 Retrieval Agent 决定是否注入；低分时为 0 |
| FewShot 固定 3 条 | ~2,000 | 风格基线，每次都注入 |
| 改写 query + `feedback_history` | ~500 | — |
| Output 预留 | ~5,000 | — |
| **典型合计** | **~13,500 ~ 15,500** | 不同 query 浮动 ±2K |

**两层 Prompt Caching**：(a) `system` + 方言规则为所有同模型请求的公共前缀（cache key = Tier+模型）；(b) 同一 session 内复用同一张表卡片时也命中前缀缓存。两层叠加在高 QPS 时显著减少重复推理。

**Structured Output 兜底链**：Function Calling → Pydantic 校验失败则 temperature+0.1 重试 → 正则抽取 → 标记错误返回 fallback。这套兜底链是把"模型偶尔吐错格式"这件事从致命异常降级为可观测的降级路径。

### 4.2 LLM 分层

不同节点的任务复杂度差异巨大——入口节点的特征提取只需要识别几个布尔字段，SQL Agent 要在长上下文中生成正确语法且匹配口径的 SQL，Reflect Agent 要做语义层的端到端校验。把它们用同一个模型承载是最贵也最不可控的做法。

| Tier | 用途 | 首选 | 备选 |
|------|------|------|------|
| **Tier1** | 深度推理 / 归因 / 质量评估（Reflect Agent + Analysis） | Claude Sonnet 4.6 | GPT-5 |
| **Tier2** | SQL 生成 / 结构化输出（SQL Agent） | Gemini 3.0 Flash | Claude Sonnet 4.6 |
| **Tier3** | 查询改写 + 特征提取 / 轻量分类 | Gemini 3.0 Flash | Claude Haiku 4.5 |

> Tier2 和 Tier3 看似可以合并（同一基础模型），但它们的 prompt 形态完全不同：Tier3 的 prompt 短而轻，对延迟敏感；Tier2 的 prompt 长（~12K，含表卡片+Experience+FewShot+BusinessRule），对推理稳定性敏感。在分层概念上分开维护更清晰。

每 Tier 至少接两家供应商，故障时自动切换（监听 429/5xx），避免单点 API 抖动拖垮整个服务。整体推理预算靠"三级路由分流 + Experience 高分复用 + Prompt Caching 共享前缀"三件事兜底，单条查询超预算时强制降级 Tier 直接输出已有结果。

### 4.3 记忆系统

系统**只保留短期会话记忆**，不做长期 per-user 画像。

| 层 | 存储 | 隔离 | 技术点 |
|----|------|------|--------|
| **短期会话** | Redis Hash，TTL 30min | Session | 对话上下文（最近 N 轮 Q+A） + 本轮检索缓存，多副本 Serving 共享 |

**关键用法——多轮追问的上下文继承**：用户问"上周车队总里程"后追问"按城市拆解"，单看追问是不完整的。入口节点在改写前读取本 session 最近 2 轮 Q+A，把追问补全为"上周车队总里程按城市拆解"再走路由。补全只在追问明显依赖上下文（无主语、有指示代词、问题极短）时触发，避免把无关历史污染当前查询。

**为什么不做长期 per-user 画像**：早期版本设计过"高频表排序"和"用户复杂度分布作为 router few-shot"，实测下来 ROI 偏低——(1) 表选择已由 Schema KB 卡片 + 域路由确定，画像 ranking 改不了召回结果；(2) 不同用户的查询模式差异主要由角色决定（运营 vs 算法），而角色信息已经体现在 RBAC 权限里。与其维护一套per-user JSON、还要处理冷启动、与 RBAC 重叠等问题，不如把这部分需求下推到知识库本身（用 RBAC 控制可见表，用 Experience KB 学习全局查询模式）。**这是设计上主动剪掉的功能，不是没做完。**

### 4.4 评测与质量保障

**离线评测**：200 条 Golden Set（人工标注 + 生产脱敏 + Background 自动生成经审核），按当前已接入的业务域均匀分布（新增域时同步补充对应样本），每月轮换 20%（40 条）保持覆盖新业务模式。PR 合并前跑增量 eval，回归 > 2pp 阻断；每日全量 eval 写入 Grafana 对比 rolling baseline。**目标随上线后真实查询持续扩充到 500+**，让 Expert 模式和长尾域也有足够样本。

**在线质量**：每日抽样用 Tier1 做 LLM-as-Judge 打分（准确度/忠实度/简洁度）；固定 golden query 每日跑一遍检测输出漂移。

**A/B 实验**：hash(user_id) 确定性分流，可实验 Prompt 版本、模型选型、路由阈值。晋升条件：≥30 样本 + t-test p<0.05 + 绝对提升 ≥ 2pp。Expert 模式（20% 流量 = 6,000 次/月）的实验通常 1-2 周即可积累足够样本。

### 4.5 安全与权限

安全作为基础能力嵌入流程各环节，而非独立模块：

- **SQL 白名单**：sqlparse AST 分析，仅放行 SELECT；禁止 INTO OUTFILE / UNION 注入 / 跨库 JOIN 等敏感操作；子查询深度 ≤ 3；强制 LIMIT 上限（默认 10,000 行）
- **表级 RBAC**：Retrieval 阶段根据用户角色过滤无权限的表——LLM 根本看不到这些表的存在，从源头消除越权（也避免了幻觉调用 → 越权失败的奇怪报错）
- **幻觉拦截**：SQL 中引用的表/字段与 Schema KB 全集交叉校验，不存在则拒绝执行并返回错误说明
- **Prompt 注入防护**：用户输入只进入 `raw_query` 字段并在 prompt 中用明确分隔符（`<<<USER_INPUT>>>...<<<END>>>`）包裹；任何 system prompt 中"忽略上述指令"类越权语句被结构化输出层拒识（Function Calling 的 schema 不允许返回 system 字段）
- **PII 脱敏**：自动驾驶数据涉及多类敏感信息，输出阶段正则掩码——
  - 个人标识：手机号、身份证、车牌、驾驶员/乘员姓名
  - **GPS 坐标**：经纬度精度截断到小数点后 2 位（约 1km 网格），原始米级精度仅对持有 `geo_raw` 权限的算法/合规角色可见
  - **VIN 码**：仅展示后 4 位 + 哈希前缀，避免外部对接时反查整车
  - 车队级 / 城市级聚合数据不脱敏，单车数据按角色脱敏

---

## 5. 核心设计原则

前几章的工程决策不是孤立的，它们背后是五条贯穿全栈的元规则。集中列出，既是对前文设计意图的回顾，也是后续模块接入与权衡的判断依据。

**原则一：复杂度匹配优于一刀切。** 大多数取数查询其实很简单——"上周车队总里程"这类问题不需要 Reflect Agent 反复评估，也不需要把所有 KB 都灌进 prompt。系统拆为 Simple/Medium/Expert 三档，让简单问题走简单路径、复杂归因走完整协商。路由本身不依赖 LLM 给的浮点分数，而是基于 Tier3 LLM 提取的结构化特征（是否聚合/对比/归因/跨域）+ 确定性映射规则——可解释、可调试、可定向修正。**给简单问题做"过度推理"不是质量保障，是噪音引入**：Reflect Agent 在简单查询上反而容易过度纠正出错。

**原则二：确定性优于模糊性。** Schema 走层级化文档加载（DOMAIN.md → 表卡片）而非 embedding，BusinessRule 在**入口节点**走关键词倒排精确匹配，SQL 安全走 AST 白名单——这些可调试、可追溯的环节不交给模型概率输出。一个早期翻车的真实模式是**粒度错配**：用户问"上周各车型急刹车次数"，V0 纯 embedding 把"急刹车"召回到秒级遥测表 `drive_sec_telemetry`（里面有 `brake_force` 字段），而正确表是事件汇总表 `drive_event_summary`。两张表在向量空间相邻，但前者是"每秒一帧"、后者是"一次完整减速事件"，粒度差三个数量级——LLM 拿到秒级表后要么自己卡阈值聚合（口径与官方不符），要么生成扫描数十亿行的灾难 SQL。改成"入口节点 BusinessRule 命中锁定口径 → 域路由 → 读 DOMAIN.md → 拉表卡片"后，DOMAIN.md 与 S4 业务含义节都明确写"急刹车统计请用 drive_event_summary，不要在秒级原表卡阈值"，类似失败在改写阶段就被消除，根本走不到 Retrieval。把模型用在它擅长的事上（自然语言理解、灵活推理），把规则用在规则擅长的事上（精确分类、粒度判定、JOIN 路径、SQL 合法性）。

**原则三：Context 按需组装优于全量灌入。** 上下文窗口是稀缺资源，把 Schema、Experience、FewShot、BusinessRule 全部塞进 prompt 不仅超 Token，还会让注意力被噪音稀释。系统从三个方向分别压缩：Schema 走 LangGraph 子图按"域 → DOMAIN.md → 表卡片 → 维度/规则"逐节点下钻，BusinessRule 在入口节点按指标关键词倒排精确取，Experience/FewShot 走 Top-K 注入；再叠 Prompt Caching 共享前缀（`system` + 方言规则）压住重复开销，单次调用的有效 token 稳定控制在 15K 左右。这种组装方式的另一面是**`schema_context` 同时也是这次查询的审计凭据**——它记录了实际进入了哪些子图节点、读了哪些文档、解析出了哪些字段，业务方质疑口径时把它原样摆出来就能回答"为什么用这张表、为什么这么 JOIN"，不用再去复盘 LLM 的思考链。

**原则四：Agent 间协商优于单 Agent 重试。** Expert 模式的核心技术不是"把 SQL 生成 prompt 写得更长"，而是引入独立的 Reflect Agent 评估结果质量，通过 `feedback_history` 与 SQL Agent 协商迭代。多 Agent 各司其职、反馈结构化（错误类型、缺失维度、建议修改方向），远比单 Agent 在同一上下文里反复 retry 更稳定，也更容易归因失败属于"检索不全"还是"SQL 生成偏差"。

**原则五：自动化辅助 + 人工把关 = 可控演进。** Experience 自动写入和晋升，但晋升为 FewShot 需要人工审核；Schema 表卡片的 S1/S2/S3（结构、分区、字段）由 Background 自动校准 Doris，但 S4/S5/S6（业务含义、JOIN、SQL 模板）由数据团队人工撰写；中间表治理只生成建议，DDL 决策权始终在数据团队。系统能自我进化，但所有"会影响生产或被反复引用的固化知识"都保留人类否决权——自动化负责发现与提案，人类负责承担与拍板。

---

## 6. 限制与未来方向

坦率列出未解决的问题，比堆砌已完成的特性更能反映系统当前的位置。

**一、新业务接入的冷启动。** Experience KB 依赖累积才有高命中率，FewShot KB 依赖 Experience 晋升或人工编写。一个全新接入的业务场景（比如新增"OTA 升级日志"域），首月查询基本走完整 Schema 探索 + LLM 生成，延迟和准确率都不如稳态。短期方案是接入时邀请该业务的数据工程师预填 10–20 条种子 FewShot + 完整的 DOMAIN.md；长期看跨域指标相似度迁移机制（让相邻域的经验反哺新域）值得探索，但 ROI 待验证。

**二、KB 间引用关系仍隐式。** BusinessRule 公式引用 Schema 字段、FewShot SQL 引用表名与字段、Schema 卡片 S6 模板跨表引用。Background 目前只能做单跳校验（如 S5 JOIN 键是否在 S3 字段中），跨 KB 的传递依赖（BusinessRule → Schema → FewShot）仍依赖人工 review。计划引入轻量知识图谱显式标记跨 KB 依赖边，让 Schema 变更（特别是分区策略调整或字段重命名）能自动触发下游影响评估。这是把已隐式存在的引用关系显式化，不是修补缺陷。

**三、中间表治理是开环。** Background 能精准识别热点 GROUP BY 与重复 JOIN，但建议清单到 DDL 落地仍需数据团队手动执行。下一步计划是接入审批流——工程师 confirm 后 Background 自动创建/下线物化表，把"发现 → 提议 → 落地"链路从天级压到分钟级，同时保留原则五要求的人工 confirm 关卡。

**四、端到端用户体感评测尚未建立。** 当前离线 eval 聚焦 SQL 准确率与执行成功率，但用户的真实体感还包括回答清晰度、口径解释的可理解性、澄清交互是否自然。计划在 LLM-as-Judge 之外引入小样本真人盲评，校准自动评分的偏差——尤其是在长尾业务场景上自动评分往往过于宽松。

> 这套系统真正难做对的不是任何单点技术，而是**把多 Agent 协商、异构知识访问、自动化与人工边界同时塞进一套可观测的状态机里**——让 Reflect 的反馈能定向回流到 SQL Agent、让 Schema 子图的每一跳能被审计、让 Background 挖掘出的提案能进生产但不越权改 DDL。这三件事任何一件单独做都不难，难的是它们必须共用同一套 state、同一套 trace、同一套人机边界，模型进步并不会让这套"接缝工程"自动变简单。
