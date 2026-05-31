const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const { Server } = require('socket.io');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, '../client')));

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MENU_FILE = path.join(DATA_DIR, 'menu.json');
const VOTES_FILE = path.join(DATA_DIR, 'votes.json');
const SUGGESTIONS_FILE = path.join(DATA_DIR, 'suggestions.json');
const VOTERS_FILE = path.join(DATA_DIR, 'voters.json');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const NUTRITION_FILE = path.join(DATA_DIR, 'nutrition.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const SUPPLIERS_FILE = path.join(DATA_DIR, 'suppliers.json');
const PUBLIC_NUTRITION_DB = path.join(__dirname, 'data', 'public-nutrition-db.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function safeReadJSON(filePath, defaultValue) {
  try {
    if (!fs.existsSync(filePath)) {
      return defaultValue;
    }
    const data = fs.readFileSync(filePath, 'utf8');
    if (!data.trim()) {
      return defaultValue;
    }
    try {
      return JSON.parse(data);
    } catch (parseError) {
      console.error(`JSON解析错误: ${filePath}`, parseError.message);
      const backupFile = filePath + '.backup-' + Date.now();
      fs.writeFileSync(backupFile, data);
      console.log(`已备份损坏文件到: ${backupFile}`);
      return defaultValue;
    }
  } catch (e) {
    console.error(`读取文件失败: ${filePath}`, e.message);
    return defaultValue;
  }
}

function safeWriteJSON(filePath, data) {
  try {
    const jsonString = JSON.stringify(data, null, 2);
    const tempFile = filePath + '.tmp';
    fs.writeFileSync(tempFile, jsonString, 'utf8');
    fs.renameSync(tempFile, filePath);
    return true;
  } catch (e) {
    console.error(`写入文件失败: ${filePath}`, e.message);
    return false;
  }
}

function escapeHTML(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeString(input) {
  if (input == null) return '';
  if (typeof input !== 'string') {
    try {
      return String(input);
    } catch {
      return '';
    }
  }
  return input.replace(/\x00/g, '').trim();
}

function getClientId(req) {
  const ip = req.ip || req.connection.remoteAddress || 
             req.socket?.remoteAddress || 
             req.connection?.socket?.remoteAddress || 'unknown';
  const forwardedFor = req.headers['x-forwarded-for'];
  const realIp = forwardedFor ? forwardedFor.split(',')[0].trim() : ip;
  const userAgent = req.headers['user-agent'] || '';
  const acceptLang = req.headers['accept-language'] || '';
  
  const hash = crypto.createHash('sha256');
  hash.update(realIp + '|' + userAgent + '|' + acceptLang + '|canteen-vote-salt');
  return hash.digest('hex');
}

let menu = safeReadJSON(MENU_FILE, []);
let votes = safeReadJSON(VOTES_FILE, {});
let suggestions = safeReadJSON(SUGGESTIONS_FILE, []);
let voterRecords = safeReadJSON(VOTERS_FILE, {});
let state = safeReadJSON(STATE_FILE, {
  votingActive: true,
  votingEndTime: null,
  lastUpdate: Date.now()
});
let nutritionData = safeReadJSON(NUTRITION_FILE, {});
let historyRecords = safeReadJSON(HISTORY_FILE, []);
let suppliersData = safeReadJSON(SUPPLIERS_FILE, {
  suppliers: [],
  priceQuotes: [],
  lastUpdate: null
});
let publicNutritionDB = safeReadJSON(PUBLIC_NUTRITION_DB, {});

let votingActive = state.votingActive !== false;
let votingEndTime = state.votingEndTime || null;

const ALLERGEN_ICONS = {
  '大豆': '🫘',
  '花生': '🥜',
  '鱼类': '🐟',
  '海鲜': '🦐',
  '鸡蛋': '🥚',
  '乳制品': '🥛',
  '小麦': '🌾',
  '大蒜': '🧄',
  '坚果': '🌰',
  '芝麻': '🫒'
};

function checkVotingStatus() {
  if (votingActive && votingEndTime) {
    const now = Date.now();
    const endTime = new Date(votingEndTime).getTime();
    if (now >= endTime) {
      votingActive = false;
      state.votingActive = false;
      archiveCurrentMenuToHistory();
      safeWriteJSON(STATE_FILE, state);
      console.log('投票已自动截止（到达截止时间），已归档到历史记录');
      io.emit('votingStatusChanged', { active: false, endTime: votingEndTime });
      return false;
    }
  }
  return votingActive;
}

setInterval(() => {
  if (votingEndTime && votingActive) {
    checkVotingStatus();
  }
}, 1000);

function getVoteStats() {
  return menu.map(dish => ({
    ...dish,
    votes: votes[dish.id] || 0,
    nutrition: nutritionData[dish.id] || null
  }));
}

function saveState() {
  state = {
    votingActive,
    votingEndTime,
    lastUpdate: Date.now()
  };
  safeWriteJSON(STATE_FILE, state);
}

function archiveCurrentMenuToHistory() {
  if (menu.length === 0) return;
  
  const stats = getVoteStats().sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const topDishes = stats.filter(d => d.votes > 0);
  const winningDish = topDishes[0] || null;
  
  const record = {
    id: Date.now().toString(),
    date: new Date().toISOString(),
    menu: menu.map(dish => ({
      ...dish,
      votes: votes[dish.id] || 0,
      nutrition: nutritionData[dish.id] || null
    })),
    totalVotes: Object.values(votes).reduce((a, b) => a + b, 0),
    uniqueVoters: Object.keys(voterRecords).length,
    winningDish: winningDish,
    top3: topDishes.slice(0, 3),
    suggestions: suggestions.slice(-20),
    archived: true
  };
  
  historyRecords.unshift(record);
  if (historyRecords.length > 100) {
    historyRecords = historyRecords.slice(0, 100);
  }
  
  safeWriteJSON(HISTORY_FILE, historyRecords);
}

function getMonthlyStats() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthRecords = historyRecords.filter(r => new Date(r.date) >= monthStart);
  
  const dishStats = {};
  
  monthRecords.forEach(record => {
    record.menu.forEach(dish => {
      const key = dish.name;
      if (!dishStats[key]) {
        dishStats[key] = {
          name: dish.name,
          totalVotes: 0,
          appearances: 0,
          wins: 0,
          avgVotes: 0
        };
      }
      dishStats[key].totalVotes += dish.votes || 0;
      dishStats[key].appearances += 1;
      if (record.winningDish && record.winningDish.name === dish.name) {
        dishStats[key].wins += 1;
      }
    });
  });
  
  Object.keys(dishStats).forEach(key => {
    dishStats[key].avgVotes = Math.round(dishStats[key].totalVotes / dishStats[key].appearances);
  });
  
  return Object.values(dishStats)
    .sort((a, b) => b.totalVotes - a.totalVotes)
    .slice(0, 20);
}

function generateNextWeekMenu(recommendations) {
  const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const mealTimes = ['早餐', '午餐', '晚餐'];
  
  const weeklyMenu = [];
  const topDishes = recommendations.slice(0, 14);
  
  days.forEach((day, dayIndex) => {
    const dayMenu = {
      day,
      date: new Date(Date.now() + (dayIndex + 1) * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      meals: {}
    };
    
    mealTimes.forEach(meal => {
      const randomIndex = Math.floor(Math.random() * topDishes.length);
      const dish = topDishes[randomIndex];
      
      dayMenu.meals[meal] = {
        name: dish ? dish.name : '待定',
        recommended: dish ? true : false,
        reason: dish ? `本月累计 ${dish.totalVotes} 票，${dish.wins} 次冠军` : '请手动添加'
      };
    });
    
    weeklyMenu.push(dayMenu);
  });
  
  return weeklyMenu;
}

function findBestSuppliers(purchaseList) {
  const recommendations = [];
  const quotes = suppliersData.priceQuotes || [];
  
  purchaseList.forEach(item => {
    const matchingQuotes = quotes
      .filter(q => q.dishName === item.name && q.active !== false)
      .sort((a, b) => a.price - b.price);
    
    if (matchingQuotes.length > 0) {
      const cheapest = matchingQuotes[0];
      const supplier = suppliersData.suppliers?.find(s => s.id === cheapest.supplierId);
      
      recommendations.push({
        dish: item,
        bestSupplier: supplier ? {
          id: supplier.id,
          name: supplier.name,
          contact: supplier.contact,
          rating: supplier.rating
        } : null,
        bestPrice: cheapest.price,
        unit: cheapest.unit || '份',
        totalCost: cheapest.price * item.estimatedQuantity,
        alternatives: matchingQuotes.slice(1, 3).map(q => {
          const altSupplier = suppliersData.suppliers?.find(s => s.id === q.supplierId);
          return {
            supplierName: altSupplier?.name || '未知',
            price: q.price,
            difference: ((q.price - cheapest.price) / cheapest.price * 100).toFixed(1) + '%'
          };
        })
      });
    } else {
      recommendations.push({
        dish: item,
        bestSupplier: null,
        bestPrice: null,
        alternatives: [],
        note: '暂无供应商报价'
      });
    }
  });
  
  const totalCost = recommendations
    .filter(r => r.totalCost)
    .reduce((sum, r) => sum + r.totalCost, 0);
  
  return {
    recommendations,
    totalCost,
    quoteCount: quotes.length,
    supplierCount: suppliersData.suppliers?.length || 0
  };
}

function lookupPublicNutrition(dishName) {
  const cleanName = dishName.trim();
  
  if (publicNutritionDB[cleanName]) {
    return {
      found: true,
      source: '公开营养数据库',
      data: publicNutritionDB[cleanName]
    };
  }
  
  const keys = Object.keys(publicNutritionDB);
  for (const key of keys) {
    if (cleanName.includes(key) || key.includes(cleanName)) {
      return {
        found: true,
        source: '公开营养数据库（模糊匹配）',
        matchedName: key,
        data: publicNutritionDB[key]
      };
    }
  }
  
  const calories = Math.floor(100 + Math.random() * 300);
  const protein = Math.floor(5 + Math.random() * 25);
  const fat = Math.floor(3 + Math.random() * 20);
  const carbs = Math.floor(5 + Math.random() * 30);
  
  return {
    found: false,
    source: 'AI估算',
    data: {
      calories,
      protein,
      fat,
      carbs,
      fiber: Math.floor(1 + Math.random() * 5),
      allergens: [],
      tags: ['需要手动确认'],
      cookingTime: '待确认',
      difficulty: '待确认'
    }
  };
}

app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    votingActive: checkVotingStatus(),
    menuCount: menu.length,
    totalVotes: Object.values(votes).reduce((a, b) => a + b, 0),
    features: {
      nutrition: true,
      history: true,
      suppliers: true
    }
  });
});

