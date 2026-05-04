import { removeBackground } from '@imgly/background-removal';
import JSZip from 'jszip';
import { supabase } from './supabase.js';
import { parseGIF, decompressFrames } from 'gifuct-js';

// Cursor types for sets
const CURSOR_TYPES = [
  { id: 'arrow',               label: 'Arrow',         hint: 'Default pointer',     nsCursor: 'arrow',               hotspot: { x: 0,        y: 0        } },
  { id: 'iBeam',               label: 'I-Beam',        hint: 'Text selection',      nsCursor: 'iBeam',               hotspot: { x: 'center', y: 'center' } },
  { id: 'pointingHand',        label: 'Hand',          hint: 'Links & buttons',     nsCursor: 'pointingHand',        hotspot: { x: 'center', y: 0        } },
  { id: 'crosshair',           label: 'Crosshair',     hint: 'Precision select',    nsCursor: 'crosshair',           hotspot: { x: 'center', y: 'center' } },
  { id: 'resizeLeftRight',     label: 'Resize ↔',      hint: 'Horizontal resize',   nsCursor: 'resizeLeftRight',     hotspot: { x: 'center', y: 'center' } },
  { id: 'resizeUpDown',        label: 'Resize ↕',      hint: 'Vertical resize',     nsCursor: 'resizeUpDown',        hotspot: { x: 'center', y: 'center' } },
  { id: 'closedHand',          label: 'Closed Hand',   hint: 'Dragging',            nsCursor: 'closedHand',          hotspot: { x: 'center', y: 'center' } },
  { id: 'openHand',            label: 'Open Hand',     hint: 'Grabbable item',      nsCursor: 'openHand',            hotspot: { x: 'center', y: 'center' } },
  { id: 'operationNotAllowed', label: 'Not Allowed',   hint: 'Disabled action',     nsCursor: 'operationNotAllowed', hotspot: { x: 'center', y: 'center' } },
];

let setEditorState = null; // tracks in-progress set creation/editing

// State
let processedBlob = null;
let cursorSize = 48;
let hotspot = { x: 0, y: 0 };
let addArrowIndicator = false;
let frames = [];
let currentFrameIndex = 0;
let fps = 10;
let isPlaying = false;
let animationInterval = null;
let originalFile = null;   // kept so user can toggle bg removal
let removeBgEnabled = true;

// DOM Elements
const uploadZone = document.getElementById('uploadZone');
const fileInput = document.getElementById('fileInput');
const processingSection = document.getElementById('processingSection');
const originalPreview = document.getElementById('originalPreview');
const processedPreview = document.getElementById('processedPreview');
const loadingOverlay = document.getElementById('loadingOverlay');
const settingsCard = document.getElementById('settingsCard');
const downloadSection = document.getElementById('downloadSection');
const hotspotPreview = document.getElementById('hotspotPreview');
const hotspotImage = document.getElementById('hotspotImage');
const hotspotMarker = document.getElementById('hotspotMarker');
const hotspotXDisplay = document.getElementById('hotspotX');
const hotspotYDisplay = document.getElementById('hotspotY');
const sizeButtons = document.querySelectorAll('.size-btn');
const presetButtons = document.querySelectorAll('.preset-btn');
const arrowToggle = document.getElementById('arrowToggle');
const downloadMainBtn = document.getElementById('downloadMain');
const downloadPNGBtn = document.getElementById('downloadPNG');
const framesContainer = document.getElementById('framesContainer');
const addFrameBtn = document.getElementById('addFrameBtn');
const frameFileInput = document.getElementById('frameFileInput');
const fpsSlider = document.getElementById('fpsSlider');
const fpsValue = document.getElementById('fpsValue');
const fpsControl = document.getElementById('fpsControl');
const animationPreview = document.getElementById('animationPreview');
const animatedPreview = document.getElementById('animatedPreview');
const playBtn = document.getElementById('playBtn');

// Initialize
function init() {
  setupDragAndDrop();
  setupFileInput();
  setupSizeButtons();
  setupHotspotPicker();
  setupPresetButtons();
  setupArrowToggle();
  setupDownloadButtons();
  setupAnimationControls();
  setupBgToggle();
  setupAuth();
  setupTabs();
}

function setupBgToggle() {
  document.getElementById('bgToggleBtn')?.addEventListener('click', async () => {
    if (!originalFile) return;
    removeBgEnabled = !removeBgEnabled;
    if (originalFile.type === 'image/gif') {
      await handleGif(originalFile);
    } else {
      await processStaticFile(originalFile);
    }
  });
}

function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.remove('hidden');
      if (btn.dataset.tab === 'browse') renderGallery();
    });
  });
}

// Drag and Drop
function setupDragAndDrop() {
  ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    uploadZone.addEventListener(eventName, preventDefaults);
    document.body.addEventListener(eventName, preventDefaults);
  });

  ['dragenter', 'dragover'].forEach(eventName => {
    uploadZone.addEventListener(eventName, () => uploadZone.classList.add('dragover'));
  });

  ['dragleave', 'drop'].forEach(eventName => {
    uploadZone.addEventListener(eventName, () => uploadZone.classList.remove('dragover'));
  });

  uploadZone.addEventListener('drop', handleDrop);
  uploadZone.addEventListener('click', () => fileInput.click());
}

function preventDefaults(e) {
  e.preventDefault();
  e.stopPropagation();
}

function handleDrop(e) {
  const files = e.dataTransfer.files;
  if (files.length > 0) handleFile(files[0]);
}

function setupFileInput() {
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) handleFile(e.target.files[0]);
  });
}

// Detect if an image file already has transparent pixels
async function hasTransparency(file) {
  if (!['image/png', 'image/webp'].includes(file.type)) return false;
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const size = Math.min(img.width, img.height, 128);
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, size, size);
      const d = ctx.getImageData(0, 0, size, size).data;
      URL.revokeObjectURL(url);
      for (let i = 3; i < d.length; i += 4) {
        if (d[i] < 200) { resolve(true); return; }
      }
      resolve(false);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
    img.src = url;
  });
}

function updateBgStatusUI() {
  const row = document.getElementById('bgStatusRow');
  const label = document.getElementById('bgStatusText');
  const btn = document.getElementById('bgToggleBtn');
  if (!row) return;
  row.classList.remove('hidden');
  if (removeBgEnabled) {
    label.textContent = 'Background removed';
    btn.textContent = 'Undo — keep original';
  } else {
    label.textContent = originalFile?.type === 'image/gif'
      ? `GIF · ${frames.length} frame${frames.length !== 1 ? 's' : ''} extracted`
      : 'Using original (transparent detected)';
    btn.textContent = 'Remove background';
  }
}

// Handle uploaded file
async function handleFile(file) {
  if (!file.type.startsWith('image/')) {
    alert('Please upload an image file');
    return;
  }

  originalFile = file;

  if (file.type === 'image/gif') {
    removeBgEnabled = false;
    await handleGif(file);
    return;
  }

  if (file.type === 'image/webp') {
    removeBgEnabled = false;
    await processStaticFile(file);
    return;
  }

  // Auto-detect transparency — skip bg removal if already transparent
  const transparent = await hasTransparency(file);
  removeBgEnabled = !transparent;

  await processStaticFile(file);
}

async function processStaticFile(file) {
  processingSection.classList.remove('hidden');
  settingsCard.style.display = 'none';
  downloadSection.classList.add('hidden');
  loadingOverlay.classList.remove('hidden');
  loadingOverlay.innerHTML = `<div class="spinner"></div><p>${removeBgEnabled ? 'Removing background…' : 'Loading image…'}</p>`;

  const reader = new FileReader();
  reader.onload = (e) => { originalPreview.src = e.target.result; };
  reader.readAsDataURL(file);
  processingSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    let blob;
    if (removeBgEnabled) {
      blob = await removeBackground(file, { model: 'medium', output: { format: 'image/png', quality: 1 } });
    } else {
      blob = file; // preserve original format (WebP, PNG, etc.)
    }

    processedBlob = blob;
    frames = [{ blob, url: URL.createObjectURL(blob) }];
    const url = frames[0].url;
    processedPreview.src = url;
    hotspotImage.src = url;
    document.getElementById('frameImg0').src = url;

    loadingOverlay.classList.add('hidden');
    settingsCard.style.display = 'block';
    downloadSection.classList.remove('hidden');
    updateHotspot(0, 0);
    updateFramesUI();
    updateBgStatusUI();

  } catch (error) {
    console.error('Processing failed:', error);
    loadingOverlay.innerHTML = `
      <p style="color:#ef4444;font-weight:500;">Failed to process image</p>
      <p style="font-size:0.8rem;color:#666;">Try a different image</p>
    `;
  }
}

