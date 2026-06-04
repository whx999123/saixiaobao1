# 🤖 智能体聊天应用

基于 Coze API 的浅色系智能体聊天界面

## ✨ 特性

- 🎨 现代化浅色 UI 设计
- 💬 实时对话交互
- ⚡ 流式/非流式响应支持
- 🔒 安全的后端代理（保护 Token）
- 📱 响应式布局

## 🚀 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 启动服务

```bash
npm start
```

### 3. 访问应用

浏览器打开：**http://localhost:3000**

## 📁 项目结构

```
├── index.html      # 前端界面（浅色主题）
├── server.js       # Node.js 后端代理服务器
├── package.json    # 项目配置和依赖
└── README.md       # 说明文档
```

## 🔧 配置说明

在 `server.js` 中修改你的 Coze 配置：

```javascript
const COZE_CONFIG = {
    botId: '你的Bot ID',
    token: '你的PAT Token',
    apiBase: 'https://api.coze.cn/v3/chat'
};
```

## 🛡️ 安全说明

✅ **推荐方案（当前）**
- 使用 Node.js 后端代理
- Token 存储在服务端，不暴露给前端
- 解决跨域 (CORS) 问题

❌ **不推荐的方案**
- 直接在前端调用 API（Token 暴露 + CORS 问题）

## 📝 鉴权方式

根据 Coze 文档：

| 场景 | 推荐鉴权方式 | 有效期 |
|------|-------------|--------|
| 个人测试 | PAT (个人访问令牌) | 最长30天 |
| 生产环境 - 纯后端 | SAT (服务访问令牌) | 长效 |
| 生产环境 - 前端+后端 | OAuth JWT | 自定义 |

## ❓ 常见问题

**Q: 提示 "Bearer token 不合法"？**
A: 
1. 检查 `server.js` 中的 token 是否完整复制
2. 确认 token 未过期（PAT 有效期最长30天）
3. 在 [Coze 开发者平台](https://www.coze.cn/) 重新生成 token

**Q: 无法连接到服务器？**
A: 
1. 确保已运行 `npm install`
2. 确保 Node.js 已安装 (建议 v16+)
3. 运行 `npm start` 启动服务

**Q: 跨域错误？**
A: 当前已通过后端代理解决，无需额外配置

## 📄 License

MIT
