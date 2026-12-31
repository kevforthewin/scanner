import { deleteScan, listScans, loadPages, saveScan } from './db.js';
import { brighten, buildPdf, detectPage, enhance, isUsableQuad, outputSize, warp } from './scan.js';

const $ = (sel) => document.querySelector(sel);
const MAX_PHOTO = 2600; // längste Seite in Pixeln; hält den Speicher auf dem iPhone im Rahmen
const INSET = [{ x: 0.04, y: 0.04 }, { x: 0.96, y: 0.04 }, { x: 0.96, y: 0.96 }, { x: 0.04, y: 0.96 }];

/** @type {{id: string, source: Uint8Array, type: string, thumb: string, turns: number, corners: {x:number,y:number}[], mode: string, brightness: number, jpeg: Uint8Array, width: number, height: number, url: string}[]} */
let pages = [];
let scan = null; // {id, name, updated, thumb, pageIds}; null, solange noch keine Seite fertig ist
let queue = []; // noch nicht zugeschnittene Fotos
let current = null; // {source, type, turns, corners, canvas, index} – index nur beim Bearbeiten einer fertigen Seite
let preview = null; // {photo, base, toned} in Bildschirmgröße: Foto, Pixel ohne Helligkeit, fertige Darstellung
let unsaved = false; // Speichern fehlgeschlagen

function show(id) {
  for (const main of document.querySelectorAll('main')) main.hidden = main.id !== id;
}

async function busy(work) {
  $('#busy').hidden = false;
  await new Promise((r) => setTimeout(r, 30)); // Hinweis erst zeichnen lassen
  try {
    return await work();
  } finally {
    $('#busy').hidden = true;
  }
}

function newCanvas(width, height) {
  return Object.assign(document.createElement('canvas'), { width, height });
}
const pixels = (canvas) => canvas.getContext('2d', { willReadFrequently: true });

/** Safari gibt Canvas-Speicher sonst erst spät frei. */
function release(canvas) {
  if (canvas) canvas.width = canvas.height = 0;
}

/* ---------- Foto laden ---------- */