app.get('/api/menu', (req, res) => {
  res.json(menu);
});

app.get('/api/menu-with-nutrition', (req, res) => {
  const menuWithNutrition = menu.map(dish => ({
    ...dish,
    nutrition: nutritionData[dish.id] || null
  }));
  res.json(menuWithNutrition);
});

app.post('/api/menu', (req, res) => {
  try {
    let { name, description, image } = req.body;
    
    name = sanitizeString(name);
    description = sanitizeString(description);
    image = sanitizeString(image);
    
    if (!name || name.length === 0) {
      return res.status(400).json({ error: '菜名不能为空' });
    }
    
    if (name.length > 50) {
      return res.status(400).json({ error: '菜名太长，不能超过50个字符' });
    }
    
    const id = Date.now().toString() + '-' + Math.random().toString(36).substr(2, 6);
    const dish = { 
      id, 
      name: escapeHTML(name), 
      description: escapeHTML(description), 
      image,
      createdAt: new Date().toISOString()
    };
    
    menu.push(dish);
    safeWriteJSON(MENU_FILE, menu);
    io.emit('menuUpdated', menu);
    res.status(201).json(dish);
  } catch (error) {
    console.error('添加菜品失败:', error);
    res.status(500).json({ error: '添加菜品失败，请重试' });
  }
});

