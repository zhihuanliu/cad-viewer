# 在万悟 Flash 更新 CAD 插件

## 使用「上传插件」更新

1. 升级前保存当前图纸草稿，处理待确认的改图方案。自 1.9.4 起，缺少原始范围记录的旧版待确认方案需要重新引用并生成。已保存图纸和版本沿用现有存储。
2. 在「上传插件」中直接选择 `local-et-dsh-plugin-1.11.1-universal.tgz`。核对插件名 `@local/et-dsh-plugin`、版本 `1.11.1` 和归档的 SHA-256，按平台提示完成审批和启用。平台按摘要授权，旧包的批准记录不会自动覆盖新包。
3. 在新加载的会话中使用左侧「CAD 图纸工作台」入口，确认看图设计和图纸审核共用画布。归档自带切图脚本与纯 Python 依赖。Flash Host 需提供 Python 3.12、NumPy 2.5.5 与 Pillow 12.3.0。上传时核对运行时清单，详见[技能说明](./skills.md)。
4. 后续发布在源码 `package.json` 中递增 `pluginVersion`，执行 `pnpm --filter @local/et-dsh-plugin pack:universal`。构建会将它写入交付清单的 `version`。工作区版本由仓库统一维护。

### 1.11.1 升级检查

- 先在新会话中确认三个技能名、五读四写工具、运行时版本。再依次测试框选导出、关键字切图、撤销和版本冲突。切图前应确认范围、单位和权限。
- Windows 控制面需包含同一工作区中对归档路径、目录发布的兼容修复。成员交付需保留 runtimeRequirements。正常 Linux 容器使用正斜线且支持目录链接。Windows 开发机还需具备创建目录符号链接的权限。

- 在测试工作区让人工与 AI 交替修改同一草稿，确认撤销和重做不改变已保存版本。打开会话原图，核对旧版预览和「编辑最新版」实际加载的内容。另一个窗口抢先保存时，旧草稿应只能另存，不可推进原图版本。
- 自建客户端直接调用恢复接口要同时提交 `version` 和当前的 `baseVersion`。遇到 409 先核对版本历史，禁止自动换成新版本号重试。
- 使用 Windows 运行 Flash 控制面时，确认它能按归档分隔符校验嵌套文件，重复安装时检查目录摘要，Host 能在个人配置目录创建插件目录链接。插件归档不包含平台代码。

- 核对五项读工具及两项写工具。写工具为 `et_cad_propose_changes` 和 `et_cad_split`，授权、拒绝和撤权都要用目标环境的成员账号验证。只读会话可预览有权读取的附件，自动归档另需工作区写权限。
- 自定义助理调用 `et_cad_get_context` 时，若返回 `nextOffset`，用同一个 `taskId` 将其作为 `offset` 再次调用，直至没有下一页。合并各页的 `refs`、`rectangles`、`locked`、`layers` 后再判断改图和切图范围。
- 自建客户端按[开发手册](./developer-manual.md)中的版本和候选下载接口取文件。任务创建只返回图纸摘要，归档内部路径不随交付响应返回。
- 保留上一版安装包、审批摘要和 Host 镜像。升级或回滚前等待活动回合结束，保存草稿并处理待确认方案。恢复上一版时一并恢复对应的工具授权，核对原图和版本历史。

## 开发环境的目录装配示例

以下内容仅供自行构建 Flash 开发镜像时参考。使用上传入口时无需修改 Flash 代码、解压版本目录或重建开发镜像。

Flash 工作台的原生 DSH 聊天支持从输入框里的待发送图纸和已发送消息附件打开 CAD 侧栏。本文以插件 `1.8.2`、Flash 的 DSH `0.2.2-rc.1` 为例。同一个通用包也声明兼容原生 DSH `0.2.3-alpha.3`。

## 1. 为什么有了 .tgz 还要 package.json

`.tgz` 是传输用的压缩归档。运行 `tar -tzf local-et-dsh-plugin-1.8.2-universal.tgz` 可以看到 `package/package.json`、`package/index.js` 和已构建的查看器。