async function loadPhoto({ source, type, turns }) {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([source], { type }));
  try {
    await img.decode();
    const scale = Math.min(1, MAX_PHOTO / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const canvas = turns % 2 ? newCanvas(h, w) : newCanvas(w, h);
    const ctx = pixels(canvas);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((turns * Math.PI) / 2);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    return canvas;
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

/** In Halbierungsschritten verkleinern, damit feine Muster keine falschen Kanten ergeben. */
function detect(canvas) {
  let small = canvas;
  while (Math.max(small.width, small.height) > 256) {
    const f = Math.max(0.5, 256 / Math.max(small.width, small.height));
    const next = newCanvas(Math.round(small.width * f), Math.round(small.height * f));
    pixels(next).drawImage(small, 0, 0, next.width, next.height);
    if (small !== canvas) release(small);
    small = next;
  }
  return detectPage(pixels(small).getImageData(0, 0, small.width, small.height));
}

/* ---------- Zuschneiden ---------- */

async function openCrop(next) {
  try {
    await busy(async () => {
      if (next.file) next = { source: new Uint8Array(await next.file.arrayBuffer()), type: next.file.type, turns: 0 };
      const canvas = await loadPhoto(next);
      release(current?.canvas);
      current = { ...next, canvas, corners: next.corners ?? detect(canvas) ?? INSET.map((p) => ({ ...p })) };
    });
  } catch {
    alert('Dieses Foto lässt sich nicht öffnen.');
    return closeCrop();
  }
  $(`[name=mode][value=${next.mode ?? 'doc'}]`).checked = true;
  $('#brightness').value = next.brightness ?? 0;
  $('#cancel').textContent = next.index === undefined ? 'Abbrechen' : 'Seite löschen';
  show('crop');
  layout();
}

const settings = () => ({ mode: $('[name=mode]:checked').value, brightness: Number($('#brightness').value) });

/** Nächstes wartendes Foto, sonst Übersicht. */
function closeCrop() {
  release(current?.canvas);
  current = null;
  if (queue.length) return openCrop({ file: queue.shift() });
  renderPages();
}

function layout() {
  if (!current) return;
  const { canvas } = current;
  const stage = $('#stage');
  // 24 px Rand, damit Eckpunkte am Bildrand greifbar bleiben
  const scale = Math.min((stage.clientWidth - 24) / canvas.width, (stage.clientHeight - 24) / canvas.height);
  const w = canvas.width * scale, h = canvas.height * scale;
  $('#photo').style.width = `${w}px`;
  $('#photo').style.height = `${h}px`;
  const view = $('#view');
  const density = Math.min(2, devicePixelRatio);
  view.width = Math.round(w * density);
  view.height = Math.round(h * density);
  release(preview?.photo);
  release(preview?.toned);
  preview = { photo: newCanvas(view.width, view.height), toned: newCanvas(view.width, view.height) };
  pixels(preview.photo).drawImage(canvas, 0, 0, view.width, view.height);
  updateMode();
}

function updateMode() {
  const { photo } = preview;
  preview.base = pixels(photo).getImageData(0, 0, photo.width, photo.height);
  if (settings().mode === 'doc') enhance(preview.base);
  updateBrightness();
}

function updateBrightness() {
  const { base, toned } = preview;
  const img = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
  brighten(img, settings().brightness);
  pixels(toned).putImageData(img, 0, 0);
  drawCorners();
}

for (const input of document.querySelectorAll('[name=mode]')) input.addEventListener('change', updateMode);
$('#brightness').addEventListener('input', updateBrightness);

/** Zeichnet Eckpunkte und Foto; innerhalb des Rahmens so, wie die Seite am Ende aussieht. */
function drawCorners() {
  const view = $('#view');
  const ctx = view.getContext('2d');
  ctx.drawImage(preview.photo, 0, 0);
  ctx.save();
  ctx.beginPath();
  for (const p of current.corners) ctx.lineTo(p.x * view.width, p.y * view.height);
  ctx.clip();
  ctx.drawImage(preview.toned, 0, 0);
  ctx.restore();
  const photo = $('#photo');
  const w = photo.clientWidth, h = photo.clientHeight;
  document.querySelectorAll('.corner').forEach((el, i) => {
    el.style.left = `${current.corners[i].x * 100}%`;
    el.style.top = `${current.corners[i].y * 100}%`;
  });
  $('#outline polygon').setAttribute('points', current.corners.map((p) => `${p.x * w},${p.y * h}`).join(' '));
}

/** Verschiebt eine Ecke, solange das Viereck gültig bleibt. */
function moveCorner(i, x, y) {
  const corners = current.corners.map((p) => ({ ...p }));
  corners[i] = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  const { width, height } = current.canvas;
  if (!isUsableQuad(corners.map((p) => ({ x: p.x * width, y: p.y * height })))) return;
  current.corners = corners;
  drawCorners();
}

function drawLoupe(i) {
  const loupe = $('#loupe');
  const { canvas, corners } = current;
  const ctx = loupe.getContext('2d');
  const size = loupe.width;
  const span = Math.max(canvas.width, canvas.height) / 9;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(canvas, corners[i].x * canvas.width - span / 2, corners[i].y * canvas.height - span / 2, span, span, 0, 0, size, size);
  ctx.strokeStyle = '#3898ff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(size / 2, size / 2 - 30); ctx.lineTo(size / 2, size / 2 + 30);
  ctx.moveTo(size / 2 - 30, size / 2); ctx.lineTo(size / 2 + 30, size / 2);
  ctx.stroke();
  // Lupe auf die Seite legen, auf der der Finger nicht ist
  loupe.style.left = corners[i].x < 0.5 ? 'auto' : '0';
  loupe.style.right = corners[i].x < 0.5 ? '0' : 'auto';
  loupe.hidden = false;
}

document.querySelectorAll('.corner').forEach((el, i) => {
  let grab = null; // Abstand Finger ↔ Ecke, damit nichts springt
  el.addEventListener('pointerdown', (e) => {
    const r = $('#photo').getBoundingClientRect();
    grab = { x: current.corners[i].x * r.width - (e.clientX - r.left), y: current.corners[i].y * r.height - (e.clientY - r.top) };
    el.setPointerCapture(e.pointerId);
    drawLoupe(i);
  });
  el.addEventListener('pointermove', (e) => {
    if (!grab) return;
    const r = $('#photo').getBoundingClientRect();
    moveCorner(i, (e.clientX - r.left + grab.x) / r.width, (e.clientY - r.top + grab.y) / r.height);
    drawLoupe(i);
  });
  el.addEventListener('lostpointercapture', () => { grab = null; $('#loupe').hidden = true; });
  el.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    moveCorner(i, current.corners[i].x + step[0] * 0.005, current.corners[i].y + step[1] * 0.005);
  });
});

