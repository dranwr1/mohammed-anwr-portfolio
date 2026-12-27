// Browser tests of the site and dashboard against an in-memory stand-in for Supabase.
// Database permissions are tested separately in supabase/tests/rls_test.sql.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const SITE = path.join(__dirname, '..', 'site');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMUlEQVR4nO3NQQkAAAgEsAtlBVvYP4clBD+D/ZfqeRGxWCwWi8VisVgsFovFYrH4zgJzXjOM6m2cSAAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

const section = (key, title_en, title_ar, sort_order, is_visible = true) => ({ key, title_en, title_ar, sort_order, is_visible, is_builtin: true });
const state = {
  profile: [{ id: 1, name_en: 'Mohamed Anwar', name_ar: 'محمد أنور', photo_path: '' }],
  settings: [{ id: 1, default_lang: 'en' }], contact_info: [{ id: 1, email: '', phone: '', whatsapp: '' }],
  resume: [{ id: 1, file_path: '', is_visible: true }], social_links: [],
  sections: [section('about', 'About', 'نبذة', 10), section('values', 'Values', 'القيم', 15, false), section('education', 'Education', 'التعليم', 20),
    section('experience', 'Experience', 'الخبرات', 30), section('projects', 'Projects', 'المشروعات', 40),
    section('skills', 'Skills', 'المهارات', 50), section('contact', 'Contact', 'التواصل', 90)],
  entries: [{ id: 'e1', section_key: 'education', title_en: "Faculty of Medicine, Boys' Cairo", title_ar: 'كلية الطب (بنين) بالقاهرة', sort_order: 0, is_visible: true, tags: [], image_path: '' }],
};
const files = new Map();
const users = { 'admin@test.dev': 'admin', 'other@test.dev': 'other' };
let ids = 0;

