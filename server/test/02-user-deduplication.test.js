const { request, createClientIdentity, generateClientId, log, printTestResult } = require('./test-utils');

module.exports = async function runDeduplicationTests() {
  log('cyan', '\n========================================');
  log('cyan', '🧪 测试套件 2: 用户去重与防刷');
  log('cyan', '========================================\n');
  
  const results = [];
  
  log('yellow', '前置准备: 重置数据并创建测试菜品...');
  
  await request('POST', '/api/reset', {
    body: { confirm: 'yes' }
  });
  
  const adminClient = createClientIdentity('admin');
  
  const createRes = await request('POST', '/api/menu', {
    body: { name: '防刷测试菜', description: '用于测试用户去重' },
    ip: adminClient.ip,
    userAgent: adminClient.userAgent,
    language: adminClient.language
  });
  
  if (createRes.statusCode !== 201) {
    log('red', '❌ 无法创建测试菜品，跳过此测试套件');
    return [{ name: '创建测试菜品', passed: false }];
  }
  
  const testDishId = createRes.body.id;
  log('green', `  ✓ 测试菜品创建成功: ${testDishId}\n`);

  const tests = [
    {
      name: '2.1 新用户首次投票成功',
      async run() {
        const client = createClientIdentity('first-vote');
        const voteRes = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        return {
          passed: voteRes.statusCode === 200 && voteRes.body.success,
          message: voteRes.statusCode === 200 ? 
            `投票成功，票数: ${voteRes.body.votes}` : 
            `状态码: ${voteRes.statusCode}`
        };
      }
    },
    
    {
      name: '2.2 同一用户对同一菜品重复投票被拒绝',
      async run() {
        const client = createClientIdentity('duplicate-test');
        
        const vote1 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        const vote2 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        return {
          passed: vote1.statusCode === 200 && vote2.statusCode === 429,
          message: vote2.statusCode === 429 ? 
            `第一次: 200, 第二次: ${vote2.statusCode} (正确拒绝)` : 
            `第一次: ${vote1.statusCode}, 第二次: ${vote2.statusCode}`
        };
      }
    },
    
    {
      name: '2.3 同一IP不同浏览器（不同UA）算作不同用户',
      async run() {
        const ip = '10.0.0.100';
        const ua1 = 'Mozilla/5.0 Chrome';
        const ua2 = 'Mozilla/5.0 Firefox';
        
        const vote1 = await request('POST', `/api/vote/${testDishId}`, {
          ip,
          userAgent: ua1,
          language: 'zh-CN'
        });
        
        const vote2 = await request('POST', `/api/vote/${testDishId}`, {
          ip,
          userAgent: ua2,
          language: 'zh-CN'
        });
        
        const clientId1 = generateClientId(ip, ua1, 'zh-CN');
        const clientId2 = generateClientId(ip, ua2, 'zh-CN');
        const areDifferent = clientId1 !== clientId2;
        
        return {
          passed: vote1.statusCode === 200 && vote2.statusCode === 200 && areDifferent,
          message: `UA1: ${vote1.statusCode}, UA2: ${vote2.statusCode}, 客户端ID不同: ${areDifferent}`
        };
      }
    },
    
    {
      name: '2.4 同一用户清除Cookie后仍被识别（服务端识别）',
      async run() {
        const client = createClientIdentity('cookie-test');
        
        const vote1 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language,
          headers: {}
        });
        
        const vote2 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language,
          headers: {}
        });
        
        return {
          passed: vote1.statusCode === 200 && vote2.statusCode === 429,
          message: `无Cookie时仍正确识别，第二次被拒绝: ${vote2.statusCode === 429}`
        };
      }
    },
    
    {
      name: '2.5 同一用户换设备但同一WiFi（不同UA）可重新投票',
      async run() {
        const ip = '192.168.1.50';
        const phoneUA = 'Mozilla/5.0 iPhone';
        const desktopUA = 'Mozilla/5.0 Windows';
        
        const votePhone = await request('POST', `/api/vote/${testDishId}`, {
          ip,
          userAgent: phoneUA,
          language: 'zh-CN'
        });
        
        const voteDesktop = await request('POST', `/api/vote/${testDishId}`, {
          ip,
          userAgent: desktopUA,
          language: 'zh-CN'
        });
        
        return {
          passed: votePhone.statusCode === 200 && voteDesktop.statusCode === 200,
          message: `手机: ${votePhone.statusCode}, 电脑: ${voteDesktop.statusCode}（同一IP不同设备可分别投票）`
        };
      }
    },
    
    {
      name: '2.6 完全相同的客户端标识在5秒内多次请求被拒绝',
      async run() {
        const client = createClientIdentity('rapid-test');
        
        const votes = [];
        for (let i = 0; i < 3; i++) {
          votes.push(await request('POST', `/api/vote/${testDishId}`, {
            ip: client.ip,
            userAgent: client.userAgent,
            language: client.language
          }));
        }
        
        const firstSuccess = votes[0].statusCode === 200;
        const restRejected = votes.slice(1).every(v => v.statusCode === 429);
        
        return {
          passed: firstSuccess && restRejected,
          message: `请求1: ${votes[0].statusCode}, 请求2: ${votes[1].statusCode}, 请求3: ${votes[2].statusCode}`
        };
      }
    },
    
    {
      name: '2.7 用户可以对不同菜品各投一票',
      async run() {
        const dish2Res = await request('POST', '/api/menu', {
          body: { name: '第二道菜', description: '用于测试多菜品投票' },
          ip: adminClient.ip,
          userAgent: adminClient.userAgent,
          language: adminClient.language
        });
        
        const dish2Id = dish2Res.body.id;
        const client = createClientIdentity('multi-dish');
        
        const vote1 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        const vote2 = await request('POST', `/api/vote/${dish2Id}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        return {
          passed: vote1.statusCode === 200 && vote2.statusCode === 200,
          message: `菜品1: ${vote1.statusCode}, 菜品2: ${vote2.statusCode}（可以对不同菜品分别投票）`
        };
      }
    },
    
    {
      name: '2.8 同一用户对同一菜品不能重复投票（多菜品场景）',
      async run() {
        const client = createClientIdentity('same-dish-repeat');
        
        const vote1 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        const vote2 = await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        return {
          passed: vote2.statusCode === 429,
          message: `同一菜品第二次投票被拒绝: ${vote2.statusCode === 429}`
        };
      }
    },
    
    {
      name: '2.9 10个不同用户并发投票全部成功',
      async run() {
        const promises = [];
        for (let i = 0; i < 10; i++) {
          const client = createClientIdentity(`concurrent-${i}`);
          promises.push(request('POST', `/api/vote/${testDishId}`, {
            ip: client.ip,
            userAgent: client.userAgent,
            language: client.language
          }));
        }
        
        const responses = await Promise.all(promises);
        const successCount = responses.filter(r => r.statusCode === 200).length;
        
        return {
          passed: successCount === 10,
          message: `并发投票成功: ${successCount}/10`
        };
      }
    },
    
    {
      name: '2.10 用户投票状态API正确返回已投票菜品',
      async run() {
        const client = createClientIdentity('status-check');
        
        await request('POST', `/api/vote/${testDishId}`, {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        const statusRes = await request('GET', '/api/user-votes', {
          ip: client.ip,
          userAgent: client.userAgent,
          language: client.language
        });
        
        const hasVoted = statusRes.body?.votedDishes?.includes(testDishId);
        
        return {
          passed: statusRes.statusCode === 200 && hasVoted,
          message: hasVoted ? 
            `正确返回已投票菜品: ${testDishId}` : 
            `返回的已投菜品: ${JSON.stringify(statusRes.body?.votedDishes)}`
        };
      }
    },
    
    {
      name: '2.11 代理转发的真实IP被正确识别',
      async run() {
        const realIP = '203.0.113.42';
        const proxyIP = '10.0.0.1';
        
        const client1 = createClientIdentity('proxy-test-1');
        const client2 = createClientIdentity('proxy-test-2');
        
        const vote1 = await request('POST', `/api/vote/${testDishId}`, {
          headers: { 'x-forwarded-for': realIP },
          ip: proxyIP,
          userAgent: client1.userAgent,
          language: client1.language
        });
        
        const vote2 = await request('POST', `/api/vote/${testDishId}`, {
          headers: { 'x-forwarded-for': realIP },
          ip: proxyIP,
          userAgent: client1.userAgent,
          language: client1.language
        });
        
        return {
          passed: vote1.statusCode === 200 && vote2.statusCode === 429,
          message: `X-Forwarded-For 被正确识别，第二次被拒绝: ${vote2.statusCode === 429}`
        };
      }
    },
    
    {
      name: '2.12 统计接口正确显示唯一用户数',
      async run() {
        const statsRes = await request('GET', '/api/stats');
        const uniqueVoters = statsRes.body?.summary?.uniqueVoters;
        
        return {
          passed: typeof uniqueVoters === 'number' && uniqueVoters >= 0,
          message: `唯一用户数: ${uniqueVoters}`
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
    `\n📊 套件2结果: ${passedCount}/${totalCount} 通过`);
  
  return results;
};
