import { HoloCard } from './holo-card.js';
import { Music } from './music.js';
import { PokemonLibrary } from './pokemon-library.js';
import { PokedexPack } from './pokedex-pack.js';
import { applyPokedexTextures } from './pokedex-textures.js';
import { enhancePokedex } from './pokedex-look.js';
import { createAssetLoader } from './asset-loader.js';

const $ = (selector) => document.querySelector(selector);
const grid = $('#grid');
const previewHost = $('#preview-host');
const viewer = $('#viewer');
const viewerLayer = $('#viewer-layer');
const progressLabel = $('#progress');

const manifest = await (await fetch('./assets/pokemon-v5/manifest.json')).json();
const library = new PokemonLibrary(manifest);
const entries = [...manifest].sort((a, b) => (a.dex - b.dex) || (Number(a.shiny) - Number(b.shiny)));
const numberOf = (entry) => String(entry.dex).padStart(3, '0');
const thumbUrl = (entry) => `./thumbs/${entry.id}.jpg`;

const tiles = new Map();
let filter = 'all';
let query = '';
let session = 0;
let current = null;

function releaseModel(model) {
  model.traverse((object) => {
    if (!object.isMesh) return;
    for (const material of [].concat(object.material)) material.dispose();
  });
}

function visibleEntries() {
  return entries.filter((entry) => {
    if (filter === 'shiny' && !entry.shiny) return false;
    if (filter === 'normal' && entry.shiny) return false;
    if (!query) return true;
    return `${entry.name} ${entry.english} ${entry.id} ${entry.dex}`.toLowerCase().includes(query);
  });
}

function buildTile(entry) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `tile${entry.shiny ? ' is-shiny' : ''}`;
  button.dataset.id = entry.id;
  const frame = document.createElement('span');
  frame.className = 'tile-frame';
  const img = document.createElement('img');
  img.alt = `${entry.name}（${entry.english}）3D 视差卡牌`;
  img.draggable = false;
  frame.append(img);
  const meta = document.createElement('span');
  meta.className = 'tile-meta';
  const name = document.createElement('strong');
  name.textContent = entry.name;
  const number = document.createElement('small');
  number.textContent = `#${numberOf(entry)}${entry.shiny ? ' · 闪光' : ''}`;
  meta.append(name, number);
  button.append(frame, meta);
  button.addEventListener('click', () => openViewer(entry));
  grid.append(button);
  tiles.set(entry.id, { button, frame, img, entry, state: 'pending' });
}

function applyFilter() {
  const visible = new Set(visibleEntries().map((entry) => entry.id));
  for (const tile of tiles.values()) tile.button.hidden = !visible.has(tile.entry.id);
}

function probeThumb(entry) {
  return new Promise((resolve) => {
    const probe = new Image();
    probe.onload = () => resolve(true);
    probe.onerror = () => resolve(false);
    probe.src = thumbUrl(entry);
  });
}

// One offscreen card at a time: the same live WebGL portrait the viewer uses,
// rasterised once through HoloCard.captureCanvas.
async function renderThumb(entry) {
  const loaded = await library.instantiate(entry.id);
  let card;
  try {
    card = new HoloCard(previewHost, loaded.entry, loaded.model, loaded.model.userData.cardAnimation || loaded.animation, { manualPreview: true });
    card.setEntrance(1);
    card.scene.renderer.setPixelRatio(1);
    card.scene.resize();
    await card.surfaceReady;
    await card.scene.renderer.compileAsync?.(card.scene.scene, card.scene.camera);
    const canvas = card.captureCanvas({ preview: true });
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  } finally {
    card?.dispose();
    releaseModel(loaded.model);
  }
}

async function ensureThumb(entry, tile) {
  if (await probeThumb(entry)) {
    tile.img.src = thumbUrl(entry);
    tile.frame.classList.add('ready');
    return;
  }
  const blob = await renderThumb(entry);
  tile.img.src = URL.createObjectURL(blob);
  tile.frame.classList.add('ready');
  // The bundled server persists it, so later visits skip the WebGL work.
  fetch(thumbUrl(entry), { method: 'POST', body: blob }).catch(() => {});
}

const queue = [];
let running = false;
let ready = 0;
async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const entry = queue.shift();
    const tile = tiles.get(entry.id);
    try {
      await ensureThumb(entry, tile);
    } catch (error) {
      console.warn(`缩略图生成失败：${entry.id}`, error);
      tile.frame.classList.add('failed');
    }
    tile.state = 'done';
    ready += 1;
    progressLabel.textContent = `缩略图 ${ready} / ${entries.length}`;
  }
  running = false;
}

const observer = new IntersectionObserver((records) => {
  for (const record of records) {
    if (!record.isIntersecting) continue;
    const tile = tiles.get(record.target.dataset.id);
    if (!tile || tile.state !== 'pending') continue;
    tile.state = 'queued';
    queue.push(tile.entry);
    pump();
  }
}, { rootMargin: '300px' });

