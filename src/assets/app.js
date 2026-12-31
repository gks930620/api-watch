// 화면 동작. 외부 요청을 하지 않는다. (이 위에 build.js가 codegen.js의 함수들을 붙인다.)
(function () {
  var root = document.documentElement;
  root.classList.add('js');
  var each = function (list, fn) { Array.prototype.forEach.call(list, fn); };

  // 밝게/어둡게
  var themeBtn = document.querySelector('[data-theme-toggle]');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var set = root.getAttribute('data-theme');
      var dark = set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
      var next = dark ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) { /* file:// 에서 막혀 있을 수 있다 */ }
    });
  }

  // 복사
  function copyText(text, btn) {
    function done() { var old = btn.textContent; btn.textContent = '복사됨'; setTimeout(function () { btn.textContent = old; }, 1200); }
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { btn.textContent = '복사 실패'; }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy]');
    if (!btn) return;
    var el = document.getElementById(btn.getAttribute('data-copy'));
    if (el) copyText(el.textContent, btn);
  });

  // 탭: [data-tabs] 안의 [data-tab] 단추와 [data-panel] 칸. JSON/XML 전환 단추가 있으면 그 형식의 탭만 보인다.
  each(document.querySelectorAll('[data-tabs]'), function (box) {
    var tabs = box.querySelectorAll('[data-tab]');
    var panels = box.querySelectorAll('[data-panel]');
    var segs = box.querySelectorAll('[data-format-btn]');
    function show(id) {
      each(panels, function (p) { p.hidden = p.getAttribute('data-panel') !== id; });
      each(tabs, function (t) { t.setAttribute('aria-pressed', String(t.getAttribute('data-tab') === id)); });
    }
    function format(f) {
      var first = null;
      each(tabs, function (t) {
        var match = t.getAttribute('data-format') === f;
        t.hidden = !match;
        if (match && !first) first = t;
      });
      each(segs, function (s) { s.setAttribute('aria-pressed', String(s.getAttribute('data-format-btn') === f)); });
      if (first) show(first.getAttribute('data-tab'));
    }
    each(tabs, function (t) { t.addEventListener('click', function () { show(t.getAttribute('data-tab')); }); });
    each(segs, function (s) { s.addEventListener('click', function () { format(s.getAttribute('data-format-btn')); }); });
    if (segs.length) format(segs[0].getAttribute('data-format-btn'));
    else if (tabs.length) show(tabs[0].getAttribute('data-tab'));
  });

  // 목록 검색
  var search = document.querySelector('[data-search]');
  if (search) {
    var cards = document.querySelectorAll('[data-card]');
    var cats = document.querySelectorAll('[data-cat]');
    var emptyMsg = document.querySelector('[data-empty]');
    var rows = document.querySelectorAll('[data-row]');
    var rowEmpty = document.querySelector('[data-row-empty]');
    var cat = '';
    var filter = function () {
      var words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      var shown = 0;
      each(cards, function (c) {
        var text = c.getAttribute('data-text');
        var ok = (!cat || c.getAttribute('data-category') === cat) && words.every(function (w) { return text.indexOf(w) >= 0; });
        c.hidden = !ok;
        if (ok) shown++;
      });
      if (emptyMsg) emptyMsg.hidden = shown > 0;
      var rowShown = 0;
      each(rows, function (r) {
        var text = r.getAttribute('data-text');
        var ok = words.every(function (w) { return text.indexOf(w) >= 0; });
        r.hidden = !ok;
        if (ok) rowShown++;
      });
      if (rowEmpty) rowEmpty.hidden = rowShown > 0 || rows.length === 0;
    };
    search.addEventListener('input', filter);
    each(cats, function (b) {
      b.addEventListener('click', function () {
        cat = b.getAttribute('data-cat');
        each(cats, function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        filter();
      });
    });
  }

  // 요청 만들기: 값을 바꾸면 주소와 코드가 바뀐다. 키 자리는 항상 *** 다.
  var specEl = document.getElementById('api-spec');
  if (specEl && typeof allCode === 'function') {
    var base = JSON.parse(specEl.textContent);
    var inputs = document.querySelectorAll('[data-param]');
    var current = function () {
      var query = [], bodyValues = {};
      each(inputs, function (i) {
        var v = i.value.trim();
        if (i.getAttribute('data-in') === 'body') bodyValues[i.getAttribute('data-param')] = v;
        else if (v !== '') query.push([i.getAttribute('data-param'), v]);
      });
      var body = base.bodyTemplate
        ? base.bodyTemplate.replace(/\{\{(\w+)\}\}/g, function (_, n) { return (bodyValues[n] || '').replace(/["\\]/g, ''); })
        : null;
      return { method: base.method, url: base.url, keyParam: base.keyParam, query: query, body: body };
    };
    var render = function () {
      var spec = current();
      var code = allCode(spec);
      document.getElementById('req-url').textContent = maskedUrl(spec);
      var b = document.getElementById('req-body');
      if (b) b.textContent = spec.body || '';
      ['curl', 'java', 'python', 'javascript'].forEach(function (k) {
        var el = document.getElementById('code-' + k);
        if (el) el.textContent = code[k];
      });
    };
    each(inputs, function (i) { i.addEventListener('input', render); });
    var reset = document.querySelector('[data-reset]');
    if (reset) reset.addEventListener('click', function () {
      each(inputs, function (i) { i.value = i.getAttribute('data-default') || ''; });
      render();
    });
  }
})();
