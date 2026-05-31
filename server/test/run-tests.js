const { sleep, request, log, colors, TEST_PORT } = require('./test-utils');
const runDeadlineTests = require('./01-voting-deadline.test');
const runDeduplicationTests = require('./02-user-deduplication.test');
const runSpecialCharsTests = require('./03-special-chars.test');

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

let serverProcess = null;
const TEST_DATA_DIR = path.join(__dirname, 'data-test');

function createTestEnvironment() {
  if (fs.existsSync(TEST_DATA_DIR)) {
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
  
  fs.writeFileSync(path.join(TEST_DATA_DIR, 'menu.json'), '[]');
  fs.writeFileSync(path.join(TEST_DATA_DIR, 'votes.json'), '{}');
  fs.writeFileSync(path.join(TEST_DATA_DIR, 'suggestions.json'), '[]');
  fs.writeFileSync(path.join(TEST_DATA_DIR, 'voters.json'), '{}');
  fs.writeFileSync(path.join(TEST_DATA_DIR, 'state.json'), JSON.stringify({
    votingActive: true,
    votingEndTime: null,
    lastUpdate: Date.now()
  }));
}

function cleanupTestEnvironment() {
  if (fs.existsSync(TEST_DATA_DIR)) {
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  }
}

function startTestServer() {
  return new Promise((resolve, reject) => {
    const serverPath = path.join(__dirname, 'server.js');
    
    const env = {
      ...process.env,
      PORT: TEST_PORT,
      DATA_DIR: TEST_DATA_DIR,
      NODE_ENV: 'test'
    };
    
    log('yellow', '🚀 正在启动测试服务器...');
    
    serverProcess = spawn(process.execPath, [serverPath], {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    
    let started = false;
    let output = '';
    
    serverProcess.stdout.on('data', (data) => {
      const str = data.toString();
      output += str;
      if (str.includes(`localhost:${TEST_PORT}`) || str.includes('已启动')) {
        started = true;
      }
    });
    
    serverProcess.stderr.on('data', (data) => {
      output += data.toString();
    });
    
    const checkReady = async () => {
      for (let i = 0; i < 30; i++) {
        try {
          const res = await request('GET', '/api/health');
          if (res.statusCode === 200 && res.body?.status === 'ok') {
            started = true;
            return;
          }
        } catch (e) {}
        await sleep(200);
      }
    };
    
    checkReady().then(() => {
      if (started) {
        log('green', `✅ 测试服务器已启动: http://localhost:${TEST_PORT}`);
        resolve();
      } else {
        reject(new Error('服务器启动超时\n' + output));
      }
    });
    
    serverProcess.on('error', reject);
  });
}

function stopTestServer() {
  return new Promise((resolve) => {
    if (serverProcess && !serverProcess.killed) {
      log('yellow', '🛑 正在停止测试服务器...');
      serverProcess.kill('SIGTERM');
      
      const timeout = setTimeout(() => {
        if (!serverProcess.killed) {
          serverProcess.kill('SIGKILL');
        }
      }, 3000);
      
      serverProcess.on('exit', () => {
        clearTimeout(timeout);
        log('green', '✅ 测试服务器已停止');
        resolve();
      });
    } else {
      resolve();
    }
  });
}

function printSummary(allResults) {
  const total = allResults.length;
  const passed = allResults.filter(r => r.passed).length;
  const failed = allResults.filter(r => !r.passed).length;
  
  log('cyan', '\n========================================');
  log('cyan', '📊 测试结果汇总');
  log('cyan', '========================================\n');
  
  log('green', `✅ 通过: ${passed}`);
  if (failed > 0) {
    log('red', `❌ 失败: ${failed}`);
  }
  log('cyan', `📋 总计: ${total}`);
  
  const percentage = ((passed / total) * 100).toFixed(1);
  log('cyan', `📈 通过率: ${percentage}%\n`);
  
  if (failed > 0) {
    log('red', '失败的测试:\n');
    allResults.filter(r => !r.passed).forEach(r => {
      log('red', `  ✗ ${r.name}`);
      log('gray', `    ${r.message}`);
    });
    log('');
  }
  
  return passed === total;
}

async function main() {
  log('bright', '\n========================================');
  log('bright', '🧪 社区食堂投票系统 - 自动化测试');
  log('bright', '========================================');
  
  const allResults = [];
  
  try {
    createTestEnvironment();
    await startTestServer();
    
    await sleep(500);
    
    const deadlineResults = await runDeadlineTests();
    allResults.push(...deadlineResults);
    
    await sleep(300);
    
    const deduplicationResults = await runDeduplicationTests();
    allResults.push(...deduplicationResults);
    
    await sleep(300);
    
    const specialCharsResults = await runSpecialCharsTests();
    allResults.push(...specialCharsResults);
    
    const allPassed = printSummary(allResults);
    
    log('cyan', '========================================');
    if (allPassed) {
      log('green', '🎉 所有测试通过！');
      log('cyan', '========================================\n');
      process.exit(0);
    } else {
      log('red', '⚠️ 部分测试失败，请检查上面的错误信息');
      log('cyan', '========================================\n');
      process.exit(1);
    }
    
  } catch (error) {
    log('red', `\n❌ 测试执行失败: ${error.message}`);
    console.error(error.stack);
    process.exit(1);
  } finally {
    await stopTestServer();
    cleanupTestEnvironment();
  }
}

process.on('SIGINT', async () => {
  log('yellow', '\n\n⚠️ 收到中断信号，正在清理...');
  await stopTestServer();
  cleanupTestEnvironment();
  process.exit(0);
});

main();
