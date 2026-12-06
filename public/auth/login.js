// Login page for the diyhome Worker (site/worker.ts).
const zh = {
  'Welcome back': '欢迎回来',
  'Sign in to DIY Room Planner': '登录 DIY 家居设计',
  'Access key': '访问密钥',
  'Show key': '显示密钥',
  'Hide key': '隐藏密钥',
  'Sign in': '登录',
  'Signing in…': '正在登录…',
  invalid_key: '请输入有效的访问密钥',
  not_configured: '站点尚未设置访问密钥',
  network: '网络错误，请重试',
};
const stored = localStorage.getItem('diyhome-lang');
let lang = stored || (navigator.language.startsWith('zh') ? 'zh-CN' : 'en');
const t = (s) => (lang === 'zh-CN' ? zh[s] ?? s : { invalid_key: 'Enter a valid access key', not_configured: 'No access key is set for this site yet', network: 'Network error, please try again' }[s] ?? s);

const form = document.getElementById('loginForm');
const input = document.getElementById('key');
const reveal = document.getElementById('reveal');
const error = document.getElementById('error');
const select = document.getElementById('lang');
const submit = form.querySelector('button[type=submit]');

function applyLang() {
  document.documentElement.lang = lang;
  document.title = `${t('Sign in')} · DIY Room Planner`;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  const label = t(input.type === 'password' ? 'Show key' : 'Hide key');
  reveal.setAttribute('aria-label', label);
  reveal.title = label;
  select.value = lang;
}

select.addEventListener('change', () => {
  lang = select.value;
  localStorage.setItem('diyhome-lang', lang);
  applyLang();
});

reveal.addEventListener('click', () => {
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  reveal.setAttribute('aria-pressed', String(show));
  applyLang();
  input.focus();
});

input.addEventListener('input', () => (error.textContent = ''));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const key = input.value.trim();
  if (!key) {
    error.textContent = t('invalid_key');
    input.focus();
    return;
  }
  submit.disabled = true;
  submit.firstElementChild.textContent = t('Signing in…');
  try {
    const res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    if (res.ok) {
      location.replace(location.href);
      return;
    }
    const body = await res.json().catch(() => ({}));
    error.textContent = t(body.error === 'not_configured' ? 'not_configured' : 'invalid_key');
    input.select();
  } catch {
    error.textContent = t('network');
  }
  submit.disabled = false;
  submit.firstElementChild.textContent = t('Sign in');
});

applyLang();
