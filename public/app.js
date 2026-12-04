(() => {
  const $ = (s) => document.querySelector(s);
  const views = ['start', 'scan', 'done', 'busy'];
  const POLL_MS = 2500;
  let pollTimer = null;
  let lastQr = null;
  let restarting = false;

  // ---------- token storage (light, per-browser) ----------
  const store = {
    get() { try { return localStorage.getItem('wa_token'); } catch (_) { return null; } },
    set(v) { try { localStorage.setItem('wa_token', v); } catch (_) {} },
    clear() { try { localStorage.removeItem('wa_token'); } catch (_) {} },
  };

  async function call(method, url, body) {
    const token = store.get();
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    return { status: res.status, data };
  }

  // ---------- UI helpers ----------
  function show(name) {
    views.forEach((v) => { $('#view-' + v).hidden = v !== name; });
    const order = ['start', 'scan', 'done'];
    const idx = order.indexOf(name === 'busy' ? 'start' : name);
    document.querySelectorAll('.steps li').forEach((li, i) => {
      li.classList.toggle('active', i === idx);
      li.classList.toggle('done', i < idx);
    });
  }
  function busy(btn, on) {
    btn.disabled = on;
    const sp = btn.querySelector('.spinner');
    if (sp) sp.hidden = !on;
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  function setTab(name) {
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on);
    });
    $('#panel-qr').hidden = name !== 'qr';
    $('#panel-code').hidden = name !== 'code';
  }

  function renderDone(acc) {
    $('#acc-name').textContent = (acc && acc.name) || '—';
    $('#acc-phone').textContent = (acc && acc.phone) || '—';
    show('done');
  }

  // ---------- flow ----------
  async function connect() {
    const btn = $('#start-btn');
    busy(btn, true);
    try {
      const { status, data } = await call('POST', '/api/connect', { name: $('#name').value });
      if (data.token) store.set(data.token);
      if (status === 409) return show('busy');
      if (status !== 200) throw new Error(data.message || data.error || 'error');
      lastQr = null;
      $('#qr-img').hidden = true;
      $('#qr-wait').hidden = false;
      $('#qr-wait-text').textContent = 'كنوجدو الكود…';
      $('#pair-code').hidden = true;
      setTab(isMobile ? 'code' : 'qr');
      show('scan');
      startPolling();
    } catch (e) {
      toast('وقع مشكل فالاتصال بالخادم، عاود جرب.');
      console.error(e);
    } finally {
      busy(btn, false);
    }
  }

  function startPolling() {
    stopPolling();
    tick();
    pollTimer = setInterval(tick, POLL_MS);
  }
  function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

  async function tick() {
    let r;
    try { r = await call('GET', '/api/status'); } catch (_) { return; }
    const { status, data } = r;
    if (status === 401) { store.clear(); stopPolling(); return show('start'); }
    if (status === 409) { stopPolling(); return show('busy'); }
    if (status !== 200) return;

    switch (data.status) {
      case 'WORKING':
        stopPolling();
        toast('تم الربط بنجاح ✓');
        return renderDone(data.account);
      case 'SCAN_QR_CODE':
        if (data.qr && data.qr !== lastQr) {
          lastQr = data.qr;
          $('#qr-img').src = data.qr;
          $('#qr-img').hidden = false;
          $('#qr-wait').hidden = true;
        }
        return;
      case 'STARTING':
        $('#qr-wait-text').textContent = 'كنشعلو الجلسة…';
        return;
      case 'FAILED':
      case 'STOPPED':
        if (restarting) return;
        restarting = true;
        $('#qr-img').hidden = true;
        $('#qr-wait').hidden = false;
        $('#qr-wait-text').textContent = 'كنعاودو نشعلو الجلسة…';
        try { await call('POST', '/api/connect', {}); } finally { restarting = false; }
        return;
    }
  }

  async function resume() {
    if (!store.get()) return show('start');
    const { status, data } = await call('GET', '/api/status').catch(() => ({ status: 0, data: {} }));
    if (status === 401) { store.clear(); return show('start'); }
    if (status === 409) return show('busy');
    if (status !== 200) return show('start');
    if (data.account && data.account.name) $('#name').value = data.account.name;
    if (data.status === 'WORKING' && data.account && data.account.status === 'active') return renderDone(data.account);
    if (data.account && data.account.status === 'pending' && ['SCAN_QR_CODE', 'STARTING'].includes(data.status)) {
      setTab(isMobile ? 'code' : 'qr');
      show('scan');
      return startPolling();
    }
    show('start');
  }

  // ---------- events ----------
  $('#start-form').addEventListener('submit', (e) => { e.preventDefault(); connect(); });
  $('#retry-btn').addEventListener('click', connect);
  $('#cancel-btn').addEventListener('click', () => { stopPolling(); show('start'); });
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

  $('#pair-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('#pair-form .btn');
    busy(btn, true);
    try {
      const { status, data } = await call('POST', '/api/pair', { phone: $('#phone').value });
      if (status === 400) return toast('الرقم ماشي صحيح. كتبو مع رمز البلد، مثلا 212612345678');
      if (status !== 200) return toast('ما قدرناش نجيبو الكود دابا، استعمل QR أو عاود جرب.');
      $('#pair-code-value').textContent = data.code;
      $('#pair-code').hidden = false;
    } catch (_) {
      toast('وقع مشكل، عاود جرب.');
    } finally {
      busy(btn, false);
    }
  });

  $('#copy-code').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#pair-code-value').textContent.replace(/-/g, '')); toast('تنسخ الكود'); }
    catch (_) { toast('ما قدرناش ننسخو، كتبو يدويًا'); }
  });

  $('#logout-btn').addEventListener('click', async () => {
    if (!confirm('واش متأكد بغيتي تفصل الرقم ديالك على المساعد؟')) return;
    const btn = $('#logout-btn');
    busy(btn, true);
    try {
      await call('POST', '/api/logout');
      toast('تفصل الرقم');
      show('start');
    } finally {
      busy(btn, false);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('#view-scan').hidden && !pollTimer) startPolling();
  });

  resume();
})();
