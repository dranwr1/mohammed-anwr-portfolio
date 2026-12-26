import { auth, db, storage, publicUrl } from './api.js';
import { el } from './dom.js';

const app = document.getElementById('app');
const logout = document.getElementById('logout');
const dirtyForms = new Set();
const isDirty = () => [...dirtyForms].some((f) => f.isConnected);
// An action re-renders the tab, so ask before that throws away edits in any other form.
const keepOthers = (own) => ![...dirtyForms].some((f) => f.isConnected && f !== own)
  || confirm('Other unsaved changes on this page will be lost. Continue?');
let tab = 'Profile';

let noticeTimer;
function notify(message, isError) {
  const n = document.getElementById('notice');
  n.textContent = message; n.className = isError ? 'error' : ''; n.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { n.hidden = true; }, isError ? 9000 : 3500);
}

const FRIENDLY = { 23514: 'One of the values is not allowed. Check links (https://), email, phone and text length, and give each item a title.',
  23505: 'That identifier is already used.' };
const explain = (e) => FRIENDLY[e.code] || e.message;

// Disables the control while the action runs and reports the outcome.
async function run(control, action, success) {
  if (control) control.disabled = true;
  const signedIn = auth.hasSession();
  try {
    await action();
    if (leftover) notify('Saved, but an old file could not be deleted from storage. Remove it in the Supabase dashboard.', true);
    else if (success) notify(success);
    leftover = false;
    return true;
  } catch (e) {
    if (signedIn && (e.status === 401 || !auth.hasSession())) await boot();
    notify(explain(e), true);
    return false;
  } finally {
    if (control) control.disabled = false;
  }
}

// ---------- form builder ----------
const PATTERNS = {
  url: [/^https:\/\/\S+$/i, 'must start with https://'],
  email: [/^[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+$/, 'is not a valid email address'],
  tel: [/^\+?[0-9 ()-]{6,20}$/, 'must be 6–20 digits, spaces, ( ) or -, optionally starting with +'],
  key: [/^[a-z][a-z0-9-]{1,30}$/, 'must be 2–31 lowercase letters, numbers or -, starting with a letter'],
};
let uid = 0;

function buildForm(fields, row) {
  const inputs = new Map();
  const nodes = fields.map((f) => {
    const id = `f${++uid}`;
    const value = row[f.key] ?? (f.type === 'checkbox' ? true : f.type === 'number' ? 0 : '');
    let input;
    if (f.type === 'textarea') input = el('textarea', { id, maxlength: f.max, dir: f.dir || 'auto' }, String(value));
    else if (f.type === 'select') {
      input = el('select', { id }, f.options.map(([v, label]) => el('option', { value: v }, label)));
      input.value = value;
    } else {
      input = el('input', { id, type: f.type === 'key' ? 'text' : f.type || 'text', maxlength: f.max, dir: f.dir || 'auto' });
      if (f.type === 'checkbox') input.checked = !!value;
      else input.value = Array.isArray(value) ? value.join(', ') : value;
    }
    inputs.set(f.key, input);
    const badge = f.awaiting && !String(value).length ? el('span', { class: 'badge' }, 'Awaiting your information') : null;
    return el('div', { class: `field${f.type === 'textarea' || f.wide ? ' wide' : ''}` }, el('label', { for: id }, f.label, badge), input);
  });
  const read = () => {
    const out = {};
    for (const f of fields) {
      const input = inputs.get(f.key);
      let v = f.type === 'checkbox' ? input.checked : input.value.trim();
      if (f.type === 'number') v = Number.parseInt(v, 10) || 0;
      if (f.type === 'tags') v = v.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
      const rule = PATTERNS[f.type];
      if (rule && v && !rule[0].test(v)) { input.focus(); throw new Error(`${f.label} ${rule[1]}.`); }
      if (f.required && !v) { input.focus(); throw new Error(`${f.label} is required.`); }
      out[f.key] = v;
    }
    return out;
  };
  return { node: el('div', { class: 'grid' }, nodes), read };
}

function editorForm(fields, row, onSave, extra = []) {
  const form = buildForm(fields, row);
  const button = el('button', { type: 'submit', class: 'btn-admin' }, 'Save');
  return el('form', { novalidate: true, oninput: (event) => dirtyForms.add(event.currentTarget), onsubmit: (event) => {
    event.preventDefault();
    const own = event.currentTarget;
    if (!keepOthers(own)) return;
    run(button, async () => { await onSave(form.read()); dirtyForms.delete(own); }, 'Saved. The public site now shows this.').then((ok) => ok && show());
  } }, form.node, el('div', { class: 'row-actions' }, button, extra));
}

const card = (title, ...children) => el('section', { class: 'card' }, title ? el('h2', {}, title) : null, ...children);

const pair = (key, label, extra = {}) => [
  { key: `${key}_en`, label: `${label} (English)`, dir: 'ltr', awaiting: true, ...extra },
  { key: `${key}_ar`, label: `${label} (العربية)`, dir: 'rtl', awaiting: true, ...extra },
];

// ---------- uploads ----------
const newName = (folder, ext) => `${folder}/${crypto.randomUUID()}.${ext}`;

// Re-encoding shrinks the file and strips camera metadata such as GPS location.
async function prepareImage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size > 15 * 1024 * 1024) throw new Error('The image is larger than 15 MB.');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('That file is not a readable image.'); });
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

