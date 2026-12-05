(() => {
  const $ = (s) => document.querySelector(s);
  const views = ['start', 'scan', 'done', 'busy'];
  const POLL_MS = 2500;
  let pollTimer = null;
  let lastQr = null;
  let restarting = false;

  // ---------- i18n ----------
  const T = {
    fr: {
      pageTitle: "Connectez WhatsApp à l'assistant IA",
      title: "L'assistant IA sur WhatsApp",
      subtitle: 'Scannez le code, votre compte est créé automatiquement',
      step1: 'Début', step2: 'Scan', step3: 'Activé',
      startTitle: 'Commencez maintenant',
      startText: "Entrez votre nom (facultatif) puis cliquez sur le bouton. Un QR code s'affichera : scannez-le avec votre WhatsApp.",
      nameLabel: 'Nom', namePh: 'Ex. : Kamal',
      startBtn: 'Générer mon QR code',
      slots: (f, n) => `${f} place(s) libre(s) sur ${n}`,
      perk1: 'Réponses automatiques par IA à vos messages',
      perk2: 'Comprend les messages vocaux',
      perk3: 'Aucune application à installer, juste votre WhatsApp',
      tabQr: 'Scanner le QR', tabCode: 'Code par numéro',
      qrLoading: 'Préparation du code…', qrStarting: 'Démarrage de la session…', qrRestart: 'Redémarrage de la session…',
      qrNote: 'Le code se renouvelle automatiquement, ne fermez pas la page.',
      how1: 'Ouvrez <b>WhatsApp</b> sur votre téléphone',
      how2: 'Allez dans <b>Paramètres → Appareils connectés</b>',
      how3: 'Touchez <b>Connecter un appareil</b> et scannez le code',
      codeIntro: 'Si vous ouvrez cette page sur le même téléphone, utilisez votre numéro à la place du QR.',
      phoneLabel: "Numéro WhatsApp (avec l'indicatif du pays)",
      codeBtn: 'Obtenir le code',
      codeHelp: 'Saisissez ce code dans WhatsApp → Appareils connectés → Connecter avec le numéro de téléphone :',
      copy: 'Copier', cancel: 'Annuler',
      doneTitle: 'Votre compte est activé',
      doneText: "Votre WhatsApp est connecté. L'assistant IA répondra uniquement aux contacts que vous autorisez.",
      numberLabel: 'Numéro', statusLabel: 'Statut', connected: 'Connecté',
      logout: 'Déconnecter mon numéro',
      fullTitle: 'Toutes les places sont prises',
      fullText: 'Tous les emplacements WhatsApp sont occupés pour le moment. Réessayez un peu plus tard.',
      retry: 'Réessayer',
      tLinked: 'Connexion réussie ✓', tServer: 'Problème de connexion au serveur, réessayez.',
      tBadPhone: "Numéro invalide. Écrivez-le avec l'indicatif, ex. 212612345678",
      tPairFail: "Impossible d'obtenir le code pour l'instant. Utilisez le QR ou réessayez.",
      tError: 'Une erreur est survenue, réessayez.', tCopied: 'Code copié', tCopyFail: 'Copie impossible, recopiez-le à la main',
      tLoggedOut: 'Numéro déconnecté', confirmLogout: "Voulez-vous vraiment déconnecter votre numéro de l'assistant ?",
      other: 'العربية',
      ctTitle: "Avec qui l'IA peut parler",
      ctHelp: "Par défaut, l'IA ne répond à personne. Dans une conversation WhatsApp, écrivez <b>#start</b> pour activer l'IA avec ce client, ou <b>#stop</b> pour l'arrêter. Votre message est supprimé automatiquement.",
      ctAllow: 'Autoriser', ctEmpty: "Aucun contact pour l'instant.",
      ctOn: 'IA active', ctOff: 'IA arrêtée', ctWait: 'Attend une réponse',
      ctStart: 'Activer', ctStop: 'Arrêter', tCtSaved: 'Contact mis à jour',
    },
    ar: {
      pageTitle: 'اربط واتساب بالمساعد الذكي',
      title: 'المساعد الذكي على واتساب',
      subtitle: 'امسح الرمز، وسيُنشأ حسابك تلقائيًا',
      step1: 'البداية', step2: 'المسح', step3: 'مفعّل',
      startTitle: 'ابدأ الآن',
      startText: 'أدخل اسمك (اختياري) ثم اضغط على الزر. سيظهر لك رمز QR لتمسحه بواتساب.',
      nameLabel: 'الاسم', namePh: 'مثال: كمال',
      startBtn: 'أنشئ رمز QR الخاص بي',
      slots: (f, n) => `${f} مكان متاح من ${n}`,
      perk1: 'ردود تلقائية بالذكاء الاصطناعي على رسائلك',
      perk2: 'يفهم الرسائل الصوتية',
      perk3: 'بدون تطبيق إضافي، فقط واتساب الخاص بك',
      tabQr: 'مسح QR', tabCode: 'رمز بالرقم',
      qrLoading: 'جارٍ تجهيز الرمز…', qrStarting: 'جارٍ تشغيل الجلسة…', qrRestart: 'جارٍ إعادة تشغيل الجلسة…',
      qrNote: 'يتجدد الرمز تلقائيًا، لا تغلق الصفحة.',
      how1: 'افتح <b>واتساب</b> على هاتفك',
      how2: 'اذهب إلى <b>الإعدادات ← الأجهزة المرتبطة</b>',
      how3: 'اضغط <b>ربط جهاز</b> وامسح الرمز',
      codeIntro: 'إذا فتحت هذه الصفحة من نفس الهاتف، استعمل رقمك بدل رمز QR.',
      phoneLabel: 'رقم واتساب (مع رمز الدولة)',
      codeBtn: 'احصل على الرمز',
      codeHelp: 'أدخل هذا الرمز في واتساب ← الأجهزة المرتبطة ← الربط برقم الهاتف:',
      copy: 'نسخ', cancel: 'إلغاء',
      doneTitle: 'تم تفعيل حسابك',
      doneText: 'تم ربط واتساب. سيرد المساعد الذكي فقط على جهات الاتصال التي تسمح لها.',
      numberLabel: 'الرقم', statusLabel: 'الحالة', connected: 'متصل',
      logout: 'فصل رقمي',
      fullTitle: 'كل الأماكن مشغولة',
      fullText: 'جميع أماكن واتساب مشغولة حاليًا. أعد المحاولة بعد قليل.',
      retry: 'أعد المحاولة',
      tLinked: 'تم الربط بنجاح ✓', tServer: 'مشكلة في الاتصال بالخادم، أعد المحاولة.',
      tBadPhone: 'الرقم غير صحيح. اكتبه مع رمز الدولة، مثل 212612345678',
      tPairFail: 'تعذّر الحصول على الرمز الآن. استعمل QR أو أعد المحاولة.',
      tError: 'حدث خطأ، أعد المحاولة.', tCopied: 'تم نسخ الرمز', tCopyFail: 'تعذّر النسخ، اكتبه يدويًا',
      tLoggedOut: 'تم فصل الرقم', confirmLogout: 'هل تريد فعلًا فصل رقمك عن المساعد؟',
      other: 'Français',
      ctTitle: 'مع من يمكن للذكاء الاصطناعي أن يتحدث',
      ctHelp: 'افتراضيًا لا يرد الذكاء الاصطناعي على أحد. داخل محادثة واتساب اكتب <b dir="ltr">#start</b> لتفعيله مع هذا العميل، أو <b dir="ltr">#stop</b> لإيقافه. تُحذف رسالتك تلقائيًا.',
      ctAllow: 'سماح', ctEmpty: 'لا توجد جهات اتصال بعد.',
      ctOn: 'الذكاء مفعّل', ctOff: 'الذكاء متوقف', ctWait: 'ينتظر ردًا',
      ctStart: 'تفعيل', ctStop: 'إيقاف', tCtSaved: 'تم تحديث جهة الاتصال',
    },
  };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} },
  };
  const urlLang = new URLSearchParams(location.search).get('lang');
  let lang = ['fr', 'ar'].includes(urlLang) ? urlLang : (store.get('wa_lang') === 'ar' ? 'ar' : 'fr');
  const t = (k) => T[lang][k];
  let slotInfo = null;

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('pageTitle');
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
    $('#lang-btn').textContent = t('other');
    renderSlots();
    if (typeof renderContacts === 'function' && contacts.length) renderContacts();
  }
  $('#lang-btn').addEventListener('click', () => {
    lang = lang === 'fr' ? 'ar' : 'fr';
    store.set('wa_lang', lang);
    applyLang();
  });

  // ---------- API ----------
  async function call(method, url, body) {
    const token = store.get('wa_token');
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    return { status: res.status, data };
  }

  // ---------- UI helpers ----------
  function show(name) {
    views.forEach((v) => { $('#view-' + v).hidden = v !== name; });
    const idx = ['start', 'scan', 'done'].indexOf(name === 'busy' ? 'start' : name);
    document.querySelectorAll('.steps li').forEach((li, i) => {
      li.classList.toggle('active', i === idx);
      li.classList.toggle('done', i < idx);
    });
    if (name === 'start' || name === 'busy') loadSlots();
  }
  function busy(btn, on) {
    btn.disabled = on;
    const sp = btn.querySelector('.spinner');
    if (sp) sp.hidden = !on;
  }
  let toastTimer;
  function toast(key) {
    const el = $('#toast');
    el.textContent = t(key); el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
  }
  async function loadSlots() {
    try { const r = await call('GET', '/api/config'); if (r.status === 200) slotInfo = r.data; } catch (_) {}
    renderSlots();
  }
  function renderSlots() {
    const el = $('#slots');
    if (!slotInfo || !slotInfo.slots || slotInfo.slots < 2) { el.hidden = true; return; }
    el.textContent = t('slots')(slotInfo.free, slotInfo.slots);
    el.classList.toggle('none', slotInfo.free === 0);
    el.hidden = false;
  }
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  function setTab(name) {
    document.querySelectorAll('.tab').forEach((x) => {
      const on = x.dataset.tab === name;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on);
    });
    $('#panel-qr').hidden = name !== 'qr';
    $('#panel-code').hidden = name !== 'code';
  }
  function setWait(key) {
    $('#qr-img').hidden = true;
    $('#qr-wait').hidden = false;
    $('#qr-wait-text').dataset.i18n = key;
    $('#qr-wait-text').textContent = t(key);
  }
  function renderDone(acc) {
    $('#acc-name').textContent = (acc && acc.name) || '—';
    $('#acc-phone').textContent = (acc && acc.phone) || '—';
    show('done');
    loadContacts();
    clearInterval(ctTimer);
    ctTimer = setInterval(() => { if (!$('#view-done').hidden && !document.hidden) loadContacts(); }, 5000);
  }

  // ---------- contacts the AI may talk to ----------
  let ctTimer = null;
  let contacts = [];
  const fmtChat = (id) => { const n = String(id).split('@')[0]; return /@c\.us$/.test(id) ? '+' + n : n; };
  async function loadContacts() {
    try {
      const r = await call('GET', '/api/contacts');
      if (r.status === 200) { contacts = r.data.contacts || []; renderContacts(); }
    } catch (_) {}
  }
  function renderContacts() {
    const ul = $('#ct-list');
    ul.innerHTML = '';
    $('#ct-empty').hidden = contacts.length > 0;
    for (const c of contacts) {
      const li = document.createElement('li');
      const who = document.createElement('div'); who.className = 'ct-who';
      const b = document.createElement('b'); b.textContent = c.name || fmtChat(c.chatId); if (!c.name) b.dir = 'ltr';
      const sp = document.createElement('span'); sp.dir = 'ltr'; sp.textContent = c.name ? fmtChat(c.chatId) : '';
      who.append(b, sp);
      const badge = document.createElement('span');
      const state = c.allowed ? 'on' : (c.waiting ? 'wait' : 'off');
      badge.className = 'badge ' + state;
      badge.textContent = t(state === 'on' ? 'ctOn' : state === 'wait' ? 'ctWait' : 'ctOff');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ct-toggle ' + (c.allowed ? 'stop' : 'start');
      btn.textContent = t(c.allowed ? 'ctStop' : 'ctStart');
      btn.addEventListener('click', () => setAllowed({ chatId: c.chatId }, !c.allowed));
      li.append(who, badge, btn);
      ul.append(li);
    }
  }
  async function setAllowed(target, allowed) {
    const r = await call('POST', '/api/contacts', { ...target, allowed });
    if (r.status === 400) return toast('tBadPhone');
    if (r.status !== 200) return toast('tError');
    toast('tCtSaved');
    loadContacts();
  }
  $('#ct-form').addEventListener('submit', (e) => {
    e.preventDefault();
    setAllowed({ phone: $('#ct-phone').value }, true);
    $('#ct-phone').value = '';
  });

  // ---------- flow ----------
  async function connect() {
    const btn = $('#start-btn');
    busy(btn, true);
    try {
      const { status, data } = await call('POST', '/api/connect', { name: $('#name').value });
      if (data.token) store.set('wa_token', data.token);
      if (status === 409) return show('busy');
      if (status !== 200) throw new Error(data.message || data.error || 'error');
      lastQr = null;
      setWait('qrLoading');
      $('#pair-code').hidden = true;
      setTab(isMobile ? 'code' : 'qr');
      show('scan');
      startPolling();
    } catch (e) {
      toast('tServer');
      console.error(e);
    } finally {
      busy(btn, false);
    }
  }
  function startPolling() { stopPolling(); tick(); pollTimer = setInterval(tick, POLL_MS); }
  function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

  async function tick() {
    let r;
    try { r = await call('GET', '/api/status'); } catch (_) { return; }
    const { status, data } = r;
    if (status === 401) { store.del('wa_token'); stopPolling(); return show('start'); }
    if (status !== 200) return;
    switch (data.status) {
      case 'WORKING':
        stopPolling(); toast('tLinked'); return renderDone(data.account);
      case 'SCAN_QR_CODE':
        if (data.qr && data.qr !== lastQr) {
          lastQr = data.qr;
          $('#qr-img').src = data.qr;
          $('#qr-img').hidden = false;
          $('#qr-wait').hidden = true;
        }
        return;
      case 'STARTING':
        return setWait('qrStarting');
      case 'NEW': // our place was given to someone else (page left open too long)
      case 'FAILED':
      case 'STOPPED':
        if (restarting) return;
        restarting = true;
        setWait('qrRestart');
        try {
          const c = await call('POST', '/api/connect', {});
          if (c.status === 409) { stopPolling(); show('busy'); }
        } finally { restarting = false; }
    }
  }

  async function resume() {
    if (!store.get('wa_token')) return show('start');
    const { status, data } = await call('GET', '/api/status').catch(() => ({ status: 0, data: {} }));
    if (status === 401) { store.del('wa_token'); return show('start'); }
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
  document.querySelectorAll('.tab').forEach((x) => x.addEventListener('click', () => setTab(x.dataset.tab)));

  $('#pair-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('#pair-form .btn');
    busy(btn, true);
    try {
      const { status, data } = await call('POST', '/api/pair', { phone: $('#phone').value });
      if (status === 400) return toast('tBadPhone');
      if (status !== 200) return toast('tPairFail');
      $('#pair-code-value').textContent = data.code;
      $('#pair-code').hidden = false;
    } catch (_) {
      toast('tError');
    } finally {
      busy(btn, false);
    }
  });

  $('#copy-code').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#pair-code-value').textContent.replace(/-/g, '')); toast('tCopied'); }
    catch (_) { toast('tCopyFail'); }
  });

  $('#logout-btn').addEventListener('click', async () => {
    if (!confirm(t('confirmLogout'))) return;
    const btn = $('#logout-btn');
    busy(btn, true);
    try { await call('POST', '/api/logout'); toast('tLoggedOut'); show('start'); }
    finally { busy(btn, false); }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('#view-scan').hidden && !pollTimer) startPolling();
  });

  applyLang();
  resume();
})();
