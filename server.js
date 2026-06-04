const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WordExtractor = require('word-extractor');

const app = express();
const PORT = 3000;

// 中间件
app.use(cors());
app.use(express.json());

// 文件上传
const multer = require('multer');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        const name = crypto.randomBytes(12).toString('hex') + Date.now();
        cb(null, name + ext);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    fileFilter: (req, file, cb) => {
        const allowed = ['.txt','.pdf','.doc','.docx','.md','.json','.csv','.png','.jpg','.jpeg','.gif','.webp'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) cb(null, true);
        else cb(new Error('不支持的文件类型'));
    }
});

// 上传接口
app.post('/api/upload', authenticate, upload.single('file'), (req, res) => {
    if (!req.file) return res.json({ code: -1, msg: '请选择文件' });
    res.json({ code: 0, data: {
        originalName: req.file.originalname,
        fileName: req.file.filename,
        filePath: '/uploads/' + req.file.filename,
        size: req.file.size,
        mimetype: req.file.mimetype
    } });
});

// ★ 文本提取接口（支持 .doc 旧格式 + .docx 服务端兜底）
app.post('/api/extract-text', authenticate, async (req, res) => {
    console.log(`[Extract] 收到提取请求:`, JSON.stringify(req.body));
    try {
        const { filePath } = req.body;
        if (!filePath) return res.json({ code: -1, msg: '缺少文件路径' });
        
        const fullPath = path.join(__dirname, filePath.replace(/^\//, ''));
        console.log(`[Extract] 完整路径: ${fullPath}, 存在: ${fs.existsSync(fullPath)}`);
        
        if (!fs.existsSync(fullPath)) return res.json({ code: -1, msg: '文件不存在: ' + filePath });
        
        const stat = fs.statSync(fullPath);
        console.log(`[Extract] 文件大小: ${stat.size} bytes`);
        
        const ext = path.extname(fullPath).toLowerCase();
        
        if (ext === '.doc') {
            try {
                const extractor = new WordExtractor();
                const doc = await extractor.extract(fullPath);
                // 尝试多种方式获取文本
                let text = '';
                try { text = doc.getBody() || ''; } catch(e) {}
                if (!text.trim()) {
                    try { 
                        // fallback: 尝试获取所有段落
                        const paragraphs = doc.getParagraphs ? doc.getParagraphs() : [];
                        text = paragraphs.map(p => p.getText ? p.getText() : (typeof p === 'string' ? p : '')).join('\n');
                    } catch(e2) { console.log('[Extract] fallback也失败:', e2.message); }
                }
                text = text.trim().substring(0, 32000);
                console.log(`[Extract] .doc 文件提取完成: ${text.length} 字 (文件大小: ${stat.size} bytes)`);
                if (text.length < 10 && stat.size > 10240) {
                    console.log('[Extract] ⚠️ 文件较大但提取文本极少，可能为图片型/加密文档');
                    return res.json({ code: -1, msg: '文档可能为扫描图片或加密文件，请转为纯文本文档后上传' });
                }
                return res.json({ code: 0, data: { text, length: text.length } });
            } catch(e) {
                console.error('[Extract] .doc word-extractor 解析失败:', e.message);
                return res.json({ code: -1, msg: 'DOC文档解析失败，建议用WPS/Word转为.docx后上传。错误: ' + e.message.substring(0,100) });
            }
        }
        
        if (ext === '.docx') {
            // 服务端兜底: 也支持 .docx（当客户端 mammoth 失败时）
            try {
                const mammoth = require('mammoth');
                const result = await mammoth.extractRawText({ path: fullPath });
                const text = (result.value || '').trim().substring(0, 32000);
                console.log(`[Extract] .docx 服务端提取成功: ${text.length} 字`);
                return res.json({ code: 0, data: { text, length: text.length } });
            } catch(e) {
                console.error('[Extract] .docx 服务端解析失败:', e.message);
                return res.json({ code: -1, msg: 'DOCX文档解析失败: ' + e.message.substring(0,100) });
            }
        }
        
        return res.json({ code: -1, msg: '不支持的格式: ' + ext + '，请转换为 .docx 后上传' });
    } catch (e) {
        console.error('[Extract] 未知错误:', e.message);
        return res.json({ code: -1, msg: '文档解析失败: ' + e.message.substring(0,100) });
    }
});

// 提供 uploads 目录静态访问
app.use('/uploads', express.static(UPLOAD_DIR));

// 提供 images 目录静态访问（头像等资源）
const IMAGES_DIR = path.join(__dirname, 'images');
if (!fs.existsSync(IMAGES_DIR)) fs.mkdirSync(IMAGES_DIR, { recursive: true });
app.use('/images', express.static(IMAGES_DIR));

// Coze API 配置 - 多智能体
const COZE_TOKEN = 'pat_SIyp6P1qsi7gPqD08ZtCiD5g26Em5Pdkcx85nwhNWa0gulKIzf5Hzk5XrN0VeY3v';
const COZE_API_BASE = 'https://api.coze.cn/v3/chat';

const COZE_BOTS = {
    info:   { botId: '7634808165300699155' },   // 赛事信息搜集问答
    guide:  { botId: '7634390472244822016' },   // 赛事指导问答（独立 Bot）
    rec:    { botId: '7635257664708591616' },   // 比赛推荐问答
    awards: { botId: '7638924931442475023' }    // 荣誉墙问答
};

// ★ 核心：服务端统一管理每个用户+类型的 Coze conversation_id
// key = "username::type", value = "coze_conversation_id"
const userCozeConvIds = new Map();

function getCozeConvKey(userId, type) {
    return `${userId}::${type || 'info'}`;
}

function getCozeConvId(userId, type) {
    return userCozeConvIds.get(getCozeConvKey(userId, type)) || null;
}

function setCozeConvId(userId, type, convId) {
    if (convId) {
        userCozeConvIds.set(getCozeConvKey(userId, type), convId);
        console.log(`[ConvStore] 存储 ${userId}[${type}] → ${convId}`);
    }
}

// ★ 核心：服务端追踪每个用户的当前赛事名称（补偿 Bot 记忆不稳）
// key = "username::type", value = 当前赛事名称字符串
const userCurrentEvent = new Map();

function getEventKey(userId, type) {
    return `${userId}::${type || 'info'}`;
}

/**
 * 从用户消息中提取赛事名称
 * 匹配常见模式：泰迪杯、蓝桥杯、挑战杯、互联网+、ACM 等
 */
function extractEventName(message) {
    if (!message || typeof message !== 'string') return null;
    
    // 常见赛事关键词列表（可扩展）
    const events = [
        '泰迪杯', '数据挖掘挑战赛', 'TEDCUP',
        '蓝桥杯', 'LANQIAO',
        '挑战杯', '"挑战杯"',
        '互联网[+＋]', '互联网加',
        'ACM', 'ICPC', '程序设计',
        '数学建模', 'MCM', 'CMC',
        '机器人大赛', 'RoboMaster', 'RoboCup',
        '大创', '创新创业',
        '电子设计竞赛', '电设',
        '服务外包', '计算机设计',
        '全国大学生英语竞赛', 'NECCS',
        '全国大学生广告艺术', '大广赛',
        '中国大学生计算机设计'
    ];

    for (const evt of events) {
        const regex = new RegExp(evt, 'i');
        if (regex.test(message)) {
            // 清理匹配结果（去掉引号等）
            let name = message.match(regex)[0];
            name = name.replace(/["']/g, '').replace(/[+＋]/g, '+');
            console.log(`[EventDetect] 从消息中检测到赛事: "${name}"`);
            return name;
        }
    }
    return null;
}

/**
 * 更新并获取当前事件；如果消息中包含新事件则更新，否则返回已有事件
 */
function trackAndUpdateEvent(userId, type, message) {
    const key = getEventKey(userId, type);
    const detectedEvent = extractEventName(message);
    
    if (detectedEvent) {
        // 检测到新事件 → 更新
        const oldEvent = userCurrentEvent.get(key);
        userCurrentEvent.set(key, detectedEvent);
        console.log(`[EventTrack] ${userId}[${type}] 事件更新: "${oldEvent || '(无)'}" → "${detectedEvent}"`);
        return detectedEvent;
    } else {
        // 没有新事件 → 返回当前已记录的事件
        const current = userCurrentEvent.get(key) || null;
        if (current) {
            console.log(`[EventTrack] ${userId}[${type}] 保持当前事件: "${current}"`);
        }
        return current;
    }
}

// 获取bot配置，默认用info
function getCozeConfig(type) {
    const bot = COZE_BOTS[type] || COZE_BOTS.info;
    return { botId: bot.botId, token: COZE_TOKEN, apiBase: COZE_API_BASE };
}

// ==================== 数据存储 ====================
const DATA_DIR = path.join(__dirname, 'data');

if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const TOKENS_FILE = path.join(DATA_DIR, 'tokens.json');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'conversations.json');

function loadJson(file, fallback) {
    try {
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch (e) { console.error(`[存储] 读取 ${file} 失败:`, e.message); }
    return fallback;
}

function saveJson(file, data) {
    try { fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8'); }
    catch (e) { console.error(`[存储] 写入 ${file} 失败:`, e.message); }
}

let users = loadJson(USERS_FILE, {});        // username -> { password, nickname, createdAt }
let tokens = loadJson(TOKENS_FILE, {});       // token -> { username, createdAt, expiresAt }

// ==================== 密码工具 ====================
function hashPassword(password) {
    return crypto.createHash('sha256').update(password).digest('hex');
}

function generateToken() {
    return crypto.randomBytes(32).toString('hex');
}

function cleanExpiredTokens() {
    const now = Date.now();
    let changed = false;
    for (const [token, info] of Object.entries(tokens)) {
        if (info.expiresAt && now > info.expiresAt) {
            delete tokens[token];
            changed = true;
        }
    }
    if (changed) saveJson(TOKENS_FILE, tokens);
}
cleanExpiredTokens();

// 定期清理过期 Token（每小时）
setInterval(cleanExpiredTokens, 3600000);

// ==================== 认证中间件 ====================
// Token 有效期：7天
const TOKEN_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

function authenticate(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader ? authHeader.replace(/^Bearer\s*/, '') : null;

    if (!token || !tokens[token]) {
        return res.status(401).json({ code: 401, msg: '请先登录' });
    }

    // 检查是否过期
    const tokenInfo = tokens[token];
    if (tokenInfo.expiresAt && Date.now() > tokenInfo.expiresAt) {
        delete tokens[token];
        saveJson(TOKENS_FILE, tokens);
        return res.status(401).json({ code: 401, msg: '登录已过期，请重新登录' });
    }

    req.username = tokenInfo.username;
    req.token = token;
    next();
}

// ==================== 用户认证 API ====================

// 注册
app.post('/api/auth/register', async (req, res) => {
    try {
        const { username, password, nickname } = req.body;

        if (!username || !password) {
            return res.status(400).json({ code: -1, msg: '用户名和密码不能为空' });
        }

        // 校验格式
        if (username.length < 3 || username.length > 20) {
            return res.status(400).json({ code: -1, msg: '用户名需 3-20 个字符' });
        }
        if (password.length < 6) {
            return res.status(400).json({ code: -1, msg: '密码至少 6 个字符' });
        }
        if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]+$/.test(username)) {
            return res.status(400).json({ code: -1, msg: '用户名只允许字母、数字、下划线和中文' });
        }

        // 检查是否已存在
        if (users[username]) {
            return res.status(400).json({ code: -1, msg: '该用户名已被注册' });
        }

        // 创建用户
        users[username] = {
            password: hashPassword(password),
            nickname: nickname || username,
            createdAt: new Date().toISOString()
        };
        saveJson(USERS_FILE, users);

        console.log(`[${new Date().toLocaleString()}] 新用户注册: ${username}`);
        res.json({ code: 0, msg: '注册成功', data: { username } });

    } catch (error) {
        console.error('[注册] 错误:', error);
        res.status(500).json({ code: -1, msg: '服务器内部错误' });
    }
});

// 登录
app.post('/api/auth/login', async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({ code: -1, msg: '请输入用户名和密码' });
        }

        const user = users[username];
        if (!user) {
            return res.status(401).json({ code: -1, msg: '用户名或密码错误' });
        }

        if (user.password !== hashPassword(password)) {
            return res.status(401).json({ code: -1, msg: '用户名或密码错误' });
        }

        // 生成 token
        const token = generateToken();
        tokens[token] = {
            username: username,
            nickname: user.nickname,
            createdAt: new Date().toISOString(),
            expiresAt: Date.now() + TOKEN_EXPIRY_MS
        };
        saveJson(TOKENS_FILE, tokens);

        console.log(`[${new Date().toLocaleString()}] 用户登录: ${username}`);
        res.json({
            code: 0,
            msg: '登录成功',
            data: {
                token,
                username,
                nickname: user.nickname
            }
        });

    } catch (error) {
        console.error('[登录] 错误:', error);
        res.status(500).json({ code: -1, msg: '服务器内部错误' });
    }
});