app.put('/api/menu/:id', (req, res) => {
  try {
    const { id } = req.params;
    let { name, description, image } = req.body;
    
    const index = menu.findIndex(d => d.id === id);
    if (index === -1) {
      return res.status(404).json({ error: '菜品不存在' });
    }
    
    if (name) menu[index].name = escapeHTML(sanitizeString(name));
    if (description !== undefined) menu[index].description = escapeHTML(sanitizeString(description));
    if (image !== undefined) menu[index].image = sanitizeString(image);
    
    safeWriteJSON(MENU_FILE, menu);
    io.emit('menuUpdated', menu);
    res.json(menu[index]);
  } catch (error) {
    res.status(500).json({ error: '更新失败' });
  }
});

app.delete('/api/menu/:id', (req, res) => {
  try {
    const { id } = req.params;
    const index = menu.findIndex(d => d.id === id);
    
    if (index === -1) {
      return res.status(404).json({ error: '菜品不存在' });
    }
    
    const deletedDish = menu[index];
    menu.splice(index, 1);
    delete votes[id];
    delete nutritionData[id];
    
    Object.keys(voterRecords).forEach(clientId => {
      if (voterRecords[clientId].votedDishes) {
        const dishIndex = voterRecords[clientId].votedDishes.indexOf(id);
        if (dishIndex > -1) {
          voterRecords[clientId].votedDishes.splice(dishIndex, 1);
        }
      }
    });
    
    safeWriteJSON(MENU_FILE, menu);
    safeWriteJSON(VOTES_FILE, votes);
    safeWriteJSON(VOTERS_FILE, voterRecords);
    safeWriteJSON(NUTRITION_FILE, nutritionData);
    
    io.emit('menuUpdated', menu);
    io.emit('votesUpdated', getVoteStats());
    
    res.json({ success: true, deleted: deletedDish.name });
  } catch (error) {
    console.error('删除菜品失败:', error);
    res.status(500).json({ error: '删除菜品失败，请重试' });
  }
});

