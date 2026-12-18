// 模型顾问面板视图（v1 组件，纯函数）。
// 只负责画：结构 + data.* 绑定 + 按钮动作 id。数据与动作由 lib/index.js 注册。
// 约定绑定：data.status 当前模式文字、data.result 最近意见或提示、
//           data.count 次数字符串、data.model 顾问模型名。
// 约定动作：auto 按需开启、off 关闭并取消、ask 插入一次咨询请求（需已开启）、
//           copy 复制最近意见、pick 打开选模型面板。

const TITLE = '模型顾问'

/** caps.components 可能是数组；拿不准时按「都支持」画。 */
function can(caps, type) {
  const list = caps && caps.components
  return Array.isArray(list) ? list.includes(type) : true
}

/** 无 sessionId：只说怎么从对话进入，不画数据、不画按钮。 */
function entryView(caps) {
  const children = [
    { type: 'callout', text: '请从一场对话进入本面板。', tone: 'info' },
    { type: 'text', text: '打开任意对话 → 详情页「插件」页签 → 模型顾问，即可开关与选模型。', tone: 'muted' },
  ]
  return { type: 'stack', title: TITLE, children }
}

/**
 * 面板视图。
 * @param {{ sessionId?: string, turnId?: string, messageId?: string, callId?: string } | undefined} scope
 * @param {{ protocol?: number, app?: string, locale?: string, surfaces?: unknown, components?: unknown } | undefined} caps
 * @returns {object} 原生面板 JSON（v1）
 */
export function view(scope, caps) {
  const sid = scope && typeof scope.sessionId === 'string' ? scope.sessionId : ''
  if (!sid) return entryView(caps)

  const children = [
    { type: 'metric', label: '当前模式', value: { $: 'data.status' } },
    {
      type: 'keyValue',
      items: [
        { label: '顾问模型', value: { $: 'data.model' } },
        { label: '咨询次数', value: { $: 'data.count' } },
      ],
    },
    { type: 'text', text: '最近意见', tone: 'muted' },
    { type: 'callout', text: { $: 'data.result' }, tone: 'info' },
    {
      type: 'actions',
      items: [
        { label: '按需开启', action: 'auto', icon: 'sparkle', style: 'primary' },
        { label: '关闭并取消', action: 'off', icon: 'clear' },
        { label: '咨询一次', action: 'ask', icon: 'chat' },
        { label: '复制意见', action: 'copy', icon: 'copy' },
      ],
    },
    {
      type: 'actions',
      items: [{ label: '选模型', action: 'pick', icon: 'model', style: 'plain' }],
    },
    { type: 'callout', text: '按需咨询由主模型判断，不会强制。', tone: 'info' },
    { type: 'text', text: '仅当前会话有效；模型和请求头保存在本机，重启后保留。', tone: 'muted' },
    {
      type: 'text',
      text: '启用后，会把当轮需求和主模型简报发给所选顾问模型，额外计费；顾问没有工具。',
      tone: 'muted',
    },
  ].filter((node) => can(caps, node.type))

  return { type: 'stack', title: TITLE, children }
}

export default view