$('#rotate').addEventListener('click', () => {
  // Ecken mitdrehen (90° im Uhrzeigersinn), oben-links bleibt vorn
  const [tl, tr, br, bl] = current.corners.map((p) => ({ x: 1 - p.y, y: p.x }));
  openCrop({ ...current, turns: (current.turns + 1) % 4, corners: [bl, tl, tr, br], ...settings() });
});

$('#cancel').addEventListener('click', async () => {
  if (current.index !== undefined) {
    if (!confirm('Diese Seite löschen?')) return;
    const [gone] = pages.splice(current.index, 1);
    URL.revokeObjectURL(gone.url);
    if (pages.length) await save({ remove: [gone.id] });
    else {
      await deleteScan({ ...scan }).catch(() => alert('Löschen hat nicht geklappt. Bitte nochmal versuchen.'));
      release(current.canvas);
      current = null;
      return closeScan();
    }
  }
  closeCrop();
});

$('#done').addEventListener('click', async () => {
  const { source, type, turns, corners, canvas, index } = current;
  const { mode, brightness } = settings();
  try {
    const page = await busy(async () => {
      const src = pixels(canvas).getImageData(0, 0, canvas.width, canvas.height);
      const quad = corners.map((p) => ({ x: p.x * src.width, y: p.y * src.height }));
      const { width, height } = outputSize(quad, src.width, src.height);
      const out = new ImageData(width, height);
      warp(src, quad, out);
      if (mode === 'doc') enhance(out);
      brighten(out, brightness);
      const target = newCanvas(width, height);
      target.getContext('2d').putImageData(out, 0, 0);
      const blob = await new Promise((r) => target.toBlob(r, 'image/jpeg', 0.82));
      const small = newCanvas(Math.max(1, Math.round((width * 160) / Math.max(width, height))), Math.max(1, Math.round((height * 160) / Math.max(width, height))));
      small.getContext('2d').drawImage(target, 0, 0, small.width, small.height);
      const thumb = small.toDataURL('image/jpeg', 0.7);
      release(target);
      if (!blob) throw new Error('JPEG fehlgeschlagen');
      const id = index === undefined ? crypto.randomUUID() : pages[index].id;
      return { id, source, type, thumb, turns, corners, mode, brightness, width, height, jpeg: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob) };
    });
    if (index === undefined) {
      if (!scan) {
        const others = await listScans().catch(() => []);
        scan = { id: crypto.randomUUID(), name: defaultName(others.map((s) => s.name)) };
        $('#name').value = scan.name;
        navigator.storage?.persist?.().catch(() => undefined); // iOS bitten, nichts von selbst zu löschen
      }
      pages.push(page);
    } else {
      URL.revokeObjectURL(pages[index].url);
      pages[index] = page;
    }
    const { url, ...stored } = page;
    await save({ put: [stored] });
  } catch {
    alert('Das hat nicht geklappt. Bitte nochmal versuchen.');
    return;
  }
  closeCrop();
});

/* ---------- Seiten ---------- */

function defaultName(taken) {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const base = `Scan ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} (${n})`;
  return name;
}

/** Speichert den aktuellen Stand. Klappt das nicht, bleibt der Scan offen und kann noch geteilt werden. */
async function save(changes) {
  Object.assign(scan, { updated: Date.now(), pageIds: pages.map((p) => p.id), thumb: pages[0].thumb });
  try {
    await saveScan({ ...scan }, changes);
    unsaved = false;
  } catch {
    if (!unsaved) alert('Der Scan konnte nicht gespeichert werden, vielleicht ist der Speicher voll. Teile ihn, bevor du die App schließt.');
    unsaved = true;
  }
}