// 获取当前用户信息
app.get('/api/auth/me', authenticate, (req, res) => {
    const user = users[req.username];
    res.json({
        code: 0,
        data: {
            username: req.username,
            nickname: user?.nickname || req.username,
            createdAt: user?.createdAt
        }
    });
});

// 登出
app.post('/api/auth/logout', authenticate, (req, res) => {
    delete tokens[req.token];
    saveJson(TOKENS_FILE, tokens);
    res.json({ code: 0, msg: '已退出登录' });
});

// ==================== 对话持久化 ====================
function loadConversations() {
    const raw = loadJson(CONVERSATIONS_FILE, {});
    return new Map(Object.entries(raw));
}

function saveConversations(map) {
    // 过滤掉没有消息的空对话，不保存
    const toSave = {};
    for (const [id, conv] of map) {
        if ((conv.messages || []).length > 0) {
            toSave[id] = conv;
        }
    }
    saveJson(CONVERSATIONS_FILE, toSave);
}

let conversations = loadConversations();

// 自动保存
setInterval(() => { if (conversations.size > 0) saveConversations(conversations); }, 5000);
process.on('SIGINT', () => { saveConversations(conversations); process.exit(0); });

// ==================== 对话管理 API（需登录）====================

// 获取对话列表，支持按 type 过滤 (GET /api/conversations?type=info)
app.get('/api/conversations', authenticate, (req, res) => {
    const userId = req.username;
    const { type } = req.query;

    const userConvs = [];
    for (const [id, conv] of conversations) {
        if (conv.userId === userId) {
            // 按 type 过滤
            if (type && conv.type !== type) continue;
            userConvs.push({
                id,
                title: conv.title || '新对话',
                type: conv.type || 'info',
                createdAt: conv.createdAt,
                updatedAt: conv.updatedAt,
                messageCount: (conv.messages || []).length,
                lastMessage: (conv.messages && conv.messages.length > 0) ?
                    (conv.messages[conv.messages.length-1].content || '').substring(0, 60) : '',
                hasCozeConvId: !!conv.cozeConversationId,
                feedback: conv.feedback || {}
            });
        }
    }
    userConvs.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    res.json({ code: 0, data: userConvs });
});

