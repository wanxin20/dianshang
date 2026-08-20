# CommercePilot

面向跨境电商的本地 AI Native 运营工作台，覆盖 Amazon、Facebook、eBay、Instagram、Walmart、TikTok、AliExpress、Google、Shopify 独立站和 YouTube 的商品/内容发现、批量采集、竞品情报、Agent 洞察、内容发布与智能客服。

## 页面与能力

| 页面 | 能力 |
| --- | --- |
| `/overview` | 业务总览与模块下钻 |
| `/products` | 自营商品与快照 |
| `/competitors` | 竞品商品、价格和证据质量 |
| `/analysis` | Agent 报告、证据与建议 |
| `/connections` | 十渠道目录；配置入口、品牌、市场、数量和频率 |
| `/sync` | 发现并批量采集、周期监控、批次统计和逐条明细 |
| `/automation`、`/support`、`/tasks`、`/skills`、`/audit` | 发布、客服、调度、能力目录和审计 |

采集链路为：渠道入口 → URL 发现/去重 → 批量详情采集 → 商品/内容标准化 → SQLite → API/UI。单条失败不会中止整个批次。

## 当前真实数据

- SKYWORTH Shopify 独立站：18 个商品，18/18 完成。
- SKYWORTH Walmart：2 个品牌商品；页面推荐位中的 Supersonic、onn、VIZIO 已按竞品重新归类。
- SKYWORTH TikTok Shop：1 个商品，并保存页面展示销量信号。
- SKYWORTH YouTube：1 个频道条目。
- Walmart 核心竞品：TCL、Hisense、Samsung、LG、Sony 各 5 个，共 25 个商品，25/25 完成。
- Amazon/eBay 当前入口返回请求错误或错误页；Facebook/Instagram/Google 被 robots 拦截；AliExpress 当前入口零发现。这些结果保留为真实批次，不生成伪数据。

运行报告：

```powershell
python scripts/channel-data-report.py
```

## 技术结构

- React + Ant Design Pro 管理端：`ui/admin`
- FastAPI 网关：`backend/server.py`
- 渠道编排与持久化：`backend/crawler.py`
- Crawlee/Cheerio：`src/collectors/`、`scripts/crawl-channel.ts`
- 本机 Edge/Chrome：Amazon、eBay、AliExpress、Facebook、Instagram、Google 默认连 `127.0.0.1:9222`，复用窗口登录态。启动脚本：`scripts/start-operator-browser.ps1`
- Product Intelligence Skill v3：`skills/product-intelligence`
- SQLite：`data/workspace.db`、`data/commercepilot.db`
- 商品合同：`ecommerce_intelligence.v1.0`

## 本地启动

需要 Node.js 22+、pnpm 和 Python。

```powershell
Copy-Item .env.example .env
pnpm install
pnpm exec playwright install chromium
./scripts/start-operator-browser.ps1 -UseDefaultProfile
./scripts/run-backend.ps1
./scripts/run-admin.ps1
```

打开 [http://127.0.0.1:5173/overview](http://127.0.0.1:5173/overview)。管理端通过 Vite `/api/v1` 代理访问 `127.0.0.1:8000`；3210 不属于当前主链路。

## 配置并运行渠道

```http
POST /api/v1/crawler/sources
Content-Type: application/json

{
  "name": "创维美国独立站",
  "channel": "shopify",
  "entry_url": "https://www.skyworthusa.com/collections/all",
  "brand_scope": "SKYWORTH",
  "marketplace": "US",
  "discovery_limit": 20,
  "rate_limit_per_minute": 6,
  "access_mode": "operator_controlled"
}
```

```http
POST /api/v1/crawler/pipeline
Content-Type: application/json

{
  "channel": "shopify",
  "entry_url": "https://www.skyworthusa.com/collections/all",
  "brand": "SKYWORTH",
  "ownership": "owned",
  "marketplace": "US",
  "limit": 20,
  "access_mode": "operator_controlled"
}
```

也可以直接在 `/connections` 新增入口，然后在 `/sync` 创建立即或周期批次。

## 技术运行边界

- 只允许 HTTPS；DNS 和重定向后检查 SSRF，拒绝本机、私网、链路本地、保留地址和含凭据 URL。
- HTTP 采集对 robots.txt fail-closed。本机浏览器 + `operator_controlled` 会记录 robots 结果但仍打开页面，方便操作员查看公开页。
- 不自动登录、不解验证码、不从磁盘读取 Cookie 文件、不做代理轮换。浏览器采集只连接操作员已打开的 Edge/Chrome。
- 错误页和拦截页不会作为商品入库；失败保留原始错误。
- 只保存公开可验证字段；不可得的竞品私有指标保持空值。

完整说明见 [docs/RUNTIME-BOUNDARIES.md](docs/RUNTIME-BOUNDARIES.md)，架构见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 验证

```powershell
pnpm run check
python -m unittest discover -s tests -p "test_*.py" -v
python -m unittest discover -s tests_py -p "test_*.py" -v
pnpm --dir ui/admin run build
python scripts/channel-data-report.py
```
