# DSH 离线 CAD 资源

打包前，将 CAD 字体目录放在此处的 `fonts/` 下。可使用 [MLightCAD cad-data 的字体目录](https://github.com/mlightcad/cad-data/tree/main/fonts)，也可使用内网已有的字体库。请确保拥有所选字体的使用和分发权限。

`fonts/fonts.json` 必须是非空目录清单。将清单中每个 `file` 对应的字体文件放在同一目录，分片字体的清单和分片文件保留原目录结构。只部署部分字体时，同步删减清单，保留业务图纸所需的字体和回退字体。

从仓库根目录运行 `pnpm --filter @local/et-dsh-plugin pack:universal`。打包脚本会检查字体清单和文件，并将字体与图纸模板一并纳入安装包。部署后，预览页通过同源的 `/et-dsh/viewer/cad-data/fonts/` 加载字体。