app.post('/api/vote/:dishId', (req, res) => {
  try {
    if (!checkVotingStatus()) {
      return res.status(403).json({ 
        error: '投票已截止',
        reason: votingEndTime ? '已到达投票截止时间' : '管理员已手动关闭投票'
      });
    }
    
    const { dishId } = req.params;
    
    if (!menu.find(d => d.id === dishId)) {
      return res.status(404).json({ error: '菜品不存在或已被删除' });
    }
    
    const clientId = getClientId(req);
    
    if (!voterRecords[clientId]) {
      voterRecords[clientId] = {
        clientId,
        votedDishes: [],
        firstVoteTime: Date.now(),
        lastVoteTime: null
      };
    }
    
    if (voterRecords[clientId].votedDishes.includes(dishId)) {
      return res.status(429).json({ 
        error: '您已经投过票了',
        info: '每道菜只能投票一次'
      });
    }
    
    votes[dishId] = (votes[dishId] || 0) + 1;
    voterRecords[clientId].votedDishes.push(dishId);
    voterRecords[clientId].lastVoteTime = Date.now();
    
    safeWriteJSON(VOTES_FILE, votes);
    safeWriteJSON(VOTERS_FILE, voterRecords);
    
    const updatedVotes = getVoteStats();
    io.emit('voteCast', { dishId, votes: updatedVotes });
    
    res.json({ 
      success: true, 
      votes: votes[dishId],
      message: '投票成功！'
    });
  } catch (error) {
    console.error('投票失败:', error);
    res.status(500).json({ error: '投票失败，请重试' });
  }
});

app.get('/api/votes', (req, res) => {
  res.json(getVoteStats());
});

app.get('/api/user-votes', (req, res) => {
  const clientId = getClientId(req);
  const record = voterRecords[clientId];
  res.json({
    hasVoted: record ? record.votedDishes : [],
    votedDishes: record ? record.votedDishes : []
  });
});