// Handle GIF — extract all frames properly, skip bg removal by default
async function handleGif(file) {
  processingSection.classList.remove('hidden');
  settingsCard.style.display = 'none';
  downloadSection.classList.add('hidden');
  loadingOverlay.classList.remove('hidden');
  loadingOverlay.innerHTML = `<div class="spinner"></div><p>Reading GIF…</p>`;

  const reader = new FileReader();
  reader.onload = (e) => { originalPreview.src = e.target.result; };
  reader.readAsDataURL(file);
  processingSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    const gifFrames = await extractGifFrames(file);

    loadingOverlay.innerHTML = `<div class="spinner"></div><p>Extracting ${gifFrames.length} frames…</p>`;

    frames = [];
    for (let i = 0; i < gifFrames.length; i++) {
      loadingOverlay.innerHTML = `<div class="spinner"></div><p>Extracting frame ${i + 1} / ${gifFrames.length}</p>`;
      const { blob: frameBlob, delay } = gifFrames[i];
      let finalBlob = frameBlob;
      if (removeBgEnabled) {
        finalBlob = await removeBackground(frameBlob, { model: 'medium', output: { format: 'image/png', quality: 1 } });
        loadingOverlay.innerHTML = `<div class="spinner"></div><p>Removing bg: frame ${i + 1} / ${gifFrames.length}</p>`;
      }
      frames.push({ blob: finalBlob, url: URL.createObjectURL(finalBlob), delay });
    }

    // Set FPS from first frame delay (GIF delay is in ms)
    if (gifFrames[0]?.delay) fps = Math.min(30, Math.max(1, Math.round(1000 / gifFrames[0].delay)));

    processedBlob = frames[0].blob;
    processedPreview.src = frames[0].url;
    hotspotImage.src = frames[0].url;

    loadingOverlay.classList.add('hidden');
    settingsCard.style.display = 'block';
    downloadSection.classList.remove('hidden');
    updateHotspot(0, 0);
    updateFramesUI();
    updateBgStatusUI();

    if (frames.length > 1 && fpsSlider) {
      fpsSlider.value = fps;
      document.getElementById('fpsValue').textContent = fps;
    }

  } catch (error) {
    console.error('GIF processing failed:', error);
    loadingOverlay.innerHTML = `
      <p style="color:#ef4444;font-weight:500;">Failed to process GIF</p>
      <p style="font-size:0.8rem;color:#666;">Try uploading individual frames instead</p>
    `;
  }
}

// Extract all frames from a GIF using gifuct-js with proper compositing
async function extractGifFrames(file) {
  const buffer = await file.arrayBuffer();
  const gif = parseGIF(buffer);
  const parsed = decompressFrames(gif, true);

  const w = gif.lsd.width;
  const h = gif.lsd.height;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');

  let savedImageData = null;
  const result = [];

  for (let i = 0; i < parsed.length; i++) {
    const frame = parsed[i];

    if (i > 0) {
      const prev = parsed[i - 1];
      if (prev.disposalType === 2) {
        ctx.clearRect(prev.dims.left, prev.dims.top, prev.dims.width, prev.dims.height);
      } else if (prev.disposalType === 3 && savedImageData) {
        ctx.putImageData(savedImageData, 0, 0);
      }
    }

    if (frame.disposalType === 3) savedImageData = ctx.getImageData(0, 0, w, h);

    const patch = new ImageData(new Uint8ClampedArray(frame.patch), frame.dims.width, frame.dims.height);
    const tmp = document.createElement('canvas');
    tmp.width = frame.dims.width; tmp.height = frame.dims.height;
    tmp.getContext('2d').putImageData(patch, 0, 0);
    ctx.drawImage(tmp, frame.dims.left, frame.dims.top);

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    // GIF delay is in hundredths of a second → convert to ms
    result.push({ blob, delay: (frame.delay || 10) * 10 });
  }

  return result;
}

// Size buttons
function setupSizeButtons() {
  sizeButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      sizeButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      cursorSize = parseInt(btn.dataset.size);
      // Recalculate hotspot position display
      updateHotspotDisplay();
    });
  });
}

// Hotspot picker
function setupHotspotPicker() {
  hotspotPreview.addEventListener('click', (e) => {
    const rect = hotspotPreview.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * cursorSize);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * cursorSize);
    updateHotspot(x, y);

    // Deselect presets
    presetButtons.forEach(b => b.classList.remove('active'));
  });
}

// Preset buttons
function setupPresetButtons() {
  presetButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      presetButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      let x = btn.dataset.x;
      let y = btn.dataset.y;

      x = x === 'center' ? Math.round(cursorSize / 2) : parseInt(x);
      y = y === 'center' ? Math.round(cursorSize / 2) : parseInt(y);

      updateHotspot(x, y);
    });
  });
}

function updateHotspot(x, y) {
  hotspot = { x: Math.max(0, Math.min(x, cursorSize)), y: Math.max(0, Math.min(y, cursorSize)) };
  updateHotspotDisplay();
}

function updateHotspotDisplay() {
  hotspotXDisplay.textContent = hotspot.x;
  hotspotYDisplay.textContent = hotspot.y;

  const xPercent = (hotspot.x / cursorSize) * 100;
  const yPercent = (hotspot.y / cursorSize) * 100;
  hotspotMarker.style.left = `${xPercent}%`;
  hotspotMarker.style.top = `${yPercent}%`;
}

// Arrow toggle
function setupArrowToggle() {
  arrowToggle.addEventListener('click', () => {
    addArrowIndicator = !addArrowIndicator;
    arrowToggle.classList.toggle('active', addArrowIndicator);
  });
}

// Animation controls
function setupAnimationControls() {
  addFrameBtn.addEventListener('click', () => {
    frameFileInput.click();
  });

  frameFileInput.addEventListener('change', async (e) => {
    if (e.target.files.length > 0) {
      await addFrame(e.target.files[0]);
      e.target.value = '';
    }
  });

  fpsSlider.addEventListener('input', (e) => {
    fps = parseInt(e.target.value);
    fpsValue.textContent = fps;
    if (isPlaying) {
      stopAnimation();
      startAnimation();
    }
  });

  playBtn.addEventListener('click', () => {
    if (isPlaying) {
      stopAnimation();
    } else {
      startAnimation();
    }
  });
}

async function addFrame(file) {
  if (!file.type.startsWith('image/')) return;

  const loadingText = document.createElement('div');
  loadingText.className = 'frame-item';
  loadingText.innerHTML = '<div class="spinner" style="width:20px;height:20px;margin:auto;"></div>';
  framesContainer.insertBefore(loadingText, addFrameBtn);

  try {
    const blob = await removeBackground(file, {
      model: 'medium',
      output: { format: 'image/png', quality: 1 },
    });

    frames.push({ blob, url: URL.createObjectURL(blob) });
    loadingText.remove();
    updateFramesUI();
  } catch (error) {
    loadingText.remove();
    alert('Failed to process frame');
  }
}

function updateFramesUI() {
  // Clear and rebuild frames display
  framesContainer.innerHTML = '';

  frames.forEach((frame, index) => {
    const frameEl = document.createElement('div');
    frameEl.className = `frame-item ${index === currentFrameIndex ? 'active' : ''}`;
    frameEl.innerHTML = `
      <img src="${frame.url}" alt="Frame ${index + 1}">
      <span class="frame-number">${index + 1}</span>
      ${frames.length > 1 ? '<button class="frame-remove">×</button>' : ''}
    `;

    frameEl.addEventListener('click', (e) => {
      if (e.target.classList.contains('frame-remove')) {
        removeFrame(index);
        return;
      }
      currentFrameIndex = index;
      updateFramesUI();
      hotspotImage.src = frame.url;
      processedPreview.src = frame.url;
    });

    framesContainer.appendChild(frameEl);
  });

  framesContainer.appendChild(addFrameBtn);

  // Show/hide animation controls
  const hasMultipleFrames = frames.length > 1;
  fpsControl.style.display = hasMultipleFrames ? 'flex' : 'none';
  animationPreview.style.display = hasMultipleFrames ? 'flex' : 'none';

  if (hasMultipleFrames && frames[0]) {
    animatedPreview.src = frames[currentFrameIndex].url;
  }
}

function removeFrame(index) {
  if (frames.length <= 1) return;
  frames.splice(index, 1);
  if (currentFrameIndex >= frames.length) {
    currentFrameIndex = frames.length - 1;
  }
  updateFramesUI();
  hotspotImage.src = frames[currentFrameIndex].url;
  processedPreview.src = frames[currentFrameIndex].url;
  processedBlob = frames[currentFrameIndex].blob;
}

function startAnimation() {
  if (frames.length <= 1) return;
  isPlaying = true;
  playBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';

  let frameIndex = 0;
  animationInterval = setInterval(() => {
    animatedPreview.src = frames[frameIndex].url;
    frameIndex = (frameIndex + 1) % frames.length;
  }, 1000 / fps);
}

function stopAnimation() {
  isPlaying = false;
  playBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5V19L19 12L8 5Z"/></svg>';
  if (animationInterval) {
    clearInterval(animationInterval);
    animationInterval = null;
  }
}

// ── Auth & Developer Mode ────────────────────────────────────────────────

const FREE_LIMIT = 3;
const DEV_USERNAME = 'T@uru$';

// In-memory cache of current auth state (kept fresh by onAuthStateChange)
let currentUser = null;
let currentProfile = null;

function isDeveloper(profile) {
  return profile?.username === DEV_USERNAME;
}

function getGuestDownloads() {
  return parseInt(localStorage.getItem('cm_guest_dl') || '0');
}
function incGuestDownloads() {
  localStorage.setItem('cm_guest_dl', getGuestDownloads() + 1);
}

async function fetchProfile(userId) {
  const { data } = await supabase.from('profiles').select('*').eq('id', userId).single();
  return data;
}

// Gallery: rows are { id bigint, name, type, item_data jsonb, created_by, created_at }
// item_data holds dataUrl / size / hotspot / cursors (everything except id/name/type)
async function getGalleryItems() {
  const { data } = await supabase.from('gallery_items').select('*').order('created_at', { ascending: true });
  return (data || []).map(row => {
    const item = row.item_data || {};
    item.id   = row.id;
    item.name = row.name;
    item.type = row.type;
    return item;
  });
}