function closeScan() {
  pages.forEach((p) => URL.revokeObjectURL(p.url));
  pages = [];
  scan = null;
  unsaved = false;
  return renderStart();
}

function renderPages() {
  if (!pages.length) return renderStart();
  const list = $('#list');
  const scroll = list.scrollTop;
  list.classList.toggle('single', pages.length === 1);
  list.replaceChildren(...pages.map((page, index) => {
    const tile = $('#tile').content.cloneNode(true);
    const edit = tile.querySelector('.edit');
    edit.querySelector('img').src = page.url;
    edit.setAttribute('aria-label', `Seite ${index + 1} bearbeiten`);
    edit.addEventListener('click', () => openCrop({ ...page, index }));
    tile.querySelector('.move').hidden = pages.length === 1;
    tile.querySelector('.move span').textContent = `Seite ${index + 1}`;
    for (const [cls, step, dir] of [['.back', -1, 'nach vorn'], ['.forward', 1, 'nach hinten']]) {
      const button = tile.querySelector(cls);
      button.disabled = !pages[index + step];
      button.setAttribute('aria-label', `Seite ${index + 1} ${dir}`);
      button.addEventListener('click', () => movePage(index, index + step));
    }
    return tile;
  }));
  show('pages');
  list.scrollTop = scroll;
}

function movePage(from, to) {
  pages.splice(to, 0, ...pages.splice(from, 1));
  renderPages();
  save();
}

$('#name').addEventListener('input', () => {
  scan.name = $('#name').value.trim() || 'Scan';
  save();
});

$('#back').addEventListener('click', () => {
  if (unsaved && !confirm('Dieser Scan ist nicht gespeichert. Trotzdem verwerfen?')) return;
  closeScan();
});

$('#delete').addEventListener('click', async () => {
  if (!confirm(`„${scan.name}“ löschen?`)) return;
  try {
    await deleteScan({ ...scan });
  } catch {
    return alert('Löschen hat nicht geklappt. Bitte nochmal versuchen.');
  }
  closeScan();
});

$('#share').addEventListener('click', async () => {
  // Bis navigator.share darf nichts gewartet werden, sonst blockt iOS das Teilen-Menü.
  const file = new File([buildPdf(pages)], `${scan.name.replace(/[\\/:*?"<>|]/g, '-')}.pdf`, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      if (e.name !== 'AbortError') alert('Teilen hat nicht geklappt. Bitte nochmal versuchen.');
    }
    return;
  }
  // Browser ohne Datei-Teilen (z. B. am Computer): herunterladen
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
});

/* ---------- Letzte Scans ---------- */

async function renderStart() {
  const scans = await listScans().catch(() => []);
  $('#recent').hidden = !scans.length;
  $('#scans').replaceChildren(...scans.map((entry) => {
    const row = $('#row').content.cloneNode(true);
    row.querySelector('img').src = entry.thumb;
    row.querySelector('b').textContent = entry.name;
    const count = entry.pageIds.length;
    row.querySelector('small').textContent = `${new Date(entry.updated).toLocaleDateString('de-DE')} · ${count} ${count === 1 ? 'Seite' : 'Seiten'}`;
    row.querySelector('button').addEventListener('click', () => openScan(entry));
    return row;
  }));
  show('start');
}

async function openScan(entry) {
  try {
    const stored = await loadPages(entry);
    if (!stored.every(Boolean)) throw new Error('Seite fehlt');
    pages = stored.map((p) => ({ ...p, url: URL.createObjectURL(new Blob([p.jpeg], { type: 'image/jpeg' })) }));
  } catch {
    return alert('Dieser Scan lässt sich nicht öffnen.');
  }
  scan = entry;
  $('#name').value = scan.name;
  $('#list').scrollTop = 0;
  renderPages();
}

document.querySelectorAll('input[type=file]').forEach((input) => {
  input.addEventListener('change', () => {
    queue = [...input.files];
    input.value = ''; // dasselbe Foto darf nochmal gewählt werden
    if (queue.length) openCrop({ file: queue.shift() });
  });
});

addEventListener('resize', layout);
navigator.serviceWorker?.register('sw.js').catch(() => undefined);
renderStart();