Flash 的 `config/development.yaml` 按目录选择业务 Bundle。配置 `et-dsh-plugin: 1.8.2` 后，脚本会直接读取 `bundles/business/et-dsh-plugin/versions/1.8.2/package.json`。它不会在版本目录里搜索归档。解包时去掉归档的首层 `package/`，让清单直接位于版本目录下。

```text
bundles/business/et-dsh-plugin/versions/1.8.2/
├── package.json                    Flash 实际读取的清单
├── cordis.patch.yml                DSH Host 插件注册声明
├── index.js                        DSH Host 入口
├── client.js                       DSH 浏览器端入口
├── host/
├── static/cad-data/
└── viewer/dist/                    编译好的查看器和 Worker 资源
```

桌面 DSH 能直接引用你的 Windows 工作目录。Flash 仍然使用 DSH 来加载插件，但 DSH Host 在用户的 Linux 容器里，包文件随平台开发镜像进入容器。Flash 读取清单后自行准备 profile，再由 DSH 执行 Host 和浏览器端入口。

## 2. 平台如何加载插件

| 仓库 | 文件 | 用途 |
| --- | --- | --- |
| CAD | `packages/et-dsh-plugin/package.json` | 声明 `engines.dsh`、`dsh.manifestVersion`、`wanwu.runtime: host` 和 `wanwu.clientKind: chat-sidebar`。 |
| CAD | `packages/et-dsh-plugin/client.js` | Flash 的聊天页面走 `/dsh/et-dsh/...`，桌面 DSH 根路径继续走 `/et-dsh/...`。 |
| CAD | `packages/et-dsh-plugin/viewer/` | Viewer 相对当前页面请求附件或底稿，继承部署前缀。 |
| Flash | `apps/gateway/bundle.mjs` | 校验聊天侧栏的 Web Client 入口，同时保留完整页面插件的页面声明校验。 |
| Flash | `.dockerignore` | 允许 CAD 的 `viewer/dist` 进入 Docker 构建上下文，并排除版本目录中备份用的归档。 |
| Flash | `eslint.config.mjs` | 把 CAD 版本目录当作外部构建产物，Flash 的源码检查仍覆盖平台自身。 |
| Flash | `bundles/platform/workbench/public/dsh-embed.css` | 允许嵌入式 DSH 显示右栏控件。 |

`config/development.yaml` 的业务条目沿用已有配置。Flash 目录中的交付清单移除了源码构建脚本，Viewer 已经在 CAD 仓库构建完成。

## 3. 后续如何重新构建和交付

在 CAD 仓库根目录运行：

```powershell
pnpm --filter @local/et-dsh-plugin pack:universal
```

在 Flash 仓库根目录准备对应版本目录。下例使用 CAD 仓库刚生成的归档，文件名随版本变化。如果是升级，建议使用新的版本目录，并同步修改开发配置里的版本，方便确认当前运行的代码。

```powershell
$archive = 'E:\liuzhihuan\workspace\project\ET-SKILL\cad-viewer\packages\et-dsh-plugin\local-et-dsh-plugin-1.8.2-universal.tgz'
$target = 'bundles/business/et-dsh-plugin/versions/1.8.2'
New-Item -ItemType Directory -Force $target | Out-Null
tar -xzf $archive --strip-components=1 -C $target
if ($LASTEXITCODE -ne 0) { throw 'CAD Bundle 解包失败' }

foreach ($file in 'package.json', 'client.js', 'viewer/dist/index.html', 'viewer/dist/draft-file.js', 'viewer/dist/fast-sha256.js') {
  if (!(Test-Path -LiteralPath (Join-Path $target $file) -PathType Leaf)) { throw "解包缺少 $file" }
}
```

核对 Flash `config/development.yaml` 的 `plugins.business` 中含有 `et-dsh-plugin: 1.8.2`，保留同级其他业务包。在 Flash 根目录运行 `pnpm dev`，或用 `node scripts/dev.mjs --detach` 构建并后台启动。开发脚本会构建用户 Host 运行时镜像和平台镜像，然后重新创建开发服务。同版本覆盖时也要让运行中的用户 Host 加载新产物，再刷新聊天页面。