async function preparePdf(file) {
  if (file.type !== 'application/pdf') throw new Error('Choose a PDF file.');
  if (file.size > 5 * 1024 * 1024) throw new Error('The PDF is larger than 5 MB.');
  if ((await file.slice(0, 5).text()) !== '%PDF-') throw new Error('That file is not a valid PDF.');
  return file;
}

let leftover = false;
const discard = (bucket, path) => (path ? storage.remove(bucket, path).catch(() => { leftover = true; }) : null);

// Upload first, then point the row at the new file, then delete the old one.
async function replaceFile({ bucket, folder, ext, blob, table, filter, column, old }) {
  const path = newName(folder, ext);
  await storage.upload(bucket, path, blob);
  try { await db.update(table, filter, { [column]: path }); }
  catch (e) {
    // A lost response may mean the row already points at the new file, so keep it then.
    if (e.status >= 400 && e.status < 500) await storage.remove(bucket, path).catch(() => {});
    throw e;
  }
  await discard(bucket, old);
}

function fileControl({ label, accept, hasFile, onFile, onRemove }) {
  const input = el('input', { type: 'file', accept, id: `f${++uid}` });
  input.addEventListener('change', () => {
    const file = input.files[0];
    if (!file) return;
    if (!keepOthers()) { input.value = ''; return; }
    run(input, () => onFile(file), 'File uploaded.').then((ok) => { input.value = ''; if (ok) show(); });
  });
  const remove = hasFile ? el('button', { type: 'button', class: 'btn-admin danger', onclick: (event) => {
    if (confirm('Remove this file?') && keepOthers()) run(event.target, onRemove, 'File removed.').then((ok) => ok && show());
  } }, 'Remove file') : null;
  return el('div', { class: 'field wide' }, el('label', { for: input.id }, label, hasFile ? null : el('span', { class: 'badge' }, 'Awaiting your information')),
    el('div', { class: 'row-actions' }, input, remove));
}

function imageControl(label, table, filter, column, folder, current) {
  return el('div', {},
    current ? el('img', { class: 'preview', src: publicUrl(current), alt: '' }) : null,
    fileControl({ label, accept: 'image/jpeg,image/png,image/webp', hasFile: !!current,
      onFile: async (file) => replaceFile({ bucket: 'media', folder, ext: 'jpg', blob: await prepareImage(file), table, filter, column, old: current }),
      onRemove: async () => { await db.update(table, filter, { [column]: '' }); await discard('media', current); } }));
}

