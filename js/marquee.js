/* The strip under the menu: news, sponsors, and the time and weather in
   Vancouver and Ibiza. One copy for every page that has the bar; the look is in
   css/style.css. News comes from news.txt, which the admin page edits. */
(function () {
  'use strict';
  var bar = document.querySelector('.miki-marquee-bar');
  var track = document.getElementById('mikiTrack');
  if (!bar || !track) return;

  var CITIES = [
    { name: 'Vancouver', lat: 49.2827, lon: -123.1207, tz: 'America/Vancouver' },
    { name: 'Ibiza', lat: 38.9067, lon: 1.4206, tz: 'Europe/Madrid' }
  ];
  var SPEED = 60; // pixels a second

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function time(tz) {
    return new Date().toLocaleString('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function sky(c) {
    return c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Overcast' : c <= 49 ? 'Foggy' : c <= 57 ? 'Drizzle'
      : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : c <= 86 ? 'Snow showers' : c <= 99 ? 'Thunderstorm' : '';
  }

  function weather(city) {
    return fetch('https://api.open-meteo.com/v1/forecast?latitude=' + city.lat + '&longitude=' + city.lon +
      '&current=temperature_2m,weathercode&temperature_unit=celsius&timezone=' + encodeURIComponent(city.tz))
      .then(function (r) { return r.json(); }).then(function (d) { return d.current || null; })
      .catch(function () { return null; });
  }

  // Blocks of "Title:", "Description:", "Link:" and "Expires: YYYY-MM-DD".
  function news() {
    return fetch('/news.txt?_=' + Date.now()).then(function (r) { return r.ok ? r.text() : ''; }).then(function (text) {
      var items = [], cur = null;
      text.split('\n').forEach(function (line) {
        var m = /^\s*(Title|Description|Link|Expires):\s*(.*?)\s*$/.exec(line);
        if (!m) return;
        if (m[1] === 'Title') { cur = { title: m[2] }; items.push(cur); }
        else if (cur) cur[m[1].toLowerCase()] = m[2];
      });
      return items.filter(function (e) {
        var d = new Date(e.expires + 'T23:59:59');
        return e.title && (!e.expires || isNaN(d.getTime()) || d.getTime() >= Date.now());
      });
    }).catch(function () { return []; });
  }

  function item(label, inner) {
    return '<span class="mq-item"><span class="mq-label">' + label + '</span>' + inner + '</span>';
  }

  function newsItem(e) {
    var text = esc(e.title) + (e.description && e.description !== 'TBA' ? ' – ' + esc(e.description) : '');
    return item('News', /^(https?:\/\/|\/)/.test(e.link || '')
      ? '<a href="' + esc(e.link) + '" target="_blank" rel="noopener">' + text + '</a>' : '<span>' + text + '</span>');
  }

  function family() {
    return item('Family',
      '<a href="https://www.soultonecymbals.com/" target="_blank" rel="noopener"><img class="mq-logo mq-soultone" src="https://www.soultonecymbals.com/sites/default/files/logo.jpg" alt="Soultone Cymbals" referrerpolicy="no-referrer"></a>' +
      '<a href="https://woodiesdrumsticks.com/" target="_blank" rel="noopener"><img class="mq-logo mq-woodies" src="/images/woodies-logo.png" alt="Woodies Drumsticks"></a>');
  }

  function cityItem(city, w) {
    var s = w ? [sky(w.weathercode), Math.round(w.temperature_2m) + '°'].filter(Boolean).join(' ') : '';
    return item(city.name, '<span data-tz="' + city.tz + '">' + time(city.tz) + '</span>' + (s ? '<span>' + s + '</span>' : ''));
  }

  // The items are repeated until they fill the bar, then the whole lot once
  // more, so it runs round without a gap or a jump.
  var last = '';
  function draw(html) {
    if (html) last = html;
    if (!last) return;
    track.innerHTML = '<div class="mq-run">' + last + '</div>';
    var one = track.firstChild.getBoundingClientRect().width;
    if (!one) return;
    var n = Math.max(1, Math.ceil(bar.clientWidth / one)), run = '', i;
    for (i = 0; i < n; i++) run += last;
    track.innerHTML = '<div class="mq-run">' + run + '</div><div class="mq-run" aria-hidden="true">' + run.replace(/<a /g, '<a tabindex="-1" ') + '</div>';
    track.style.animationDuration = Math.round(one * n / SPEED) + 's';
  }

  var shown = '';
  function build() {
    Promise.all([news(), Promise.all(CITIES.map(weather))]).then(function (r) {
      var key = JSON.stringify(r);
      if (key === shown) return; // nothing new: do not restart the scroll
      shown = key;
      draw(r[0].map(newsItem).join('') + family() + CITIES.map(function (c, i) { return cityItem(c, r[1][i]); }).join(''));
    });
  }

  build();
  setInterval(build, 10 * 60 * 1000);
  setInterval(function () {
    track.querySelectorAll('[data-tz]').forEach(function (el) { el.textContent = time(el.dataset.tz); });
  }, 30000);

  // Widths change when the lettering and the logos arrive, and when a phone turns.
  var width = bar.clientWidth;
  window.addEventListener('resize', function () { if (bar.clientWidth !== width) { width = bar.clientWidth; draw(); } });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { draw(); });
})();
