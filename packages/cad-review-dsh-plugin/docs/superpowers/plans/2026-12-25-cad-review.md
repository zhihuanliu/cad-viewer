# CAD 审核工作台实施计划

**目标** 从 DSH 左栏上方进入主区域工作台，复用 ET 只读画布预览会话图纸，让用户提交固定范围并复核有证据的结果。原图只读。

**技术选择** 使用 DSH Host 服务保存版本与记录，浏览器通过 MLightCAD 解析模型空间，使用同源 iframe 隔离渲染。所有入口只依赖预构建归档。

- [x] 先用 tests/host.test.mjs 驱动 src/store.ts 和 src/index.ts。验证新附件版本、撤权、跨会话、冻结引用、越界结果、重复确认和复审历史。执行 pnpm test。
- [x] 实现 src/register.ts 的左栏入口、主页面、会话绑定和输入框引用。以真实 DSH defineTool 编译查询、定位与提交接口，绑定发起消息的会话、回合和权限。
- [x] 用 tests/browser.mjs 驱动 viewer/main.ts 和 viewer/canvas.ts。打开 DXF 和 DWG，验证选择、定位、复审、视野恢复、全屏和图层。执行 pnpm test:browser。
- [x] 在 build.mjs 中仅打包声明的静态资源与技能。运行类型、语言目录、归档与 Flash 校验，并记录适用边界。