// ---------- tabs ----------
const update = (table) => (row) => db.update(table, 'id=eq.1', row);
const one = async (table) => (await db.select(table))[0];

const views = {
  async Profile() {
    const p = await one('profile');
    return [
      card('Profile photo', imageControl('JPG, PNG or WebP. This photo is public.', 'profile', 'id=eq.1', 'photo_path', 'profile', p.photo_path)),
      card('Profile and about', editorForm([
        ...pair('name', 'Name', { max: 120, required: true }), ...pair('title', 'Professional title', { max: 160 }),
        ...pair('location', 'Location', { max: 120 }), ...pair('intro', 'Short introduction', { type: 'textarea', max: 600 }),
        ...pair('about_lead', 'About: lead sentence', { type: 'textarea', max: 600 }),
        ...pair('about_body', 'About: full text', { type: 'textarea', max: 4000 }),
      ], p, update('profile'))),
    ];
  },

  async 'Contact & CV'() {
    const [c, r] = await Promise.all([one('contact_info'), one('resume')]);
    return [
      card('Contact details', el('p', { class: 'help' }, 'Everything here is public. Leave a field empty to keep it off the site.'), editorForm([
        { key: 'email', label: 'Email', type: 'email', max: 254, dir: 'ltr', awaiting: true },
        { key: 'phone', label: 'Phone', type: 'tel', max: 20, dir: 'ltr', awaiting: true },
        { key: 'whatsapp', label: 'WhatsApp (with country code)', type: 'tel', max: 20, dir: 'ltr', awaiting: true },
      ], c, update('contact_info'))),
      card('CV / résumé',
        el('p', { class: 'help' }, 'PDF, up to 5 MB. Anyone visiting the site can download it, so leave out your ID number and home address. Hiding it stops new downloads, but to cut off a link someone already saved, remove or replace the file.'),
        fileControl({ label: r.file_path ? 'Replace the current CV' : 'Upload CV', accept: 'application/pdf', hasFile: !!r.file_path,
          onFile: async (file) => replaceFile({ bucket: 'cv', folder: 'cv', ext: 'pdf', blob: await preparePdf(file), table: 'resume', filter: 'id=eq.1', column: 'file_path', old: r.file_path }),
          onRemove: async () => { await db.update('resume', 'id=eq.1', { file_path: '' }); await discard('cv', r.file_path); } }),
        editorForm([{ key: 'is_visible', label: 'Show the CV download button', type: 'checkbox', wide: true }], r, update('resume'))),
    ];
  },

  async 'Social links'() {
    const links = await db.select('social_links', 'select=*&order=sort_order');
    const fields = [
      { key: 'label', label: 'Name (e.g. LinkedIn)', max: 60, required: true },
      { key: 'url', label: 'Link', type: 'url', max: 500, dir: 'ltr', required: true },
      { key: 'sort_order', label: 'Order', type: 'number', dir: 'ltr' },
      { key: 'is_visible', label: 'Visible', type: 'checkbox' },
    ];
    return [
      ...links.map((l) => card(l.label, editorForm(fields, l, (row) => db.update('social_links', `id=eq.${l.id}`, row),
        deleteButton(l.label, () => db.remove('social_links', `id=eq.${l.id}`))))),
      card('Add a link', editorForm(fields, {}, (row) => db.insert('social_links', row))),
    ];
  },

  async Content() {
    const [sections, entries] = await Promise.all([
      db.select('sections', 'select=*&order=sort_order,key'), db.select('entries', 'select=*&order=sort_order,created_at')]);
    const list = sections.filter((s) => !['about', 'contact'].includes(s.key));
    if (!list.some((s) => s.key === contentSection)) contentSection = list[0]?.key;
    const picker = el('select', { id: 'sectionPicker' }, list.map((s) => el('option', { value: s.key }, `${s.title_en || s.key}${s.is_visible ? '' : ' (hidden)'}`)));
    picker.value = contentSection;
    picker.addEventListener('change', () => { if (!leaveOk()) { picker.value = contentSection; return; } contentSection = picker.value; show(); });
    const items = entries.filter((e) => e.section_key === contentSection);
    const fields = entryFields(contentSection);
    const imageFor = (e) => (['skills', 'values'].includes(contentSection) ? null
      : imageControl('Image', 'entries', `id=eq.${e.id}`, 'image_path', 'entries', e.image_path));
    return [
      card(null, el('div', { class: 'field' }, el('label', { for: 'sectionPicker' }, 'Section'), picker),
        el('p', { class: 'help' }, contentSection === 'projects' || contentSection === 'education' || contentSection === 'experience'
          ? 'Save a new item first, then open it to add an image.' : 'Lower order numbers appear first.')),
      ...items.map((e) => el('details', { class: 'card', 'data-id': e.id },
        el('summary', {}, `${e.title_en || e.title_ar}${e.is_visible ? '' : ' (hidden)'}`),
        imageFor(e),
        editorForm(fields, e, (row) => db.update('entries', `id=eq.${e.id}`, row),
          deleteButton(e.title_en || e.title_ar, async () => { await db.remove('entries', `id=eq.${e.id}`); await discard('media', e.image_path); })))),
      card('Add an item', editorForm(fields, { sort_order: items.length + 1 }, (row) => {
        if (!row.title_en && !row.title_ar) throw new Error('Give the item a title in at least one language.');
        return db.insert('entries', { ...row, section_key: contentSection });
      })),
    ];
  },

  async Sections() {
    const sections = await db.select('sections', 'select=*&order=sort_order,key');
    const fields = [...pair('title', 'Title', { max: 120 }), { key: 'sort_order', label: 'Order', type: 'number', dir: 'ltr' },
      { key: 'is_visible', label: 'Visible on the site', type: 'checkbox' }];
    return [
      card(null, el('p', { class: 'help' }, 'Hidden sections, and empty ones, do not appear on the site. Hiding “Contact” also hides contact details and the CV. The top of the page is always shown. Hiding is not the same as deleting: About text and image links can still be fetched directly, so clear anything that must stay private.')),
      ...sections.map((s) => el('details', { class: 'card', 'data-id': s.key },
        el('summary', {}, `${s.sort_order} · ${s.title_en || s.key}${s.is_visible ? '' : ' (hidden)'}`),
        editorForm(fields, s, (row) => db.update('sections', `key=eq.${s.key}`, row), s.is_builtin ? null
          : deleteButton(`${s.title_en || s.key} and all its items`, async () => {
            const own = await db.select('entries', `select=image_path&section_key=eq.${s.key}`);
            await db.remove('sections', `key=eq.${s.key}`);
            for (const e of own) await discard('media', e.image_path);
          })))),
      card('Add a section', editorForm([{ key: 'key', label: 'Identifier (e.g. volunteering)', type: 'key', max: 31, dir: 'ltr', required: true }, ...fields],
        { sort_order: 60 }, (row) => db.insert('sections', row))),
    ];
  },

  async Settings() {
    const s = await one('settings');
    return [card('Site settings', editorForm([
      { key: 'default_lang', label: 'Default language', type: 'select', options: [['en', 'English'], ['ar', 'العربية']], wide: true },
      ...pair('eyebrow', 'Status line above your name', { max: 120 }), ...pair('motto', 'Highlight sentence below the top area', { max: 240 }),
    ], s, update('settings')))];
  },
};

