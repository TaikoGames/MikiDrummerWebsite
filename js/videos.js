/* The cards on /video.html: tap one, it plays, and Analytics hears about it.
 *
 * Each card is a picture and an ordinary link to YouTube until it is tapped,
 * so nothing from YouTube's player loads for somebody who only scrolls past,
 * and with JavaScript off the links still work.
 *
 * The events use GA4's own names and fields (video_start, video_progress at
 * 10/25/50/75, video_complete, with video_title and so on), because those
 * fields are already columns in Analytics: nothing has to be set up to see
 * which video was played. Google's automatic version never fired here -- the
 * players were added after the page loaded and had the JavaScript API off.
 */
(function () {
  'use strict';
  var STEPS = [10, 25, 50, 75], players = [], api;

  function loadApi() {
    return api || (api = new Promise(function (ok, no) {
      if (window.YT && window.YT.Player) return ok(window.YT);
      var before = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () { if (before) before(); ok(window.YT); };
      var s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = no;
      document.head.appendChild(s);
    }));
  }

  function watch(YT, frame, title, url) {
    var started = false, next = 0, timer, p;
    function send(name, percent) {
      if (!window.Track) return;
      window.Track.ev(name, {
        video_provider: 'youtube', video_title: title, video_url: url, video_percent: percent,
        video_current_time: Math.round(p.getCurrentTime() || 0), video_duration: Math.round(p.getDuration() || 0)
      });
    }
    function look() {
      var d = p.getDuration(), at = d ? p.getCurrentTime() / d * 100 : 0;
      while (next < STEPS.length && at >= STEPS[next]) send('video_progress', STEPS[next++]);
    }
    function state(now) {
      if (now === YT.PlayerState.PLAYING) {
        if (!started) { started = true; send('video_start', 0); }
        players.forEach(function (o) { if (o !== p && o.pauseVideo) o.pauseVideo(); });
        clearInterval(timer); timer = setInterval(look, 1000);
      } else {
        clearInterval(timer);
        if (now === YT.PlayerState.ENDED && started) {
          look(); send('video_complete', 100);
          started = false; next = 0;          // watching it again is a second play
        }
      }
    }
    p = new YT.Player(frame, { events: {
      // It can already be playing by the time the script has loaded.
      onReady: function () { state(p.getPlayerState()); },
      onStateChange: function (e) { state(e.data); }
    } });
    players.push(p);
  }

  function play(card, link) {
    var id = card.id, title = card.getAttribute('data-title'), f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&playsinline=1&rel=0&enablejsapi=1&origin=' +
            encodeURIComponent(location.origin);
    f.title = title;
    f.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    f.allowFullscreen = true;
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    link.replaceWith(f);
    f.focus();
    // The video plays either way; without this script it just is not counted.
    loadApi().then(function (YT) { watch(YT, f, title, link.href); }).catch(function () {});
  }

  document.querySelectorAll('.vid').forEach(function (card) {
    var link = card.querySelector('.vid-play');
    if (!link) return;
    link.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;   // "open in a new tab" still means that
      e.preventDefault();
      play(card, link);
    });
  });
})();
