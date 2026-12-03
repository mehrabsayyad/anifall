/* ============================================================
   انی‌فال · کشف بر اساس حال‌وهوا و وقت
   ============================================================ */
(function () {
  'use strict';

  const MOODS = [
    { id: 'cry', label: 'گریه‌آور', filter: 'genre_in: ["Drama", "Romance"]' },
    { id: 'hype', label: 'انرژی و اکشن', filter: 'genre_in: ["Action", "Adventure"]' },
    { id: 'calm', label: 'آرام و دنج', filter: 'genre_in: ["Slice of Life", "Music"]' },
    { id: 'spooky', label: 'معمایی و ترسناک', filter: 'genre_in: ["Horror", "Mystery", "Thriller"]' },
    { id: 'laugh', label: 'خنده‌دار', filter: 'genre_in: ["Comedy"]' },
    { id: 'think', label: 'فکری و عمیق', filter: 'genre_in: ["Psychological", "Sci-Fi"]' },
  ];

  const TIMES = [
    { id: 'movie', label: 'یک فیلم', filter: 'format: MOVIE' },
    { id: 'short', label: 'چند قسمت کوتاه', filter: 'episodes_lesser: 14' },
    { id: 'long', label: 'یک سریال بلند', filter: 'episodes_greater: 12' },
  ];

  const MOOD_WORDS = {
    cry: ['Drama', 'Romance'],
    hype: ['Action', 'Adventure'],
    calm: ['Slice of Life', 'Music'],
    spooky: ['Horror', 'Mystery', 'Thriller'],
    laugh: ['Comedy'],
    think: ['Psychological', 'Sci-Fi'],
  };

  const GLYPHS = ['あ', 'ア', '梦', '光', '花', '星', '空', '桜'];

  const el = {
    deck: document.getElementById('deck'),
    chooser: document.getElementById('deckChooser'),
    moods: document.getElementById('deckMoods'),
    times: document.getElementById('deckTimes'),
    stage: document.getElementById('deckStage'),
    cards: document.getElementById('deckCards'),
    note: document.getElementById('deckNote'),
    skip: document.getElementById('deckSkip'),
    save: document.getElementById('deckSave'),
    info: document.getElementById('deckInfo'),
  };

  let mood = null;
  let time = null;
  let deck = [];
  let busy = false;
  let drag = null;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function faNum(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    try {
      return value.toLocaleString('fa-IR');
    } catch (err) {
      return String(value);
    }
  }

  const api = () => window.ANIFALL || null;

  /* ---------- انتخاب حال‌وهوا و وقت ---------- */
  function buildChoices() {
    el.moods.innerHTML = MOODS.map((item) =>
      '<button class="mood-btn" type="button" data-mood="' + item.id + '">' + esc(item.label) + '</button>'
    ).join('');

    el.times.innerHTML = TIMES.map((item) =>
      '<button class="mood-btn mood-btn--time" type="button" data-time="' + item.id + '">' + esc(item.label) + '</button>'
    ).join('');

    const go = document.createElement('button');
    go.type = 'button';
    go.id = 'deckGo';
    go.className = 'btn btn--ink btn--wide';
    go.textContent = 'پیشنهاد بده';
    go.style.marginTop = '12px';
    go.hidden = true;
    go.addEventListener('click', run);
    el.chooser.appendChild(go);
  }

  function markChoices() {
    Array.prototype.forEach.call(el.moods.querySelectorAll('[data-mood]'), (btn) => {
      btn.classList.toggle('is-on', btn.getAttribute('data-mood') === mood);
    });
    Array.prototype.forEach.call(el.times.querySelectorAll('[data-time]'), (btn) => {
      btn.classList.toggle('is-on', btn.getAttribute('data-time') === time);
    });
    const go = document.getElementById('deckGo');
    if (go) go.hidden = !(mood && time);
  }

  function open() {
    if (!el.deck) return;
    el.deck.hidden = false;
    document.body.classList.add('is-locked');
    el.chooser.hidden = false;
    el.stage.hidden = !deck.length;
    el.cards.innerHTML = '';
    el.note.textContent = '';
    deck = [];
    markChoices();
    if (mood && time) run();
  }

  function close() {
    el.deck.hidden = true;
    document.body.classList.remove('is-locked');
  }

  /* ---------- دریافت پیشنهادها ---------- */
  function filters() {
    const picked = MOODS.find((item) => item.id === mood);
    const span = TIMES.find((item) => item.id === time);
    return [
      'status_not: NOT_YET_RELEASED',
      'popularity_greater: 1500',
      'sort: SCORE_DESC',
      picked ? picked.filter : '',
      span ? span.filter : '',
    ].filter(Boolean).join(', ');
  }

  function fallbackItems() {
    const client = api();
    if (!client) return Promise.reject(new Error('no-bridge'));
    const viewName = time === 'movie' ? 'movies' : 'series';
    return client.deckFallback(viewName, 1).then((items) => {
      const words = MOOD_WORDS[mood] || [];
      if (!words.length) return items;
      const matched = items.filter((item) =>
        (item.genres || []).some((genre) => words.indexOf(genre) > -1)
      );
      return matched.length ? matched : items;
    });
  }

  function prepare(items) {
    const client = api();
    const seen = {};
    const fresh = [];
    (items || []).forEach((item) => {
      if (!item || !item.id) return;
      const key = item.source + ':' + item.id;
      if (seen[key]) return;
      seen[key] = true;
      if (client && client.isSaved(item)) return;
      fresh.push(item);
    });
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = fresh[i];
      fresh[i] = fresh[j];
      fresh[j] = tmp;
    }
    return fresh.slice(0, 12);
  }

  async function run() {
    if (busy) return;
    if (!mood || !time) {
      markChoices();
      return;
    }

    busy = true;
    el.stage.hidden = false;
    el.cards.innerHTML = '';
    el.note.textContent = 'در حال چیدن پیشنهادها…';

    try {
      const client = api();
      if (!client) throw new Error('no-bridge');

      const page = 1 + Math.floor(Math.random() * 3);
      let items;
      try {
        items = await client.deckQuery(filters(), page);
      } catch (err) {
        items = await fallbackItems();
      }

      deck = prepare(items);
      if (!deck.length) {
        showEmpty('با این حال‌وهوا پیشنهاد تازه‌ای نمانده');
        return;
      }
      renderDeck();
      el.note.textContent = faNum(deck.length) + ' پیشنهاد آماده است';
    } catch (err) {
      showError();
    } finally {
      busy = false;
    }
  }

  /* ---------- کارت‌ها ---------- */
  function cardHTML(anime, isTop) {
    const glyph = GLYPHS[anime.id % GLYPHS.length];
    const art = anime.id % GLYPHS.length;
    const chips = [];
    if (anime.score) chips.push('★ ' + faNum(Math.round(anime.score * 10) / 10));
    if (anime.year) chips.push(faNum(anime.year));
    if (anime.episodes) chips.push(faNum(anime.episodes) + ' قسمت');
    if (anime.type) chips.push(anime.type === 'movie' ? 'فیلم' : 'سریال');

    return '' +
      '<article class="dcard ' + (isTop ? 'dcard--top' : 'dcard--next') + '" data-id="' + anime.id + '" ' +
        'data-src="' + esc(anime.source) + '">' +
        '<div class="card__art art-' + art + '"><span>' + glyph + '</span></div>' +
        (anime.image ? '<img src="' + esc(anime.image) + '" alt="" loading="lazy" />' : '') +
        '<div class="dcard__body">' +
          '<h3 class="dcard__title" dir="auto">' + esc(anime.title) + '</h3>' +
          '<div class="dcard__meta">' + chips.map((c) => '<span>' + esc(c) + '</span>').join('') + '</div>' +
          (anime.synopsis ? '<p class="dcard__syn">' + esc(anime.synopsis) + '</p>' : '') +
        '</div>' +
      '</article>';
  }

  function renderDeck() {
    const top = deck[0];
    const next = deck[1];
    el.cards.innerHTML = (next ? cardHTML(next, false) : '') + cardHTML(top, true);
    el.note.textContent = 'به چپ رد کن، به راست بورد کن';
    const topCard = el.cards.querySelector('.dcard--top');
    if (topCard) bindDrag(topCard);
  }

  function showEmpty(message) {
    el.cards.innerHTML =
      '<div class="deck__empty">' +
        '<span>' + esc(message) + '</span>' +
        '<button class="btn btn--ink" type="button" id="deckAgain">دوباره بچین</button>' +
      '</div>';
    el.note.textContent = '';
  }

  function showError() {
    el.cards.innerHTML =
      '<div class="deck__empty">' +
        '<span>دریافت پیشنهادها ممکن نشد.<br>اتصال اینترنت را بررسی کن.</span>' +
        '<button class="btn btn--ink" type="button" id="deckAgain">تلاش دوباره</button>' +
      '</div>';
    el.note.textContent = '';
  }

  function animateOut(direction, done) {
    const topCard = el.cards.querySelector('.dcard--top');
    const nextCard = el.cards.querySelector('.dcard--next');
    if (topCard) topCard.classList.add(direction === 'left' ? 'dcard--out-left' : 'dcard--out-right');
    if (nextCard) nextCard.classList.remove('dcard--next');
    setTimeout(done, 280);
  }

  function advance() {
    deck.shift();
    if (!deck.length) {
      showEmpty('پیشنهادها تمام شد');
      return;
    }
    renderDeck();
  }

  function skip() {
    if (busy || !deck.length) return;
    animateOut('left', advance);
  }

  function save() {
    if (busy || !deck.length) return;
    const anime = deck[0];
    const client = api();
    if (client) {
      try { client.save(anime); } catch (err) { /* بی‌صدا */ }
    }
    animateOut('right', advance);
  }

  function details() {
    const anime = deck[0];
    const client = api();
    if (anime && client) client.details(anime.id, anime.source);
  }

  /* ---------- کشیدن کارت ---------- */
  function bindDrag(card) {
    card.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      drag = { start: event.clientX, dx: 0 };
      if (card.setPointerCapture) {
        try { card.setPointerCapture(event.pointerId); } catch (err) { /* مهم نیست */ }
      }
    });

    card.addEventListener('pointermove', (event) => {
      if (!drag) return;
      drag.dx = event.clientX - drag.start;
      card.style.transition = 'none';
      card.style.transform = 'translateX(' + drag.dx + 'px) rotate(' + (drag.dx / 24).toFixed(2) + 'deg)';
    });

    function end() {
      if (!drag) return;
      const dx = drag.dx;
      drag = null;
      card.style.transition = '';
      card.style.transform = '';
      if (dx < -80) skip();
      else if (dx > 80) save();
    }

    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
    card.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'mouse') return;
    });
  }

  /* ---------- رویدادها ---------- */
  function bind() {
    if (!el.deck) return;
    buildChoices();

    el.moods.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mood]');
      if (!btn) return;
      mood = btn.getAttribute('data-mood');
      markChoices();
      if (time) run();
    });

    el.times.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-time]');
      if (!btn) return;
      time = btn.getAttribute('data-time');
      markChoices();
      if (mood) run();
    });

    el.deck.addEventListener('click', (event) => {
      if (event.target.closest('[data-deck-close]')) {
        close();
        return;
      }
      if (event.target.closest('#deckAgain')) {
        run();
      }
    });

    el.skip.addEventListener('click', skip);
    el.save.addEventListener('click', save);
    el.info.addEventListener('click', details);

    document.addEventListener('keydown', (event) => {
      if (el.deck.hidden) return;
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowLeft') skip();
      if (event.key === 'ArrowRight') save();
    });
  }

  bind();

  if (window.ANIFALL) {
    window.ANIFALL.openDiscover = open;
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      if (window.ANIFALL) window.ANIFALL.openDiscover = open;
    });
  }
})();