开发脚本打包版本目录，随后解包到镜像里的 `/app/installed-bundles/development/business/et-dsh-plugin`，并生成开发 Bundle 清单。网关据此把它加入用户 Host profile。用户打开原生聊天时，调度器准备对应容器，DSH 读取 Cordis 补丁并装载插件。

## 4. 怎么验收

1. 构建日志里找到 `business  @local/et-dsh-plugin@1.8.2`。这表示包已通过开发装配和清单校验。
2. 打开开发脚本打印的工作台地址，进入原生聊天，选择一张 DXF。发送前点击输入框中的卡片，选中一段线并点「加入聊天」，检查草稿中出现该图的引用。
3. 移除待发送 DXF，确认引用和手写文字仍在。用户可以单独删除引用。重新附上原图并发送，再点消息中的附件，核对打开的是同一份图纸。
4. 用 DWG 重复预览。Network 中，待发送附件从本地读取，重点检查 `/dsh/et-dsh/viewer/draft-file.js`，在没有 Web Crypto 的 HTTP 环境还要检查同目录的 `fast-sha256.js`。已发送图纸首次按索引打开时检查附件列表与原图字节请求。

| 现象 | 检查位置 |
| --- | --- |
| 找不到清单 | 版本目录是否仅有 `.tgz`，或者解包后是否还留有 `package/` 中间层。 |
| 找不到 `viewer/build.mjs` | 解包后的产物清单是否仍有 `scripts.build`。 |
| 要求完整页面声明 | Flash 是否使用更新后的 `bundle.mjs`，清单是否声明 `wanwu.clientKind: chat-sidebar`。 |
| Viewer 返回 404 | 查看 URL 是否经过 `/dsh/`，再查镜像内是否包含 `viewer/dist/index.html`。 |
| 消息附件可预览，输入框里的卡片点不开 | 检查用户 Host 的安装目录中是否有新版 `client.js` 和 `viewer/dist/draft-file.js`，再检查刷新后的页面实际加载的资源。待发送图纸可以在会话附件索引为空时打开。 |
| 原生聊天可用但没有 CAD 侧栏 | 查看 Host 日志与浏览器控制台，核对插件服务依赖、Client 模块以及右栏的嵌入样式。 |

### 验证图纸引用和语言

在 Flash 的 `/dsh/et-dsh/` 路径下，CAD 侧栏和查看器默认使用简体中文，不写入 DSH 的语言偏好。原生 DSH 的 CAD 界面继续跟随宿主。用英文浏览器打开 Flash，悬停在「引用到对话」按钮上，应能看到「单击取点，拖动框选，Esc 退出」。

在浏览器的网络面板筛选 `et-dsh`，打开一张未修改的 DXF，分别记录第一次和第二次取点的请求。插件的 Host、客户端和查看器必须来自同一个包。

- 首次引用时，`manual-start` 一并返回锁和版本状态，随后校验草稿修订并创建任务。最近打开的 DXF 在大小不超过 64 MiB 且源文件摘要与底稿一致时，`POST tasks` 只传 `snapshotSourceHash` 和任务元数据。Host 会重新核对归档版本和摘要。
- DWG、修改过的图纸等仍需导出 DXF 快照。Flash 对至少 1 MiB 的快照尝试 gzip 压缩，压缩后更小时发送 `snapshotGzip`，否则发送 `snapshotBytes`。只读引用仍受原有版本和权限检查约束。
- 同一张图在修订不变且任务有效时，第二次取点复用任务。定时查询状态可能继续出现。若仍有延迟，分别记录 `manual-start`、`revision` 和 `tasks` 的等待时间、请求体大小及两次请求之间的间隔。间隔包括本地导出和备份，服务端等待时间还包含网关调用控制面获取 Host 配置的耗时。

## 5. 开发装配与正式安装

上面按目录装配的示例仅用于开发镜像。正式更新时使用本页开头的「上传插件」流程。切图分析和文件导出共用 `et_cad_split`，通过 `mode` 选择操作。运行环境、审批和输出检查见[内置技能指南](./skills.md)。
