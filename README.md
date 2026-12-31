# Papertrade × Hyperliquid Monitor

> **已冻结，不再更新维护。** 页面全部数据停在 2026-12-23 18:24:05（新加坡时间），这是所有来源都正常的最后一分钟；之后官方汇总接口改了结构，采集器读不出供应、LP、金库和分红。
>
> - 页面只读 `public/frozen/*.json`，由 `scripts/build-frozen.mjs` 一次性生成。冻结时间和区块写在 `src/freeze.mjs`。
> - 页面样式写在 `public/index.html` 里：`board-style` 标记之间的样式和图表代码由看板共用样式生成，不要直接改；`public/fonts/` 是裁剪过的 IBM Plex，按 OFL 授权改名为 Board Sans / Board Mono，许可证在同目录。
> - 页脚浏览量用作者 blog 的 GoatCounter 站点 `bibi45`（`public/views.js`；`public/goatcounter.js` 是官方脚本原样，ISC 许可）。这是页面唯一的外部请求，和行情数据无关；只在作者的线上网址计数，fork 后请换成自己的站点和网址，或删掉。
> - Cron 已清空，Worker 没有定时任务；`/api/*` 只返回冻结时间点及以前的数据（`/api/archive` 除外，它返回 D1 里仍保留的全部原始行，含冻结后到停采前的；D1 只留近 14 天分钟数据，更早的是每小时一行）。
> - 2026-10-11 至 11-08 缺失的 BTC/ETH 价格用早先保存的 Hyperliquid 15 分钟 K 线补回；同期 LP、金库和持仓来自归档仓库里的链上补录。
> - 下文描述的是冻结前的采集方式，留作记录；`npm run cloud:verify` 检查的是实时采集，冻结后不适用。

只读网站、终端采集器与对冲成本计算器。预算默认 Paper 1000 USDC，HL 对冲保证金另计。不会连接钱包、签名或者提交订单。

页面默认英文，右上角可切换中文 / English；选择保存在浏览器本地，切换会刷新页面。`?lang=en` 或 `?lang=zh` 可直接选择语言，也能在本地存储被禁用时切换。两种语言使用相同数据和计算，展示缓存按语言独立保存；时间统一使用新加坡时区，CSV 原始字段不随页面语言变化。

