# Croli 免费路由 Croli Free：自动发现本机 Croli 一键登录、多账号隔离、积分余额直显（macOS / Windows）

**解决的问题：Croli 0.0.19 插件自动发现失败、换号后账号被覆盖、账号退出后查不到积分余额。优势：不用手填地址和 Key，不串号，余额一眼看到，网页授权可单独补任意账号。**

[Magpie](https://usemagpie.ai/) 供应商插件：自动发现 Croli 免费本机路由，也可以用网页授权单独登录任意 Croli 账号查积分，把 **GPT-6.1 Sol、Claude Opus 5.5、GPT-5.6 Sol、Claude Sonnet 5.5** 放到模型选择列表前面。

独立维护版本，基于 [GYSoaring/magpie-croli-local](https://github.com/GYSoaring/magpie-croli-local) 的 MIT 代码继续开发。插件不把设备路由或 API Key 写进仓库。

## 界面

![Croli 免费路由 Croli Free 的账号卡片：每个 Croli 账号独立显示积分余额与今日免费额度](https://github.com/user-attachments/assets/e841461d-a577-493f-8ef7-4c5aff7f9664)

截图里的两个 Croli 账号各占一张卡片，余额和今日免费额度分开显示；换号后重新“自动发现本机 Croli”，旧卡片会保留而不是被覆盖（截图中账号名已打码）。

## 默认模型顺序

1. GPT-6.1 Sol
2. Claude Opus 5.5
3. GPT-5.6 Sol
4. Claude Sonnet 5.5
5. DeepSeek V4.1 Flash

`gpt-5.6-luna` 当前在上游可能返回 HTTP 500，默认隐藏，可在插件选项中开启。

## 功能

- 自动寻找本机可用的 Croli 本地接口
- 导入 Magpie 中已有的 Croli 本地供应商
- 支持手动粘贴本地接口地址和 API Key
- **网页授权登录任意 Croli 账号**：账号在 Croli 桌面端退出后，仍能单独查它的积分余额
- 按 Croli 账号的 JWT `sub` 生成独立 Magpie 账号；桌面导入和网页授权用同一个身份，重复授权只更新原卡片
- 在账号卡片显示 Croli 积分余额与今日免费额度
- 聊天路由只绑定当前 Croli 桌面端登录的账号；其他账号不会被偷偷发到当前账号上
- 动态读取 `/models`
- API Key 只保存在 Magpie 账户中，不写入仓库
- 只允许 `localhost`、`127.0.0.1` 和 `::1`，防止 Key 被发送到远程主机

## 要求

- Magpie 已启用社区插件
- 聊天：Croli 桌面客户端已启动并登录，本地兼容接口正在运行
- 只查积分：不需要 Croli 桌面端登录该账号，网页授权即可

常见本地地址形态：

```text
http://127.0.0.1:<端口>/r/<当前路由>/v1
```

`<当前路由>` 和 API Key 可能随 Croli 重启变化。插件会在每次请求前重新检查，不依赖固定仓库配置。

## 安装

Magpie 插件发现页的索引来自 GitHub `magpie-plugin` 话题，索引刷新后可以直接搜到 **Croli Free**；索引还没刷新时，用下面的命令安装：

```powershell
magpie plugin add github:quinn929/magpie-croli-free
```

## 使用

1. 启动 Croli。
2. 在 Magpie 中添加 `Croli 免费路由 Croli Free`。
3. 选择“自动发现本机 Croli”。
4. 要给其他账号或已退出的账号补余额，选择“登录 Croli 账号（网页授权）”。
5. 如果自动发现不到，选择“手动导入本地地址和 Key”。

每个 Croli 登录账号会用自己的 JWT `sub` 作为 Magpie 的稳定身份，账号名来自 Croli 的账户资料接口（通常是邮箱）。切换到另一个 Croli 账号后再次点“自动发现本机 Croli”，Magpie 会新增第二个账号，而不是替换第一个。旧账号仍保留；要实际调用旧账号，需要把 Croli 切回对应登录（本机路由由当前 Croli 进程提供）。

手动导入支持以下格式：

```text
http://127.0.0.1:50596/r/.../v1 | <API Key>
```

也可以分两行粘贴地址和 Key，或粘贴：

```json
{
  "baseURL": "http://127.0.0.1:50596/r/.../v1",
  "apiKey": "<API Key>"
}
```

## 网页授权登录（多账号 / 已退出账号）

“登录 Croli 账号（网页授权）”会打开 Croli 的官方登录页，登录后在授权页点 **Allow**，浏览器会回调本机临时端口，插件用授权码换取该账号自己的令牌并立即查一次积分。

- 每个账号按 Clerk 的 `sub` 区分，同一个账号重复授权只会更新原卡片，不会多出一张。
- 余额、今日免费额度由该账号自己的令牌查询，和 Croli 桌面端当前登录的是谁无关。
- 聊天仍然只用 Croli 桌面端当前登录账号的本机路由。刚授权的账号如果正是桌面端当前账号，插件会自动绑定路由；如果不是，这张卡片只显示余额，聊天不会借用别的账号。
- 令牌过期时 Magpie 会用 refresh token 自动续期；如果授权被撤销，卡片会提示重新做一次网页授权。

这也是 0.1.x 里“账号退出后积分接口 HTTP 401”的根治方式：不用再让 Croli 桌面端停在那个账号上。

## 自动发现来源

插件按顺序检查：

1. Magpie 已保存的账户
2. 当前进程中的 `OPENAI_BASE_URL`、`CROLI_FREE_RESOURCE_ENDPOINT` 等环境变量
3. 正在运行的 Croli Agent 进程环境（macOS 用 `ps eww -ax`，Linux 读 `/proc/<pid>/environ`；读取 `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL` 与对应 token）
4. Magpie `providers.json` 中已有的本地 `/r/.../v1` 供应商
5. Croli 数据目录中的近期日志
6. Bun 环境下的 Croli SQLite 配置

每个候选都会先请求 `/models` 验证。验证失败的项目会被忽略。

## 模型

供应商会优先显示 Croli `/models` 返回的模型。`gpt-5.6-luna` 在当前上游可能返回 HTTP 500，因此默认隐藏；可在插件选项中打开“显示不稳定模型”。

## 安全

- 仓库不含任何设备路由或 API Key。
- 自动发现只接受回环地址。
- 为了区分账号和查询积分，插件会读取本机 `auth.json` 中的 Croli 账户 JWT，并保存在 Magpie 的账户存储中；该 JWT 只发送给 Croli 官方账户接口（`clerk.croli.net`、`ds.croli.net`），不会进入聊天请求或第三方服务。
- 网页授权拿到的 access / refresh token 也只保存在 Magpie 的账户存储中，只发给 `clerk.croli.net` 和 `ds.croli.net`，不会写进仓库或日志。
- 如果本地接口验证失败，插件不会退回远程地址。

详见 [SECURITY.md](./SECURITY.md)。

## 常见问题

### 为什么某个账号显示“该账号已退出 Croli 登录，积分暂时查不到”？

积分余额是用该账号自己的 Croli 登录令牌（JWT）向官方接口查询的。账号在 Croli 里退出登录、或切到另一个账号后，Croli 会吊销这个令牌，连续期也会被拒绝，所以查询只能拿到 HTTP 401。

聊天不受影响：聊天走本机路由，用的 Key 来自当前正在运行的 Croli 进程。

处理方式：对这个账号点一次“登录 Croli 账号（网页授权）”，拿到它自己的网页令牌后，余额就不再依赖 Croli 桌面端停在哪个账号。0.1.0 会把 401 原样显示成“积分查询失败：Croli 积分接口 HTTP 401”，0.1.1 起改为友好提示，0.2.0 起可以用网页授权恢复余额。

### 网页授权后，为什么聊天还是用当前 Croli 账号？

Croli 的聊天走本机路由，路由 Key 由正在运行的 Croli 桌面进程提供，只对应当前登录账号。网页授权能拿到账号级令牌查积分，但拿不到另一个账号的本机路由。

所以插件只会在“刚授权的账号 = Croli 桌面端当前账号”时绑定聊天路由；账号对不上时保留余额、留空路由，避免把 A 账号的请求发到 B 账号。要聊天就先把 Croli 切到该账号，再点“自动发现本机 Croli”。

### 同一个账号重复授权会多出一张卡片吗？

不会。Magpie 用 `accountId`（这里通常是邮箱）加 `uid`（Croli 的 Clerk `sub`）判断是不是同一个账号；两项都相同就替换原卡片。

## 开发

```powershell
npm test
npm run check
```

## 声明

这是社区维护的非官方插件，与 Croli 或 Magpie 官方无隶属关系。项目基于 GYSoaring 的 `magpie-croli-local`（MIT）继续开发，保留原作者版权与 NOTICE attribution。插件图标为本项目原创 SVG，仅用于标识兼容对象；Croli 品牌权利归原权利人所有。