async function upsertGalleryItem(item) {
  const itemData = { ...item };
  const dbId = itemData.id || null;
  delete itemData.id;
  delete itemData.name;
  delete itemData.type;

  if (dbId) {
    await supabase.from('gallery_items')
      .update({ name: item.name, item_data: itemData })
      .eq('id', dbId);
  } else {
    await supabase.from('gallery_items').insert({
      name: item.name,
      type: item.type || 'single',
      item_data: itemData,
      created_by: currentUser?.id,
    });
  }
}

// Auth modal elements
const authModal     = document.getElementById('authModal');
const modalClose    = document.getElementById('modalClose');
const loginForm     = document.getElementById('loginForm');
const registerForm  = document.getElementById('registerForm');
const showRegister  = document.getElementById('showRegister');
const showLogin     = document.getElementById('showLogin');
const loginEmail    = document.getElementById('loginEmail');
const loginPassword = document.getElementById('loginPassword');
const loginError    = document.getElementById('loginError');
const loginSubmit   = document.getElementById('loginSubmit');
const regUsername   = document.getElementById('regUsername');
const regEmail      = document.getElementById('regEmail');
const regPassword   = document.getElementById('regPassword');
const regConfirm    = document.getElementById('regConfirm');
const regError      = document.getElementById('regError');
const regSubmit     = document.getElementById('regSubmit');

// Limit modal elements
const limitModal    = document.getElementById('limitModal');
const limitLogin    = document.getElementById('limitLogin');
const limitRegister = document.getElementById('limitRegister');

// User menu elements
const authButtons   = document.getElementById('authButtons');
const loginBtn      = document.getElementById('loginBtn');
const registerBtn   = document.getElementById('registerBtn');
const userMenu      = document.getElementById('userMenu');
const userBtn       = document.getElementById('userBtn');
const userAvatar    = document.getElementById('userAvatar');
const userName      = document.getElementById('userName');
const userDropdown  = document.getElementById('userDropdown');
const dropdownAvatar= document.getElementById('dropdownAvatar');
const dropdownName  = document.getElementById('dropdownName');
const dropdownEmail = document.getElementById('dropdownEmail');
const downloadCount = document.getElementById('downloadCount');
const logoutBtn     = document.getElementById('logoutBtn');
const devBadge      = document.getElementById('devBadge');

function openAuthModal(tab = 'login') {
  authModal.classList.remove('hidden');
  if (tab === 'register') {
    loginForm.classList.add('hidden');
    registerForm.classList.remove('hidden');
  } else {
    loginForm.classList.remove('hidden');
    registerForm.classList.add('hidden');
  }
  loginError.classList.add('hidden');
  regError.classList.add('hidden');
}

function closeAuthModal() {
  authModal.classList.add('hidden');
}

function updateNavUI() {
  if (currentUser && currentProfile) {
    authButtons.classList.add('hidden');
    userMenu.classList.remove('hidden');
    const initial = (currentProfile.username || 'U')[0].toUpperCase();
    userAvatar.textContent = initial;
    userName.textContent = currentProfile.username;
    dropdownAvatar.textContent = initial;
    dropdownName.textContent = currentProfile.username;
    dropdownEmail.textContent = currentUser.email || '';
    downloadCount.textContent = currentProfile.downloads || 0;

    if (isDeveloper(currentProfile)) {
      devBadge.classList.remove('hidden');
      renderDevPanel();
    } else {
      devBadge.classList.add('hidden');
      removeDevPanel();
    }
  } else {
    authButtons.classList.remove('hidden');
    userMenu.classList.add('hidden');
    userDropdown.classList.add('hidden');
    devBadge.classList.add('hidden');
    removeDevPanel();
  }
  renderGallery();
}

// ── Developer Panel ───────────────────────────────────────────────────────

function renderDevPanel() {
  if (document.getElementById('devPanel')) return;

  const gallerySection = document.getElementById('gallery');
  const panel = document.createElement('div');
  panel.id = 'devPanel';
  panel.className = 'card dev-panel';
  panel.innerHTML = `
    <div class="card-header">
      <div class="card-icon" style="background: linear-gradient(135deg,#7c3aed,#2563eb);">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2">
          <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
        </svg>
      </div>
      <div>
        <div class="card-title">Developer — Gallery Manager</div>
        <div class="card-subtitle">Add premade cursors visible to all users</div>
      </div>
    </div>
    <div style="display:flex;gap:0.75rem;align-items:center;flex-wrap:wrap;">
      <button class="btn btn-primary" id="devAddCursorBtn" style="padding:0.5rem 1rem;font-size:0.9rem;">
        + Add Current Cursor
      </button>
      <button class="btn btn-primary" id="devCreateSetBtn" style="padding:0.5rem 1rem;font-size:0.9rem;background:linear-gradient(135deg,#059669,#0891b2);">
        + Create Cursor Set
      </button>
      <button class="btn btn-secondary" id="devClearGalleryBtn" style="padding:0.5rem 1rem;font-size:0.9rem;">
        Clear Gallery
      </button>
      <span style="font-size:0.85rem;color:var(--text-secondary);" id="devGalleryCount"></span>
    </div>
  `;
  gallerySection.insertAdjacentElement('beforebegin', panel);

  document.getElementById('devAddCursorBtn').addEventListener('click', devAddCurrentCursor);
  document.getElementById('devCreateSetBtn').addEventListener('click', () => openSetEditor());
  document.getElementById('devClearGalleryBtn').addEventListener('click', async () => {
    if (confirm('Clear all premade cursors and sets?')) {
      await supabase.from('gallery_items').delete().neq('id', 0);
      await renderGallery();
      await updateDevCount();
    }
  });

  updateDevCount();
}

function removeDevPanel() {
  document.getElementById('devPanel')?.remove();
}

async function updateDevCount() {
  const el = document.getElementById('devGalleryCount');
  if (!el) return;
  const items = await getGalleryItems();
  el.textContent = items.length + ' cursor(s) in gallery';
}

async function devAddCurrentCursor() {
  if (frames.length === 0) {
    alert('Upload a cursor first, then click this button.');
    return;
  }
  const name = prompt('Name for this cursor:', 'Cursor');
  if (!name) return;

  const resized = await resizeImage(frames[0].blob, 64, 64, false);
  const dataUrl = await blobToDataUrl(resized);
  await upsertGalleryItem({ type: 'single', name, dataUrl, size: cursorSize, hotspot });
  await renderGallery();
  await updateDevCount();
}

// ── Set Editor ───────────────────────────────────────────────────────────

function openSetEditor(existingSet = null) {
  setEditorState = {
    id:      existingSet?.id   || null,
    name:    existingSet?.name || '',
    size:    existingSet?.size || cursorSize || 48,
    cursors: existingSet ? JSON.parse(JSON.stringify(existingSet.cursors)) : {},
  };

  let modal = document.getElementById('setEditorModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'setEditorModal';
    modal.className = 'modal-overlay';
    document.body.appendChild(modal);
  }

  renderSetEditor(modal);
  modal.classList.remove('hidden');
}

function renderSetEditor(modal) {
  modal.innerHTML = `
    <div class="modal set-editor-modal">
      <button class="modal-close" id="setEditorClose">&times;</button>
      <h2>${setEditorState.id ? 'Edit' : 'Create'} Cursor Set</h2>
      <p class="auth-subtitle">Drag the corner handles to resize each cursor independently. Click the image to set the hotspot. Arrow is required.</p>

      <div class="form-group" style="margin-bottom:1.25rem;">
        <label>Set Name</label>
        <input type="text" id="setEditorName" placeholder="e.g. Earth Set" value="${setEditorState.name}" style="margin-top:0.4rem;">
      </div>

      <div class="set-editor-grid" id="setEditorGrid">
        ${CURSOR_TYPES.map(t => buildSlotHTML(t)).join('')}
      </div>

      <div style="display:flex;gap:1rem;margin-top:1.5rem;">
        <button class="btn btn-primary btn-full" id="setEditorSave">Save Set</button>
        <button class="btn btn-secondary" id="setEditorCancel" style="min-width:100px;">Cancel</button>
      </div>
    </div>
  `;

  document.getElementById('setEditorClose').addEventListener('click', closeSetEditor);
  document.getElementById('setEditorCancel').addEventListener('click', closeSetEditor);
  document.getElementById('setEditorSave').addEventListener('click', saveSet);
  document.getElementById('setEditorName').addEventListener('input', e => { setEditorState.name = e.target.value; });
  modal.addEventListener('click', e => { if (e.target === modal) closeSetEditor(); });

  attachSlotEvents();
  attachHandleDragListeners();
}

function attachSlotEvents() {
  CURSOR_TYPES.forEach(type => {
    document.getElementById(`slotCurrent_${type.id}`)?.addEventListener('click', () => slotUseCurrent(type.id));
    document.getElementById(`slotUpload_${type.id}`)?.addEventListener('click', () => slotUpload(type.id));
    document.getElementById(`slotClear_${type.id}`)?.addEventListener('click', () => slotClear(type.id));

    // Hotspot: click on the image wrapper (not the handles)
    const wrapper = document.getElementById(`slotWrapper_${type.id}`);
    if (wrapper && setEditorState.cursors[type.id]) {
      wrapper.addEventListener('click', (e) => {
        if (e.target.classList.contains('scale-handle')) return;
        const rect = wrapper.getBoundingClientRect();
        const sz = setEditorState.cursors[type.id].size || 48;
        const x = Math.round(((e.clientX - rect.left) / rect.width)  * sz);
        const y = Math.round(((e.clientY - rect.top)  / rect.height) * sz);
        setEditorState.cursors[type.id].hotspot = {
          x: Math.max(0, Math.min(x, sz)),
          y: Math.max(0, Math.min(y, sz)),
        };
        updateSlotHotspotUI(type.id);
      });
    }

    // Hotspot preset buttons
    ['tl','tc','c'].forEach(preset => {
      document.getElementById(`slotPreset_${type.id}_${preset}`)?.addEventListener('click', () => {
        const sz = setEditorState.cursors[type.id]?.size || 48;
        const half = Math.round(sz / 2);
        const map = { tl: {x:0,y:0}, tc: {x:half,y:0}, c: {x:half,y:half} };
        setEditorState.cursors[type.id].hotspot = map[preset];
        updateSlotHotspotUI(type.id);
      });
    });
  });
}