线上地址：[papertrade-monitor.papertrade-monitor.workers.dev](https://papertrade-monitor.papertrade-monitor.workers.dev/)。[页面代码](https://github.com/bibi45c/papertrade-monitor)与 [1 分钟历史数据归档](https://github.com/bibi45c/papertrade-monitor-data)均为公开仓库。部分时间段数据不完整，请结合归档清单中的缺口与来源状态判断。

## 数据存放

| 内容 | 位置 | 持续采集 |
| --- | --- | --- |
| 源码、静态网页、迁移、检查 | GitHub 仓库 | 不保存运行数据 |
| 云端历史 | Cloudflare D1，`snapshots` 表 | Worker Cron 每分钟一次，关电脑也继续 |
| 云端实时行情 | Worker 读取公开 API，边缘缓存 8 秒 | 打开网页每 10 秒刷新，不因访客刷新写入历史 |
| 本地网页历史 | `data/history.sqlite` | `npm run dev` 启动期间每分钟记录 |
| 终端原始记录 | `data/monitor.jsonl` | `npm run monitor` 每 15 秒记录 |
| 自定义参数 | 浏览器当前页面内存 | 不上传个人仓位、资金或钱包信息 |

每分钟最多一条历史记录。D1 只是近期缓存（免费版单库 500MB，2026-10-27 曾写满导致停写）：分钟明细保留 14 天，更早的每个 UTC 小时只留第一条、保留到 90 天，每天 UTC 00:17 清理；完整分钟数据由首尔服务器每 15 分钟拉取 `/api/archive` 写入 [papertrade-monitor-data](https://github.com/bibi45c/papertrade-monitor-data)，每天推送一次。分钟行只存治理摘要（不含 `recentEvents`、`gaps` 和批次明细；排程操作只留全部待执行的和最近 20 条已结束的简要记录，`gov_operations` 按此计数），完整治理状态在 `auxiliary_state`。JSON 接口带 `Access-Control-Allow-Origin: *`，供博客看板跨域读取。历史曲线对长区间按时间桶取最后一条，缺失样本不插值为零。CSV 按 UTC 日期导出，一天最多 1440 条，可导出 14 天内各天的完整明细。数据库没有绑定时会明确显示历史不可用，实时行情仍可查询。

## 已接入指标

- Hyperliquid BTC / ETH：买一、卖一、订单簿深度、标记价、预言机价、资金费、数量精度、最大杠杆、保证金档位原始数据。停止请求 HYPE 订单簿；MARKET SNAPSHOT 表格已从页面移除，BTC/ETH 底层数据继续用于成本计算和历史存储。
- Paper BTC / ETH：通过 `0x...080e` BBO 预编译读取同一 HyperEVM 区块的报价，使用官方每个市场的价格精度；HYPE 不是当前 Paper 对冲交易市场。
- Paper 协议：TVL、可用 LP、保证金、PAPER 供应、质押、待分配奖励、发行曲线、高水位、累计分红指数、最近一次分配事件、交易开关和最小仓位。
- 兑付队列：总债务、笔数与队首原始信息。全球下单队列：官方 `pressure:current` 公共状态流的等待/已提交笔数、Gas 容量折算、提交压力、前 10 条优先顺序与等待年龄。个人排名未接入；兑付队列为空不等于没有下单等待。
- PAPER 交易市场价尚未核实，显示不可用；铸币成本和分红份额不充当市场价格。
- 盈利路径面板：主屏突出每 1 万枚 PAPER 每小时分红（48 个完整小时、12 小时半衰期）与获取每 1 万枚 PAPER 的当前估算净损耗（默认 Paper 多空对冲、波动 1% 一起平）。优先用实际分红指数，缺口用官方小时收入除以平均质押量估算，明确标注实测/估算及覆盖率。成本使用当前参数，不做历史平均。路径成本比较保留；收入比率、供应增长回本和磨损估算移入折叠详情。HL 对冲保留灰色删除线，单纯方向亏损行移除；回本增长超过 100 倍显示“回本门槛过高（>100 倍）”。[完整口径](docs/profit-path-48h-2026-10-14.md)。

采集修复将分钟核心快照与每 5 分钟的治理、小时统计分开，新增 `0002_auxiliary.sql` 增量迁移；Binance 秒级采集停用，历史字段保留。LP 风险由浏览器推导，新历史快照相应导出字段为空。顺序预览未提供时保留全局执行队列统计，继续阻止手动方案。实现、恢复来源、验收与回滚见 [采集修复说明](docs/collector-reliability-2026-10-14.md)。本地实现通过不代表生产 CPU 问题已解决，部署后仍需观察。

PROFIT PATH 使用浏览器本地缓存：有有效 48 小时窗口时保存展示结果，刷新先显示缓存并标注旧值，再更新小时边界指数与辅助小时统计。缓存按源数据更新时间最多保留 15 分钟，不延长旧数据寿命。缓存只供查看，不恢复历史缺口，也不用于解除手动方案的安全检查；浏览器禁止存储时正常加载在线数据。新版缓存键为 `papertrade:profit-path:v2`，旧版一分钟窗口缓存不复用。

`/api/dividend-history` 是只读小型接口，返回过去 48 小时整点前后两分钟内的 `collected_at`、精确字符串 `reward_accumulator`，以及最新样本；最多 246 行。辅助状态保留最近 49 条小时统计，以取得 48 个完整小时；分钟原始快照仅保留最近 8 条辅助小时数据，避免放大每分钟计算和归档体积。`/api/latest`、`/api/live` 的展示视图附加完整辅助状态，原始归档记录不重写。

每个来源标记自己的成功状态、时间和区块。HL context 与 Paper trading 的时间是收到响应的时间；Paper 协议、BBO 和 HL 订单簿有来源时间。数据超过 30 秒、参数落后 30 个区块、兑付队列非空、开平仓被禁止、深度不足或清算距离太近时，阻止复制方案。

交易参数兼容 `schemaVersion: 1` 的旧版 `intake` 四元组和新版 `intakeControls` 三元组（2026-10-15 官方接口实测）。新版未提供全局净 OI 上限，`maximumNetOpenInterest` 保持 `null`，手动方案继续阻止；报价、分红与成本监控可正常更新。未知、混合或不完整结构仍按来源失败处理，不沿用历史限额，也不补写故障期间的交易参数。

下单状态流接收时要求发布不超过 5 秒、链头不超过 15 秒；页面中的快照超过 15 秒则阻止方案。Gas 容量折算超过 3 块、提交压力达到 95%、或者前 10 条最大等待超过 30 秒也阻止复制；这是监控的保守策略，不是协议的成交时间保证。Gas 容量折算不是预计等待秒数；队列预览消失不代表已成交。前 10 条保存动作统计，不保存 intent ID 或钱包地址。

执行队列自动进入原有快照 JSON，无需表结构迁移。历史 API/CSV 在原字段之后增加 `execution_source_at`、`execution_queued`、`execution_submitted`、`execution_capacity_blocks`、`execution_saturation_pct`；旧数据没有这些字段时为 null/空白。研究笔记见 [docs/research](docs/research/00%20Papertrade研究索引.md)。

## 收益模型与限制

先匹配同一币种、相同数量，再考虑价格方向。Paper 的亏损可能铸出 PAPER，HL 相反方向的收益补偿一部分亏损；Paper 的盈利会折扣，HL 相反方向的亏损仍线性发生。不能只用拿到 PAPER 的那个分支判断收益。

- 普通亏损：空兑付队列下，铸币基数是原始损失的 98%；非空时文档规定按完整损失基数。全额硬清算按保证金计算，不能假定 HL 只靠当时线性涨跌就能覆盖损失。
- 盈利：先扣 0.2 bps 死区，再使用官方交易参数计算非线性 impact，最后收 2% 盈利费用。
- HL：用当前订单簿 VWAP 算进场价，退出价偏差使用用户输入预算；开平手续费和按当前小时费率外推的资金费分别列出。
- 默认费率 4.5 bps 是公开基础 Taker 费率假设，未读取你的实际费率。实际 maker / taker、HYPE 折扣、账户成交量、GAS、操作延迟、资金转移费可能改变结果。
- 默认 50% Paper 亏损概率只是用户可修改的试算假设。重复试验平均成本为组合平均亏损除以平均铸币数量，不是经验证的方向概率或收益预测。
- HL 初始保证金显示 `quantity × max(entry, mark) / leverage` 估计值，另需浮亏、维持保证金及保证金档位缓冲；当前仅作资金需求参考，未核实个人账户状态。
- 质押分红指数采用官方 `1e27` 精度。区间分配按指数差乘固定持币量计算，假设该区间始终质押。待分配奖励、已分配、已领取和已提现是不同口径；没有账户领取流水，不能证明个人现金回本。
- 回本外推只在历史分红指数确实增长且观测跨度至少 24 小时后显示，并明确假设未来速度等于观测区间。24 小时是工具的最低观察门槛，也不证明未来收益稳定；启动后的短时分红不能年化为可靠 APY。
- 两腿不可能原子成交；Paper 提交队列、价格移动、触发硬清算和 HL 标记价清算可能留下敞口。手动方案不能保证止损价成交。

默认 1000U、20x、原始止损 100U 的目标名义仓位约 20000U；HL 用 10x 时初始保证金约 2000U，另留缓冲。拿 PAPER 的成本需要用之后真实分红或真实卖出收入覆盖；存入 1000U 保证金不是先亏掉 1000U。

## 本地运行

Node.js >=22；已用 Node v22.20.0 验证。Cloudflare CLI 锁定 Wrangler 4.149.0。

```powershell
npm ci
npm run build
npm run dev
```

打开 `http://127.0.0.1:8787`。服务只监听本机地址。Node 22 的原生 SQLite 仍会显示实验特性提示。

```powershell
npm run monitor
npm run monitor -- --once
npm run check
npm test
npx wrangler deploy --dry-run
```

## Cloudflare 部署

先由账户本人完成 Cloudflare 授权；不要在聊天里粘贴 API token 或密码。登录命令只请求已批准的 `account:read`、`user:read`、`workers_scripts:write`、`d1:write`，Wrangler 另需后台访问以刷新登录；凭据加密保存，密钥放入系统钥匙串。部署接口需要 `workers_scripts:write`，`workers:write` 不能替代。Wrangler 配置中的数据库 ID 是实际创建的本项目 D1，重新运行 setup 会复用它。

```powershell
npm run cf:login
npm run cf:whoami
npm run cloud:setup
npm run deploy
```

`cloud:setup` 根据 `wrangler.jsonc` 中的 `database_name` 创建 D1（默认 `papertrade-monitor`），绑定名 `DB`，区域提示 `apac`，并应用所有待运行迁移，包括 `0002_auxiliary.sql`。生产与本地 SQLite 是两份独立数据；本地样本不会自动上传云端。

部署后检查 `/api/health` 与 `/api/live`；等待至少两个 Cron 周期，再检查 `/api/history` 有持续样本。看到首页或者部署成功不等于后台已持续采集。

新 Cron 最多可能需要 15 分钟传播。若默认网址连接超时，先对比系统 DNS 与 Cloudflare 公共 DNS 的解析；2026-10-10 验收遇到本机解析不一致，使用官方解析地址并正常校验证书后，线上 API 返回 200。不要据此关闭 HTTPS 验证；网站 HTTP 服务状态与访问端 DNS 状态分别排查。

`npm run cloud:verify` 只读验收线上行情、两条以上的新鲜历史记录、CSV 和拒绝 POST。最多等待 15 分钟，每分钟检查一次。如已确认本机解析异常，可运行 `npm run cloud:verify -- --public-dns`；这只为该次请求使用 Cloudflare 公共 DNS，保留域名和 TLS 校验，不修改系统网络设置，不能证明普通浏览器的解析已恢复。

GitHub 检查工作流只运行测试与打包，不保存 Cloudflare OAuth 凭据、不自动发布。可用 Cloudflare 的 GitHub Builds 连接仓库，或在本地使用 `npm run deploy` 发布；连接新的 GitHub 应用需要账户本人授权。

## Fork 后需要修改什么

本地运行不需要交易 API key、钱包私钥或 Cloudflare 凭据；全部市场查询使用公开接口。Fork 不会复制原作者的 D1 数据或 Cloudflare 登录状态。

| 配置 | Fork 后的处理 |
| --- | --- |
| `wrangler.jsonc` 的 `name` | 改成你自己的 Worker 名称，例如 `my-papertrade-monitor`。 |
| `d1_databases[].database_name` | 改成你自己的数据库名称，例如 `my-papertrade-data`。 |
| `d1_databases[].database_id` | **删除原值**；运行 `npm run cloud:setup` 创建你账户下的数据库并写入新 ID。已有数据库则填你自己的 ID。ID 是公开资源标识，不是访问密钥。 |
| `d1_databases[].binding` 和 `assets.binding` | 保留 `DB`、`ASSETS`，代码按这两个名字读取绑定。 |
| `triggers.crons` | 保留两个任务：每分钟核心采集、每 5 分钟辅助采集。治理任务由 cron 字符串分流；修改前同步修改 `src/worker.mjs`。 |
| Cloudflare 账户 | 用你自己的账户执行 `npm run cf:login`，随后 `npm run cf:whoami` 确认。多账户时可在配置中填自己的 `account_id`，不得复用他人的凭据。 |
| 线上验证与恢复脚本 | 设置 `MONITOR_ORIGIN` 为你部署后的 HTTPS 地址；否则默认会查询原作者的网站。 |
| README / `docs/data-archive.md` 中的网址与仓库名 | 改成自己的 Worker 地址、代码仓库及数据仓库地址。 |

Fork 后，在配置中删除原数据库 ID、修改上述名称，再执行：

```powershell
npm ci
npm run check
npm test
npm run cf:login
npm run cf:whoami
npm run cloud:setup
npm run deploy
$env:MONITOR_ORIGIN = 'https://my-papertrade-monitor.YOUR-SUBDOMAIN.workers.dev'
npm run cloud:verify
# 可选：补抓可重建的小时记录与治理日志，仅写入本地 data/recovered/
node scripts/repair-history.mjs
```

请以部署输出的真实 URL 设置 `MONITOR_ORIGIN`。默认域名包含你的 Workers 子域名，仅修改 Worker 名不够。`scripts/publish_github.py` 是原作者首次建仓库的辅助脚本，含原作者仓库名；正常 fork 和部署**不运行它**。GitHub Actions 仅做检查，无需配置 Cloudflare secret。若另外启用部署 CI，请把凭据放入 GitHub/Cloudflare 的 secret 存储，并给最小权限。

若需要独立数据归档，还应单独 fork 数据仓库，按其 README 配置来源 Worker 地址与 Actions 写入权限；仅 fork 本项目不会自动归档到 GitHub。

不要提交 `.env*`、`.dev.vars*`、OAuth 配置、API token、日志或本地数据库。本项目 `.gitignore` 已忽略常用环境文件、`data/`、`.wrangler/` 和日志。公开合约地址、Worker 地址和 D1 ID 不等于密钥；凭据一旦进入 Git 历史，仅删除当前文件无法撤回，需先撤销或轮换凭据。

本仓库当前为私有仓库，fork 需要仓库访问权；本次没有更改可见性。[2026-10-14 凭据检查范围与结果](docs/credential-audit-2026-10-14.md)记录了源码、配置和可达历史的检查。

## 验收和恢复

测试覆盖普通亏损、盈利折扣、硬清算、发行衰减、资金费方向、订单簿深度、数量舍入、旧数据、两种队列未知、状态流过期/失败/超时、Workers WebSocket upgrade、拥堵门槛、交易暂停、记录去重、兼容旧队列历史、CSV 日期与 90 天保留。实盘接口验证不验证下单、余额、钱包领取或盈利能力。

停止后台采集：在 Cloudflare 移除 Cron Trigger；停止本地服务：终止启动 `scripts/server.mjs` 的那个进程。网站可回退到上一 Worker deployment；回退时保留 D1。导出需要的 CSV 或使用 D1 数据库导出后再考虑删除；本项目没有自动删除数据库的操作。

## 官方来源（2026-10-10 核实）

- [Paper 盈亏与铸币](https://docs.papertrade.xyz/#/learn/wins-losses)、[盈利 impact](https://docs.papertrade.xyz/#/how/asymmetric-impact)、[BBO](https://docs.papertrade.xyz/#/how/pricing-bbo)、[队列](https://docs.papertrade.xyz/#/how/solvency-queue)、[发行曲线](https://docs.papertrade.xyz/#/how/mint-curve)。
- Paper 当前前端公开 `/query/protocol/summary`、`/query/protocol/queue-summary`、`/query/protocol/paper/activity`、`/state/trading`，字段和 tuple 来自官方部署页面的公开脚本。这些未版本化接口可能改变；遇到未知 schema 需修复解析器，不能当作零。
- [HL API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)、[手续费](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)、[资金费](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding)、[HyperEVM 预编译](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/interacting-with-hypercore)。
- [Cloudflare 静态网页](https://developers.cloudflare.com/workers/static-assets/)、[D1](https://developers.cloudflare.com/d1/get-started/)、[Cron](https://developers.cloudflare.com/workers/configuration/cron-triggers/)、[免费额度](https://developers.cloudflare.com/d1/platform/pricing/)。每分钟一行约 1440 行/天；索引也计入写入额度，历史查询与访问量也消耗额度。先使用免费计划，未授权升级付费方案。

## 净持仓、金库与链上数据（2026-11-19）

- `/api/exposure?days=14`：只读，从 D1 每 15 分钟取首条快照，返回 BTC/ETH 多空持仓、LP 可用余额、treasury、中间价与交易者浮盈，列顺序与数据仓库 `series/exposure-series.json` 相同。页面用长期序列（首尔服务器每天生成，读 GitHub 原始文件）拼接最近 14 天。
- 采集新增两个只读来源：`tokenomics`（直接读 PaperTokenomics：超额分配阈值 `0xc16017ca()`、平坦区阈值 `lpFlatThresholdUsd()`、`flatRate()`、`tailDecayScaleUsd()`）和 `traderBook`（官方排行榜 `/state/leaderboard/accounts` 全部持仓账户的 `currentUnrealizedPnl` 合计；与接口自身 `trackedOpenNotional` 偏差超过 0.5% 时该分钟记为失败）。
- `0003_reward_index_chain.sql`：快照缺失的整点，由辅助任务按区块读取质押合约累加器 `0x939d6237()` 补入；`/api/dividend-history` 合并时带 `source: 'chain'`，不改写快照。
- 治理补扫先用归档 RPC（`rpc.hyperlend.finance/archive`，每段 5 万块），失败再退回官方节点 1,000 块分段；官方节点读取区块头失败时也用归档 RPC。
- Exchange 合约未验证源码；`lpBankrollAvailable()`、`treasury()`、`0xcb163b03(instrumentId)`（多/空持仓、多/空上限、价格精度）为 2026-11-19 按字节码选择器与官方接口数值比对确认。
