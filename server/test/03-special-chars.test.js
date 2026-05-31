const { request, createClientIdentity, log, printTestResult } = require('./test-utils');

module.exports = async function runSpecialCharsTests() {
  log('cyan', '\n========================================');
  log('cyan', '🧪 测试套件 3: 特殊字符与数据完整性');
  log('cyan', '========================================\n');
  
  const results = [];
  const adminClient = createClientIdentity('admin-special');
  
  log('yellow', '前置准备: 重置数据...');
  
  await request('POST', '/api/reset', {
    body: { confirm: 'yes' }
  });
  
  log('green', '  ✓ 数据已重置\n');

  const tests = [
    {
      name: '3.1 中文菜名正常存储',
      async run() {
        const chineseNames = [
          '红烧肉',
          '鱼香肉丝',
          '宫保鸡丁',
          '麻婆豆腐'
        ];
        
        let allSuccess = true;
        const messages = [];
        
        for (const name of chineseNames) {
          const res = await request('POST', '/api/menu', {
            body: { name, description: '测试描述' },
            ip: adminClient.ip,
            userAgent: adminClient.userAgent,
            language: adminClient.language
          });
          
          if (res.statusCode !== 201) {
            allSuccess = false;
          }
          messages.push(`${name}: ${res.statusCode}`);
        }
        
        return {
          passed: allSuccess,
          message: messages.join(', ')
        };
      }
    },
    
    {
      name: '3.2 包含特殊符号的菜名被正确处理',
      async run() {
        const specialNames = [
          '辣子鸡(微辣)',
          '糖醋排骨&糖醋里脊',
          '清蒸鲈鱼<新鲜>',
          '蒜蓉西兰花"有机"',
          '可乐鸡翅\'特价\''
        ];
        
        let allSuccess = true;
        const messages = [];
        
        for (const name of specialNames) {
          const res = await request('POST', '/api/menu', {
            body: { name, description: '测试描述' },
            ip: adminClient.ip,
            userAgent: adminClient.userAgent,
            language: adminClient.language
          });
          
          if (res.statusCode !== 201) {
            allSuccess = false;
          }
          messages.push(`${name}: ${res.statusCode}`);
        }
        
        return {
          passed: allSuccess,
          message: messages.join(', ')
        };
      }
    },
    
    {
      name: '3.3 包含HTML标签的菜名被转义（XSS防护）',
      async run() {
        const xssName = '<script>alert("xss")</script>恶意菜名';
        
        const createRes = await request('POST', '/api/menu', {
          body: { name: xssName, description: '测试XSS' },
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        const menuRes = await request('GET', '/api/menu');
        const createdDish = menuRes.body?.find(d => d.id === createRes.body?.id);
        
        const storedName = createdDish?.name || '';
        const hasEscaped = !storedName.includes('<script>') && 
                          storedName.includes('&lt;script&gt;');
        
        return {
          passed: createRes.statusCode === 201 && hasEscaped,
          message: hasEscaped ? 
            `HTML标签已被转义: ${storedName.substring(0, 50)}...` : 
            `原始存储: ${storedName.substring(0, 50)}...`
        };
      }
    },
    
    {
      name: '3.4 超长菜名被截断或拒绝',
      async run() {
        const longName = 'A'.repeat(100);
        
        const res = await request('POST', '/api/menu', {
          body: { name: longName, description: '超长菜名测试' },
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        return {
          passed: res.statusCode === 400,
          message: res.statusCode === 400 ? 
            `正确拒绝超长菜名: ${res.body?.error}` : 
            `状态码: ${res.statusCode}`
        };
      }
    },
    
    {
      name: '3.5 空菜名被拒绝',
      async run() {
        const res = await request('POST', '/api/menu', {
          body: { name: '', description: '空菜名测试' },
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        return {
          passed: res.statusCode === 400,
          message: res.statusCode === 400 ? 
            `正确拒绝空菜名: ${res.body?.error}` : 
            `状态码: ${res.statusCode}`
        };
      }
    },
    
    {
      name: '3.6 包含特殊字符的菜品能正常投票',
      async run() {
        const createRes = await request('POST', '/api/menu', {
          body: { name: '【麻辣】香锅&火锅', description: '测试特殊字符菜品投票' },
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        const dishId = createRes.body?.id;
        const voter = createClientIdentity('special-voter');
        
        const voteRes = await request('POST', `/api/vote/${dishId}`, {
          ip: voter.ip,
          userAgent: voter.userAgent,
          language: voter.language
        });
        
        return {
          passed: createRes.statusCode === 201 && voteRes.statusCode === 200,
          message: `创建: ${createRes.statusCode}, 投票: ${voteRes.statusCode}`
        };
      }
    },
    
    {
      name: '3.7 统计页面能正确显示特殊字符菜品',
      async run() {
        const statsRes = await request('GET', '/api/stats');
        const topDishes = statsRes.body?.topDishes || [];
        const purchaseList = statsRes.body?.purchaseList || [];
        
        const noUndefined = [...topDishes, ...purchaseList].every(
          d => d.name !== undefined && typeof d.name === 'string'
        );
        
        return {
          passed: statsRes.statusCode === 200 && noUndefined,
          message: `统计接口正常，菜品数: ${topDishes.length}, 采购清单: ${purchaseList.length}`
        };
      }
    },
    
    {
      name: '3.8 包含Unicode和Emoji的菜名处理',
      async run() {
        const unicodeNames = [
          '🍜 日式拉面',
          '🍕 意式披萨',
          '🍣 三文鱼刺身',
          '🌶️ 超级辣麻辣香锅'
        ];
        
        let allSuccess = true;
        const messages = [];
        
        for (const name of unicodeNames) {
          const res = await request('POST', '/api/menu', {
            body: { name, description: 'Unicode测试' },
            ip: adminClient.ip,
            userAgent: adminClient.userAgent,
            language: adminClient.language
          });
          
          if (res.statusCode !== 201) {
            allSuccess = false;
          }
          messages.push(`${name}: ${res.statusCode}`);
        }
        
        return {
          passed: allSuccess,
          message: messages.join(', ')
        };
      }
    },
    
    {
      name: '3.9 包含SQL注入尝试的菜名被正确处理',
      async run() {
        const sqlAttempts = [
          "' OR '1'='1",
          'DROP TABLE menu;',
          'admin" --',
          "test'); DROP TABLE users;--"
        ];
        
        let allSuccess = true;
        const messages = [];
        
        for (const name of sqlAttempts) {
          const res = await request('POST', '/api/menu', {
            body: { name, description: 'SQL注入测试' },
            ip: adminClient.ip,
            userAgent: adminClient.userAgent,
            language: adminClient.language
          });
          
          if (res.statusCode !== 201) {
            allSuccess = false;
          }
          messages.push(`状态: ${res.statusCode}`);
        }
        
        return {
          passed: allSuccess,
          message: `SQL注入尝试全部正确处理: ${messages.join(', ')}`
        };
      }
    },
    
    {
      name: '3.10 菜单列表完整性验证（无遗漏菜品）',
      async run() {
        const menuRes = await request('GET', '/api/menu');
        const menuCount = menuRes.body?.length || 0;
        
        const votesRes = await request('GET', '/api/votes');
        const votesCount = votesRes.body?.length || 0;
        
        return {
          passed: menuRes.statusCode === 200 && 
                  votesRes.statusCode === 200 && 
                  menuCount === votesCount &&
                  menuCount > 0,
          message: `菜单: ${menuCount} 项, 投票统计: ${votesCount} 项 (一致: ${menuCount === votesCount})`
        };
      }
    },
    
    {
      name: '3.11 特殊字符建议正常存储',
      async run() {
        const menuRes = await request('GET', '/api/menu');
        const dishes = menuRes.body || [];
        
        if (dishes.length === 0) {
          return { passed: false, message: '没有可用菜品进行测试' };
        }
        
        const dishId = dishes[0].id;
        const suggestions = [
          '建议少放点盐，太咸了！',
          '能不能加点辣椒🌶️？',
          '<script>alert("恶意建议")</script>',
          '很好吃，下次还买！👍'
        ];
        
        const voter = createClientIdentity('suggestion-tester');
        let allSuccess = true;
        
        for (const text of suggestions) {
          const res = await request('POST', '/api/suggestion', {
            body: { dishId, text },
            ip: voter.ip,
            userAgent: voter.userAgent,
            language: voter.language
          });
          
          if (res.statusCode !== 200) {
            allSuccess = false;
          }
        }
        
        return {
          passed: allSuccess,
          message: `提交了 ${suggestions.length} 条建议，全部成功`
        };
      }
    },
    
    {
      name: '3.12 批量创建后数据一致性',
      async run() {
        const testClient = createClientIdentity('batch-tester');
        
        const batchNames = [
          '批量菜品1',
          '批量菜品2',
          '批量菜品3'
        ];
        
        for (const name of batchNames) {
          await request('POST', '/api/menu', {
            body: { name, description: '批量测试' },
            ip: testClient.ip,
            userAgent: testClient.userAgent,
            language: testClient.language
          });
        }
        
        const menuRes = await request('GET', '/api/menu');
        const votesRes = await request('GET', '/api/votes');
        
        const allMenuHaveIds = menuRes.body?.every(d => d.id && d.name);
        const allVotesHaveIds = votesRes.body?.every(d => d.id && d.name);
        
        return {
          passed: allMenuHaveIds && allVotesHaveIds && 
                  menuRes.body?.length === votesRes.body?.length,
          message: `菜单ID完整: ${allMenuHaveIds}, 投票ID完整: ${allVotesHaveIds}, 数量一致: ${menuRes.body?.length === votesRes.body?.length}`
        };
      }
    },
    
    {
      name: '3.13 删除菜品后数据清理',
      async run() {
        const createRes = await request('POST', '/api/menu', {
          body: { name: '待删除菜品', description: '删除测试' },
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        const dishId = createRes.body?.id;
        
        const voter = createClientIdentity('delete-voter');
        await request('POST', `/api/vote/${dishId}`, {
          ip: voter.ip,
          userAgent: voter.userAgent,
          language: voter.language
        });
        
        const deleteRes = await request('DELETE', `/api/menu/${dishId}`, {
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        const menuRes = await request('GET', '/api/menu');
        const stillExists = menuRes.body?.some(d => d.id === dishId);
        
        return {
          passed: deleteRes.statusCode === 200 && !stillExists,
          message: `删除状态: ${deleteRes.statusCode}, 仍存在: ${stillExists}`
        };
      }
    },
    
    {
      name: '3.14 健康检查接口正常',
      async run() {
        const healthRes = await request('GET', '/api/health');
        
        return {
          passed: healthRes.statusCode === 200 && 
                  healthRes.body?.status === 'ok',
          message: `健康检查: ${healthRes.statusCode}, 状态: ${healthRes.body?.status}`
        };
      }
    }
  ];

  for (const test of tests) {
    try {
      const result = await test.run();
      results.push({ name: test.name, ...result });
      printTestResult(test.name, result.passed, result.message);
    } catch (e) {
      results.push({ name: test.name, passed: false, message: `异常: ${e.message}` });
      printTestResult(test.name, false, `异常: ${e.message}`);
    }
  }
  
  const passedCount = results.filter(r => r.passed).length;
  const totalCount = results.length;
  
  log(passedCount === totalCount ? 'green' : 'yellow', 
    `\n📊 套件3结果: ${passedCount}/${totalCount} 通过`);
  
  return results;
};