app.get('/api/conversations/:id', authenticate, (req, res) => {
    const conv = conversations.get(req.params.id);
    if (!conv) return res.status(404).json({ code: -1, msg: '对话不存在' });
    // 安全检查：只能访问自己的对话
    if (conv.userId !== req.username) return res.status(403).json({ code: -1, msg: '无权访问此对话' });
    res.json({ code: 0, data: conv });
});

// 新建对话 (POST /api/conversations)
app.post('/api/conversations', authenticate, (req, res) => {
    const id = 'conv_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
    const convType = req.body.type || 'info';
    // ★ 新建对话时清除该用户+类型的Coze会话ID，确保全新上下文
    const cozeKey = getCozeConvKey(req.username, convType);
    const oldCozeId = userCozeConvIds.get(cozeKey);
    if (oldCozeId) {
        userCozeConvIds.delete(cozeKey);
        userCurrentEvent.delete(getEventKey(req.username, convType));
        console.log(`[NewConv] 清除 ${req.username}[${convType}] 的旧Coze会话: ${oldCozeId}`);
    }
    const conv = {
        id,
        userId: req.username,
        type: convType,
        title: req.body.title || '新对话',
        cozeConversationId: null,
        messages: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        feedback: {}
    };
    conversations.set(id, conv);
    saveConversations(conversations);
    console.log(`[${new Date().toLocaleString()}] 新建对话 ${id} [${convType}] by ${req.username}`);
    res.json({ code: 0, data: conv });
});

app.delete('/api/conversations/:id', authenticate, (req, res) => {
    const conv = conversations.get(req.params.id);
    if (!conv) return res.status(404).json({ code: -1, msg: '对话不存在' });
    if (conv.userId !== req.username) return res.status(403).json({ code: -1, msg: '无权操作此对话' });
    conversations.delete(req.params.id);
    saveConversations(conversations);
    res.json({ code: 0, msg: '删除成功' });
});

app.put('/api/conversations/:id/title', authenticate, (req, res) => {
    const conv = conversations.get(req.params.id);
    if (!conv) return res.status(404).json({ code: -1, msg: '对话不存在' });
    if (conv.userId !== req.username) return res.status(403).json({ code: -1, msg: '无权操作此对话' });
    conv.title = req.body.title || conv.title;
    conv.updatedAt = new Date().toISOString();
    conversations.set(req.params.id, conv);
    saveConversations(conversations);
    res.json({ code: 0, data: conv });
});

