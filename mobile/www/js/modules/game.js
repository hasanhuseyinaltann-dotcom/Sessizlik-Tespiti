// Mod 2 — Tersine Tahmin oyunu.
// 1) Anlatıcı en fazla 10 sn'lik bir şey söyler, uygulama bunu tersten çalar.
// 2) Tahminci tersten çalınan sesi taklit eder; uygulama taklidi tekrar ters çevirir.
// 3) Tahminci kendi sesini düz duyar ve cümleyi tahmin eder.
import { play, stopPlayback } from '../audio/engine.js';
import { run } from '../dsp/client.js';
import { textSimilarity, guessPoints } from '../dsp/similarity.js';
import { el, esc, sheet, toast, haptic } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { Waveform } from '../ui/waveform.js';
import { recorderWidget } from '../ui/recorder-ui.js';
import { saveRecording, bumpStats, getPref, setPref } from '../store.js';

const MAX_SEC = 10;

export function mount(root) {
  root.dataset.mode = 'game';
  let game = null;
  let cleanup = [];
  const clean = () => { cleanup.forEach((f) => f()); cleanup = []; stopPlayback(); document.querySelector('.handoff')?.remove(); };

  function frame(title, sub, stepIdx) {
    clean();
    const steps = game ? `<div class="step-dots">${[0, 1, 2, 3].map((i) => `<i class="${i <= stepIdx ? 'on' : ''}"></i>`).join('')}</div>` : '';
    root.innerHTML = `${steps}<header class="screen-head"><div><h1 class="title">${esc(title)}</h1>${sub ? `<p class="subtitle">${sub}</p>` : ''}</div>
      ${game ? `<button class="icon-btn" id="quit" aria-label="Oyunu bitir">${icon('close')}</button>` : ''}</header><div id="body"></div>`;
    root.querySelector('#quit')?.addEventListener('click', confirmQuit);
    return root.querySelector('#body');
  }

  async function confirmQuit() {
    const c = el(`<div class="stack"><p class="muted" style="margin:0">Puanlar silinecek.</p>
      <button class="btn block" id="y">Oyunu bitir</button><button class="btn plain block" id="n">Devam et</button></div>`);
    const p = sheet('Oyundan çıkılsın mı?', c, { mode: 'game' });
    const s = c.closest('.sheet');
    c.querySelector('#y').onclick = () => s.close(true);
    c.querySelector('#n').onclick = () => s.close(false);
    if (await p) { game = null; setup(); }
  }

  // ---------------------------------------------------------------- kurulum
  function setup() {
    const body = frame('Tersine Tahmin', 'Bir cümle söyle, telefon onu tersten çalsın. Arkadaşın tersini taklit etsin, kendi sesini düzden duyup ne dediğini bulsun.');
    const saved = getPref('players', ['Oyuncu 1', 'Oyuncu 2']);
    body.innerHTML = `
      <div class="panel stack">
        <b>Oyuncular</b>
        <div class="players" id="players"></div>
        <button class="btn plain block" id="add">+ Oyuncu ekle</button>
      </div>
      <div class="panel stack">
        <b>Herkes kaç kez anlatsın?</b>
        <div class="chips" id="rounds">${[1, 2, 3].map((n) => `<button class="chip" data-n="${n}" aria-pressed="${n === 1}">${n} kez</button>`).join('')}</div>
      </div>
      <button class="btn block" id="start" style="margin-top:16px">${icon('play')} Oyunu başlat</button>
      <h2 class="section-title">Nasıl puanlanır?</h2>
      <div class="panel small">
        <p style="margin-top:0">Anlatıcı söyleyeceği cümleyi gizlice yazarsa tahmin otomatik puanlanır: tam isabet 3, çok yakın 2, yakın 1 puan.</p>
        <p>Taklit orijinal sese çok benzerse tahminciye +1 taklit bonusu. Tahminci en az 2 puan alırsa anlatıcıya da +1.</p>
        <p style="margin-bottom:0">Cümle yazılmadıysa puanı anlatıcı verir.</p>
      </div>`;
    const list = body.querySelector('#players');
    const names = [...saved];
    const renderNames = () => {
      list.innerHTML = '';
      names.forEach((n, i) => {
        const r = el(`<div class="row field"><input value="${esc(n)}" maxlength="18" aria-label="${i + 1}. oyuncu adı" />
          ${names.length > 2 ? `<button class="icon-btn" aria-label="Oyuncuyu çıkar">${icon('close')}</button>` : ''}</div>`);
        r.querySelector('input').oninput = (e) => (names[i] = e.target.value);
        r.querySelector('button')?.addEventListener('click', () => { names.splice(i, 1); renderNames(); });
        list.append(r);
      });
      body.querySelector('#add').disabled = names.length >= 6;
    };
    renderNames();
    body.querySelector('#add').onclick = () => { names.push(`Oyuncu ${names.length + 1}`); renderNames(); };
    let rounds = 1;
    body.querySelectorAll('#rounds .chip').forEach((c) => (c.onclick = () => {
      rounds = +c.dataset.n;
      body.querySelectorAll('#rounds .chip').forEach((x) => x.setAttribute('aria-pressed', x === c));
    }));
    body.querySelector('#start').onclick = () => {
      const players = names.map((n, i) => n.trim() || `Oyuncu ${i + 1}`);
      setPref('players', players);
      const turns = [];
      for (let r = 0; r < rounds; r++) players.forEach((_, i) => turns.push({ speaker: i, guesser: (i + 1) % players.length }));
      game = { players, scores: players.map(() => 0), turns, t: 0, history: [] };
      nextTurn();
    };
  }

  // ---------------------------------------------------------------- tur
  function handoff(name, text, onReady) {
    clean();
    const h = el(`<div class="handoff" role="dialog" aria-label="Telefonu ver">
      <div><p style="margin:0 0 10px">Tur ${game.t + 1} / ${game.turns.length}</p><h2>Telefonu ${esc(name)} alsın</h2><p>${text}</p></div>
      <button class="btn block">Hazırım</button></div>`);
    h.querySelector('button').onclick = () => { h.remove(); haptic(); onReady(); };
    document.body.append(h);
  }

  function nextTurn() {
    if (game.t >= game.turns.length) return finish();
    const turn = game.turns[game.t];
    turn.phrase = '';
    handoff(game.players[turn.speaker], 'Anlatıcı sensin. Diğerleri ekrana bakmasın.', speakerStep);
  }

  function speakerStep() {
    const turn = game.turns[game.t];
    const body = frame(`${game.players[turn.speaker]}, bir şey söyle`, `En fazla ${MAX_SEC} saniye. Kısa ve net bir cümle en eğlencelisi.`, 0);
    body.innerHTML = `
      <div class="panel"><label class="field"><span>Ne söyleyeceksin? (isteğe bağlı, otomatik puan için gizli kalır)</span>
        <input id="phrase" maxlength="80" autocomplete="off" placeholder="örn. Yarın sabah denize gidelim" value="${esc(turn.phrase)}"></label></div>
      <div class="panel" id="rec"></div>
      <div id="after"></div>`;
    body.querySelector('#phrase').oninput = (e) => (turn.phrase = e.target.value);
    const rec = recorderWidget({ maxSeconds: MAX_SEC, autoStopSilence: 1.3, onDone: async (data, sr) => {
      const after = body.querySelector('#after');
      after.innerHTML = '<div class="panel"><div class="busy"><span class="spinner"></span>Sessiz kenarlar kırpılıp ters çevriliyor…</div></div>';
      const r = await run('prepareReverse', { data, sr });
      if (!r.hasSpeech) { after.innerHTML = ''; toast('Konuşma duyulmadı. Mikrofona biraz daha yakın konuş.'); return; }
      turn.original = r.clean; turn.reversed = r.reversed; turn.sr = sr;
      after.innerHTML = `<div class="panel stack">
        <div class="row" style="gap:8px">
          <button class="btn plain block" id="p1">${icon('play')} Düz dinle</button>
          <button class="btn ghost block" id="p2">${icon('reverse')} Tersten dinle</button>
        </div>
        <button class="btn block" id="ok">Tamam, ${esc(game.players[turn.guesser])} sırada</button></div>`;
      after.querySelector('#p1').onclick = () => play(turn.original, sr);
      after.querySelector('#p2').onclick = () => play(turn.reversed, sr);
      after.querySelector('#ok').onclick = () => {
        if (!turn.phrase.trim()) turn.phrase = '';
        handoff(game.players[turn.guesser], 'Tahmin sırası sende. Sesi tersten dinleyip aynen taklit edeceksin.', guesserListen);
      };
      play(turn.reversed, sr);
    } });
    body.querySelector('#rec').append(rec);
    cleanup.push(() => rec.cancel());
  }

  function waveCard(id, label) {
    return `<div class="panel"><div class="row between"><b>${label}</b>
      <button class="play-btn" id="${id}-play" aria-label="${label} çal" style="width:52px;height:52px">${icon('play')}</button></div>
      <canvas class="wave small" id="${id}" style="margin-top:10px"></canvas></div>`;
  }

  function bindWave(body, id, data, sr) {
    const w = new Waveform(body.querySelector('#' + id), { color: '--game' });
    w.setAudio(data, sr);
    cleanup.push(() => w.destroy());
    const btn = body.querySelector(`#${id}-play`);
    btn.onclick = () => {
      if (btn.dataset.on) { stopPlayback(); return; }
      btn.dataset.on = '1';
      btn.innerHTML = icon('pause');
      play(data, sr, { onProgress: (t) => w.setProgress(t), onEnd: () => { delete btn.dataset.on; btn.innerHTML = icon('play'); w.setProgress(-1); } });
    };
    return btn;
  }

  function guesserListen() {
    const turn = game.turns[game.t];
    const body = frame(`${game.players[turn.guesser]}, dinle ve taklit et`, 'Tersten çalınan sesi istediğin kadar dinle, sonra aynen taklit ederek kaydet.', 1);
    body.innerHTML = `${waveCard('rev', 'Tersten çalınan ses')}<div class="panel" id="rec"></div><div id="after"></div>`;
    const btn = bindWave(body, 'rev', turn.reversed, turn.sr);
    setTimeout(() => btn.click(), 250);
    const rec = recorderWidget({ maxSeconds: MAX_SEC, autoStopSilence: 1.3, idleText: 'Taklidini kaydetmek için dokun', onDone: async (data, sr) => {
      const after = body.querySelector('#after');
      after.innerHTML = '<div class="panel"><div class="busy"><span class="spinner"></span>Taklidin ters çevriliyor…</div></div>';
      const r = await run('prepareReverse', { data, sr });
      if (!r.hasSpeech) { after.innerHTML = ''; toast('Ses duyulmadı, tekrar dene.'); return; }
      turn.imitation = r.clean; turn.imitationReversed = r.reversed; turn.isr = sr;
      guesserGuess();
    } });
    body.querySelector('#rec').append(rec);
    cleanup.push(() => rec.cancel());
  }

  function guesserGuess() {
    const turn = game.turns[game.t];
    const body = frame('Kendi sesini düz dinle', 'Taklidin ters çevrildi; şimdi anlamlı bir cümle gibi duyulmalı. Ne dendiğini tahmin et.', 2);
    body.innerHTML = `${waveCard('mine', 'Senin sesin, ters çevrilmiş')}
      <div class="panel stack"><label class="field"><span>Sence ne dedi?</span>
        <input id="guess" maxlength="80" autocomplete="off" placeholder="Tahminini yaz"></label>
        <button class="btn block" id="send">Tahmini gönder</button>
        <button class="btn plain block" id="again">${icon('refresh')} Taklidi yeniden kaydet</button></div>`;
    const btn = bindWave(body, 'mine', turn.imitationReversed, turn.isr);
    setTimeout(() => btn.click(), 250);
    body.querySelector('#again').onclick = guesserListen;
    body.querySelector('#send').onclick = async () => {
      turn.guess = body.querySelector('#guess').value.trim();
      body.querySelector('#send').disabled = true;
      const { score } = await run('similarity', { a: turn.original, srA: turn.sr, b: turn.imitationReversed, srB: turn.isr });
      turn.similarity = score;
      reveal();
    };
  }

  function reveal() {
    const turn = game.turns[game.t];
    const auto = !!turn.phrase;
    const body = frame('Doğru cevap', `${esc(game.players[turn.speaker])} ne demişti?`, 3);
    const ts = auto ? textSimilarity(turn.guess || '', turn.phrase) : 0;
    const gp = guessPoints(ts);
    body.innerHTML = `
      <div class="panel stack">
        ${auto ? `<div class="reveal-phrase">“${esc(turn.phrase)}”</div>` : ''}
        <div class="muted small">Tahmin: <b style="color:var(--ink)">${turn.guess ? esc(turn.guess) : '—'}</b></div>
        <div class="row" style="gap:8px">
          <button class="btn plain block" id="o">${icon('play')} Orijinal</button>
          <button class="btn plain block" id="m">${icon('play')} Taklit</button>
        </div>
      </div>
      <div class="panel stack">
        <div class="row between"><b>Ses benzerliği</b><b class="num">%${turn.similarity}</b></div>
        <div class="meter"><i style="width:0%"></i></div>
        <div class="muted small">Taklidin orijinal sesin melodisine ve ritmine ne kadar yakın olduğu (MFCC + DTW).</div>
      </div>
      <div class="panel stack" id="score"></div>`;
    body.querySelector('#o').onclick = () => play(turn.original, turn.sr);
    body.querySelector('#m').onclick = () => play(turn.imitationReversed, turn.isr);
    requestAnimationFrame(() => (body.querySelector('.meter i').style.width = `${turn.similarity}%`));
    const score = body.querySelector('#score');
    const finalize = (points, label) => {
      const bonus = turn.similarity >= 60 ? 1 : 0;
      const speakerBonus = points >= 2 ? 1 : 0;
      game.scores[turn.guesser] += points + bonus;
      game.scores[turn.speaker] += speakerBonus;
      turn.result = { points, bonus, speakerBonus, label };
      haptic(30);
      score.innerHTML = `
        <div class="verdict">${esc(label)}</div>
        <div>${esc(game.players[turn.guesser])}: <b>+${points + bonus}</b>${bonus ? ' (taklit bonusu dahil)' : ''}${speakerBonus ? ` · ${esc(game.players[turn.speaker])}: <b>+1</b>` : ''}</div>
        <div class="row" style="gap:8px">
          <button class="btn ghost block" id="keep">${icon('library')} Turu kaydet</button>
          <button class="btn block" id="next">${game.t + 1 < game.turns.length ? 'Sonraki tur' : 'Sonuçlar'}</button>
        </div>`;
      score.querySelector('#keep').onclick = async (e) => {
        const gap = new Float32Array(Math.round(turn.sr * 0.6));
        const a = turn.original, b = turn.imitationReversed;
        const both = new Float32Array(a.length + gap.length + b.length);
        both.set(a); both.set(b, a.length + gap.length); // basitlik için aynı örnekleme hızı varsayılır
        await saveRecording({ name: `${game.players[turn.speaker]} & ${game.players[turn.guesser]}: ${turn.phrase || turn.guess || 'Tersine Tahmin'}`, kind: 'game', data: both, sr: turn.sr });
        e.target.disabled = true;
        toast('Orijinal ve taklit Kayıtlarım’a eklendi');
      };
      score.querySelector('#next').onclick = () => { game.t++; nextTurn(); };
    };
    if (auto) finalize(gp.points, gp.label);
    else {
      score.innerHTML = `<b>${esc(game.players[turn.speaker])}, tahmin ne kadar doğru?</b>
        <div class="stack">${[[3, 'Tam isabet'], [2, 'Çok yakın'], [1, 'Yaklaştı'], [0, 'Olmadı']].map(([p, l]) =>
          `<button class="btn ${p ? 'ghost' : 'plain'} block" data-p="${p}" data-l="${l}">${l} · ${p} puan</button>`).join('')}</div>`;
      score.querySelectorAll('button').forEach((b) => (b.onclick = () => finalize(+b.dataset.p, b.dataset.l)));
    }
  }

  function finish() {
    const order = game.players.map((n, i) => ({ n, s: game.scores[i] })).sort((a, b) => b.s - a.s);
    const top = order[0].s;
    const winners = order.filter((o) => o.s === top).map((o) => o.n);
    bumpStats({ games: 1 });
    const body = frame('Oyun bitti', null, 3);
    body.innerHTML = `
      <div class="panel"><div class="muted small">${winners.length > 1 ? 'Berabere' : 'Kazanan'}</div>
        <div class="verdict">${esc(winners.join(' & '))}</div></div>
      <div class="panel scoreboard">${order.map((o) => `<div class="${o.s === top ? 'lead' : ''}"><span>${esc(o.n)}</span><b>${o.s}</b></div>`).join('')}</div>
      <button class="btn block" id="again" style="margin-top:14px">${icon('refresh')} Aynı oyuncularla tekrar</button>
      <button class="btn plain block" id="setup" style="margin-top:8px">Oyuncuları değiştir</button>`;
    const replay = game.turns.length / game.players.length;
    body.querySelector('#again').onclick = () => {
      const players = game.players;
      const turns = [];
      for (let r = 0; r < replay; r++) players.forEach((_, i) => turns.push({ speaker: i, guesser: (i + 1) % players.length }));
      game = { players, scores: players.map(() => 0), turns, t: 0 };
      nextTurn();
    };
    body.querySelector('#setup').onclick = () => { game = null; setup(); };
    game = { ...game };
    root.querySelector('#quit')?.remove();
  }

  setup();
  return clean;
}
