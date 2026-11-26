# AstrorbitsParticle

服务端驱动的演唱会粒子特效模组（Minecraft 26.2 / Fabric / Kotlin）。

服务端发送特效定义、随机种子和播放进度，客户端计算并批量绘制粒子。服务端按可见距离和定义的场景要求决定发送对象，玩家中途进入可见范围时会收到当前播放进度。

## 用法

在游戏里执行 `/astrorticle test list` 查看预设，用 `/astrorticle test radial` 在当前位置播放。命令需要 gamemaster 权限。

1. 启动一次服务器，生成 `config/astrorbitsparticle/scenes.json` 和 `effects/` 下的示例定义。
2. 用[编辑器](web/README.md)预览并下载定义，把文件放到 `config/astrorbitsparticle/effects/`。需要限制到舞台或观众区时，配置 `scenes.json` 并启用定义的 `visibility.requireScene`。
3. 执行 `/astrorticle reload`，再用 `/astrorticle effect play <ID>` 播放。输入 `play` 和空格后按 Tab，可补全已加载的特效 ID。用 `/astrorticle effect list` 查看活跃特效。

## 文档

- [可视化编辑器](web/README.md)：浏览器里编辑、逐帧预览并导出特效定义，不用启动客户端
- [粒子样式表](docs/粒子样式表.md)：10 种内置样式的参数、运动学、随机流与 JSON 示例
- [样式参数](docs/样式参数.md)：由代码声明生成的参数默认值、范围与说明
- [配置文件](docs/配置.md)：上限与单帧预算的默认值、范围
- [接口文档](docs/接口文档.md)：其他模组如何依赖、生成特效与注册自定义样式
- [示例特效](docs/示例特效.md)：爱心、火焰烟花、流星雨与通用轨迹等可直接用的定义
- [演唱会粒子](docs/演唱会粒子.md)：24 个内置预设的播放位置和排演顺序
- [参考模组调研](docs/参考模组调研.md)：MadParticle、ExParticle、VortyLib 的做法与本项目的改进顺序
- [架构设计](docs/架构设计.md)：分层、数据模型、exp4j 表达式、网络协议、可见性与渲染

## 构建

需要 JDK 25：

```text
.\gradlew.bat build
```

## 许可证

本项目以 GPL-3.0 发布，版权归 Cookie_qwq 所有，详见 [LICENSE](LICENSE)。