// ==================== 反馈 API（需登录）====================
app.post('/api/feedback', authenticate, (req, res) => {
    const { conversationId, messageId, type, comment } = req.body;
    const conv = conversations.get(conversationId);
    if (!conv) return res.status(404).json({ code: -1, msg: '对话不存在' });
    if (conv.userId !== req.username) return res.status(403).json({ code: -1, msg: '无权操作' });
    if (!messageId) return res.status(400).json({ code: -1, msg: '消息ID不能为空' });
    if (!['like', 'dislike'].includes(type)) return res.status(400).json({ code: -1, msg: '反馈类型无效' });

    if (conv.feedback[messageId]?.type === type) delete conv.feedback[messageId];
    else conv.feedback[messageId] = { type, comment: comment || '' };

    conv.updatedAt = new Date().toISOString();
    conversations.set(conv.id, conv);
    saveConversations(conversations);
    res.json({ code: 0, msg: '反馈成功', data: conv.feedback[messageId] || null });
});

app.get('/api/feedback/:conversationId', authenticate, (req, res) => {
    const conv = conversations.get(req.params.conversationId);
    if (!conv) return res.status(404).json({ code: -1, msg: '对话不存在' });
    res.json({ code: 0, data: conv.feedback || {} });
});

// ==================== 聊天接口（需登录）====================

