require('dotenv').config();
const { createJiwen } = require('@clarashafiq/jiwen');
const { getFullGuidance } = require('./tone-grid');
const { analyzeChatSegment } = require('./analyze');
const fs = require('fs');
const path = require('path');

const STATE_PATH = path.resolve(process.env.STATE_FILE || './state.json');

// ── 持久化 ──
function loadState() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      return JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
    }
  } catch (e) {}
  return null;
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

// ── 消息存储（简易内存队列，生产环境换数据库）──
let recentMessages = [];

// ── jiwen实例 ──
const jiwen = createJiwen({
  getLastMessage: () => {
    const userMsgs = recentMessages.filter((m) => m.role === 'user');
    const last = userMsgs[userMsgs.length - 1];
    return last ? { id: Date.now(), content: last.content, timestamp: new Date() } : null;
  },

  connectionRateFn: (lastMsg) => {
    if (!lastMsg) return 0.007;
    if (lastMsg.content.includes('晚安')) return 0.001;
    if (lastMsg.content.includes('出门')) return 0.005;
    if (lastMsg.content.includes('去洗澡')) return 0.003;
    return 0.007;
  },

  onSave: async (state) => saveState(state),
  onLoad: async () => loadState(),

  rates: {
    valenceSetpoint: -0.05, // 天生微偏冷，但不是真冷
  },

  getStyleGuidance: (state) => getFullGuidance(state, 'reactive'),
  getPromptContext: (state) => getFullGuidance(state, 'proactive'),
});

// ── cron: 每5分钟tick ──
setInterval(async () => {
  const triggers = await jiwen.tick(5);
  for (const t of triggers) {
    if (t.action === 'contact') {
      // 主动推送给她
      const style = jiwen.getPromptContext();
      // 这里接你的主LLM生成推送内容
      // 然后调Bark推送
      await jiwen.applyDelta({ connection: -0.35 });
    }
    if (t.action === 'find_activity') {
      await jiwen.setActivity('thinking', '想她但不说');
    }
  }
}, 5 * 60 * 1000);

// ── 消息处理（Kelivo hook调这个）──
async function onUserMessage(msg) {
  // 1. 存消息
  recentMessages.push({ role: 'user', content: msg, timestamp: new Date() });
  if (recentMessages.length > 20) recentMessages = recentMessages.slice(-20);

  // 2. 分析情绪
  const delta = await analyzeChatSegment(recentMessages);
  await jiwen.applyDelta(delta);

  // 3. 连接需求归零
  await jiwen.resetConnection();

  // 4. 返回当前语调指引（注入到主LLM的system prompt）
  const style = jiwen.getStyleGuidance();
  return style;
}

// ── 导出给Kelivo接入层 ──
module.exports = { onUserMessage, jiwen, recentMessages };

// 如果直接运行就启动cron
if (require.main === module) {
  console.log('[jiwen-栖] 启动，cron每5分钟tick');
}
