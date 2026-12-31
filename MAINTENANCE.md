# Noema 维护交接

## V2.2 候选验收

本地功能分支 `feat/v2.2-material-observation` 接续 Batch 3 的 `21099f1f2d7d3e0f5240f610eaa423697d141a73`。最终候选 SHA 以实施及验收报告为准。独立验收、Cloudflare 生产发布 SHA 核对及发布授权仍待完成。

- 原始材料沿用 `#/materials`。观察入口为 `#/observations`、`#/observations/new`、`#/observations/:id`、`#/observations/:id/edit`，共享材料库一级导航。列表使用已确认快照的摘要索引，详情才追溯。
- Store 一次提交研究记录与观察引用。新建至少需要一份有效直接材料或可追溯材料的观察。历史无依据研究的原笔记可继续编辑。计算照旧只读手工八维证据。
- 部署前关闭旧的同源标签页。在与正式环境隔离的 HTTPS origin 逐项复验 v7 迁移、v8 备份及恢复、跨页冲突与回退。核对 Cloudflare 当前 production SHA、授权、目标分支及预览／生产自动部署规则后再安排发布。
- 验收命令依次为 `npm run typecheck`、`npm run build`、`npm test`、`npm run test:e2e`、`python3 tests/batch1_flows.py` 至 `python3 tests/batch4_flows.py`。浏览器性能运行 `python3 tests/batch4_perf.py`，Node 图基准运行 `node tests/observation-perf.mjs`。使用合成资料与隔离上下文，避免并行 Chromium 干扰时序。

## 基线与部署

| 节点 | 说明 |
| --- | --- |
| `b7491115b7141c44b5e7fc20f666c7e627266e6b` | 旧版主线与旧站 [cognitivemodel.pages.dev](https://cognitivemodel.pages.dev/) |
| `edc5ad4`、`6fd3843` | P0 数据安全修复报告和 R3 发布准备 |
| `d315bcd`、`c0bacbd` | 前四轮整改和 R01 修复记录 |
| `c3bc1e5d91ffe82957d327e6f169425dfe35d700` | V2.0 易用性及 Noema 品牌更新，V2.1 的工程基线。新版网站为 [noemary.pages.dev](https://noemary.pages.dev/)。前轮已观察到该 SHA 的 Pages 成功回执。 |
| `1f74dedfd2286204ae344155fb1e89841180166d` | V2.1 工程提交，基于 `feat/r3-workspace-layout` 的展示层更新。本文编写时仅在本地，线上未验收。 |

新旧网站采用独立 HTTPS 来源。源由协议、主机名与端口决定。路径或 hash 改变后仍可能共享 localStorage。独立来源部署是 F07 的根本控制，真实设备上的来源隔离、迁移、回退验收仍需完成。迁移前保全主库原串、历史原件及待核对候选，在隔离环境逐值复验。禁止让 `b749111` 写新版数据库。代码回退与数据恢复应单独验证，回退前必须备份并确认目标版本可读取且安全写入当前库。

## 不变量

- v8 使用独立键 `cognitive-model:data:v8`，沿用旧同源锁名与备份前缀。迁移保留原 v7 键和原件；v8 已存在时优先读取 v8，坏库或未来版进入保护模式。合法未知字段、历史重复证据、标签顺序和历史原文须保留。旧客户端的编辑不会回流到 v8。
- 所有正式写入经 Store。持久化使用 Web Locks、锁内基线比较、原件保护及写入回读。候选、副本和正式主库有不同语义。
- 会话草稿只在当前文档。历史裁剪不删除未决草稿。数据版本与依赖变化时进入待核对。R01 在浏览器导航等待时冻结编辑，并在卸载前复核输入授权。继续保留跨页危险操作身份校验。
- 图表直接读 `FunctionModel` 的条数和强度和。两侧共用同一尺度，切换仅限展示。底层枚举、计权和模型计算未改。

## 状态与验证

- UX-23、UX-24 已完成紧凑布局和中文名称。UX-25 已完成两行起始高度、原生缩放与支持 CSS field sizing 的浏览器自动扩展。旧浏览器使用两行和原生缩放。
- UX-26、UX-27 已完成条数及加权证据图，覆盖空值、单向、混合和历史重复证据。可在 Chromium 验收脚本中查看动态尺度和修改／删除后的汇总测试。
- Firefox、WebKit、移动真机及真实中文输入法仍待验证。移动视口自动化测试使用 Chromium。
- 继续延期 R02 父子草稿回填、F09 外部 JSON 数值精度与重复键、F10 日期校验边界、F13 集中引用性能、F14 浮点数舍入偏差。独立复验中的重复引用快照和快速连续下载偶发超时按非阻塞观察保留，本轮未重测。
- `npm run typecheck`、`npm run build`、`npm test`、`npm run test:e2e` 为本地验收入口。部署前重新确认独立来源和自动部署授权。

## 未来规划

以下事项尚未实现，未承诺版本或时间：

1. 媒体播放、转录和本地媒体管理。
2. 精确原文引证及材料片段定位。
3. 观察与推论分层。
4. 人物观点修订历史。
5. 荣格八维证据体系优化。
6. 大五人格及其他分析框架。
7. 多媒体本地附件及存储架构升级。
8. 用户自有 AI API。
9. 人物模型共享及社区。
