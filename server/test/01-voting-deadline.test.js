const { sleep, request, createClientIdentity, log, printTestResult, TEST_PORT } = require('./test-utils');

module.exports = async function runDeadlineTests() {
  log('cyan', '\n========================================');
  log('cyan', '🧪 测试套件 1: 投票截止边界校验');
  log('cyan', '========================================\n');
  
  const results = [];
  let testDishId = null;
  
  log('yellow', '前置准备: 创建测试菜品...');
  
  const client = createClientIdentity('deadline-test');
  
  const createRes = await request('POST', '/api/menu', {
    body: { name: '截止时间测试菜', description: '用于测试截止时间边界' },
    ip: client.ip,
    userAgent: client.userAgent,
    language: client.language
  });
  
  if (createRes.statusCode !== 201) {
    log('red', '❌ 无法创建测试菜品，跳过此测试套件');
    return [{ name: '创建测试菜品', passed: false, message: `状态码: ${createRes.statusCode}` }];
  }
  
  testDishId = createRes.body.id;
  log('green', `  ✓ 测试菜品创建成功: ${testDishId}\n`);

  const tests = [
    {
      name: '1.1 投票开启时可以正常投票',
      async run() {
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        return {
          passed: voteRes.statusCode === 200 && voteRes.body.success === true,
          message: voteRes.statusCode === 200 ? 
            `投票成功，当前票数: ${voteRes.body.votes}` : 
            `状态码: ${voteRes.statusCode}, 响应: ${JSON.stringify(voteRes.body)}`
        };
      }
    },
    
    {
      name: '1.2 手动截止投票后立即被拒绝',
      async run() {
        await request('POST', '/api/voting/status', {
          body: { active: false, endTime: null }
        });
        
        const client2 = createClientIdentity('deadline-test-2');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client2.ip,
          userAgent: client2.userAgent,
          language: client2.language
        });
        
        return {
          passed: voteRes.statusCode === 403,
          message: voteRes.statusCode === 403 ? 
            `正确拒绝，错误信息: ${voteRes.body.error}` : 
            `状态码: ${voteRes.statusCode}, 预期: 403`
        };
      }
    },
    
    {
      name: '1.3 手动开启投票后可以继续投票',
      async run() {
        await request('POST', '/api/voting/status', {
          body: { active: true, endTime: null }
        });
        
        const client3 = createClientIdentity('deadline-test-3');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client3.ip,
          userAgent: client3.userAgent,
          language: client3.language
        });
        
        return {
          passed: voteRes.statusCode === 200,
          message: voteRes.statusCode === 200 ? 
            `重新开启后投票成功` : 
            `状态码: ${voteRes.statusCode}`
        };
      }
    },
    
    {
      name: '1.4 设置未来截止时间后当前仍可投票',
      async run() {
        const futureTime = new Date(Date.now() + 5000);
        
        await request('POST', '/api/voting/status', {
          body: { active: true, endTime: futureTime.toISOString() }
        });
        
        const client4 = createClientIdentity('deadline-test-4');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client4.ip,
          userAgent: client4.userAgent,
          language: client4.language
        });
        
        return {
          passed: voteRes.statusCode === 200,
          message: voteRes.statusCode === 200 ? 
            `截止前可投票，截止时间: ${futureTime.toLocaleTimeString()}` : 
            `状态码: ${voteRes.statusCode}`
        };
      }
    },
    
    {
      name: '1.5 截止时间到达后自动拒绝投票（边界测试）',
      async run() {
        const nearFuture = new Date(Date.now() + 2000);
        
        await request('POST', '/api/voting/status', {
          body: { active: true, endTime: nearFuture.toISOString() }
        });
        
        await sleep(2500);
        
        const client5 = createClientIdentity('deadline-test-5');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client5.ip,
          userAgent: client5.userAgent,
          language: client5.language
        });
        
        return {
          passed: voteRes.statusCode === 403,
          message: voteRes.statusCode === 403 ? 
            `截止后自动拒绝，原因: ${voteRes.body.reason || voteRes.body.error}` : 
            `状态码: ${voteRes.statusCode}, 预期: 403`
        };
      }
    },
    
    {
      name: '1.6 设置过去时间直接拒绝投票',
      async run() {
        const pastTime = new Date(Date.now() - 3600000);
        
        await request('POST', '/api/voting/status', {
          body: { active: true, endTime: pastTime.toISOString() }
        });
        
        await sleep(1500);
        
        const client6 = createClientIdentity('deadline-test-6');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client6.ip,
          userAgent: client6.userAgent,
          language: client6.language
        });
        
        return {
          passed: voteRes.statusCode === 403,
          message: voteRes.statusCode === 403 ? 
            `过去时间设置后立即拒绝` : 
            `状态码: ${voteRes.statusCode}`
        };
      }
    },
    
    {
      name: '1.7 截止后建议接口也被拒绝',
      async run() {
        const client7 = createClientIdentity('deadline-test-7');
        const sugRes = await request('POST', '/api/suggestion', {
          body: { dishId: testDishId, text: '测试建议' },
          ip: client7.ip,
          userAgent: client7.userAgent,
          language: client7.language
        });
        
        return {
          passed: sugRes.statusCode === 403,
          message: sugRes.statusCode === 403 ? 
            `建议接口正确拒绝` : 
            `状态码: ${sugRes.statusCode}`
        };
      }
    },
    
    {
      name: '1.8 开启投票后恢复所有接口',
      async run() {
        await request('POST', '/api/voting/status', {
          body: { active: true, endTime: null }
        });
        
        const client8 = createClientIdentity('deadline-test-8');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client8.ip,
          userAgent: client8.userAgent,
          language: client8.language
        });
        
        const sugRes = await request('POST', '/api/suggestion', {
          body: { dishId: testDishId, text: '恢复后的建议' },
          ip: client8.ip,
          userAgent: client8.userAgent,
          language: client8.language
        });
        
        return {
          passed: voteRes.statusCode === 200 && sugRes.statusCode === 200,
          message: `投票: ${voteRes.statusCode}, 建议: ${sugRes.statusCode}`
        };
      }
    },
    
    {
      name: '1.9 状态API正确返回投票状态',
      async run() {
        const statusRes = await request('GET', '/api/voting/status');
        return {
          passed: statusRes.statusCode === 200 && 
                  typeof statusRes.body.active === 'boolean' &&
                  statusRes.body.now,
          message: `active: ${statusRes.body.active}, now: ${statusRes.body.now}`
        };
      }
    },
    
    {
      name: '1.10 延迟请求在截止后仍被拦截（防并发漏洞）',
      async run() {
        const nearFuture = new Date(Date.now() + 1500);
        
        await request('POST', '/api/voting/status', {
          body: { active: true, endTime: nearFuture.toISOString() }
        });
        
        const client9 = createClientIdentity('deadline-test-9');
        
        await sleep(2000);
        
        const promises = [];
        for (let i = 0; i < 5; i++) {
          promises.push(request('POST', `/api/vote/${testDishId}`, {
            ip: client9.ip,
            userAgent: client9.userAgent + i,
            language: client9.language
          }));
        }
        
        const responses = await Promise.all(promises);
        const allRejected = responses.every(r => r.statusCode === 403);
        
        return {
          passed: allRejected,
          message: allRejected ? 
            `5个并发请求全部被正确拒绝` : 
            `被拒绝数量: ${responses.filter(r => r.statusCode === 403).length}/5`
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
    `\n📊 套件1结果: ${passedCount}/${totalCount} 通过`);
  
  return results;
};