let contentSection = 'education';
function entryFields(section) {
  const order = [{ key: 'sort_order', label: 'Order', type: 'number', dir: 'ltr' }, { key: 'is_visible', label: 'Visible', type: 'checkbox' }];
  const title = pair('title', 'Title', { max: 200, awaiting: false });
  if (section === 'skills') return [...title, ...order];
  const description = pair('description', 'Description', { type: 'textarea', max: 2000, awaiting: false });
  if (section === 'values') return [...title, ...description, ...order];
  return [...title,
    ...pair('subtitle', section === 'education' ? 'Institution' : section === 'experience' ? 'Organisation' : 'Subtitle', { max: 200 }),
    ...pair('period', 'Period', { max: 80 }), ...description,
    { key: 'url', label: 'Link (https://)', type: 'url', max: 500, dir: 'ltr', wide: true },
    { key: 'tags', label: 'Tags (comma separated)', type: 'tags', wide: true }, ...order];
}

function deleteButton(name, action) {
  return el('button', { type: 'button', class: 'btn-admin danger', onclick: (event) => {
    const own = event.target.closest('form');
    if (!confirm(`Delete “${name}”? This cannot be undone.`) || !keepOthers(own)) return;
    run(event.target, action, 'Deleted.').then((ok) => { if (ok) show(); });
  } }, 'Delete');
}

