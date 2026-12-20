'use strict';
(function () {
  var API = window.CARWASH_CONFIG.API_BASE;
  var token = sessionStorage.getItem('cw_token');
  var cursor = null, vehicleId = null;
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function call(path, opts) {
    opts = opts || {}; var h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = 'Bearer ' + token;
    return fetch(API + '/api/public' + path, { method: opts.method || 'GET', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error((j.error && j.error.message) || 'Something went wrong'); e.status = r.status; throw e; } return j; }); });
  }
  function money(v) { var n = Number(v); return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function fdate(s) { return new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }); }
  function logout() { token = null; sessionStorage.removeItem('cw_token'); $('dash').hidden = true; $('login').hidden = false; }

  call('/business').then(function (b) {
    $('biz').textContent = b.name; document.title = b.name + ' – My Cleaning History';
    if (b.whatsapp && /^[0-9]{10,15}$/.test(b.whatsapp)) {
      var u = 'https://wa.me/' + b.whatsapp + '?text=' + encodeURIComponent('Hello ' + b.name);
      $('wa-top').href = u; $('wa-bottom').href = u;
    }
  }).catch(function () {});
  if (window.CARWASH_CONFIG.REQUIRE_VEHICLE) $('veh-wrap').hidden = false;

  $('login-form').addEventListener('submit', function (ev) {
    ev.preventDefault(); $('login-err').textContent = '';
    var body = { mobile: $('mobile').value.trim(), code: $('code').value.trim() };
    if (window.CARWASH_CONFIG.REQUIRE_VEHICLE) body.vehicle = $('vehicle').value.trim();
    call('/verify', { method: 'POST', body: body }).then(function (r) {
      token = r.accessToken; sessionStorage.setItem('cw_token', token); $('code').value = ''; load();
    }).catch(function (e) { $('login-err').textContent = e.message; });
  });
  $('logout').addEventListener('click', logout);
  $('viewer').addEventListener('click', function () { $('viewer').hidden = true; $('viewer-img').removeAttribute('src'); });

  function load() {
    call('/me').then(function (me) {
      $('login').hidden = true; $('dash').hidden = false;
      $('hello').textContent = 'Hello, ' + me.name;
      $('where').textContent = [me.society, me.building && 'Bldg ' + me.building, me.flat && 'Flat ' + me.flat].filter(Boolean).join(' · ');
      $('bal').textContent = money(me.outstanding);
      $('lastpay').textContent = me.lastPaymentDate ? 'Last payment: ' + new Date(me.lastPaymentDate).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '';
      $('pkg').textContent = me.package ? me.package.name + ' package – ' + money(me.package.monthlyPrice) + '/month' : '';
      var sel = $('veh'); sel.textContent = '';
      me.vehicles.forEach(function (v) { var o = el('option', null, v.registration + (v.make ? ' (' + v.make + (v.model ? ' ' + v.model : '') + ')' : '')); o.value = v.id; sel.appendChild(o); });
      if (me.vehicles.length) { vehicleId = me.vehicles[0].id; history(true); }
      ledger();
    }).catch(function (e) { if (e.status === 401) logout(); });
  }
  $('veh').addEventListener('change', function () { vehicleId = this.value; history(true); });
  $('more').addEventListener('click', function () { history(false); });

  function history(reset) {
    if (reset) { cursor = null; $('hist').textContent = ''; }
    call('/vehicles/' + encodeURIComponent(vehicleId) + '/history' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')).then(function (r) {
      if (reset && !r.items.length) $('hist').appendChild(el('p', 'muted', 'No cleanings recorded yet.'));
      r.items.forEach(function (it) {
        var d = el('div', 'item'); d.appendChild(el('strong', null, fdate(it.timestamp)));
        d.appendChild(el('div', 'muted', it.serviceType === 'DAILY_CLEANING' ? 'Daily cleaning' : String(it.serviceType || '')));
        var ph = el('div', 'photos');
        it.photos.forEach(function (p) {
          if (p.status === 'DELETED') { ph.appendChild(el('div', 'gone', p.message)); return; }
          var im = el('img'); im.loading = 'lazy'; im.alt = 'Cleaning photo'; im.src = p.thumbUrl || p.url;
          im.addEventListener('click', function () { $('viewer-img').src = p.url; $('viewer').hidden = false; });
          ph.appendChild(im);
        });
        d.appendChild(ph); $('hist').appendChild(d);
      });
      cursor = r.nextCursor; $('more').hidden = !cursor;
    }).catch(function (e) { if (e.status === 401) logout(); });
  }

  function ledger() {
    call('/ledger').then(function (r) {
      var box = $('pays'); box.textContent = '';
      if (!r.payments.length) box.appendChild(el('p', 'muted', 'No payments recorded yet.'));
      r.payments.forEach(function (p) {
        var d = el('div', 'item'); d.appendChild(el('strong', null, money(p.amount)));
        d.appendChild(el('div', 'muted', new Date(p.date).toLocaleDateString('en-IN', { dateStyle: 'medium' }) + ' · ' + String(p.mode).replace('_', ' ')));
        box.appendChild(d);
      });
    }).catch(function () {});
  }
  if (token) load();
})();