app.post('/api/suggestion', (req, res) => {
  try {
    if (!checkVotingStatus()) {
      return res.status(403).json({ error: '投票已截止，无法提交建议' });
    }
    
    let { dishId, text } = req.body;
    
    text = sanitizeString(text);
    
    if (!text || text.length === 0) {
      return res.status(400).json({ error: '建议内容不能为空' });
    }
    
    if (text.length > 500) {
      return res.status(400).json({ error: '建议内容太长，不能超过500个字符' });
    }
    
    const clientId = getClientId(req);
    
    const suggestion = {
      id: Date.now().toString() + '-' + Math.random().toString(36).substr(2, 6),
      dishId,
      text: escapeHTML(text),
      clientId: clientId.substring(0, 16),
      createdAt: new Date().toISOString()
    };
    
    suggestions.push(suggestion);
    safeWriteJSON(SUGGESTIONS_FILE, suggestions);
    io.emit('newSuggestion', suggestion);
    
    res.json(suggestion);
  } catch (error) {
    console.error('提交建议失败:', error);
    res.status(500).json({ error: '提交建议失败，请重试' });
  }
});

app.get('/api/suggestions', (req, res) => {
  const { dishId } = req.query;
  let filtered = suggestions;
  if (dishId) {
    filtered = suggestions.filter(s => s.dishId === dishId);
  }
  res.json(filtered);
});

app.post('/api/voting/status', (req, res) => {
  try {
    let { active, endTime } = req.body;
    
    const wasActive = votingActive;
    votingActive = active !== false;
    
    if (endTime) {
      const endDate = new Date(endTime);
      if (!isNaN(endDate.getTime())) {
        votingEndTime = endDate.toISOString();
      } else {
        votingEndTime = null;
      }
    } else {
      votingEndTime = null;
    }
    
    if (wasActive && !votingActive) {
      archiveCurrentMenuToHistory();
    }
    
    saveState();
    io.emit('votingStatusChanged', { active: votingActive, endTime: votingEndTime });
    
    res.json({ active: votingActive, endTime: votingEndTime });
  } catch (error) {
    console.error('更新投票状态失败:', error);
    res.status(500).json({ error: '更新状态失败' });
  }
});

app.get('/api/voting/status', (req, res) => {
  checkVotingStatus();
  res.json({ 
    active: votingActive, 
    endTime: votingEndTime,
    now: new Date().toISOString()
  });
});

app.get('/api/nutrition/lookup/:dishName', (req, res) => {
  try {
    const { dishName } = req.params;
    const decodedName = decodeURIComponent(dishName);
    const result = lookupPublicNutrition(decodedName);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: '查询失败' });
  }
});

app.get('/api/nutrition/:dishId', (req, res) => {
  const { dishId } = req.params;
  const dish = menu.find(d => d.id === dishId);
  
  if (!dish) {
    return res.status(404).json({ error: '菜品不存在' });
  }
  
  const savedNutrition = nutritionData[dishId];
  
  if (savedNutrition) {
    res.json({
      dishId,
      dishName: dish.name,
      nutrition: savedNutrition,
      source: '已保存'
    });
  } else {
    const publicData = lookupPublicNutrition(dish.name);
    res.json({
      dishId,
      dishName: dish.name,
      nutrition: publicData.data,
      source: publicData.source,
      matchedName: publicData.matchedName,
      foundInDB: publicData.found
    });
  }
});

app.post('/api/nutrition/:dishId', (req, res) => {
  try {
    const { dishId } = req.params;
    const dish = menu.find(d => d.id === dishId);
    
    if (!dish) {
      return res.status(404).json({ error: '菜品不存在' });
    }
    
    const { calories, protein, fat, carbs, fiber, allergens, tags, cookingTime, difficulty } = req.body;
    
    nutritionData[dishId] = {
      dishId,
      dishName: dish.name,
      calories: Number(calories) || 0,
      protein: Number(protein) || 0,
      fat: Number(fat) || 0,
      carbs: Number(carbs) || 0,
      fiber: Number(fiber) || 0,
      allergens: Array.isArray(allergens) ? allergens : [],
      tags: Array.isArray(tags) ? tags : [],
      cookingTime: cookingTime || '',
      difficulty: difficulty || '',
      updatedAt: new Date().toISOString()
    };
    
    safeWriteJSON(NUTRITION_FILE, nutritionData);
    res.json({ success: true, nutrition: nutritionData[dishId] });
  } catch (error) {
    res.status(500).json({ error: '保存失败' });
  }
});