const leaveOk = () => !isDirty() || confirm('Discard unsaved changes?');

async function show() {
  const open = [...app.querySelectorAll('details[open]')].map((d) => d.dataset.id);
  const scroll = window.scrollY;
  const current = tab;
  const tabs = el('div', { class: 'tabs', role: 'tablist' }, Object.keys(views).map((name) =>
    el('button', { type: 'button', role: 'tab', 'aria-selected': String(name === tab), onclick: () => {
      if (name === tab || !leaveOk()) return;
      tab = name; dirtyForms.clear(); show();
    } }, name)));
  try {
    const content = await views[current]();
    if (current !== tab || !auth.hasSession()) return;
    app.replaceChildren(el('p', { class: 'help' }, `Signed in as ${auth.email()}`), tabs, ...content);
    dirtyForms.clear();
    for (const d of app.querySelectorAll('details')) d.open = open.includes(d.dataset.id);
    window.scrollTo(0, scroll);
  } catch (e) {
    if (e.status === 401 || !auth.hasSession()) { await boot(); return; }
    app.replaceChildren(tabs, card('Something went wrong', el('p', { role: 'alert' }, explain(e)),
      el('button', { type: 'button', class: 'btn-admin', onclick: show }, 'Try again')));
  }
}

function loginView() {
  const form = buildForm([{ key: 'email', label: 'Email', type: 'email', dir: 'ltr', required: true, wide: true },
    { key: 'password', label: 'Password', type: 'password', dir: 'ltr', required: true, wide: true }], {});
  const button = el('button', { type: 'submit', class: 'btn-admin' }, 'Sign in');
  form.node.querySelector('[type=email]').autocomplete = 'username';
  form.node.querySelector('[type=password]').autocomplete = 'current-password';
  return el('div', { class: 'login card' }, el('h2', {}, 'Admin sign in'),
    el('form', { novalidate: true, onsubmit: (event) => {
      event.preventDefault();
      run(button, async () => { const v = form.read(); await auth.signIn(v.email, v.password); await boot(); });
    } }, form.node, button));
}

async function boot() {
  logout.hidden = !auth.hasSession();
  if (!auth.hasSession()) { app.replaceChildren(loginView()); return; }
  try {
    if (!(await auth.isAdmin())) {
      app.replaceChildren(card('No access', el('p', {}, 'This account is not the site administrator.')));
      return;
    }
    await show();
  } catch (e) {
    if (!auth.hasSession()) return boot();
    if (e.status === 401) { await auth.signOut(); return boot(); }
    app.replaceChildren(card('Something went wrong', el('p', {}, explain(e)),
      el('button', { type: 'button', class: 'btn-admin', onclick: boot }, 'Try again')));
  }
}

logout.addEventListener('click', async () => {
  if (!leaveOk()) return;
  dirtyForms.clear();
  await auth.signOut();
  boot();
});
window.addEventListener('beforeunload', (e) => { if (isDirty()) e.preventDefault(); });

if (window.top !== window.self) app.textContent = 'The dashboard cannot be opened inside a frame.';
else boot();
