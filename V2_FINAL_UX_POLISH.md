# Noema V2.0 最终易用性整改

基线为已独立复审的 `c0bacbd90bdf378de40570907634143113190412`。本轮在 `feat/r3-workspace-layout` 本地提交，未推送、合并、部署或修改 Cloudflare 配置。

## 完成内容

- 人物详情与关联材料页可直接添加材料并预选人物。工作台提供三类新建入口，三库入口与筛选工具栏沿用一致布局。独立研究入口要求选择研究对象及已有材料。
- 人物入口继承研究对象，优先列相关材料，可查看全部。材料入口保留该材料，单一关联人物自动带入且可更改，多人分组优先显示，零关联显式提醒。选材收起后仍显示并可移除已选材料。可在选材列表内展开正文，保留中途建材、草稿恢复及手动摘录语义。
- 研究编辑按人物、材料、笔记、人物特征、八维分析和保存组织。人物特征与八维均选填。八维按钮始终可见，从人物模型或具体功能详情启动时定位至该区域，具体功能优先加入编辑器，最终仍通过研究记录保存。
- 普通标签支持中英文逗号、批量粘贴、Enter 和普通添加。原样单条添加仍可用。输入法组合期间暂停提交判断，保存仍能处理待添加标签，历史标签值、次序和重复保留。
- 普通编辑或删除成功使用约三秒的固定 Toast，支持关闭。失败、冲突、结果待核对、保护模式、需要继续处理的提示保持其原有显示路径，未接入成功自动消失计时。数据管理突出导入及导出备份，高级区域集中旧快照和历史原件，异常候选及读取恢复保持主动显示。
- 品牌更新覆盖 Noema 导航标识、移动端 N、浏览器标题及图标、欢迎页、指南和 README。材料信息置于原文之前，引用研究按阅读顺序排列。保留现有档案馆风格，未做全站视觉重构。

## 变更文件

- 入口及编辑：`src/main.ts`、`src/router.ts`、`src/components/materialPicker.ts`、`src/views/{homeView,peopleView,personDetailView,functionDetailView,materialDetailView,materialFormView,researchLibraryView,researchDetailView,researchFormView}.ts`。
- 状态及恢复：`src/store.ts`、`src/components/dataSafety.ts`、`src/views/dataView.ts`。Store 仅新增成功通知类别。
- 品牌及样式：`index.html`、`README.md`、`src/components/{layout,welcomeModal}.ts`、`src/views/howItWorksView.ts`、`src/styles/archive.css`。
- 回归：`tests/flows.py` 新增四条浏览器流程，既有断言随入口、控件或文案变更更新定位。 `tests/release_deploy.py`、`tests/release_perf.py` 仅同步备份按钮定位。

## 验证与安全

`npm run typecheck`、`npm run build -- --outDir <隔离目录>`、`npm test`、`npm run test:e2e` 均通过。30 项单元及存储测试、87 项 Chromium 流程全部通过，共 117 项，无跳过。83 项既有 Chromium 用例完整保留，新增 4 项。

持久化格式、别名识别、本地储存键、锁名称、评分逻辑和写入协议保留。Store 的候选校验、锁内基线比较、原件保护和读回确认沿用原路径。草稿和危险操作授权仍由既有导航机制控制，`src/navigation.ts` 未修改。

工程提交：`bf477c4625235c0dcd69fc2c4012195e5271206a`。本报告另以本地文档提交保存。

## 留待人工验收

中文输入法真机、移动端实际触控与系统键盘，以及独立 HTTPS 来源的迁移、数据隔离和安全回退仍待实际验收。F07 仍是线上发布门槛。未处理已延期的 R02、F09、F10、F13、F14 和独立复验的非阻塞观察。细粒度视觉微调留待后续观察。
