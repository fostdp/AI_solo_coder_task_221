const http = require('http');
const crypto = require('crypto');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function makeHttpRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({ statusCode: res.statusCode, headers: res.headers, body: parsed });
        } catch (e) {
          resolve({ statusCode: res.statusCode, headers: res.headers, body: data });
        }
      });
    });
    
    req.on('error', reject);
    
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    
    req.end();
  });
}

function createClientIdentity(seed = '') {
  const random = Math.random().toString(36);
  const ip = `192.168.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  const userAgents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15',
    'Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36',
    'Mozilla/5.0 (iPad; CPU OS 14_0 like Mac OS X) AppleWebKit/605.1.15'
  ];
  const languages = ['zh-CN,zh;q=0.9', 'en-US,en;q=0.9', 'ja-JP,ja;q=0.9'];
  
  return {
    ip,
    userAgent: userAgents[Math.floor(Math.random() * userAgents.length)] + ' ' + seed,
    language: languages[Math.floor(Math.random() * languages.length)],
    random
  };
}

function generateClientId(ip, userAgent, language) {
  const hash = crypto.createHash('sha256');
  hash.update(ip + '|' + userAgent + '|' + language + '|canteen-vote-salt');
  return hash.digest('hex');
}

const TEST_HOST = 'localhost';
const TEST_PORT = 3001;

function request(method, path, options = {}) {
  const { body = null, headers = {}, ip = null, userAgent = null, language = null } = options;
  
  const reqOptions = {
    hostname: TEST_HOST,
    port: TEST_PORT,
    path,
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    }
  };
  
  if (ip) {
    reqOptions.headers['x-forwarded-for'] = ip;
  }
  if (userAgent) {
    reqOptions.headers['user-agent'] = userAgent;
  }
  if (language) {
    reqOptions.headers['accept-language'] = language;
  }
  
  return makeHttpRequest(reqOptions, body);
}

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m'
};

function log(color, ...args) {
  console.log(colors[color] + args.join(' ') + colors.reset);
}

function printTestResult(name, passed, message = '') {
  if (passed) {
    log('green', `  ✓ ${name}`);
    if (message) log('gray', `    ${message}`);
  } else {
    log('red', `  ✗ ${name}`);
    if (message) log('gray', `    ${message}`);
  }
  return passed;
}

module.exports = {
  sleep,
  request,
  createClientIdentity,
  generateClientId,
  colors,
  log,
  printTestResult,
  TEST_HOST,
  TEST_PORT
};