async function mock(route) {
  const req = route.request();
  const url = new URL(req.url());
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const json = (status, body) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  const who = (req.headers().authorization || '').replace('Bearer tok-', '');
  const admin = who === 'admin';
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (url.pathname === '/auth/v1/token') {
    const b = req.postDataJSON();
    const user = users[b.email];
    if (!user || b.password !== 'pw') return json(400, { error_description: 'Invalid login credentials' });
    return json(200, { access_token: `tok-${user}`, refresh_token: 'r', expires_in: 3600, user: { email: b.email } });
  }
  if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
  if (url.pathname.startsWith('/storage/')) {
    const key = url.pathname.replace('/storage/v1/object/', '').replace(/^public\//, '');
    if (req.method() === 'GET') {
      const r = state.resume[0];
      if (key.startsWith('cv/') && !(admin || (r.is_visible && key === `cv/${r.file_path}`))) return json(400, { message: 'Object not found' });
      return files.has(key) ? route.fulfill({ status: 200, headers: cors, body: files.get(key) }) : json(400, { message: 'Object not found' });
    }
    if (!admin) return json(403, { message: 'new row violates row-level security policy' });
    if (req.method() === 'POST') files.set(key, req.postDataBuffer() || Buffer.alloc(1));
    if (req.method() === 'DELETE') files.delete(key);
    return json(200, {});
  }
  const table = url.pathname.replace('/rest/v1/', '');
  if (table === 'admins') return json(200, admin ? [{ user_id: 'u' }] : []);
  let rows = state[table];
  const filter = [...url.searchParams].find(([, v]) => v.startsWith('eq.'));
  const matched = filter ? rows.filter((r) => String(r[filter[0]]) === filter[1].slice(3)) : rows;
  if (req.method() === 'GET') {
    let out = [...matched].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    if (!admin) out = out.filter((r) => r.is_visible !== false);
    return json(200, out);
  }
  if (!admin) return json(200, []);
  if (req.method() === 'POST') { const row = { id: `n${++ids}`, image_path: '', tags: [], ...req.postDataJSON() }; rows.push(row); return json(201, [row]); }
  if (req.method() === 'PATCH') { matched.forEach((r) => Object.assign(r, req.postDataJSON())); return json(200, matched); }
  state[table] = rows.filter((r) => !matched.includes(r));
  return json(200, matched);
}

(async () => {
  const server = http.createServer((req, res) => {
    const p = req.url.split(/[?#]/)[0];
    const file = path.join(SITE, path.normalize(p === '/' ? 'index.html' : p));
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'text/plain' });
      res.end(err ? '' : data);
    });
  }).listen(0);
  const base = `http://localhost:${server.address().port}/`;
  const shots = process.env.SHOTS;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, acceptDownloads: true });
  await context.route('https://*.supabase.co/**', mock);
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const problems = [];
  const watch = (page) => {
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 400/.test(m.text())) problems.push(m.text()); });
    page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 400) problems.push(`404 ${r.url()}`); });
    page.on('dialog', (d) => d.accept());
    return page;
  };
  let passed = 0;
  const test = async (name, fn) => { await fn(); passed += 1; console.log('  ok', name); };
  const site = watch(await context.newPage());
  const admin = watch(await context.newPage());
  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const notice = async (re) => admin.locator('#notice', { hasText: re }).waitFor();

  await test('public site loads with only confirmed content', async () => {
    await site.goto(base);
    await site.locator('h1').waitFor();
    assert.match(await site.locator('h1').innerText(), /Mohamed Anwar/);
    assert.equal(await site.locator('#education .item').count(), 1);
    assert.equal(await site.locator('#projects, #experience, #skills, #about, .cv-button').count(), 0);
    assert.match(await site.locator('#contact').innerText(), /added soon/);
  });
  await test('Arabic switches text and direction, and is remembered', async () => {
    await site.click('#lang');
    assert.equal(await site.getAttribute('html', 'dir'), 'rtl');
    assert.match(await site.locator('h1').innerText(), /محمد/);
    assert.match(await site.locator('#education').innerText(), /كلية الطب/);
    await site.reload(); await site.locator('h1').waitFor();
    assert.equal(await site.getAttribute('html', 'lang'), 'ar');
    await site.click('#lang');
    assert.equal(await site.getAttribute('html', 'dir'), 'ltr');
  });

  await test('no login or a forged login gives no dashboard and cannot write', async () => {
    await admin.goto(`${base}admin.html`);
    await admin.locator('input[type=password]').waitFor();
    assert.equal(await admin.locator('.tabs, textarea, input[type=file]').count(), 0);
    await admin.evaluate(() => sessionStorage.setItem('portfolioSession', JSON.stringify({ access_token: 'forged', refresh_token: 'x', expires_at: 9999999999, user: { email: 'admin@test.dev', app_metadata: { role: 'admin' } } })));
    await admin.reload();
    await admin.getByText('not the site administrator').waitFor();
    assert.equal(await admin.locator('.tabs, textarea, input[type=file]').count(), 0);
    await admin.click('#logout');
  });
  await test('dashboard rejects a wrong password', async () => {
    await admin.goto(`${base}admin.html`);
    await admin.fill('input[type=email]', 'admin@test.dev');
    await admin.fill('input[type=password]', 'nope');
    await admin.click('button[type=submit]');
    await notice(/Invalid login/);
    assert.equal(await admin.inputValue('input[type=email]'), 'admin@test.dev', 'form keeps what was typed');
    assert.equal(await admin.locator('.tabs').count(), 0);
  });
  const login = async (email) => {
    await admin.fill('input[type=email]', email);
    await admin.fill('input[type=password]', 'pw');
    await admin.click('button[type=submit]');
  };
  await test('a signed-in non-admin gets no dashboard', async () => {
    await login('other@test.dev');
    await admin.getByText('not the site administrator').waitFor();
    assert.equal(await admin.locator('.tabs, input').count(), 0);
    await admin.click('#logout');
  });
  await test('admin signs in', async () => { await login('admin@test.dev'); await admin.locator('.tabs').waitFor(); });

  await test('profile edit and photo upload reach the public site', async () => {
    await admin.locator('.field', { hasText: 'Professional title (English)' }).locator('input').fill('Test title <img src=x onerror=alert(1)>');
    await admin.locator('.field', { hasText: 'About: full text (English)' }).locator('textarea').fill('About me text.');
    await admin.getByRole('button', { name: 'Save' }).click();
    await notice(/Saved/);
    await admin.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
    await admin.locator('img.preview').waitFor({ timeout: 4000 });
    await site.reload(); await site.locator('.visual img').waitFor();
    assert.match(await site.locator('.hero h2').innerText(), /<img src=x/);
    assert.equal(await site.locator('.hero h2 img').count(), 0, 'database text must never become markup');
    assert.equal(await site.locator('#about').count(), 1);
  });
  await test('an upload asks before discarding unsaved text', async () => {
    const field = admin.locator('.field', { hasText: 'Location (English)' }).locator('input');
    await field.fill('Not saved yet');
    admin.removeAllListeners('dialog');
    admin.once('dialog', (d) => d.dismiss());
    await admin.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
    await admin.waitForTimeout(300);
    assert.equal(await field.inputValue(), 'Not saved yet');
    admin.on('dialog', (d) => d.accept());
  });
  await test('wrong file types are refused', async () => {
    await admin.locator('input[type=file]').setInputFiles({ name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await notice(/JPG, PNG or WebP/);
    await admin.getByRole('tab', { name: 'Contact & CV' }).click();
    await admin.getByText('Upload CV').waitFor();
    await admin.locator('input[type=file]').setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ not a pdf') });
    await notice(/not a valid PDF/);
  });
  await test('CV upload, download and replacement', async () => {
    await admin.locator('input[type=file]').setInputFiles({ name: 'cv.pdf', mimeType: 'application/pdf', buffer: PDF });
    await admin.getByText('Replace the current CV').waitFor();
    const first = state.resume[0].file_path;
    await site.reload(); await site.locator('#contact .cv-button').waitFor();
    const [download] = await Promise.all([site.waitForEvent('download'), site.click('#contact .cv-button')]);
    assert.equal(download.suggestedFilename(), 'Mohamed-Anwar-CV.pdf');
    assert.equal(fs.readFileSync(await download.path()).subarray(0, 5).toString(), '%PDF-');
    await admin.locator('input[type=file]').setInputFiles({ name: 'cv2.pdf', mimeType: 'application/pdf', buffer: PDF });
    await notice(/uploaded/);
    await admin.waitForTimeout(300);
    assert.notEqual(state.resume[0].file_path, first);
    assert.equal([...files.keys()].filter((k) => k.startsWith('cv/')).length, 1, 'old CV is deleted');
  });
  await test('contact details validate, save and link correctly', async () => {
    const email = admin.locator('.field', { hasText: 'Email' }).locator('input');
    await email.fill('bad?bcc=x'); await admin.locator('form').first().getByRole('button', { name: 'Save' }).click();
    await notice(/not a valid email/);
    await email.fill('me@test.dev');
    await admin.locator('.field', { hasText: 'WhatsApp' }).locator('input').fill('+20 100 000 0000');
    await admin.locator('form').first().getByRole('button', { name: 'Save' }).click();
    await notice(/Saved/);
    await site.reload(); await site.locator('a.email').waitFor();
    assert.equal(await site.getAttribute('a.email', 'href'), 'mailto:me@test.dev');
    assert.equal(await site.getAttribute('.socials a', 'href'), 'https://wa.me/201000000000');
  });
  await test('social link rejects javascript: and accepts https', async () => {
    await admin.getByRole('tab', { name: 'Social links' }).click();
    await admin.getByText('Add a link').waitFor();
    await admin.locator('.field', { hasText: 'Name' }).locator('input').fill('LinkedIn');
    await admin.getByRole('textbox', { name: 'Link', exact: true }).fill('javascript:alert(1)');
    await admin.getByRole('button', { name: 'Save' }).click();
    await notice(/https/);
    await admin.getByRole('textbox', { name: 'Link', exact: true }).fill('https://example.com/in/test');
    await admin.getByRole('button', { name: 'Save' }).click();
    await admin.locator('h2', { hasText: 'LinkedIn' }).waitFor();
  });
  const addCard = () => admin.locator('section.card', { hasText: 'Add an item' });
  await test('project add, image, edit and hide', async () => {
    await admin.getByRole('tab', { name: 'Content' }).click();
    await admin.selectOption('#sectionPicker', 'projects');
    await admin.locator('.field', { hasText: 'Title (English)' }).first().waitFor();
    await addCard().locator('.field', { hasText: 'Title (English)' }).first().locator('input').fill('Test project');
    await addCard().locator('.field', { hasText: 'Tags' }).locator('input').fill('one, two');
    await addCard().getByRole('button', { name: 'Save' }).click();
    const item = admin.locator('details.card', { hasText: 'Test project' });
    await item.locator('summary').click();
    await item.locator('input[type=file]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
    await item.locator('img.preview').waitFor();
    await item.locator('.field', { hasText: 'Title (العربية)' }).first().locator('input').fill('مشروع تجريبي');
    await item.getByRole('button', { name: 'Save' }).click();
    await notice(/Saved/);
    await site.reload(); await site.locator('#projects .project').waitFor();
    assert.equal(await site.locator('#projects .tags span').count(), 2);
    assert.equal(await site.locator('#projects img').count(), 1);
    await site.click('#lang');
    assert.match(await site.locator('#projects').innerText(), /مشروع تجريبي/);
    await site.click('#lang');
  });
  await test('layout has no sideways scroll at phone, tablet and desktop widths', async () => {
    for (const lang of ['en', 'ar']) {
      for (const width of [320, 390, 768, 1440]) {
        await site.setViewportSize({ width, height: 850 });
        assert.ok((await overflow(site)) <= 0, `${lang} ${width}px overflows by ${await overflow(site)}`);
        if (shots && [390, 1440].includes(width)) await site.screenshot({ path: `${shots}/${lang}-${width}.png`, fullPage: true });
      }
      await site.click('#lang');
    }
    await site.setViewportSize({ width: 390, height: 800 });
    await site.click('#menu');
    await site.locator('#nav a', { hasText: 'Projects' }).click();
    assert.equal(await site.locator('#nav.open').count(), 0);
    await admin.setViewportSize({ width: 390, height: 800 });
    assert.ok((await overflow(admin)) <= 0, 'dashboard overflows on a phone');
    if (shots) await admin.screenshot({ path: `${shots}/admin-390.png`, fullPage: true });
    await admin.setViewportSize({ width: 1280, height: 850 });
    await site.setViewportSize({ width: 1280, height: 850 });
  });
  await test('delete project removes its image', async () => {
    const item = admin.locator('details.card', { hasText: 'Test project' });
    if (!(await item.getAttribute('open') !== null)) await item.locator('summary').click();
    await item.getByRole('button', { name: 'Delete' }).click();
    await notice(/Deleted/);
    await admin.waitForTimeout(300);
    assert.equal(state.entries.length, 1);
    assert.equal([...files.keys()].filter((k) => k.startsWith('media/entries')).length, 0);
  });
  await test('hiding Contact hides the CV button', async () => {
    await admin.getByRole('tab', { name: 'Sections' }).click();
    const item = admin.locator('details[data-id=contact]');
    await item.locator('summary').click();
    await item.locator('input[type=checkbox]').uncheck();
    await item.getByRole('button', { name: 'Save' }).click();
    await notice(/Saved/);
    await site.reload(); await site.locator('h1').waitFor();
    assert.equal(await site.locator('#contact, .cv-button').count(), 0);
  });
  await test('sign out clears the session', async () => {
    await admin.click('#logout');
    await admin.locator('input[type=password]').waitFor();
    assert.equal(await admin.evaluate(() => sessionStorage.getItem('portfolioSession')), null);
    await admin.reload();
    await admin.locator('input[type=password]').waitFor();
  });
  await test('server failure shows a retry message', async () => {
    const broken = await context.newPage();
    await broken.route('https://*.supabase.co/**', (r) => r.abort());
    await broken.goto(base);
    await broken.getByRole('button', { name: 'Try again' }).waitFor();
    await broken.close();
  });
  await test('no console errors, script errors or missing assets', async () => assert.deepEqual(problems, []));

  console.log(`${passed} passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