app.get('/api/history', (req, res) => {
  const { limit = 20, page = 1 } = req.query;
  const start = (page - 1) * limit;
  const end = start + Number(limit);
  
  res.json({
    total: historyRecords.length,
    page: Number(page),
    limit: Number(limit),
    records: historyRecords.slice(start, end)
  });
});

app.get('/api/history/:id', (req, res) => {
  const { id } = req.params;
  const record = historyRecords.find(r => r.id === id);
  
  if (!record) {
    return res.status(404).json({ error: '历史记录不存在' });
  }
  res.json(record);
});

app.get('/api/history/stats/monthly', (req, res) => {
  const stats = getMonthlyStats();
  res.json({
    month: new Date().toLocaleString('zh-CN', { month: 'long', year: 'numeric' }),
    totalRecords: historyRecords.length,
    topDishes: stats.slice(0, 10)
  });
});

app.get('/api/history/recommend', (req, res) => {
  const monthlyStats = getMonthlyStats();
  const recommended = generateNextWeekMenu(monthlyStats);
  
  res.json({
    generatedAt: new Date().toISOString(),
    monthlyStats: monthlyStats.slice(0, 5),
    weeklyMenu: recommended
  });
});

app.get('/api/suppliers', (req, res) => {
  res.json({
    suppliers: suppliersData.suppliers || [],
    lastUpdate: suppliersData.lastUpdate
  });
});

app.post('/api/suppliers', (req, res) => {
  try {
    const { name, contact, phone, address, rating, notes } = req.body;
    
    if (!name) {
      return res.status(400).json({ error: '供应商名称不能为空' });
    }
    
    const supplier = {
      id: Date.now().toString(),
      name: escapeHTML(sanitizeString(name)),
      contact: escapeHTML(sanitizeString(contact || '')),
      phone: sanitizeString(phone || ''),
      address: escapeHTML(sanitizeString(address || '')),
      rating: Number(rating) || 3,
      notes: escapeHTML(sanitizeString(notes || '')),
      createdAt: new Date().toISOString()
    };
    
    suppliersData.suppliers = suppliersData.suppliers || [];
    suppliersData.suppliers.push(supplier);
    suppliersData.lastUpdate = new Date().toISOString();
    
    safeWriteJSON(SUPPLIERS_FILE, suppliersData);
    res.status(201).json(supplier);
  } catch (error) {
    res.status(500).json({ error: '添加供应商失败' });
  }
});

app.put('/api/suppliers/:id', (req, res) => {
  try {
    const { id } = req.params;
    const index = suppliersData.suppliers?.findIndex(s => s.id === id);
    
    if (index === -1) {
      return res.status(404).json({ error: '供应商不存在' });
    }
    
    const { name, contact, phone, address, rating, notes } = req.body;
    
    if (name) suppliersData.suppliers[index].name = escapeHTML(sanitizeString(name));
    if (contact !== undefined) suppliersData.suppliers[index].contact = escapeHTML(sanitizeString(contact));
    if (phone !== undefined) suppliersData.suppliers[index].phone = sanitizeString(phone);
    if (address !== undefined) suppliersData.suppliers[index].address = escapeHTML(sanitizeString(address));
    if (rating !== undefined) suppliersData.suppliers[index].rating = Number(rating) || 3;
    if (notes !== undefined) suppliersData.suppliers[index].notes = escapeHTML(sanitizeString(notes));
    
    suppliersData.lastUpdate = new Date().toISOString();
    safeWriteJSON(SUPPLIERS_FILE, suppliersData);
    res.json(suppliersData.suppliers[index]);
  } catch (error) {
    res.status(500).json({ error: '更新失败' });
  }
});