app.post('/api/chat', authenticate, async (req, res) => {
    try {
        const { message, type } = req.body;
        if (!message || !message.trim()) return res.status(400).json({ code: -1, msg: '消息不能为空' });
        console.log(`[${new Date().toLocaleString()}] ${req.username} [${type||'info'}]: ${message}`);

        const coze = getCozeConfig(type);

        // 直接调用 Coze 流式 API，但缓冲全部结果后返回 JSON
        const response = await fetch(coze.apiBase, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${coze.token}` },
            body: JSON.stringify({
                bot_id: coze.botId,
                user_id: req.username,
                stream: true, auto_save_history: true,
                additional_messages: [{ role: 'user', type: 'question', content: message, content_type: 'text' }]
            })
        });

        if (!response.ok) {
            const errText = await response.text().catch(() => 'Unknown error');
            return res.status(400).json({ code: -1, msg: `Coze API 错误(${response.status}): ${errText.substring(0, 200)}` });
        }

        // 缓冲流式响应，提取 answer
        let reply = '';
        let convId = null;
        for await (const chunk of response.body) {
            const chunkStr = chunk.toString();
            const lines = chunkStr.split('\n');
            for (const line of lines) {
                const tl = line.trim();
                if (tl.startsWith('data:')) {
                    try {
                        const d = JSON.parse(tl.replace(/^data:\s*/, '').trim());
                        if (d.type === 'answer' && d.content) {
                            reply = d.content;
                        }
                        if (d.conversation_id && !convId) convId = d.conversation_id;
                    } catch (e) { /* 跳过解析失败的行 */ }
                }
            }
        }

        res.json({ code: 0, reply: reply, data: convId ? { conversation_id: convId } : {} });

    } catch (error) {
        console.error('[聊天] 错误:', error);
        res.status(500).json({ code: -1, msg: `服务器内部错误: ${error.message}` });
    }
});

app.post('/api/chat/stream', authenticate, async (req, res) => {
    try {
        const { message, localConversationId, type, fileUrl, fileContent, fileInfo } = req.body;
        const userId = req.username;
        const chatType = type || 'info';

        // ★ 文件信息日志
        if (fileUrl) {
            console.log(`[STREAM]   📎 收到文件: ${fileUrl}`);
        }
        if (fileContent) {
            console.log(`[STREAM]   📄 收到文档内容: ${fileContent.length} 字`);
        }

        // ★ 获取 Coze conversation_id（优先级：本地对话存储 > 全局内存 > 新建）
        let serverConvId = null;
        let conv = localConversationId ? conversations.get(localConversationId) : null;
        
        if (conv && conv.cozeConversationId) {
            // 优先使用本地对话中已存储的 Coze convId
            serverConvId = conv.cozeConversationId;
            console.log(`[STREAM]   使用对话 ${localConversationId} 存储的 convId: ${serverConvId}`);
        } else if (!conv) {
            // 没有本地对话 → 使用全局 per-user+type 存储
            serverConvId = getCozeConvId(userId, chatType);
            if (serverConvId) {
                console.log(`[STREAM]   使用全局存储的 convId: ${serverConvId}`);
            }
        } else if (conv && !conv.cozeConversationId) {
            // ★ 修复：对话存在但 cozeConversationId 为空（如新建对话后首次发消息）
            serverConvId = getCozeConvId(userId, chatType);
            if (serverConvId) {
                console.log(`[STREAM]   ★ 修复分支：对话 ${localConversationId} 无 convId，使用全局存储: ${serverConvId}`);
            } else {
                console.log(`[STREAM]   ★ 修复分支：对话 ${localConversationId} 无 convId，也无全局存储 — 将创建新 Coze 会话`);
            }
        }

        // ★ 赛事记忆 + 自动补全（仅对输入消息补全，不干预 Bot 输出）
        let finalMessage = message;
        const trackedEvent = trackAndUpdateEvent(userId, chatType, message);
        if (chatType === 'info') {
            const hasEventInMsg = extractEventName(message) !== null;
            if (!hasEventInMsg && trackedEvent) {
                // 严格按照 Bot 人设规则补充赛事名称
                // 对于"整理成图表/整理为图表" → "将[赛事]信息整理成图表，重新生成图片"
                if (/整理[成为]图表/.test(message)) {
                    // 强制刷新：要求 Bot 重新生成图片，不要使用缓存
                    finalMessage = `将${trackedEvent}信息${message}，请重新生成最新图片不要缓存`;
                } else {
                    // 其他情况直接补充赛事名称，如 "报名时间" → "泰迪杯报名时间"
                    finalMessage = `${trackedEvent}${message}`;
                }
                console.log(`[STREAM] ★ info自然语言补全: "${message}" → "${finalMessage}"`);
            }
        }
        console.log(`[STREAM] ${userId} [${chatType}]: ${finalMessage}`);
        console.log(`[STREAM]   convId: ${serverConvId || '(首次)'}, 前端传的 localConversationId: ${localConversationId || '(null)'}`);

        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        const coze = getCozeConfig(chatType);
        
        // ★ 赛事指导问答格式规范（仅 guide 类型）
        const GUIDE_FORMAT_PROMPT = `【系统指令 - 你是专业赛事指导助手，请根据用户问题类型选择对应格式输出】

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
## 判定用户意图后，选择以下一种格式输出
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

### 📌 场景A — 指导比赛（用户问"如何准备/参加XX比赛""XX比赛是什么"）

请严格按以下结构输出：

📋 比赛准备流程
{100-1000字概述，来自知识库或网络检索并且包含需要准备几个月份，每段时间应该做什么，还需要包含需要的知识储备}

⭐ 参赛价值
- 价值点1
- 价值点2
- 价值点3

🎬 B站学习资源

请通过以下步骤获取视频链接：
1. 优先从知识库中检索该比赛的相关B站学习视频
2. 如果知识库中没有，务必使用网络搜索功能，在B站(www.bilibili.com)搜索"[比赛名称] 参赛经验"或"[比赛名称] 教程"，获取真实有效的视频标题和链接
3. 只提供1条最相关的视频（优先选择播放量高、内容全面的经验分享/教程类视频），格式为：视频标题 + 完整B站链接

⚠️ 注意：
- 必须提供真实的B站视频链接（https://www.bilibili.com/video/... 或 https://b23.tv/...）
- 如果确实无法找到任何相关视频（极少见），才输出"暂未找到该比赛的B站视频资源"

---

### 📌 场景B — 提供文档模板（用户问"需要申报书模板""文档怎么写"）

请严格按以下结构输出：

{比赛名称} - {文档类型}制作指南

📄 文档基本结构

| 章节 | 内容要求 | 字数建议 |
|------|---------|---------|
| 1 | xxx | xxx |
| 2 | xxx | xxx |
...

📥 模板资源
- 模板名称1 + 使用说明
- 模板名称2 + 使用说明

🎯 各部分撰写要点
【第一章】xxx
- 撰写要点1
- 撰写要点2

【第二章】xxx
- 撰写要点1
- 撰写要点2

📚 结构与内容参考
- 基于官方标准的文档框架建议
- 各章节核心要素提示

⚠️ 常见问题提示
- 问题1及解决方案
- 问题2及解决方案


---

### 📌 场景C — 修改文档（用户上传了文档或请求评审文档，核心场景）

请严格按以下结构输出：

## 📊 【{比赛名称}】文档专业评审报告

**文档名称**：{文件名}
**文档类型**：{策划书/申报书/PPT/论文}
**评审标准**：基于{比赛名称}官方评审标准
**评审日期**：{当前日期}



## 一、整体结构诊断

### 📋 与官方标准框架对标

| 序号 | 官方要求章节 | 本文档状态 | 评分权重 | 备注 |
|------|-------------|-----------|----------|------|
| 1 | 项目摘要/摘要 | ✅ 已包含 | 10% | |
| 2 | 项目概述/引言 | ✅ 已包含 | 5% | |
| 3 | 市场分析/研究背景 | ✅ 已包含 | 15% | 建议补充更多数据 |
| 4 | 产品/服务介绍/研究方法 | ✅ 已包含 | 15% | |
| 5 | 商业模式/研究结果 | ❌ 缺失 | 15% | **【高优先级】** 核心章节 |
| 6 | 竞争分析/讨论 | ❌ 缺失 | 10% | 建议补充对比分析 |
| 7 | 团队介绍 | ✅ 已包含 | 10% | |
| 8 | 财务预测（如适用） | 🔄 位置错误 | 10% | 建议调整位置 |
| 9 | 发展规划/结论 | ✅ 已包含 | 10% | |

**结构完整性得分**：{70}/100
**核心问题**：缺少核心章节，直接影响评审得分


## 二、逐章节精细化修改

### 📝 【第一章：摘要/引言】

| 行号 | 原文问题句 | 修改后标准表述 | 修改理由 |
|------|-----------|---------------|---------|
| 第5行 | 我们这个项目挺不错的，是做智能家居的 | 本项目聚焦智能家居领域，通过AIoT技术实现全屋智能控制，解决传统家居智能化程度低、操作复杂的行业痛点 | 🔹 删除口语化表达"挺不错的"<br>🔹 改用专业学术表述<br>🔹 建立"领域-技术-痛点-价值"完整逻辑链 |
| 第8行 | 现在市场上还没人做，机会很大 | 目前全屋智能控制领域尚未有成熟的一体化解决方案，市场处于蓝海阶段，2025年市场规模预计突破5000亿元 | 🔹 "没人做"表述绝对且不专业<br>🔹 改用行业通用表述"尚未有成熟的一体化解决方案"<br>🔹 补充具体市场规模数据，增强说服力 |

---

### 📝 【第二章：市场分析/研究背景】

| 行号 | 原文问题句 | 修改后标准表述 | 修改理由 |
|------|-----------|---------------|---------|
| 第23行 | 市场很大，前景很好 | 根据艾瑞咨询《2025年中国智能家居行业报告》，中国智能家居市场规模2025年达4500亿元，年复合增长率28.7%，预计2030年突破1.2万亿元 | 🔹 删除空泛表述"很大""很好"<br>🔹 补充权威来源+具体数据+增长趋势<br>🔹 符合评审专家"数据说话"的评判标准 |

---

**（后续章节以此类推，至少覆盖3-5个核心章节）**


## 三、Top 3 核心优化建议

### 🥇 【优先级最高】补充核心缺失章节
**问题严重度**：🔴 严重影响评审结果
**具体建议**：
1. 明确列出缺失章节的完整框架
2. 提供每部分的撰写要点和内容提示
3. 建议参考知识库中的标准模板结构

---

### 🥈 【优先级第二】全面强化数据支撑
**当前问题**：全文仅X处数据引用，远低于优秀作品标准
**具体建议**：

| 章节 | 建议补充的数据类型 | 推荐来源 |
|------|-------------------|---------|
| 市场分析 | 市场规模、增长率、渗透率 | 行业报告、国家统计局 |
| 竞品分析 | 功能对比表、市场份额 | 公开资料、行业白皮书 |
| 技术部分 | 性能指标、对比测试数据 | 实验数据、第三方检测 |
| 结果部分 | 量化效果、统计学分析 | 自行测算、实验结果 |

---

### 🥉 【优先级第三】提炼核心创新/亮点
**当前问题**：创新点/亮点分散，评审无法快速抓取
**具体建议**：
1. 在摘要末尾增加【核心创新点/亮点】模块，用3-5条 bullet point 集中展示
2. 每个创新点采用：**"【痛点】→【方案】→【效果】"** 三段式表述
3. 增加对比分析：传统方案 vs 本项目方案，突出差异化
4. 关键创新点用 **🟢 加粗标绿** 处理，引导评审视线



## 四、格式规范检查清单

| 检查项 | 状态 | 具体问题 |
|--------|------|---------|
| 标题层级统一 | ⚠️ 需优化 | 有X处标题字号不统一 |
| 段落行距统一 | ✅ 良好 | |
| 表格格式规范 | ⚠️ 需优化 | 有X个表格缺少表头和边框 |
| 参考文献格式 | ❌ 不规范 | 建议统一使用GB/T 7714格式 |
| 关键数据高亮 | ❌ 缺失 | 建议核心数据加粗处理 |
| 页码和目录 | ✅ 良好 | |

**格式规范得分**：{65}/100


## 五、整体评估雷达图

请严格按照以下格式输出雷达图数据块（不要输出任何插件调用指令或参数文本）：

[RADAR_CHART]
title: 文档评审评分对比
subtitle: 当前得分 vs 优化后预估
indicators: 内容完整性, 数据支撑, 创新亮点, 格式规范, 技术可行性
current: {实际得分1}, {实际得分2}, {实际得分3}, {实际得分4}, {实际得分5}
optimized: {预估分1}, {预估分2}, {预估分3}, {预估分4}, {预估分5}
[/RADAR_CHART]

要求：
- indicators 固定使用上述5个维度名称（用中文逗号分隔）
- current 填入5个实际评估分数（0-100之间的数字）
- optimized 填入5个预估优化后分数（应高于current）
- 严格使用 [RADAR_CHART] 和 [/RADAR_CHART] 包裹，不要输出任何其他内容





【全局输出规则】
1. 场景A/B：多用段落和有序/无序列表，仅在需要对比时才用Markdown表格
2. 场景C（文档评审）：必须包含大量分析性文字段落，表格只用于"结构检查"和"评分汇总"两处，逐章修改建议中的表格每章最多不超过4行
3. 所有输出必须用中文，语气专业但不生硬，像一个有经验的指导老师
4. 如果无法判断属于哪种场景，默认使用场景A的格式`;

        let sendToCoze = finalMessage;
        
        // ★ guide 类型注入格式规范 Prompt（仅首次对话注入，避免重复输出）
        if (chatType === 'guide' && !serverConvId) {
            sendToCoze = GUIDE_FORMAT_PROMPT + '\n\n---\n【用户问题】\n' + finalMessage;
        }
        // 如果有提取的文档内容，直接拼入消息（Bot 能读取文本内容）
        if (fileContent) {
            sendToCoze = `${finalMessage}\n\n---\n[用户上传的文档 - ${(fileInfo && fileInfo.name) || '附件'}]\n${fileContent.substring(0, 32000)}`;
            console.log(`[STREAM]   📄 已嵌入文档内容: ${fileContent.length} 字`);
        } else if (fileUrl) {
            const fullFileUrl = fileUrl.startsWith('http') ? fileUrl : (`${req.protocol}://${req.get('host')}${fileUrl}`);
            sendToCoze = `${finalMessage}\n\n[附件文件]: ${fullFileUrl}\n请阅读并分析该文档内容。`;
            console.log(`[STREAM]   📎 消息已附加文件URL`);
        }

        // ★ 用补全后的消息和服务端 convId 调用 Coze
        const cozeRequestBody = {
            bot_id: coze.botId,
            user_id: userId,
            stream: true,
            auto_save_history: true,
            ConversationID: serverConvId || undefined,  // ★ Coze API v3 要求大写开头
            additional_messages: [{ role: 'user', content: sendToCoze, content_type: 'text' }]
        };

        console.log(`[STREAM]   发送给 Coze 的 convId: ${cozeRequestBody.ConversationID || '(新建)'}`);

        const response = await fetch(coze.apiBase, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${coze.token}` },
            body: JSON.stringify(cozeRequestBody)
        });

        // ★ 检查 Coze API 响应状态
        if (!response.ok) {
            const errText = await response.text().catch(() => 'Unknown error');
            console.error(`[Coze API Error] ${response.status}: ${errText.substring(0, 200)}`);
            const errMsg = 'Coze API 错误 (' + response.status + '): ' + errText.substring(0, 150);
            res.write('data: ' + JSON.stringify({ type: '__error__', code: response.status, msg: errMsg }) + '\n\n');
            res.end();
            return;
        }

        let fullReply = '';
        let finalCozeConvId = null;

        response.body.on('data', (chunk) => {
            const chunkStr = chunk.toString();
            const lines = chunkStr.split('\n');
            for (const line of lines) {
                const tl = line.trim();
                if (tl.startsWith('data:')) {
                    try {
                        const d = JSON.parse(tl.replace(/^data:\s*/, '').trim());
                        // ★ 诊断：打印第一个 data 事件的键，查看 conversation_id 的位置
                        if (!fullReply && !d.type) {
                            console.log(`[Coze Debug] 第一个 data 事件结构:`, JSON.stringify(Object.keys(d)));
                            if (d.conversation_id) console.log(`[Coze Debug]   conversation_id 在最外层:`, d.conversation_id);
                            if (d.data && d.data.conversation_id) console.log(`[Coze Debug]   conversation_id 在 data 中:`, d.data.conversation_id);
                        }
                        // ★ 多路径提取 conversation_id
                        if (d.conversation_id && !finalCozeConvId) {
                            finalCozeConvId = d.conversation_id;
                            setCozeConvId(userId, chatType, finalCozeConvId);
                            // 检测 Coze 是否创建了新对话（与发送的 convId 不一致）
                            if (cozeRequestBody.conversation_id && d.conversation_id !== cozeRequestBody.conversation_id) {
                                console.log(`[Coze] ⚠️ 会话ID不匹配! 发送: ${cozeRequestBody.conversation_id}, 返回: ${d.conversation_id} — Coze 创建了新会话`);
                            }
                            console.log(`[Coze] ★ 实时收到并存储 convId: ${d.conversation_id}`);
                        }
                        if (d.data && d.data.conversation_id && !finalCozeConvId) {
                            finalCozeConvId = d.data.conversation_id;
                            setCozeConvId(userId, chatType, finalCozeConvId);
                            if (cozeRequestBody.conversation_id && d.data.conversation_id !== cozeRequestBody.conversation_id) {
                                console.log(`[Coze] ⚠️ 会话ID不匹配(从data)! 发送: ${cozeRequestBody.conversation_id}, 返回: ${d.data.conversation_id}`);
                            }
                            console.log(`[Coze] ★ 从 data.conversation_id 存储: ${d.data.conversation_id}`);
                        }
                        // ★ 记录 Coze 返回的错误
                        if (d.last_error) {
                            console.log(`[Coze Error] last_error: ${JSON.stringify(d.last_error)}`);
                        }
                        if (d.status && d.status !== 'completed' && d.status !== 'in_progress') {
                            console.log(`[Coze Status] status: ${d.status}${d.last_error ? ', last_error: ' + JSON.stringify(d.last_error) : ''}`);
                        }
                        if (d.type === 'answer' && d.content) {
                            fullReply = d.content;
                            console.log(`[Coze Raw Answer] type=answer, content_len=${d.content.length}, preview=${d.content.substring(0, 120)}`);
                        }
                    } catch (e) {
                        console.error(`[Coze Parse Error] 解析失败:`, tl.substring(0, 100));
                    }
                }
            }
            res.write(chunkStr);
        });

        response.body.on('end', () => {
            // ★ 存储 cozeConvId 到全局内存（用于无本地对话时的 fallback）
            if (finalCozeConvId) {
                setCozeConvId(userId, chatType, finalCozeConvId);
            } else {
                console.log(`[Coze Debug] ⚠️ finalCozeConvId 为 null！Coze 可能未返回 conversation_id`);
            }

            // 通知前端当前使用的 convId 和对话信息
            const activeConvId = localConversationId || null;
            console.log(`[Coze Debug] 流结束: localConvId=${activeConvId || '(null)'}, serverConvId=${serverConvId || '(null)'}, finalCozeConvId=${finalCozeConvId || '(null)'}`);
            res.write(`data: ${JSON.stringify({
                type: '__conv_status__',
                conversation_id: finalCozeConvId || serverConvId,
                localConversationId: activeConvId,
                isNew: !serverConvId && !finalCozeConvId
            })}\n\n`);

            // ★ 消息持久化：有本地对话就保存到它；没有就自动创建
            if (message) {
                let targetConv = conv;
                let targetConvId = localConversationId;
                
                // 如果没有本地对话 → 自动创建一个
                if (!targetConv) {
                    targetConvId = 'conv_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
                    targetConv = {
                        id: targetConvId,
                        userId: userId,
                        type: chatType,
                        title: message.substring(0, 20) + (message.length > 20 ? '...' : ''),
                        cozeConversationId: null,
                        messages: [],
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                        feedback: {}
                    };
                    console.log(`[STREAM] 自动创建本地对话: ${targetConvId}`);
                }

                targetConv.messages.push(
                    { id: 'msg_' + Date.now() + '_u', role: 'user', content: message, fileInfo: fileInfo || null, timestamp: new Date().toISOString() },
                    { id: 'msg_' + Date.now() + '_b', role: 'assistant', content: fullReply, timestamp: new Date().toISOString() }
                );

                // ★ 关键：存储 Coze convId 到本地对话（切换回来时能恢复）
                if (finalCozeConvId) targetConv.cozeConversationId = finalCozeConvId;

                // 自动设置标题
                if ((!targetConv.title || targetConv.title === '新对话') && targetConv.messages.length >= 2) {
                    targetConv.title = message.substring(0, 20) + (message.length > 20 ? '...' : '');
                }
                
                targetConv.updatedAt = new Date().toISOString();
                conversations.set(targetConvId, targetConv);
                saveConversations(conversations);

                // 把新建的对话ID告诉前端（如果之前没有的话）
                if (!localConversationId) {
                    res.write(`data: ${JSON.stringify({ type: '__conv_created__', conversationId: targetConvId, title: targetConv.title })}\n\n`);
                }
            }
            res.end();
        });

        response.body.on('error', (err) => {
            console.error('[Stream] error:', err);
            res.write(`data: {"code":-1,"msg":"Stream error"}\n\n`);
            res.end();
        });

    } catch (error) {
        console.error('[Stream Server] error:', error);
        res.status(500).json({ code: -1, msg: error.message });
    }
});

// ==================== 比赛成果展示（公开）===================
const AWARDS_FILE = path.join(DATA_DIR, 'awards.json');
// ★ 改为每次请求实时读取，方便直接改 awards.json 后刷新即生效
function getShowcaseData() { return loadJson(AWARDS_FILE, { teamName: '赛小宝团队', records: [] }); }

// 修复旧证书路径：在年份子目录中查找，找不到则清空
function resolveCertPath(certPath) {
    if(!certPath) return null;
    const fullPath = path.join(__dirname, certPath.replace(/^\//,''));
    if(fs.existsSync(fullPath)) return certPath;
    const fileName = path.basename(certPath);
    const yearDirs = ['2025','2024','2023'];
    for(const year of yearDirs) {
        const tryPath = path.join(__dirname, 'images', 'certs', year, fileName);
        if(fs.existsSync(tryPath)) return '/images/certs/' + year + '/' + fileName;
    }
    return null; // 文件已被用户改名或删除，清空证书
}

// 公开展示：获取所有获奖记录（自动按年份扫描证书目录）
app.get('/api/showcase', (req, res) => {
    const records = (getShowcaseData().records || []).filter(r => r.type !== 'patent');
    records.forEach(r => { if(r.certificate) r.certificate = resolveCertPath(r.certificate); });
    // ★ 不再自动扫描目录创建新记录，只展示 awards.json 中已配置的记录
    res.json({ code: 0, data: { teamName: getShowcaseData().teamName || '赛小宝团队', records } });
});

// 奖项展示页专用 API（前端 /api/awards 调用）
app.get('/api/awards', authenticate, (req, res) => {
    const records = (getShowcaseData().records || []).filter(r => r.type !== 'patent');
    records.forEach(r => { if(r.certificate) r.certificate = resolveCertPath(r.certificate); });
    const awards = records.map((r, i) => {
        return {
            id: i, name: r.competitionName || r.name || '未知赛事',
            awardName: r.awardName || r.level || '获奖',
            level: r.level || r.prize || '获奖',
            year: parseInt(r.year) || new Date().getFullYear(),
            members: r.members || [getShowcaseData().teamName || '团队成员'],
            cert: r.certificate || r.certImage || '', compName: r.competitionName || r.name, type: r.type
        };
    });
    res.json({ code: 0, awards, data: awards });
});

// 公开展示：获取统计摘要（含获奖率分析 + 全校数据）
app.get('/api/showcase/stats', (req, res) => {
    // 只统计比赛类，不含软著专利
    const records = (getShowcaseData().records || []).filter(r => r.type !== 'patent');
    if (!records.length) return res.json({ code: 0, data: { totalAwards: 0 } });

    // 按比赛名称统计（我们团队的）
    const byCompetition = {};
    records.forEach(r => {
        const name = r.competitionName || '未命名';
        if (!byCompetition[name]) byCompetition[name] = { count: 0, levels: [], winRate: r.winRate || 0 };
        byCompetition[name].count++;
        byCompetition[name].levels.push(r.level);
        if ((r.winRate||0) > byCompetition[name].winRate) byCompetition[name].winRate = r.winRate;
    });

    let topCompetition = null, topCount = 0;
    let highestWinRateComp = null, highestWinRate = 0;
    for (const [name, info] of Object.entries(byCompetition)) {
        if (info.count > topCount) { topCount = info.count; topCompetition = name; }
        if ((info.winRate||0) > highestWinRate) { highestWinRate = info.winRate; highestWinRateComp = name; }
    }

    const levelStats = { '特等奖': 0, '一等奖': 0, '二等奖': 0, '三等奖': 0, '优秀奖': 0 };
    records.forEach(r => { if (levelStats[r.level] !== undefined) levelStats[r.level]++; });

    const byYear = {};
    records.forEach(r => { const y = r.year || r.date?.substring(0,4); if(y){if(!byYear[y])byYear[y]=0;byYear[y]++} });

    // 全校统计数据（从Excel导入）
    const schoolStats = getShowcaseData().schoolStats || {};

    res.json({
        code: 0, data: {
            totalAwards: records.length,
            competitionCount: Object.keys(byCompetition).length,
            topCompetition,
            topCount,
            byCompetition,
            levelStats,
            byYear,
            // 全校统计数据
            schoolTotal: schoolStats.totalRecords || 360,
            schoolTopCompetitions: schoolStats.topCompetitions || [],
            ourTeamHighlights: schoolStats.ourTeamHighlights || [],
            highestWinRateComp,
            highestWinRate
        }
    });
});

// 获奖文档列表
app.get('/api/documents', (req, res) => {
    let docs = [];
    try {
        const files = fs.readdirSync(UPLOAD_DIR);
        files.forEach(f => {
            const ext = path.extname(f).toLowerCase();
            if (['.doc', '.docx', '.pdf'].indexOf(ext) < 0) return;
            const fp = path.join(UPLOAD_DIR, f);
            const stat = fs.statSync(fp);
            const mtime = stat.mtime.toISOString().substring(0, 10);
            docs.push({
                name: f,
                url: '/uploads/' + f,
                type: ext === '.docx' ? 'Word' : ext === '.doc' ? 'Word(旧)' : 'PDF',
                size: (stat.size / 1024).toFixed(1) + ' KB',
                date: mtime
            });
        });
    } catch(e) {}
    docs.sort((a, b) => b.date.localeCompare(a.date));
    res.json({ code: 0, data: docs });
});

// 静态文件服务
app.use(express.static(__dirname));

// 启动
app.listen(PORT, () => {
    console.log(`
╔══════════════════════════════════════╗
║   🚀 赛小宝智能体服务已启动！         ║
║                                      ║
║   本地访问: http://localhost:${PORT}     ║
║   已启用用户认证                      ║
║                                      ║
║   按 Ctrl+C 停止服务                 ║
╚══════════════════════════════════════╝
    `);
});