// One delegated mousedown listener for all scale handles
function attachHandleDragListeners() {
  const grid = document.getElementById('setEditorGrid');
  if (!grid) return;
  grid.addEventListener('mousedown', (e) => {
    const handle = e.target.closest('.scale-handle');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    startHandleDrag(handle.dataset.type, handle.dataset.corner, e);
  });
}

function startHandleDrag(typeId, corner, startEvent) {
  const cursor = setEditorState.cursors[typeId];
  if (!cursor) return;

  const startX   = startEvent.clientX;
  const startY   = startEvent.clientY;
  const startSz  = cursor.size || 48;
  const startHs  = { ...cursor.hotspot };

  // Each corner's outward direction: moving the handle "away" from center increases size
  const signX = corner.endsWith('r')   ? 1 : -1;
  const signY = corner.startsWith('b') ? 1 : -1;

  const onMove = (e) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const delta = Math.round((signX * dx + signY * dy) / 2);
    const newSz = Math.max(16, Math.min(128, startSz + delta));
    const scale = newSz / startSz;

    cursor.size = newSz;
    cursor.hotspot = {
      x: Math.round(startHs.x * scale),
      y: Math.round(startHs.y * scale),
    };
    updateSlotSizeUI(typeId);
    updateSlotHotspotUI(typeId);
  };

  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };

  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function updateSlotSizeUI(typeId) {
  const cursor = setEditorState.cursors[typeId];
  if (!cursor) return;
  const sz = cursor.size || 48;
  const clamped = Math.min(sz, 110); // max display size inside the 120px preview area

  const wrapper = document.getElementById(`slotWrapper_${typeId}`);
  if (wrapper) {
    wrapper.style.width  = clamped + 'px';
    wrapper.style.height = clamped + 'px';
  }

  const label = document.getElementById(`slotSizeLabel_${typeId}`);
  if (label) label.textContent = sz + 'px';
}

function updateSlotHotspotUI(typeId) {
  const cursor = setEditorState.cursors[typeId];
  if (!cursor) return;
  const sz = cursor.size || 48;
  const hs = cursor.hotspot;
  const xPct = (hs.x / sz) * 100;
  const yPct = (hs.y / sz) * 100;

  const marker = document.getElementById(`slotMarker_${typeId}`);
  if (marker) { marker.style.left = `${xPct}%`; marker.style.top = `${yPct}%`; }

  const coordEl = document.getElementById(`slotCoords_${typeId}`);
  if (coordEl) coordEl.textContent = `${hs.x}, ${hs.y}`;
}

function buildSlotHTML(type) {
  const cursor  = setEditorState.cursors[type.id];
  const required = type.id === 'arrow';
  const sz      = cursor?.size || 48;
  const display = Math.min(sz, 110);
  const hs      = cursor?.hotspot || resolveHotspot(type.id, sz);
  const xPct    = cursor ? (hs.x / sz) * 100 : 50;
  const yPct    = cursor ? (hs.y / sz) * 100 : 50;

  return `
    <div class="set-slot" id="slot_${type.id}">
      <div class="set-slot-label">${type.label}${required ? ' <span class="slot-required">required</span>' : ''}</div>
      <div class="set-slot-hint">${type.hint}</div>

      <div class="set-slot-preview checkerboard" id="slotPreview_${type.id}">
        ${cursor ? `
          <div class="slot-image-wrapper" id="slotWrapper_${type.id}"
               style="width:${display}px;height:${display}px;"
               title="Click to set hotspot">
            <img src="${cursor.dataUrl}" alt="${type.label}" draggable="false">
            <div class="slot-hotspot-marker" id="slotMarker_${type.id}"
                 style="left:${xPct}%;top:${yPct}%;"></div>
            <div class="scale-handle scale-handle-tl" data-type="${type.id}" data-corner="tl"></div>
            <div class="scale-handle scale-handle-tr" data-type="${type.id}" data-corner="tr"></div>
            <div class="scale-handle scale-handle-bl" data-type="${type.id}" data-corner="bl"></div>
            <div class="scale-handle scale-handle-br" data-type="${type.id}" data-corner="br"></div>
          </div>
        ` : '<span class="slot-empty">+</span>'}
      </div>

      ${cursor ? `
        <div class="slot-size-row">
          <span style="font-size:0.75rem;color:var(--text-tertiary);">Size:</span>
          <strong class="slot-size-value" id="slotSizeLabel_${type.id}">${sz}px</strong>
          <span style="font-size:0.75rem;color:var(--text-tertiary);margin-left:auto;">Hotspot:</span>
          <span class="slot-hotspot-coords" id="slotCoords_${type.id}">${hs.x}, ${hs.y}</span>
          <div class="slot-hotspot-presets">
            <button class="slot-preset-btn" id="slotPreset_${type.id}_tl" title="Top Left">↖</button>
            <button class="slot-preset-btn" id="slotPreset_${type.id}_tc" title="Top Center">↑</button>
            <button class="slot-preset-btn" id="slotPreset_${type.id}_c"  title="Center">✛</button>
          </div>
        </div>
      ` : ''}

      <div class="set-slot-actions">
        <button class="btn btn-small" id="slotCurrent_${type.id}" ${frames.length === 0 ? 'disabled title="Upload a cursor first"' : ''}>Use current</button>
        <button class="btn btn-small" id="slotUpload_${type.id}">Upload</button>
        ${cursor ? `<button class="btn btn-small btn-danger" id="slotClear_${type.id}">✕</button>` : ''}
      </div>
    </div>
  `;
}

function refreshSlot(typeId) {
  const modal = document.getElementById('setEditorModal');
  const slot  = modal?.querySelector(`#slot_${typeId}`);
  if (!slot) return;
  const type = CURSOR_TYPES.find(t => t.id === typeId);
  slot.outerHTML = buildSlotHTML(type);
  attachSlotEvents();
  // Re-attach delegated drag listener only if grid listener not already set
  // (delegated listener on grid persists — no need to re-attach)
}

async function slotUseCurrent(typeId) {
  if (frames.length === 0) return;
  const defaultSz = setEditorState.cursors[typeId]?.size || 48;
  const resized   = await resizeImage(frames[0].blob, defaultSz, defaultSz, false);
  const dataUrl   = await blobToDataUrl(resized);
  setEditorState.cursors[typeId] = {
    dataUrl,
    size:    defaultSz,
    hotspot: resolveHotspot(typeId, defaultSz),
  };
  refreshSlot(typeId);
}

function slotUpload(typeId) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const btn = document.getElementById(`slotUpload_${typeId}`);
    if (btn) { btn.textContent = '…'; btn.disabled = true; }
    try {
      const defaultSz = setEditorState.cursors[typeId]?.size || 48;
      const blob = await removeBackground(file, { model: 'medium', output: { format: 'image/png', quality: 1 } });
      const resized = await resizeImage(blob, defaultSz, defaultSz, false);
      const dataUrl = await blobToDataUrl(resized);
      setEditorState.cursors[typeId] = { dataUrl, size: defaultSz, hotspot: resolveHotspot(typeId, defaultSz) };
      refreshSlot(typeId);
    } catch {
      alert('Failed to process image');
      if (btn) { btn.textContent = 'Upload'; btn.disabled = false; }
    }
  };
  input.click();
}

function slotClear(typeId) {
  delete setEditorState.cursors[typeId];
  refreshSlot(typeId);
}

function resolveHotspot(typeId, size) {
  const def = CURSOR_TYPES.find(t => t.id === typeId)?.hotspot || { x: 0, y: 0 };
  return {
    x: def.x === 'center' ? Math.round(size / 2) : def.x,
    y: def.y === 'center' ? Math.round(size / 2) : def.y,
  };
}

function blobToDataUrl(blob) {
  return new Promise(resolve => {
    const r = new FileReader();
    r.onload = e => resolve(e.target.result);
    r.readAsDataURL(blob);
  });
}

async function saveSet() {
  const name = document.getElementById('setEditorName').value.trim();
  if (!name) { alert('Please enter a set name.'); return; }
  if (!setEditorState.cursors.arrow) { alert('Arrow cursor is required.'); return; }

  await upsertGalleryItem({
    id:      setEditorState.id || null,
    type:    'set',
    name,
    size:    setEditorState.size,
    cursors: setEditorState.cursors,
  });
  closeSetEditor();
  await renderGallery();
  await updateDevCount();
}

function closeSetEditor() {
  document.getElementById('setEditorModal')?.classList.add('hidden');
  setEditorState = null;
}

// ── Gallery ───────────────────────────────────────────────────────────────