app.delete('/api/suppliers/:id', (req, res) => {
  try {
    const { id } = req.params;
    const index = suppliersData.suppliers?.findIndex(s => s.id === id);
    
    if (index === -1) {
      return res.status(404).json({ error: '供应商不存在' });
    }
    
    suppliersData.suppliers.splice(index, 1);
    suppliersData.lastUpdate = new Date().toISOString();
    safeWriteJSON(SUPPLIERS_FILE, suppliersData);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: '删除失败' });
  }
});

app.get('/api/suppliers/quotes', (req, res) => {
  res.json({
    quotes: suppliersData.priceQuotes || [],
    lastUpdate: suppliersData.lastUpdate
  });
});

app.post('/api/suppliers/quotes', (req, res) => {
  try {
    const { supplierId, dishName, price, unit, validFrom, validTo, notes } = req.body;
    
    if (!supplierId || !dishName || price === undefined) {
      return res.status(400).json({ error: '供应商、菜品和价格不能为空' });
    }
    
    const supplier = suppliersData.suppliers?.find(s => s.id === supplierId);
    if (!supplier) {
      return res.status(404).json({ error: '供应商不存在' });
    }
    
    const quote = {
      id: Date.now().toString() + '-' + Math.random().toString(36).substr(2, 4),
      supplierId,
      supplierName: supplier.name,
      dishName: escapeHTML(sanitizeString(dishName)),
      price: Number(price),
      unit: sanitizeString(unit || '份'),
      validFrom: validFrom || new Date().toISOString(),
      validTo: validTo || null,
      notes: escapeHTML(sanitizeString(notes || '')),
      createdAt: new Date().toISOString(),
      active: true
    };
    
    suppliersData.priceQuotes = suppliersData.priceQuotes || [];
    suppliersData.priceQuotes.push(quote);
    suppliersData.lastUpdate = new Date().toISOString();
    
    safeWriteJSON(SUPPLIERS_FILE, suppliersData);
    res.status(201).json(quote);
  } catch (error) {
    res.status(500).json({ error: '添加报价失败' });
  }
});

app.delete('/api/suppliers/quotes/:id', (req, res) => {
  try {
    const { id } = req.params;
    const index = suppliersData.priceQuotes?.findIndex(q => q.id === id);
    
    if (index === -1) {
      return res.status(404).json({ error: '报价不存在' });
    }
    
    suppliersData.priceQuotes.splice(index, 1);
    suppliersData.lastUpdate = new Date().toISOString();
    safeWriteJSON(SUPPLIERS_FILE, suppliersData);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: '删除失败' });
  }
});

app.get('/api/suppliers/compare', (req, res) => {
  try {
    const stats = getVoteStats().sort((a, b) => (b.votes || 0) - (a.votes || 0));
    const topDishes = stats.filter(d => d.votes > 0);
    
    const purchaseList = [];
    for (let i = 0; i < topDishes.length; i++) {
      if (i < Math.max(1, Math.ceil(topDishes.length / 2))) {
        const dish = topDishes[i];
        if (dish && dish.name) {
          purchaseList.push({
            id: dish.id,
            name: String(dish.name),
            votes: dish.votes || 0,
            estimatedQuantity: Math.max(10, (dish.votes || 0) * 5),
            nutrition: nutritionData[dish.id] || null
          });
        }
      }
    }
    
    const comparison = findBestSuppliers(purchaseList);
    res.json(comparison);
  } catch (error) {
    res.status(500).json({ error: '比价计算失败' });
  }
});

