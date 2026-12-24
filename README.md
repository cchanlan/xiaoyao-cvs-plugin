# 逍遥扫码登录 · xiaoyao-cvs-plugin

> **交流群：972915804**

给云崽用的米游社扫码登录插件。用米游社 App 扫码确认后，机器人就能保存你的账号登录凭据，供查询、签到等功能使用。

基于 [MOPELotus/xiaoyao-cvs-plugin](https://github.com/MOPELotus/xiaoyao-cvs-plugin) 精简修改，重点维护登录和账号凭据。

## 和上游有什么不同

- **功能更集中**：移除图鉴、体力、签到、充值等功能，保留扫码登录、账号管理、刷新 CK 和原神抽卡记录联动。
- **扫码图重新做过**：内置 6 张官方场景背景随机切换，优先在本地生成二维码图片；不可用时自动用原渲染方式。
- **群聊也能扫码**：默认群聊、私聊都可触发，也可以在配置里限制。
- **删除账号更完整**：云崽确认 `#删除ck` 成功后，会清理对应账号的残留凭据，保留其他账号。
- **登录维护更省事**：换取 CK 失败时会尝试备用接口；确认凭据失效时会提示重新扫码，临时网络错误不会直接删号。

账号数据格式沿用原版，已有绑定可以继续使用。本仓库独立维护，不直接拉取原版更新。

## 推荐配套使用

逍遥负责登录，查询和自动任务推荐交给下面两个插件：

| 插件 | 负责什么 |
| --- | --- |
| [Genshin 定制版](https://github.com/cchanlan/genshin-custom) | 原神／星铁查询、探索、抽卡记录、原石与星琼余额、原神日常 |
| [小火花 xhh-TL](https://github.com/cchanlan/xhh-TL) | 按需安装四游戏体力、体力提醒、签到、米游币任务和成绩汇总 |

推荐一起安装：先用逍遥 `#扫码登录` 绑定本人账号，再在 Genshin 和小火花里使用所需功能。角色面板可继续配合 [miao-plugin](https://github.com/yoimiya-kokomi/miao-plugin)。

## 安装与更新

在云崽根目录执行，三个来源任选一个：

```bash
# GitHub
git clone --depth=1 https://github.com/cchanlan/xiaoyao-cvs-plugin.git plugins/xiaoyao-cvs-plugin
```

```bash
# GitCode
git clone --depth=1 https://gitcode.com/ccxhan/xiaoyao-cvs-plugin.git plugins/xiaoyao-cvs-plugin
```

```bash
# Gitee
git clone --depth=1 https://gitee.com/longhengmu/xiaoyao-cvs-plugin.git plugins/xiaoyao-cvs-plugin
```

**目录名必须是 `xiaoyao-cvs-plugin`**，配套插件会从这里读取账号数据。已有同名插件时先备份配置和 `data/`，不要重复安装或直接覆盖。

安装可选的本地出图依赖：

```bash
pnpm install --dir plugins/xiaoyao-cvs-plugin
```

使用 npm 的环境改用 `npm install --prefix plugins/xiaoyao-cvs-plugin`。未安装可选依赖时仍可使用宿主的 Puppeteer 渲染。

已安装本仓库时，在云崽根目录更新：

```bash
git -C plugins/xiaoyao-cvs-plugin pull --ff-only
```

安装或更新后重启机器人。用于 Yunzai、Miao-Yunzai、TRSS-Yunzai、JiuLi 等云崽环境；原神抽卡记录联动需要 genshin 插件。

## 开始使用

1. 私聊机器人发送 `#扫码登录`。
2. 用米游社 App 扫码，并在手机上确认登录。
3. 插件会自动登记查询设备，并为本次账号下查到的每个 UID 保存设备信息；同一米游社账号共用一台固定设备，重复扫码不会不断新增设备。
4. 已安装 Genshin 时，扫码成功会自动把该账号在各游戏的默认 UID 设为当前 UID（同游戏多个角色取首个，可在 `#uid` 列表里按序号再切换）。
5. 收到绑定成功提示后，发送 `#ck查询` 查看账号。

设备信息保存在 `data/devices/<米游社账号 ID>.json`，重启后继续复用；与 genshin 的查询设备保持一致。设备登记失败会单独提示，账号凭据仍按原流程绑定，可稍后重新扫码重试。如果仍提示 `-5003` 或要求验证常用设备，请按米游社 App 的提示确认设备后再查询；设备登记成功不代表账号已通过全部风控验证。

| 想做什么 | 常用指令 |
| --- | --- |
| 扫码登录 | `#扫码登录` |
| 查看已绑定账号 | `#ck查询` |
| 刷新 Cookie | `#刷新ck` |
| 删除指定账号凭据 | `#删除stoken 你的UID` |
| 更新原神抽卡记录 | `#更新抽卡记录` |
| 查看完整帮助 | `#米游社帮助` |

完整别名、配置和账号数据说明见 [详细使用说明](docs/usage.md)，扫码图见 [界面示例](docs/qr-composite.md)。

## 账号与隐私

- 登录凭据相当于账号钥匙，Cookie、stoken 和抽卡链接请只在私聊中使用，不要发群或转发给别人。
- 账号数据保存在 `data/yaml/`，迁移前请备份；分享插件文件时不要带上这个目录。
- 凭据失效时重新发送 `#扫码登录` 即可；多个账号删除时请指定 UID。
- 在锅巴中设置扫码权限，或编辑 `config/config.yaml`：`mhy.qrcode` 的 `0 / 1 / 2 / 3` 分别表示都可用／仅群聊／仅私聊／关闭。

感谢逍遥原作者及上游维护者。遵循仓库中的 [GPL-3.0 协议](LICENSE)，项目仅供学习交流，图片素材请勿商用。