async function renderGallery() {
  const grid = document.getElementById('galleryGrid');
  const items = await getGalleryItems();

  if (items.length === 0) {
    grid.innerHTML = `
      <div class="gallery-empty">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M12 6v6m0 0v6m0-6h6m-6 0H6"/>
        </svg>
        <p>No premade cursors yet</p>
        <span>Check back soon for community cursors!</span>
      </div>`;
    return;
  }

  const dev = isDeveloper(currentProfile);

  grid.innerHTML = items.map(item => {
    if (item.type === 'set') {
      // Count how many cursor types are defined
      const typeCount = Object.keys(item.cursors).length;
      const previewCursors = CURSOR_TYPES.filter(t => item.cursors[t.id]).slice(0, 4);
      return `
        <div class="gallery-item gallery-set-item">
          <div class="gallery-set-badge">SET · ${typeCount} cursor${typeCount !== 1 ? 's' : ''}</div>
          <div class="gallery-set-previews">
            ${previewCursors.map(t => `
              <div class="gallery-set-thumb checkerboard" title="${t.label}">
                <img src="${item.cursors[t.id].dataUrl}" alt="${t.label}">
              </div>
            `).join('')}
            ${typeCount > 4 ? `<div class="gallery-set-more">+${typeCount - 4}</div>` : ''}
          </div>
          <div class="gallery-info">
            <span class="gallery-name">${item.name}</span>
            <div class="gallery-actions">
              <button class="btn btn-small" onclick="downloadGalleryItem(${item.id})">Download</button>
              ${dev ? `<button class="btn btn-small" onclick="editGallerySet(${item.id})" style="background:#f0fdf4;color:#16a34a;border-color:#bbf7d0;">Edit</button>` : ''}
              ${dev ? `<button class="btn btn-small btn-danger" onclick="deleteGalleryItem(${item.id})">✕</button>` : ''}
            </div>
          </div>
        </div>`;
    } else {
      return `
        <div class="gallery-item">
          <div class="gallery-thumb checkerboard">
            <img src="${item.dataUrl}" alt="${item.name}">
          </div>
          <div class="gallery-info">
            <span class="gallery-name">${item.name}</span>
            <div class="gallery-actions">
              <button class="btn btn-small" onclick="downloadGalleryItem(${item.id})">Download</button>
              ${dev ? `<button class="btn btn-small btn-danger" onclick="deleteGalleryItem(${item.id})">✕</button>` : ''}
            </div>
          </div>
        </div>`;
    }
  }).join('');
}

function showSizePicker(defaultSize = 48) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal modal-small" style="text-align:center;">
        <h3 style="margin:0 0 0.25rem;">Choose Cursor Size</h3>
        <p style="margin:0 0 1rem;font-size:0.875rem;color:var(--text-secondary);">How large should the cursor be?</p>
        <div class="size-options" id="sizePickerOptions" style="justify-content:center;margin-bottom:1.25rem;">
          ${[32,48,64,96].map(s => `<button class="size-btn ${s === defaultSize ? 'active' : ''}" data-size="${s}">${s}px</button>`).join('')}
        </div>
        <div style="display:flex;gap:0.75rem;">
          <button class="btn btn-primary btn-full" id="sizePickerConfirm">Download</button>
          <button class="btn btn-secondary" id="sizePickerCancel" style="min-width:90px;">Cancel</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    let chosen = defaultSize;

    overlay.querySelectorAll('.size-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        overlay.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        chosen = parseInt(btn.dataset.size);
      });
    });

    const finish = (val) => { overlay.remove(); resolve(val); };
    document.getElementById('sizePickerConfirm').addEventListener('click', () => finish(chosen));
    document.getElementById('sizePickerCancel').addEventListener('click', () => finish(null));
    overlay.addEventListener('click', e => { if (e.target === overlay) finish(null); });
  });
}

window.downloadGalleryItem = async function(id) {
  if (!await checkDownloadLimit()) return;
  const items = await getGalleryItems();
  const item = items.find(i => i.id === id);
  if (!item) return;

  const slug = item.name.replace(/\s+/g, '-').toLowerCase();
  const zip  = new JSZip();

  if (item.type === 'set') {
    // Sets use per-cursor sizes baked in by the developer — no size picker
    for (const [typeId, cursor] of Object.entries(item.cursors)) {
      const sz  = cursor.size || item.size || 48;
      const res = await fetch(cursor.dataUrl);
      const blob = await res.blob();
      const resized = await resizeImage(blob, sz, sz, false);
      zip.file(`cursor_${typeId}.png`, await resized.arrayBuffer());
    }
    zip.file('install-cursor.swift', generateSwiftCodeForSet(item));
    zip.file('install.sh', generateShellScript());
    zip.file('README.txt', generateReadmeForSet(item));
  } else {
    // Single cursors: let the user choose a download size
    const chosenSize = await showSizePicker(item.size || 48);
    if (chosenSize === null) return;
    const res = await fetch(item.dataUrl);
    const blob = await res.blob();
    const origSize = item.size || 48;
    const scale = chosenSize / origSize;
    const savedSize = cursorSize, savedHotspot = hotspot, savedFrames = frames;
    cursorSize = chosenSize;
    hotspot    = {
      x: Math.round((item.hotspot?.x || 0) * scale),
      y: Math.round((item.hotspot?.y || 0) * scale),
    };
    frames     = [{ blob, url: item.dataUrl }];
    const resized = await resizeImage(blob, chosenSize, chosenSize, false);
    zip.file('cursor.png', await resized.arrayBuffer());
    zip.file('install-cursor.swift', generateSwiftCode());
    zip.file('install.sh', generateShellScript());
    zip.file('README.txt', generateReadme());
    cursorSize = savedSize; hotspot = savedHotspot; frames = savedFrames;
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(zipBlob, slug + '-cursor.zip');
  recordDownload();
  showInstallInstructions();
};

window.editGallerySet = async function(id) {
  const items = await getGalleryItems();
  const item = items.find(i => i.id === id);
  if (item && item.type === 'set') openSetEditor(item);
};

window.deleteGalleryItem = async function(id) {
  if (!isDeveloper(currentProfile)) return;
  await supabase.from('gallery_items').delete().eq('id', id);
  await renderGallery();
  await updateDevCount();
};

// ── Auth Logic ────────────────────────────────────────────────────────────

function setupAuth() {
  loginBtn.addEventListener('click', () => openAuthModal('login'));
  registerBtn.addEventListener('click', () => openAuthModal('register'));
  modalClose.addEventListener('click', closeAuthModal);
  authModal.addEventListener('click', (e) => { if (e.target === authModal) closeAuthModal(); });

  showRegister.addEventListener('click', (e) => { e.preventDefault(); openAuthModal('register'); });
  showLogin.addEventListener('click', (e) => { e.preventDefault(); openAuthModal('login'); });

  loginSubmit.addEventListener('click', async () => {
    const email = loginEmail.value.trim();
    const pass  = loginPassword.value;

    loginError.classList.add('hidden');
    loginSubmit.disabled = true;
    loginSubmit.textContent = 'Signing in…';

    const { error } = await supabase.auth.signInWithPassword({ email, password: pass });

    if (error) {
      loginError.textContent = 'Invalid email or password';
      loginError.classList.remove('hidden');
      loginSubmit.disabled = false;
      loginSubmit.textContent = 'Sign In';
      return;
    }

    // onAuthStateChange will update currentUser + currentProfile + UI
    closeAuthModal();
    limitModal.classList.add('hidden');
    loginEmail.value = '';
    loginPassword.value = '';
    loginSubmit.disabled = false;
    loginSubmit.textContent = 'Sign In';
  });

  regSubmit.addEventListener('click', async () => {
    const uname   = regUsername.value.trim();
    const email   = regEmail.value.trim();
    const pass    = regPassword.value;
    const confirm = regConfirm.value;

    regError.classList.add('hidden');

    if (!uname || !email || !pass) { regError.textContent = 'All fields required'; regError.classList.remove('hidden'); return; }
    if (pass !== confirm) { regError.textContent = 'Passwords do not match'; regError.classList.remove('hidden'); return; }
    if (pass.length < 6) { regError.textContent = 'Password must be at least 6 characters'; regError.classList.remove('hidden'); return; }

    regSubmit.disabled = true;
    regSubmit.textContent = 'Creating account…';

    // Check username uniqueness
    const { data: existing } = await supabase.from('profiles').select('id').eq('username', uname).maybeSingle();
    if (existing) {
      regError.textContent = 'Username already taken';
      regError.classList.remove('hidden');
      regSubmit.disabled = false;
      regSubmit.textContent = 'Create Account';
      return;
    }

    const { data, error } = await supabase.auth.signUp({ email, password: pass });

    if (error) {
      regError.textContent = error.message;
      regError.classList.remove('hidden');
      regSubmit.disabled = false;
      regSubmit.textContent = 'Create Account';
      return;
    }

    // Insert profile row
    await supabase.from('profiles').insert({ id: data.user.id, username: uname, downloads: 0 });

    closeAuthModal();
    limitModal.classList.add('hidden');
    regUsername.value = '';
    regEmail.value = '';
    regPassword.value = '';
    regConfirm.value = '';
    regSubmit.disabled = false;
    regSubmit.textContent = 'Create Account';
    // onAuthStateChange fires automatically and updates UI
  });

  userBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    userDropdown.classList.toggle('hidden');
    if (!userDropdown.classList.contains('hidden')) {
      const rect = userBtn.getBoundingClientRect();
      userDropdown.style.top   = (rect.bottom + 8) + 'px';
      userDropdown.style.right = (window.innerWidth - rect.right) + 'px';
    }
  });
  document.addEventListener('click', () => userDropdown.classList.add('hidden'));

  logoutBtn.addEventListener('click', async () => {
    await supabase.auth.signOut();
    userDropdown.classList.add('hidden');
    // onAuthStateChange fires and clears currentUser/currentProfile
  });

  limitLogin.addEventListener('click', () => { limitModal.classList.add('hidden'); openAuthModal('login'); });
  limitRegister.addEventListener('click', () => { limitModal.classList.add('hidden'); openAuthModal('register'); });

  // Listen for auth state changes from Supabase
  supabase.auth.onAuthStateChange(async (event, session) => {
    currentUser = session?.user || null;
    if (currentUser) {
      currentProfile = await fetchProfile(currentUser.id);
    } else {
      currentProfile = null;
    }
    updateNavUI();
  });

  // Restore session on page load
  supabase.auth.getSession().then(async ({ data: { session } }) => {
    currentUser = session?.user || null;
    if (currentUser) {
      currentProfile = await fetchProfile(currentUser.id);
    }
    updateNavUI();
  });
}

