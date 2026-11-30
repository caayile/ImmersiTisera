import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '15s', target: 10 },
    { duration: '30s', target: 20 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.05'],
    'http_req_duration{route:public}': ['p(95)<2000'],
    'http_req_duration{route:api}': ['p(95)<2000'],
    'http_req_duration{route:dashboard}': ['p(95)<2000'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8000';

function tokenList(name) {
  return (__ENV[name] || '')
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
}

// Gunakan banyak token untuk menghindari throttle Sanctum 60 request/menit per token.
const tokens = {
  DOSEN: tokenList('DOSEN_TOKENS').length ? tokenList('DOSEN_TOKENS') : tokenList('API_TOKENS'),
  MENTOR: tokenList('MENTOR_TOKENS'),
  ADMIN: tokenList('ADMIN_TOKENS'),
};

const SESSION_COOKIE = __ENV.SESSION_COOKIE || '';

const dashboardPaths = {
  DOSEN: '/participant/dashboard',
  MENTOR: '/mentor/dashboard',
  ADMIN: '/admin/dashboard',
};

function roleForVu(vu) {
  if (vu <= 12) return 'DOSEN';
  if (vu <= 16) return 'MENTOR';
  return 'ADMIN';
}

let iteration = 0;

function authHeaders(role, token) {
  if (!token) return null;

  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
}

function pickToken(role) {
  const list = tokens[role];
  if (!list.length) return null;

  return list[(__VU - 1 + iteration) % list.length];
}

function get(path, params, label) {
  return http.get(`${BASE_URL}${path}`, {
    ...params,
    tags: { ...(params.tags || {}), step: label },
  });
}

function publicFlow() {
  const home = get('/', { tags: { route: 'public' } }, 'home');
  check(home, { 'home 200': (response) => response.status === 200 });
  sleep(1);

  const departments = get('/departments', { tags: { route: 'public' } }, 'departments');
  check(departments, { 'departments 200': (response) => response.status === 200 });
  sleep(1);

  const login = get('/login', { tags: { route: 'public' } }, 'login');
  check(login, { 'login 200': (response) => response.status === 200 });
  sleep(1);
}

function apiFlow(role) {
  const token = pickToken(role);
  const headers = authHeaders(role, token);
  if (!headers) return;

  const endpoints = role === 'ADMIN'
    ? ['/api/admin/overview', '/api/admin/users', '/api/admin/programs']
    : role === 'MENTOR'
      ? ['/api/me', '/api/applications', '/api/programs']
      : ['/api/me', '/api/opportunities', '/api/programs'];

  endpoints.forEach((path, index) => {
    const response = get(path, { headers, tags: { route: 'api' } }, `api-${index + 1}`);
    check(response, {
      [`${role} ${path} 200`]: (result) => result.status === 200,
    });
  });

  sleep(2);
}

function dashboardFlow(role) {
  if (!SESSION_COOKIE) return;

  const response = get(dashboardPaths[role], {
    headers: { Cookie: SESSION_COOKIE },
    tags: { route: 'dashboard' },
  }, 'dashboard');

  check(response, {
    [`${role} dashboard 200`]: (result) => result.status === 200,
  });
}

export default function () {
  const role = roleForVu(__VU);

  publicFlow();
  apiFlow(role);
  dashboardFlow(role);

  iteration += 1;
}