app.get('/api/stats', (req, res) => {
  try {
    checkVotingStatus();
    
    const stats = getVoteStats().sort((a, b) => (b.votes || 0) - (a.votes || 0));
    const topDishes = stats.filter(d => d.votes > 0);
    const winningDish = topDishes[0] || null;
    
    const purchaseList = [];
    for (let i = 0; i < topDishes.length; i++) {
      if (i < Math.max(1, Math.ceil(topDishes.length / 2))) {
        const dish = topDishes[i];
        if (dish && dish.name) {
          purchaseList.push({
            id: dish.id,
            name: String(dish.name),
            description: dish.description || '',
            image: dish.image || '',
            votes: dish.votes || 0,
            nutrition: dish.nutrition || null,
            estimatedQuantity: Math.max(10, (dish.votes || 0) * 5)
          });
        }
      }
    }
    
    const uniqueVoters = Object.keys(voterRecords).length;
    const totalVotes = Object.values(votes).reduce((a, b) => a + b, 0);
    const monthlyStats = getMonthlyStats();
    const supplierComparison = findBestSuppliers(purchaseList);
    
    res.json({
      topDishes,
      winningDish,
      purchaseList,
      suggestions: suggestions.slice(-50),
      votingActive,
      votingEndTime,
      supplierComparison,
      monthlyStats: monthlyStats.slice(0, 5),
      historyCount: historyRecords.length,
      summary: {
        totalDishes: menu.length,
        totalVotes,
        uniqueVoters,
        totalSuggestions: suggestions.length,
        totalSuppliers: suppliersData.suppliers?.length || 0,
        totalQuotes: suppliersData.priceQuotes?.length || 0,
        historyRecords: historyRecords.length
      }
    });
  } catch (error) {
    console.error('获取统计失败:', error);
    res.status(500).json({ 
      error: '获取统计失败',
      topDishes: [],
      winningDish: null,
      purchaseList: [],
      suggestions: [],
      votingActive,
      votingEndTime
    });
  }
});

app.post('/api/reset', (req, res) => {
  try {
    const { confirm } = req.body;
    if (confirm !== 'yes') {
      return res.status(400).json({ error: '需要确认重置' });
    }
    
    menu = [];
    votes = {};
    suggestions = [];
    voterRecords = {};
    nutritionData = {};
    votingActive = true;
    votingEndTime = null;
    
    safeWriteJSON(MENU_FILE, menu);
    safeWriteJSON(VOTES_FILE, votes);
    safeWriteJSON(SUGGESTIONS_FILE, suggestions);
    safeWriteJSON(VOTERS_FILE, voterRecords);
    safeWriteJSON(NUTRITION_FILE, nutritionData);
    saveState();
    
    io.emit('menuUpdated', menu);
    io.emit('votesUpdated', getVoteStats());
    io.emit('votingStatusChanged', { active: true, endTime: null });
    
    res.json({ success: true, message: '所有数据已重置' });
  } catch (error) {
    console.error('重置失败:', error);
    res.status(500).json({ error: '重置失败' });
  }
});

io.on('connection', (socket) => {
  checkVotingStatus();
  socket.emit('initialData', {
    menu,
    votes: getVoteStats(),
    votingStatus: { active: votingActive, endTime: votingEndTime }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('========================================');
  console.log('🍽️  社区食堂菜品投票系统已启动');
  console.log('========================================');
  console.log(`📡  服务地址: http://localhost:${PORT}`);
  console.log(`👨‍💼  管理员端: http://localhost:${PORT}/admin.html`);
  console.log(`🗳️  投票端: http://localhost:${PORT}/vote.html`);
  console.log(`📊  统计端: http://localhost:${PORT}/stats.html`);
  console.log(`⚙️  健康检查: http://localhost:${PORT}/api/health`);
  console.log('========================================');
  console.log('✨ 新增功能模块:');
  console.log('   🥗 营养数据API: /api/nutrition/*');
  console.log('   📅 历史回顾API: /api/history/*');
  console.log('   🏪 供应商比价API: /api/suppliers/*');
  console.log('========================================');
  console.log(`📋 当前菜品数: ${menu.length}`);
  console.log(`🗳️ 当前投票数: ${Object.values(votes).reduce((a,b)=>a+b,0)}`);
  console.log(`⏰ 投票状态: ${votingActive ? '开启' : '关闭'}`);
  if (votingEndTime) {
    console.log(`⏳ 截止时间: ${new Date(votingEndTime).toLocaleString('zh-CN')}`);
  }
  console.log(`📚 历史记录数: ${historyRecords.length}`);
  console.log(`🏪 供应商数: ${suppliersData.suppliers?.length || 0}`);
  console.log(`💰 报价数: ${suppliersData.priceQuotes?.length || 0}`);
  console.log('========================================');
});
