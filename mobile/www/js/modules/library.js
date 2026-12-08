// Kayıtlarım: kaydedilen tüm sesler.
import { play, stopPlayback } from '../audio/engine.js';
import { listRecordings, loadRecording, deleteRecording } from '../store.js';
import { el, sheet, toast } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { rowHtml } from '../ui/picker.js';
import { shareAudio } from '../share.js';

export function mount(root, { go }) {
  delete root.dataset.mode;
  root.innerHTML = `<header class="screen-head"><div><h1 class="title">Kayıtlarım</h1>
    <p class="subtitle">Kırptığın, oyunda kaydettiğin ve Ses Lab’de ürettiğin sesler.</p></div></header>
    <div class="panel" style="padding:4px 12px" id="list"><div class="busy"><span class="spinner"></span>Yükleniyor…</div></div>`;
  const list = root.querySelector('#list');

  async function refresh() {
    const items = await listRecordings();
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = `<div class="empty">${icon('library')}<p>Henüz kayıt yok.</p>
        <button class="btn" data-mode="cut" id="go">Bir kaydı kırparak başla</button></div>`;
      list.querySelector('#go').onclick = () => go('cut');
      return;
    }
    for (const r of items) {
      const b = el(`<button class="list-row">${rowHtml(r)}${icon('chevron')}</button>`);
      b.onclick = () => actions(r);
      list.append(b);
    }
  }

  async function actions(r) {
    const full = await loadRecording(r.id);
    const c = el(`<div class="stack">
      <button class="btn block" id="play">${icon('play')} Dinle</button>
      <div class="row" style="gap:8px">
        <button class="btn plain block" id="cut">${icon('cut')} Kırpıcıda aç</button>
        <button class="btn plain block" id="lab">${icon('lab')} Ses Lab’de aç</button>
      </div>
      <button class="btn plain block" id="share">${icon('share')} Paylaş</button>
      <button class="btn danger block" id="del">${icon('trash')} Sil</button></div>`);
    const p = sheet(r.name, c);
    const s = c.closest('.sheet');
    const pb = c.querySelector('#play');
    pb.onclick = () => {
      if (pb.dataset.on) { stopPlayback(); return; }
      pb.dataset.on = '1';
      pb.innerHTML = `${icon('pause')} Durdur`;
      play(full.data, full.sr, { onEnd: () => { delete pb.dataset.on; pb.innerHTML = `${icon('play')} Dinle`; } });
    };
    c.querySelector('#cut').onclick = () => { s.close(); go('cut', { incoming: { data: full.data, sr: full.sr, name: full.name } }); };
    c.querySelector('#lab').onclick = () => { s.close(); go('lab', { incoming: { data: full.data, sr: full.sr, name: full.name } }); };
    c.querySelector('#share').onclick = () => shareAudio(full.data, full.sr, `${full.name}.wav`.replace(/[^\p{L}\p{N}._-]+/gu, '-'));
    c.querySelector('#del').onclick = async () => {
      await deleteRecording(r.id);
      s.close();
      toast(`“${r.name.slice(0, 30)}” silindi`);
      refresh();
    };
    await p;
    stopPlayback();
  }

  refresh();
  return () => stopPlayback();
}
