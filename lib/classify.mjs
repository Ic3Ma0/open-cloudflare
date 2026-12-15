// 结果分类：把浏览器拿到的响应映射成 agent 可判断的 result。
export function classify(ctx) {
  const status = Number(ctx.status || 0);
  const headers = ctx.headers || {};
  const body = String(ctx.bodyText || '');
  const error = ctx.error || null;

  const lower = {};
  for (const k of Object.keys(headers)) lower[k.toLowerCase()] = headers[k];
  const mitigated = String(lower['cf-mitigated'] || '').toLowerCase();

  if (error) {
    return {
      result: 'error',
      ok: false,
      next_steps: ['请求没有完成：' + error],
    };
  }

  if (mitigated.indexOf('challenge') >= 0 ||
      /just a moment|verify you are human|checking if the site connection is secure|enable javascript and cookies to continue/i.test(body)) {
    return {
      result: 'challenged',
      ok: false,
      next_steps: [
        '业务请求返回了挑战页：先确认 warm 页面能解盾（--warm-url 指同站可 GET 的页面）',
        'GET 请求会自动用直接导航重试一次；POST 建议先 warm 到同类 GET 页面再发',
        '不要在挑战页上继续试载荷',
      ],
    };
  }

  if (status === 429) {
    return {
      result: 'throttled',
      ok: false,
      next_steps: ['429 限速：按 Retry-After 退避，不要循环请求'],
    };
  }

  const blockMark = /sorry, you have been blocked|error code: 10[0-9][0-9]|you have been blocked|attention required/i.test(body);
  if ((status === 403 || status === 401 || status === 451) && blockMark) {
    return {
      result: 'blocked',
      ok: false,
      next_steps: [
        '403 且是 Cloudflare 拦截页（不是挑战）：可能是 WAF 规则或 IP 封禁',
        '同一个出口 IP 上不要反复重试',
      ],
    };
  }

  if (status === 403 || status === 401) {
    return {
      result: 'blocked',
      ok: false,
      next_steps: [
        '收到 ' + status + '（不是挑战页）：可能是应用层拒绝或 WAF 拦截',
        '结合响应体判断；该工具只处理挑战层，不处理规则层绕过',
      ],
    };
  }

  if (status >= 500) {
    return {
      result: 'origin_error',
      ok: false,
      next_steps: ['Cloudflare 已放行，' + status + ' 来自源站；检查目标存活与回源配置'],
    };
  }

  const finalUrl = ctx.finalUrl || '';
  const requestUrl = ctx.requestUrl || '';
  if (finalUrl && requestUrl && finalUrl !== requestUrl) {
    let looksLogin = false;
    try {
      const p = new URL(finalUrl).pathname.toLowerCase();
      looksLogin = /login|signin|sign-in|log-in|auth|session/i.test(p) && /type=["']?password/i.test(body);
    } catch (e) {}
    if (looksLogin) {
      return {
        result: 'auth_required',
        ok: false,
        next_steps: ['被重定向到登录页：先在浏览器里完成登录（POST 登录表单），再复用 profile 发后续请求'],
      };
    }
  }

  return { result: 'passed', ok: true, next_steps: [] };
}