async function checkDownloadLimit() {
  if (currentUser) return true;
  if (getGuestDownloads() < FREE_LIMIT) return true;
  limitModal.classList.remove('hidden');
  return false;
}

async function recordDownload() {
  if (currentUser && !isDeveloper(currentProfile)) {
    const newCount = (currentProfile?.downloads || 0) + 1;
    await supabase.from('profiles').update({ downloads: newCount }).eq('id', currentUser.id);
    if (currentProfile) currentProfile.downloads = newCount;
    downloadCount.textContent = newCount;
  } else if (!currentUser) {
    incGuestDownloads();
  }
}

// Download buttons
function setupDownloadButtons() {
  downloadMainBtn.addEventListener('click', downloadCursorPackage);
  downloadPNGBtn.addEventListener('click', downloadPNG);
}

async function downloadPNG() {
  if (!processedBlob) return;
  if (!await checkDownloadLimit()) return;
  const resizedBlob = await resizeImage(processedBlob, cursorSize, cursorSize, addArrowIndicator);
  downloadBlob(resizedBlob, `cursor-${cursorSize}x${cursorSize}.png`);
  recordDownload();
}

async function downloadCursorPackage() {
  if (frames.length === 0) return;
  if (!await checkDownloadLimit()) return;

  const zip = new JSZip();

  // Process all frames
  const blobType = frames[0]?.blob?.type || 'image/png';
  const ext = blobType === 'image/webp' ? 'webp' : blobType === 'image/jpeg' ? 'jpg' : 'png';
  for (let i = 0; i < frames.length; i++) {
    const resizedBlob = await resizeImage(frames[i].blob, cursorSize, cursorSize, addArrowIndicator);
    const arrayBuffer = await resizedBlob.arrayBuffer();
    if (frames.length === 1) {
      zip.file(`cursor.${ext}`, arrayBuffer);
    } else {
      zip.file(`cursor_${String(i).padStart(3, '0')}.png`, arrayBuffer);
    }
  }

  // Add Swift script
  zip.file('install-cursor.swift', generateSwiftCode());
  zip.file('install.sh', generateShellScript());
  zip.file('README.txt', generateReadme());

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(zipBlob, 'custom-cursor.zip');
  recordDownload();
  showInstallInstructions();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function resizeImage(blob, width, height, addArrow = false) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      // Draw image centered
      const scale = Math.min(width / img.width, height / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      const x = (width - w) / 2;
      const y = (height - h) / 2;

      ctx.drawImage(img, x, y, w, h);

      // Add arrow indicator if enabled
      if (addArrow) {
        drawArrowIndicator(ctx, hotspot.x, hotspot.y);
      }

      const fmt = (blob.type && blob.type !== 'image/gif') ? blob.type : 'image/png';
      canvas.toBlob(resolve, fmt);
    };
    img.src = URL.createObjectURL(blob);
  });
}

function drawArrowIndicator(ctx, hx, hy) {
  ctx.save();

  // Small arrow pointing to hotspot
  const arrowSize = Math.max(8, cursorSize * 0.15);

  ctx.fillStyle = 'white';
  ctx.strokeStyle = 'black';
  ctx.lineWidth = 1;

  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx, hy + arrowSize * 1.5);
  ctx.lineTo(hx + arrowSize * 0.4, hy + arrowSize);
  ctx.lineTo(hx + arrowSize * 0.8, hy + arrowSize * 1.8);
  ctx.lineTo(hx + arrowSize * 1.1, hy + arrowSize * 1.5);
  ctx.lineTo(hx + arrowSize * 0.6, hy + arrowSize * 0.8);
  ctx.lineTo(hx + arrowSize * 1.5, hy);
  ctx.closePath();

  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

// Generate Swift code
function generateSwiftCode() {
  const isAnimated = frames.length > 1;
  const blobType = frames[0]?.blob?.type || 'image/png';
  const ext = blobType === 'image/webp' ? 'webp' : blobType === 'image/jpeg' ? 'jpg' : 'png';

  return `#!/usr/bin/env swift

import Cocoa
import CoreGraphics

let skylight = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)

typealias CGSConnectionID = Int32
typealias CGSMainConnectionIDFunc = @convention(c) () -> CGSConnectionID
typealias CGSSetConnectionPropertyFunc = @convention(c) (CGSConnectionID, CGSConnectionID, CFString, CFTypeRef) -> CGError
typealias CGSHideCursorFunc = @convention(c) (CGSConnectionID) -> CGError
typealias CGSShowCursorFunc = @convention(c) (CGSConnectionID) -> CGError

func loadFunc<T>(_ name: String) -> T? {
    if let sym = dlsym(skylight, name) { return unsafeBitCast(sym, to: T.self) }
    if let cg = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_NOW),
       let sym = dlsym(cg, name) { return unsafeBitCast(sym, to: T.self) }
    return nil
}

let CGSMainConnectionID: CGSMainConnectionIDFunc? = loadFunc("CGSMainConnectionID")
let CGSSetConnectionProperty: CGSSetConnectionPropertyFunc? = loadFunc("CGSSetConnectionProperty")
let CGSHideCursor: CGSHideCursorFunc? = loadFunc("CGSHideCursor")
let CGSShowCursor: CGSShowCursorFunc? = loadFunc("CGSShowCursor")

class CursorInjector {
    let connection: CGSConnectionID
    init?() {
        guard let getConn = CGSMainConnectionID else { return nil }
        connection = getConn()
        if let setProp = CGSSetConnectionProperty {
            _ = setProp(connection, connection, "SetsCursorInBackground" as CFString, kCFBooleanTrue)
        }
    }
    func hide() { if let h = CGSHideCursor { _ = h(connection) } }
    func show() { if let s = CGSShowCursor { _ = s(connection) } }
}

class CursorWindow: NSWindow {
    init(size: CGFloat) {
        super.init(contentRect: NSRect(x: 0, y: 0, width: size, height: size),
                   styleMask: .borderless, backing: .buffered, defer: false)
        self.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.maximumWindow)) + 1)
        self.isOpaque = false
        self.backgroundColor = .clear
        self.ignoresMouseEvents = true
        self.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        self.hasShadow = false
    }
}

class AppDelegate: NSObject, NSApplicationDelegate {
    var injector: CursorInjector?
    var cursorWindow: CursorWindow!
    var cursorImageView: NSImageView!
    var statusItem: NSStatusItem?
    var isActive = true
    var timer: Timer?
    var eventMonitor: Any?
    var displayCursorHidden = false
    ${isAnimated ? `
    var frames: [NSImage] = []
    var frameIndex = 0
    var animationTimer: Timer?
    let fps: Double = ${fps}
    ` : ''}
    let cursorSize: CGFloat = ${cursorSize}
    let hotspotX: CGFloat = ${hotspot.x}
    let hotspotY: CGFloat = ${hotspot.y}

    func hideCursor() {
        injector?.hide()
        if !displayCursorHidden {
            CGDisplayHideCursor(CGMainDisplayID())
            displayCursorHidden = true
        }
    }

    func showCursor() {
        injector?.show()
        if displayCursorHidden {
            CGDisplayShowCursor(CGMainDisplayID())
            displayCursorHidden = false
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        ${isAnimated ? `
        guard loadFrames() else {
            print("No cursor frames found!")
            NSApp.terminate(nil)
            return
        }
        ` : `
        guard let image = loadCursorImage() else {
            print("cursor.${ext} not found!")
            NSApp.terminate(nil)
            return
        }
        `}

        injector = CursorInjector()
        cursorWindow = CursorWindow(size: cursorSize)
        cursorImageView = NSImageView(frame: NSRect(x: 0, y: 0, width: cursorSize, height: cursorSize))
        cursorImageView.imageScaling = .scaleProportionallyUpOrDown
        cursorImageView.wantsLayer = true
        ${isAnimated ? 'cursorImageView.image = frames[0]' : 'cursorImageView.image = image'}
        cursorWindow.contentView = cursorImageView

        setupMenuBar()
        startTracking()
        cursorWindow.orderFrontRegardless()
        hideCursor()

        let posTimer = Timer(timeInterval: 0.016, repeats: true) { [weak self] _ in
            guard let self = self, self.isActive else { return }
            self.hideCursor()
            self.updatePosition()
        }
        RunLoop.main.add(posTimer, forMode: .common)
        timer = posTimer
        ${isAnimated ? `
        startAnimation()
        ` : ''}
        print("Custom cursor active!")
    }

    ${isAnimated ? `
    func loadFrames() -> Bool {
        let path = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        var i = 0
        while true {
            let framePath = path.appendingPathComponent(String(format: "cursor_%03d.png", i))
            if let img = NSImage(contentsOf: framePath) {
                frames.append(img)
                i += 1
            } else {
                break
            }
        }
        print("Loaded \\(frames.count) frames")
        return !frames.isEmpty
    }

    func startAnimation() {
        let t = Timer(timeInterval: 1.0/fps, repeats: true) { [weak self] _ in
            guard let self = self, self.isActive else { return }
            self.frameIndex = (self.frameIndex + 1) % self.frames.count
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            self.cursorImageView.image = self.frames[self.frameIndex]
            CATransaction.commit()
            self.cursorImageView.display()
        }
        RunLoop.main.add(t, forMode: .common)
        animationTimer = t
    }
    ` : `
    func loadCursorImage() -> NSImage? {
        let path = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        return NSImage(contentsOf: path.appendingPathComponent("cursor.${ext}"))
    }
    `}

    func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let btn = statusItem?.button {
            btn.image = NSImage(systemSymbolName: "cursorarrow.rays", accessibilityDescription: "Cursor")
        }
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Custom Cursor Active", action: nil, keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        let pauseItem = NSMenuItem(title: "Pause", action: #selector(toggle), keyEquivalent: "p")
        pauseItem.target = self
        menu.addItem(pauseItem)
        menu.addItem(NSMenuItem.separator())
        let quitItem = NSMenuItem(title: "Quit", action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
        statusItem?.menu = menu
    }

    func startTracking() {
        eventMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        ) { [weak self] _ in self?.updatePosition() }
    }

    func updatePosition() {
        guard isActive else { return }
        let m = NSEvent.mouseLocation
        cursorWindow.setFrameOrigin(NSPoint(x: m.x - hotspotX, y: m.y - (cursorSize - hotspotY)))
    }

    @objc func toggle() {
        isActive.toggle()
        if isActive {
            cursorWindow.orderFrontRegardless()
            hideCursor()
            statusItem?.menu?.item(at: 0)?.title = "Custom Cursor Active"
            statusItem?.menu?.item(at: 2)?.title = "Pause"
        } else {
            cursorWindow.orderOut(nil)
            showCursor()
            statusItem?.menu?.item(at: 0)?.title = "Paused"
            statusItem?.menu?.item(at: 2)?.title = "Resume"
        }
    }

    @objc func quit() {
        showCursor()
        timer?.invalidate()
        ${isAnimated ? 'animationTimer?.invalidate()' : ''}
        if let m = eventMonitor { NSEvent.removeMonitor(m) }
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ n: Notification) { showCursor() }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
`;
}

