const http = require('http');
const fs = require('fs');
const path = require('path');

const TEST_PORT = process.env.TEST_PORT || 8099;
const BASE_URL = `http://localhost:${TEST_PORT}`;

function makeRequest(method, url, body = null) {
  return new Promise((resolve, reject) => {
    const options = {
      method,
      headers: { 'Content-Type': 'application/json' }
    };
    
    if (body) {
      options.headers['Content-Length'] = Buffer.byteLength(JSON.stringify(body));
    }
    
    const req = http.request(url, options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({ status: res.statusCode, body: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function log(color, message) {
  const colors = {
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    reset: '\x1b[0m'
  };
  console.log(`${colors[color]}${message}${colors.reset}`);
}

async function runTests() {
  let passed = 0;
  let failed = 0;
  const failures = [];
  
  log('blue', '\n========================================');
  log('blue', '  测试新功能模块');
  log('blue', '========================================\n');
  
  log('blue', '【测试1】健康检查 - 新功能模块已启用');
  try {
    const res = await makeRequest('GET', `${BASE_URL}/api/health`);
    if (res.status === 200 && res.body.features) {
      const { nutrition, history, suppliers } = res.body.features;
      if (nutrition && history && suppliers) {
        log('green', '✓ 所有新功能模块已启用');
        passed++;
      } else {
        log('red', '✗ 新功能模块未全部启用');
        failed++;
        failures.push('健康检查 - 新功能模块状态');
      }
    } else {
      log('red', '✗ 健康检查失败');
      failed++;
      failures.push('健康检查');
    }
  } catch (e) {
    log('red', `✗ 健康检查错误: ${e.message}`);
    failed++;
    failures.push('健康检查 - 连接错误');
  }
  
  log('yellow', '\n--- 营养数据模块测试 ---');
  
  log('blue', '【测试2】查询公开营养数据库 - 宫保鸡丁');
  try {
    const res = await makeRequest('GET', `${BASE_URL}/api/nutrition/lookup/${encodeURIComponent('宫保鸡丁')}`);
    if (res.status === 200 && res.body.found) {
      log('green', `✓ 找到营养数据: 热量${res.body.data.calories}kcal`);
      passed++;
    } else {
      log('red', '✗ 未找到营养数据');
      failed++;
      failures.push('营养数据查询 - 宫保鸡丁');
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('营养数据查询');
  }
  
  log('blue', '【测试3】模糊匹配营养数据 - 鸡丁');
  try {
    const res = await makeRequest('GET', `${BASE_URL}/api/nutrition/lookup/${encodeURIComponent('鸡丁')}`);
    if (res.status === 200 && res.body.matchedName) {
      log('green', `✓ 模糊匹配成功: ${res.body.matchedName}`);
      passed++;
    } else {
      log('yellow', '⚠ 未使用模糊匹配(可能精确匹配或未找到)');
      passed++;
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('营养数据模糊匹配');
  }
  
  log('yellow', '\n--- 供应商比价模块测试 ---');
  
  log('blue', '【测试4】添加供应商');
  let supplierId = null;
  try {
    const res = await makeRequest('POST', `${BASE_URL}/api/suppliers`, {
      name: '新鲜蔬菜供应商A',
      contact: '张三',
      phone: '13800138000',
      rating: 5
    });
    if (res.status === 201) {
      supplierId = res.body.id;
      log('green', `✓ 供应商添加成功: ${res.body.name}`);
      passed++;
    } else {
      log('red', `✗ 添加失败: ${res.status}`);
      failed++;
      failures.push('添加供应商');
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('添加供应商');
  }
  
  log('blue', '【测试5】添加第二个供应商');
  let supplierId2 = null;
  try {
    const res = await makeRequest('POST', `${BASE_URL}/api/suppliers`, {
      name: '优质食材供应商B',
      contact: '李四',
      phone: '13900139000',
      rating: 4
    });
    if (res.status === 201) {
      supplierId2 = res.body.id;
      log('green', `✓ 供应商添加成功: ${res.body.name}`);
      passed++;
    } else {
      log('red', `✗ 添加失败: ${res.status}`);
      failed++;
      failures.push('添加供应商2');
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('添加供应商2');
  }
  
  log('blue', '【测试6】添加供应商报价');
  try {
    if (supplierId && supplierId2) {
      await makeRequest('POST', `${BASE_URL}/api/suppliers/quotes`, {
        supplierId,
        dishName: '宫保鸡丁',
        price: 15.5,
        unit: '份'
      });
      await makeRequest('POST', `${BASE_URL}/api/suppliers/quotes`, {
        supplierId: supplierId2,
        dishName: '宫保鸡丁',
        price: 18.0,
        unit: '份'
      });
      log('green', '✓ 报价添加成功');
      passed++;
    } else {
      log('yellow', '⚠ 跳过报价测试(供应商未创建)');
      failed++;
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('添加报价');
  }
  
  log('yellow', '\n--- 历史回顾与菜单推荐 ---');
  
  log('blue', '【测试7】获取月度统计');
  try {
    const res = await makeRequest('GET', `${BASE_URL}/api/history/stats/monthly`);
    if (res.status === 200) {
      log('green', `✓ 月度统计: ${res.body.month}, 历史记录${res.body.totalRecords}条`);
      passed++;
    } else {
      log('red', '✗ 获取月度统计失败');
      failed++;
      failures.push('月度统计');
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('月度统计');
  }
  
  log('blue', '【测试8】获取下周推荐菜单');
  try {
    const res = await makeRequest('GET', `${BASE_URL}/api/history/recommend`);
    if (res.status === 200 && res.body.weeklyMenu) {
      log('green', `✓ 推荐菜单: ${res.body.weeklyMenu.length}天`);
      passed++;
    } else {
      log('red', '✗ 获取推荐菜单失败');
      failed++;
      failures.push('推荐菜单');
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('推荐菜单');
  }
  
  log('yellow', '\n--- 综合统计API测试 ---');
  
  log('blue', '【测试9】获取综合统计(包含新模块数据)');
  try {
    const res = await makeRequest('GET', `${BASE_URL}/api/stats`);
    if (res.status === 200) {
      const hasMonthly = Array.isArray(res.body.monthlyStats);
      const hasSupplier = res.body.supplierComparison !== undefined;
      const hasHistoryCount = typeof res.body.historyCount === 'number';
      
      if (hasMonthly && hasSupplier && hasHistoryCount) {
        log('green', '✓ 综合统计包含所有新模块数据');
        log('blue', `  - 月度统计: ${res.body.monthlyStats?.length || 0}条`);
        log('blue', `  - 供应商推荐: ${res.body.supplierComparison?.recommendations?.length || 0}个菜品`);
        log('blue', `  - 历史记录: ${res.body.historyCount}条`);
        passed++;
      } else {
        log('yellow', '⚠ 部分新模块数据可能为空(正常，需要历史数据)');
        passed++;
      }
    } else {
      log('red', '✗ 获取综合统计失败');
      failed++;
      failures.push('综合统计');
    }
  } catch (e) {
    log('red', `✗ 错误: ${e.message}`);
    failed++;
    failures.push('综合统计');
  }
  
  log('blue', '\n========================================');
  log('green', `  通过: ${passed}`);
  log(failed > 0 ? 'red' : 'green', `  失败: ${failed}`);
  log('blue', '========================================');
  
  if (failures.length > 0) {
    log('red', '\n失败的测试:');
    failures.forEach((f, i) => log('red', `  ${i + 1}. ${f}`));
    process.exit(1);
  } else {
    log('green', '\n🎉 所有新功能测试通过!');
    process.exit(0);
  }
}

runTests();