function playEntrance(card, token) {
  const start = performance.now();
  const duration = 1500;
  return new Promise((resolve) => {
    const step = (now) => {
      if (token !== session) return resolve();
      const t = Math.min(1, (now - start) / duration);
      card.setEntrance(t);
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}

async function openViewer(entry) {
  closeViewer();
  const token = session;
  viewer.hidden = false;
  document.body.classList.add('viewer-open');
  $('#viewer-name').textContent = `${entry.name} · ${entry.english}`;
  $('#viewer-number').textContent = `#${numberOf(entry)}`;
  $('#viewer-badge').hidden = !entry.shiny;
  $('#viewer-loading').hidden = false;
  history.replaceState(null, '', `#card=${entry.id}`);
  let loaded;
  try {
    loaded = await library.instantiate(entry.id);
  } catch (error) {
    console.error(error);
    $('#viewer-loading').textContent = '卡牌角色加载失败';
    return;
  }
  if (token !== session) {
    releaseModel(loaded.model);
    return;
  }
  const card = new HoloCard(viewerLayer, loaded.entry, loaded.model, loaded.model.userData.cardAnimation || loaded.animation);
  current = { entry, card };
  $('#viewer-loading').hidden = true;
  $('#viewer-loading').textContent = '正在唤醒宝可梦…';
  await playEntrance(card, token);
  if (current?.card !== card) return;
  card.setInteractive(true);
  card.cardElement.focus({ preventScroll: true });
}

function showPreparedCard(entry, prepared) {
  closeViewer();
  viewer.hidden = false;
  document.body.classList.add('viewer-open');
  $('#viewer-name').textContent = `${entry.name} · ${entry.english}`;
  $('#viewer-number').textContent = `#${numberOf(entry)}`;
  $('#viewer-badge').hidden = !entry.shiny;
  $('#viewer-loading').hidden = true;
  history.replaceState(null, '', `#card=${entry.id}`);
  viewerLayer.appendChild(prepared.element);
  prepared.scene.target.set(0, 0);
  prepared.scene.current.set(0, 0);
  prepared.scene.resize();
  prepared.setEntrance(1);
  current = { entry, card: prepared };
  prepared.setInteractive(true);
  prepared.cardElement.focus({ preventScroll: true });
}

function closeViewer() {
  session += 1;
  current?.card.dispose();
  current = null;
  viewerLayer.replaceChildren();
  viewer.hidden = true;
  document.body.classList.remove('viewer-open');
  history.replaceState(null, '', `${location.pathname}${location.search}`);
}

function step(direction) {
  if (!current) return;
  const list = visibleEntries();
  if (!list.length) return;
  const index = list.findIndex((entry) => entry.id === current.entry.id);
  openViewer(list[(index + direction + list.length) % list.length]);
}

$('#viewer-close').addEventListener('click', closeViewer);
$('#viewer-prev').addEventListener('click', () => step(-1));
$('#viewer-next').addEventListener('click', () => step(1));
const backdrop = (event) => event.target === viewer || event.target === viewerLayer;
let backdropDown = false;
viewer.addEventListener('pointerdown', (event) => { backdropDown = backdrop(event); });
viewer.addEventListener('pointerup', (event) => {
  if (backdropDown && backdrop(event)) closeViewer();
  backdropDown = false;
});
document.addEventListener('keydown', (event) => {
  if (dexPack?.viewer) {
    if (event.key === 'Escape') closeDex();
    else if (event.key === 'a' || event.key === 'A' || event.key === 'ArrowLeft') { stopTour(); dexPack.switchCard(-1); }
    else if (event.key === 'd' || event.key === 'D' || event.key === 'ArrowRight') { stopTour(); dexPack.switchCard(1); }
    return;
  }
  if (viewer.hidden) return;
  if (event.key === 'Escape') closeViewer();
  else if (event.key === 'a' || event.key === 'A') step(-1);
  else if (event.key === 'd' || event.key === 'D') step(1);
});
window.addEventListener('resize', () => current?.card.setEntrance(1));

for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    for (const other of document.querySelectorAll('[data-filter]')) other.classList.toggle('on', other === button);
    applyFilter();
  });
}
$('#search').addEventListener('input', (event) => {
  query = event.target.value.trim().toLowerCase();
  applyFilter();
});

const music = new Music();
const musicButton = $('#music-toggle');
const paintMusic = () => {
  musicButton.textContent = music.muted ? '♪̸' : '♪';
  musicButton.setAttribute('aria-pressed', String(!music.muted));
  musicButton.setAttribute('aria-label', (music.muted ? '打开' : '关闭') + '背景音乐');
  musicButton.title = '背景音乐：' + (music.muted ? '关' : '开');
};
musicButton.addEventListener('click', () => {
  music.setMuted(!music.muted);
  music.unlock();
  paintMusic();
});
paintMusic();
for (const type of ['pointerdown', 'keydown', 'touchstart']) {
  window.addEventListener(type, () => music.unlock(), { capture: true, passive: true });
}