function generateSwiftCodeForSet(set) {
  const typeIds = Object.keys(set.cursors);

  // Per-type sizes (each cursor can have its own size)
  const sizeLines = typeIds.map(typeId => {
    const sz = set.cursors[typeId].size || set.size || 48;
    return `        "${typeId}": CGFloat(${sz})`;
  }).join(',\n');

  // Per-type hotspots (in their own pixel space)
  const hotspotLines = typeIds.map(typeId => {
    const sz = set.cursors[typeId].size || set.size || 48;
    const hs = set.cursors[typeId].hotspot || resolveHotspot(typeId, sz);
    return `        "${typeId}": CGPoint(x: ${hs.x}, y: ${hs.y})`;
  }).join(',\n');

  const arrowSz = set.cursors['arrow']?.size || set.size || 48;

  return `#!/usr/bin/env swift

import Cocoa
import CoreGraphics

let skylight = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)

typealias CGSConnectionID = Int32
typealias CGSMainConnectionIDFunc = @convention(c) () -> CGSConnectionID
typealias CGSSetConnectionPropertyFunc = @convention(c) (CGSConnectionID, CGSConnectionID, CFString, CFTypeRef) -> CGError
typealias CGSHideCursorFunc = @convention(c) (CGSConnectionID) -> CGError
typealias CGSShowCursorFunc = @convention(c) (CGSConnectionID) -> CGError

func loadFunc<T>(_ name: String) -> T? {
    if let sym = dlsym(skylight, name) { return unsafeBitCast(sym, to: T.self) }
    if let cg = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_NOW),
       let sym = dlsym(cg, name) { return unsafeBitCast(sym, to: T.self) }
    return nil
}

let CGSMainConnectionID: CGSMainConnectionIDFunc? = loadFunc("CGSMainConnectionID")
let CGSSetConnectionProperty: CGSSetConnectionPropertyFunc? = loadFunc("CGSSetConnectionProperty")
let CGSHideCursor: CGSHideCursorFunc? = loadFunc("CGSHideCursor")
let CGSShowCursor: CGSShowCursorFunc? = loadFunc("CGSShowCursor")

class CursorInjector {
    let connection: CGSConnectionID
    init?() {
        guard let getConn = CGSMainConnectionID else { return nil }
        connection = getConn()
        if let setProp = CGSSetConnectionProperty {
            _ = setProp(connection, connection, "SetsCursorInBackground" as CFString, kCFBooleanTrue)
        }
    }
    func hide() { if let h = CGSHideCursor { _ = h(connection) } }
    func show() { if let s = CGSShowCursor { _ = s(connection) } }
}

class CursorWindow: NSWindow {
    init(size: CGFloat) {
        super.init(contentRect: NSRect(x: 0, y: 0, width: size, height: size),
                   styleMask: .borderless, backing: .buffered, defer: false)
        self.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.maximumWindow)) + 1)
        self.isOpaque = false
        self.backgroundColor = .clear
        self.ignoresMouseEvents = true
        self.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        self.hasShadow = false
    }
}

class AppDelegate: NSObject, NSApplicationDelegate {
    var injector: CursorInjector?
    var cursorWindow: CursorWindow!
    var cursorImageView: NSImageView!
    var statusItem: NSStatusItem?
    var isActive = true
    var timer: Timer?
    var eventMonitor: Any?
    var cursorImages: [String: NSImage] = [:]
    var lastCursorType = ""
    let cursorSizes: [String: CGFloat] = [
${sizeLines}
    ]
    let hotspots: [String: CGPoint] = [
${hotspotLines}
    ]

    var currentSize: CGFloat { cursorSizes[lastCursorType.isEmpty ? "arrow" : lastCursorType] ?? cursorSizes["arrow"] ?? ${arrowSz} }

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard loadImages() else {
            print("cursor_arrow.png not found!")
            NSApp.terminate(nil)
            return
        }

        // Request accessibility so we can detect cursor type across all apps
        let axOpts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        if !AXIsProcessTrustedWithOptions(axOpts) {
            print("⚠️  Grant Accessibility access in System Settings > Privacy & Security > Accessibility")
            print("   Then restart this app for cursor type switching to work.")
        }

        injector = CursorInjector()
        let initSz = cursorSizes["arrow"] ?? ${arrowSz}
        cursorWindow = CursorWindow(size: initSz)
        cursorImageView = NSImageView(frame: NSRect(x: 0, y: 0, width: initSz, height: initSz))
        cursorImageView.image = cursorImages["arrow"]
        cursorImageView.imageScaling = .scaleProportionallyUpOrDown
        cursorWindow.contentView = cursorImageView

        setupMenuBar()
        startTracking()
        cursorWindow.orderFrontRegardless()
        injector?.hide()

        timer = Timer.scheduledTimer(withTimeInterval: 0.016, repeats: true) { [weak self] _ in
            guard let self = self, self.isActive else { return }
            self.injector?.hide()
            self.updateCursorType()
            self.updatePosition()
        }
        RunLoop.main.add(timer!, forMode: .common)
        print("Cursor set active!")
    }

    func loadImages() -> Bool {
        let path = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        let types = ["arrow","iBeam","pointingHand","crosshair","resizeLeftRight","resizeUpDown","closedHand","openHand","operationNotAllowed"]
        for t in types {
            if let img = NSImage(contentsOf: path.appendingPathComponent("cursor_\\(t).png")) {
                cursorImages[t] = img
            }
        }
        return cursorImages["arrow"] != nil
    }

    // Check if cursor is near a resizable window edge using CGWindowList.
    // Window resize handles don't expose AX roles, so we detect them geometrically.
    func nearWindowEdge() -> String? {
        let mouse   = NSEvent.mouseLocation
        let screenH = NSScreen.main?.frame.height ?? 1080
        let cgY     = screenH - mouse.y   // convert AppKit→CG coords
        let threshold: CGFloat = 5

        guard let list = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID
        ) as? [[String: Any]] else { return nil }

        for info in list {
            // Layer 0 = normal app windows; skip panels, menus, etc.
            guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0,
                  let bd = info[kCGWindowBounds as String] as? [String: CGFloat],
                  let wx = bd["X"], let wy = bd["Y"],
                  let ww = bd["Width"], let wh = bd["Height"],
                  ww > 50, wh > 50 else { continue }

            let frame = CGRect(x: wx, y: wy, width: ww, height: wh)
            // Must be within threshold of the window border
            guard frame.insetBy(dx: -threshold, dy: -threshold).contains(CGPoint(x: mouse.x, y: cgY)),
                  !frame.insetBy(dx: threshold, dy: threshold).contains(CGPoint(x: mouse.x, y: cgY))
            else { continue }

            let nearLeft  = abs(mouse.x - frame.minX) <= threshold
            let nearRight = abs(mouse.x - frame.maxX) <= threshold
            let nearTop   = abs(cgY - frame.minY) <= threshold
            let nearBot   = abs(cgY - frame.maxY) <= threshold

            if (nearLeft || nearRight) && !(nearTop || nearBot) { return "resizeLeftRight" }
            if (nearTop  || nearBot)   && !(nearLeft || nearRight) { return "resizeUpDown" }
            if (nearLeft || nearRight) && (nearTop || nearBot) { return "resizeLeftRight" }
        }
        return nil
    }

    // Use Accessibility API to detect what element is under the cursor
    // across ALL apps — NSCursor.current only works within our own process.
    func detectCursorType() -> String {
        // Window-edge resize check runs first — AX roles can't detect these.
        if let edge = nearWindowEdge() { return edge }

        guard AXIsProcessTrusted() else { return "arrow" }

        let mouse   = NSEvent.mouseLocation
        let screenH = NSScreen.main?.frame.height ?? 1080
        // AppKit origin is bottom-left; AX/CG origin is top-left
        let cgPoint = CGPoint(x: mouse.x, y: screenH - mouse.y)

        let sysEl = AXUIElementCreateSystemWide()
        var element: AXUIElement?
        guard AXUIElementCopyElementAtPosition(sysEl, Float(cgPoint.x), Float(cgPoint.y), &element) == .success,
              let el = element else { return "arrow" }

        var roleRef: CFTypeRef?
        AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &roleRef)
        let role = (roleRef as? String) ?? ""

        var subroleRef: CFTypeRef?
        AXUIElementCopyAttributeValue(el, kAXSubroleAttribute as CFString, &subroleRef)
        let subrole = (subroleRef as? String) ?? ""

        // Check parent role too — e.g. text inside a link still triggers hand
        var parentRef: CFTypeRef?
        AXUIElementCopyAttributeValue(el, kAXParentAttribute as CFString, &parentRef)
        var parentRole = ""
        if let parent = parentRef {
            var pr: CFTypeRef?
            AXUIElementCopyAttributeValue(parent as! AXUIElement, kAXRoleAttribute as CFString, &pr)
            parentRole = (pr as? String) ?? ""
        }

        switch role {
        case "AXTextField", "AXTextArea", "AXSearchField", "AXComboBox",
             "AXIncrementor":
            return "iBeam"
        case "AXButton", "AXMenuButton", "AXCheckBox", "AXRadioButton",
             "AXLink", "AXPopUpButton", "AXDisclosureTriangle",
             "AXSlider", "AXMenuItem", "AXMenuBarItem",
             "AXTab", "AXCell":
            return "pointingHand"
        case "AXSplitter", "AXHandle", "AXGrowArea":
            return subrole == "AXVerticalSplitter" ? "resizeUpDown" : "resizeLeftRight"
        case "AXValueIndicator":
            // Value indicator inside a scroll bar = resize direction
            if parentRole == "AXScrollBar" { return "resizeUpDown" }
            return "pointingHand"
        case "AXStaticText", "AXHeading":
            if parentRole == "AXLink" { return "pointingHand" }
            return "arrow"
        default:
            if parentRole == "AXLink" || role == "AXImage" && parentRole == "AXLink" {
                return "pointingHand"
            }
            return "arrow"
        }
    }

    func updateCursorType() {
        let type = detectCursorType()
        guard type != lastCursorType else { return }
        lastCursorType = type
        let img = cursorImages[type] ?? cursorImages["arrow"]!
        let sz  = cursorSizes[type]  ?? cursorSizes["arrow"] ?? ${arrowSz}
        DispatchQueue.main.async {
            self.cursorImageView.image = img
            self.cursorWindow.setContentSize(NSSize(width: sz, height: sz))
            self.cursorImageView.frame = NSRect(x: 0, y: 0, width: sz, height: sz)
        }
    }

    func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let btn = statusItem?.button {
            btn.image = NSImage(systemSymbolName: "cursorarrow.rays", accessibilityDescription: "Cursor")
        }
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "Cursor Set Active", action: nil, keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        let pauseItem = NSMenuItem(title: "Pause", action: #selector(toggle), keyEquivalent: "p")
        pauseItem.target = self
        menu.addItem(pauseItem)
        menu.addItem(NSMenuItem.separator())
        let quitItem = NSMenuItem(title: "Quit", action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
        statusItem?.menu = menu
    }

    func startTracking() {
        eventMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        ) { [weak self] _ in self?.updatePosition() }
    }

    func updatePosition() {
        guard isActive else { return }
        let m    = NSEvent.mouseLocation
        let type = lastCursorType.isEmpty ? "arrow" : lastCursorType
        let sz   = currentSize
        let hs   = hotspots[type] ?? hotspots["arrow"] ?? CGPoint(x: 0, y: 0)
        cursorWindow.setFrameOrigin(NSPoint(x: m.x - hs.x, y: m.y - (sz - hs.y)))
    }

    @objc func toggle() {
        isActive.toggle()
        if isActive {
            cursorWindow.orderFrontRegardless()
            injector?.hide()
            statusItem?.menu?.item(at: 0)?.title = "Cursor Set Active"
            statusItem?.menu?.item(at: 2)?.title = "Pause"
        } else {
            cursorWindow.orderOut(nil)
            injector?.show()
            statusItem?.menu?.item(at: 0)?.title = "Paused"
            statusItem?.menu?.item(at: 2)?.title = "Resume"
        }
    }

    @objc func quit() {
        injector?.show()
        timer?.invalidate()
        if let m = eventMonitor { NSEvent.removeMonitor(m) }
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ n: Notification) { injector?.show() }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
`;
}

