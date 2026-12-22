# 模型顾问 · local-go-advisor

给 **DSH Go 手机 App** 用的原生顾问插件：主模型继续干活，在关键决策、反复失败或准备交付时，向你自己选择的第二个模型要一次独立复核。

默认关闭，按会话生效。模型和请求头保存在本机，重启后保留。

## 功能

- **自由选择顾问模型**：从 DSH 已配置的供应商和模型中挑选，不绑定固定模型，不更换主模型。
- **按需咨询**：通过 `go_advisor` 工具提交简报，顾问返回 `结论（通过 / 补做 / 暂停）`、`证据` 和 `建议`。
- **交付前提醒**：一个回合经过多步操作仍未咨询时，在收尾前再走一步提醒主模型复核。
- **手动咨询**：面板上「咨询一次」会把咨询请求插入输入框，由你决定是否发送。
- **自定义请求头**：仅适用于 `llm-pi-ai` 渠道，最多 8 项，只作用于顾问请求，不影响主模型。
- **会话隔离与计量**：每个会话独立选择顾问；每轮最多咨询两次，单次超时 120 秒，失败会如实提示。
- **只读顾问**：请求不携带工具、历史或系统提示，顾问只能看本次提交的当轮用户文本与简报。

## 安装

要求 DSH `0.3.0-rc.2`，以及支持原生插件的 DSH Go 桥接。

```sh
dsh plugin --profile web add github:weilund/dsh-go-advisor
```

也可以克隆后安装本地目录：

```sh
git clone https://github.com/weilund/dsh-go-advisor.git
dsh plugin --profile web add ./dsh-go-advisor
```

然后在 App 的「引擎」页重启引擎。

## 使用

1. 在对话输入框上方点「顾问」胶囊。
2. 点「选模型」，选择供应商与顾问模型。
3. 如渠道支持，可在同一页面添加自定义请求头后保存。
4. 返回并点「按需开启」。
5. 正常对话；主模型会在关键节点调用 `go_advisor`。需要立即复核时可点「咨询一次」。

## 配置与数据

- 会话状态保存在 `$DSH_HOME/dsh-go/advisor-state.json`，权限 `0600`。内容包含所选路由、请求头、开关、咨询次数，最多保留 100 个会话。
- 请求头在面板中明文显示，适合 `X-Project: mobile` 这类非敏感字段；`Authorization`、`Cookie`、代理、传输类与保留请求头会被拒绝。**不要把密钥写进请求头。**
- 每次咨询都会额外调用一次模型并计费；当轮用户文本（最多 3000 字）和简报（最多 4000 字）会发送给所选顾问模型。内容会做基本密钥脱敏，但无法保证覆盖所有敏感信息。
- 当前顾问调用需要 DSH 的 `llm`、`tools`、`systemPrompt` 服务，以及 `llm-pi-ai/request-headers` 事件。

## 开发与测试

```sh
node test/kit/bin/check.mjs . --load
node --test bridge.test.js gate.test.js state.test.js lib/review.test.js
```

`test/kit/` 内置了 dsh-go 插件检查器和测试宿主，测试不依赖本机技能目录。

## 已知限制

- 顾问仅提供建议，最终决定仍由主模型作出；建议不等于授权。
- 默认通过提示词引导主模型咨询，不能强制禁止模型跳过顾问。
- 顾问模型必须在 DSH 模型配置中存在，且模型列表可读。
- 自定义请求头仅对 `llm-pi-ai` 渠道生效。
- 原生面板依赖 dsh-go 桥接，不支持桥接的客户端只能使用工具卡。

## License

[MITNC-1.0](LICENSE) (MIT + NO CLAUDE License) — MIT-style permissive terms for everyone except Anthropic, PBC and its affiliates. See [LICENSE](LICENSE).