$('#count-all').textContent = entries.length;
$('#count-normal').textContent = entries.filter((entry) => !entry.shiny).length;
$('#count-shiny').textContent = entries.filter((entry) => entry.shiny).length;
progressLabel.textContent = `缩略图 0 / ${entries.length}`;

for (const entry of entries) buildTile(entry);
applyFilter();
for (const tile of tiles.values()) observer.observe(tile.button);

const initial = new URLSearchParams(location.hash.slice(1)).get('card');
if (initial && library.entry(initial)) openViewer(library.entry(initial));

// ---------- Pokédex ----------
const dexButton = $('#dex-open');
const dexRoot = $('#dex-root');
const dexCards = entries.map((entry) => ({ pokemonId: entry.id, image: thumbUrl(entry), entry }));
const dexLibrary = new PokemonLibrary(manifest);
let dexPack = null;
let dexLook = null;
let dexFrame = 0;
let dexAsset = null;

const tourButton = document.createElement('button');
tourButton.className = 'pokedex-tour';
tourButton.setAttribute('aria-pressed', 'false');
tourButton.innerHTML = '<span>↻</span><strong>自动翻卡</strong><small>第一张翻到最后再翻回来</small>';

const TOUR_DWELL = 700;
let tourToken = 0;
let tourRunning = false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function paintTour() {
  tourButton.setAttribute('aria-pressed', String(tourRunning));
  tourButton.querySelector('strong').textContent = tourRunning ? '停止翻卡' : '自动翻卡';
}

function stopTour() {
  if (!tourRunning) return;
  tourToken += 1;
  tourRunning = false;
  paintTour();
}

// The model ignores a close request while a card is mid-flight, so wait it out.
async function closeDex() {
  const pack = dexPack;
  stopTour();
  while (pack.viewer && !pack.idle) await sleep(40);
  if (pack.viewer) pack.closeViewer();
}

async function runTour() {
  const pack = dexPack;
  const token = ++tourToken;
  tourRunning = true;
  paintTour();
  while (token === tourToken && pack.viewer && !pack.idle) await sleep(60);
  for (const direction of [1, -1]) {
    for (let step = 0; step < pack.store.cards.length - 1; step += 1) {
      if (token !== tourToken || !pack.viewer) return;
      pack.switchCard(direction);
      while (token === tourToken && pack.viewer && !pack.idle) await sleep(40);
      await sleep(TOUR_DWELL);
    }
  }
  if (token !== tourToken) return;
  tourToken += 1;
  tourRunning = false;
  paintTour();
}

function startDexLoop() {
  if (dexFrame) return;
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min((now - last) / 1000, .05);
    last = now;
    dexLook?.update(dt);
    dexPack.update(dt);
    dexFrame = requestAnimationFrame(step);
  };
  dexFrame = requestAnimationFrame(step);
}

function stopDexLoop() {
  cancelAnimationFrame(dexFrame);
  dexFrame = 0;
  stopTour();
}

async function ensureDex() {
  if (dexPack) return dexPack;
  dexButton.disabled = true;
  dexButton.textContent = '图鉴加载中…';
  try {
    dexAsset ||= createAssetLoader().loadAsync('./assets/pokedex.glb');
    const pack = new PokedexPack({
      asset: await dexAsset,
      store: { cards: dexCards },
      library: dexLibrary,
      button: dexButton,
      host: dexRoot,
      onSelect: (card, prepared) => (prepared ? showPreparedCard(card.entry, prepared) : openViewer(card.entry)),
      onViewChange: (active) => {
        tourButton.classList.toggle('visible', active);
        if (active) startDexLoop();
        else stopDexLoop();
      },
    });
    dexLook = enhancePokedex(pack);
    await applyPokedexTextures(pack);
    dexRoot.appendChild(tourButton);
    dexPack = pack;
    return pack;
  } finally {
    dexButton.disabled = false;
    dexButton.textContent = '图鉴';
  }
}

dexButton.addEventListener('click', async () => {
  const pack = await ensureDex();
  if (pack.viewer) return;
  pack.selectedIndex = 0;
  pack.openViewer();
  runTour();
});
tourButton.addEventListener('click', () => (tourRunning ? stopTour() : runTour()));
dexRoot.addEventListener('wheel', stopTour, { capture: true, passive: true });
dexRoot.addEventListener('pointerdown', (event) => {
  if (!event.target.closest?.('.pokedex-tour')) stopTour();
}, { capture: true });

window.__cards = { entries, library, music, openViewer, closeViewer, tiles, runTour, stopTour, get current() { return current; }, get dex() { return dexPack; } };