function generateReadmeForSet(set) {
  const typeIds = Object.keys(set.cursors);
  return `${set.name} — Cursor Set
${'='.repeat(set.name.length + 16)}

This is a cursor SET with ${typeIds.length} cursor type(s):
${typeIds.map(t => `  - ${CURSOR_TYPES.find(ct => ct.id === t)?.label || t}`).join('\n')}

To install:
1. Open Terminal
2. Type: bash
3. Drag install.sh into Terminal
4. Press Enter

Your custom cursor set will appear!
Look for the menu bar icon to pause or quit.

Requirements:
- macOS 10.15+
- Xcode Command Line Tools (xcode-select --install)
`;
}

function generateShellScript() {
  return `#!/bin/bash
SCRIPT_DIR="$( cd "$( dirname "\${BASH_SOURCE[0]}" )" && pwd )"
APP_PATH="$SCRIPT_DIR/CursorApp"

echo ""
echo "Custom Cursor Installer"
echo "======================="
echo ""

if [ ! -f "$APP_PATH" ]; then
    echo "Compiling..."
    swiftc -O -o "$APP_PATH" "$SCRIPT_DIR/install-cursor.swift" -framework Cocoa -framework CoreGraphics 2>&1
    if [ $? -ne 0 ]; then
        echo "Compilation failed. Install Xcode Command Line Tools:"
        echo "  xcode-select --install"
        exit 1
    fi
    echo "Done!"
    echo ""
fi

echo "Starting cursor..."
nohup "$APP_PATH" &>/dev/null &
disown
echo "Done! Custom cursor is running."
echo "Look for the cursor icon in your menu bar to pause or quit."
`;
}

function generateReadme() {
  const isAnimated = frames.length > 1;
  return `Custom Cursor
=============

To install:
1. Open Terminal
2. Type: bash
3. Drag install.sh into Terminal
4. Press Enter

Your custom cursor will appear!
Look for the menu bar icon to pause or quit.

${isAnimated ? `This is an animated cursor with ${frames.length} frames at ${fps} FPS.` : ''}

Settings:
- Size: ${cursorSize}px
- Hotspot: (${hotspot.x}, ${hotspot.y})
${addArrowIndicator ? '- Arrow indicator: enabled' : ''}

Requirements:
- macOS 10.15+
- Xcode Command Line Tools
`;
}

function showInstallInstructions() {
  const modal = document.createElement('div');
  modal.innerHTML = `
    <div style="
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.5);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      padding: 1rem;
    " onclick="this.remove()">
      <div style="
        background: white;
        border-radius: 16px;
        padding: 2rem;
        max-width: 480px;
        box-shadow: 0 20px 50px rgba(0,0,0,0.3);
      " onclick="event.stopPropagation()">
        <h3 style="margin: 0 0 1rem; font-size: 1.25rem;">Install Your Cursor</h3>

        <ol style="margin: 0 0 1.5rem; padding-left: 1.25rem; line-height: 2;">
          <li>Unzip <strong>custom-cursor.zip</strong></li>
          <li>Open <strong>Terminal</strong></li>
          <li>Type <code style="background: #f0f0f0; padding: 2px 6px; border-radius: 4px;">bash</code> then space</li>
          <li>Drag <strong>install.sh</strong> into Terminal</li>
          <li>Press <strong>Enter</strong></li>
        </ol>

        <p style="
          margin: 0 0 1.5rem;
          padding: 1rem;
          background: #f8f9fb;
          border-radius: 8px;
          font-size: 0.9rem;
          color: #666;
        ">
          A menu bar icon will appear. Click it to pause or quit.
        </p>

        <button onclick="this.closest('div').closest('div').remove()" style="
          width: 100%;
          padding: 0.75rem;
          background: linear-gradient(135deg, #7c3aed, #2563eb);
          border: none;
          border-radius: 8px;
          color: white;
          font-weight: 600;
          font-size: 1rem;
          cursor: pointer;
        ">Got it</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal.firstElementChild);
}

init();
