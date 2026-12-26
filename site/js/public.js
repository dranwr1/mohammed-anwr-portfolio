import { publicSelect, publicDownload, publicUrl } from './api.js';
import { el, safeHttps } from './dom.js';

const $ = (id) => document.getElementById(id);
const UI = {
  en: { switch: 'العربية', talk: "Let's talk ↗", explore: 'Explore more ↗', work: 'Explore my work ↗', touch: 'Get in touch',
    cv: 'Download CV ↓', cvBusy: 'Preparing…', cvError: 'The CV could not be downloaded. Please try again.',
    view: 'View ↗', top: 'Back to top ↑', loading: 'Loading…', error: 'The content could not be loaded.', retry: 'Try again',
    contactTitle: ['Have an opportunity in ', 'mind?'], contactText: "I'm always glad to connect, exchange ideas, and hear about meaningful opportunities.",
    contactCard: 'CONTACT', contactEmpty: 'Contact details will be added soon.', phone: 'Phone', menu: 'Menu' },
  ar: { switch: 'English', talk: 'لنتحدث ↖', explore: 'اعرف المزيد ↖', work: 'استكشف أعمالي ↖', touch: 'تواصل معي',
    cv: 'تحميل السيرة الذاتية ↓', cvBusy: 'جارٍ التجهيز…', cvError: 'تعذّر تحميل السيرة الذاتية. حاول مرة أخرى.',
    view: 'عرض ↖', top: 'العودة للأعلى ↑', loading: 'جارٍ التحميل…', error: 'تعذّر تحميل المحتوى.', retry: 'إعادة المحاولة',
    contactTitle: ['هل لديك فرصة ', 'مناسبة؟'], contactText: 'يسعدني التواصل وتبادل الأفكار والتعرف على الفرص الهادفة.',
    contactCard: 'التواصل', contactEmpty: 'ستُضاف بيانات التواصل قريبًا.', phone: 'هاتف', menu: 'القائمة' },
};

let data = null;
let lang = 'en';
let saved = null;
try { saved = localStorage.getItem('portfolioLang'); } catch { /* ignore */ }
if (saved === 'ar' || saved === 'en') lang = saved;

const t = () => UI[lang];
// Current language first, then the other one, so nothing disappears while a translation is missing.
const tx = (row, key) => row?.[`${key}_${lang}`] || row?.[`${key}_${lang === 'ar' ? 'en' : 'ar'}`] || '';
const text = (tag, value, props = {}) => (value ? el(tag, { dir: 'auto', ...props }, value) : null);

async function load() {
  const [profile, settings, sections, entries, contact, links, resume] = await Promise.all([
    publicSelect('profile'), publicSelect('settings'),
    publicSelect('sections', 'select=*&order=sort_order,key'),
    publicSelect('entries', 'select=*&order=sort_order,created_at'),
    publicSelect('contact_info'), publicSelect('social_links', 'select=*&order=sort_order'),
    publicSelect('resume'),
  ]);
  // A signed-out read returns only published rows; see the policies in supabase/migrations.
  data = { profile: profile[0] || {}, settings: settings[0] || {}, sections, entries,
    contact: contact[0] || {}, links, resume: resume[0] || {} };
  if (!saved) lang = data.settings.default_lang || 'en';
}

const itemsOf = (key) => data.entries.filter((e) => e.section_key === key);
const hasContent = (s) => {
  if (s.key === 'contact') return true;
  if (s.key === 'about') return !!(tx(data.profile, 'about_lead') || tx(data.profile, 'about_body'));
  return itemsOf(s.key).length > 0;
};

function cvButton(cls) {
  if (!data.resume.file_path || !data.sections.some((s) => s.key === 'contact')) return null;
  const button = el('button', { type: 'button', class: `btn ${cls} cv-button` }, t().cv);
  button.addEventListener('click', async () => {
    button.disabled = true; button.textContent = t().cvBusy;
    try {
      const url = URL.createObjectURL(await publicDownload('cv', data.resume.file_path));
      const a = el('a', { href: url, download: `${(data.profile.name_en || 'CV').replace(/[^\w]+/g, '-')}-CV.pdf` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      button.textContent = t().cv;
    } catch {
      button.textContent = t().cv;
      button.after(el('p', { class: 'hint', role: 'alert' }, t().cvError));
    }
    button.disabled = false;
  });
  return button;
}

function heading(number, section) {
  return el('div', { class: 'section-head' },
    el('small', {}, `${String(number).padStart(2, '0')} / ${tx(section, 'title').toLocaleUpperCase()}`),
    text('h2', tx(section, 'title')));
}

const link = (url) => (safeHttps(url) ? el('a', { class: 'text-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, t().view) : null);
const tags = (list) => (list?.length ? el('div', { class: 'tags' }, list.map((v) => el('span', { dir: 'auto' }, v))) : null);
const image = (path, alt) => (path ? el('img', { src: publicUrl(path), alt, loading: 'lazy' }) : null);

const renderers = {
  about: () => [el('div', { class: 'about-grid' },
    text('h3', tx(data.profile, 'about_lead')),
    el('div', {}, text('p', tx(data.profile, 'about_body'), { class: 'pre' })))],
  values: (items) => [el('div', { class: 'values' }, items.map((x) => el('article', {},
    el('b', { 'aria-hidden': 'true' }, '✳'), text('h3', tx(x, 'title')), text('p', tx(x, 'description'), { class: 'pre' }))))],
  projects: (items) => [el('div', { class: 'projects' }, items.map((x) => el('article', { class: 'project' },
    el('div', { class: 'cover' }, image(x.image_path, tx(x, 'title')) || '✳'),
    el('div', { class: 'body' }, text('h3', tx(x, 'title')), text('p', tx(x, 'subtitle'), { class: 'sub' }),
      text('p', tx(x, 'period'), { class: 'sub' }), text('p', tx(x, 'description'), { class: 'pre' }), tags(x.tags), link(x.url)))))],
  skills: (items) => [el('div', { class: 'chips' }, items.map((x) => text('span', tx(x, 'title'))))],
  timeline: (items) => [el('div', { class: 'timeline' }, items.map((x) => el('article', { class: 'item' },
    el('span', { class: 'period', dir: 'auto' }, tx(x, 'period')),
    el('div', {}, text('h3', tx(x, 'title')), text('p', tx(x, 'description'), { class: 'pre' }), tags(x.tags), image(x.image_path, tx(x, 'title')), link(x.url)),
    el('span', { class: 'place', dir: 'auto' }, tx(x, 'subtitle')))))],
};

function contactSection(number) {
  const c = data.contact;
  const links = [
    c.whatsapp && ['WhatsApp', `https://wa.me/${c.whatsapp.replace(/\D/g, '')}`],
    c.phone && [t().phone, `tel:${c.phone.replace(/[^\d+]/g, '')}`],
    ...data.links.filter((l) => safeHttps(l.url)).map((l) => [l.label, l.url]),
  ].filter(Boolean);
  const cv = cvButton('light');
  return el('section', { class: 'contact', id: 'contact' },
    el('div', {}, el('small', {}, `${String(number).padStart(2, '0')} / ${t().contactCard}`),
      el('h2', {}, t().contactTitle[0], el('em', {}, t().contactTitle[1])), el('p', {}, t().contactText)),
    el('div', { class: 'contact-card' }, el('small', {}, t().contactCard),
      c.email ? el('a', { class: 'email', href: `mailto:${c.email}`, dir: 'ltr' }, c.email) : null,
      !c.email && !links.length ? el('p', { class: 'email-empty' }, t().contactEmpty) : null,
      links.length ? el('div', { class: 'socials' }, links.map(([label, href]) =>
        el('a', { href, ...(href.startsWith('tel:') ? {} : { target: '_blank', rel: 'noopener noreferrer' }), dir: 'auto' }, `${label} ↗`))) : null,
      cv));
}

function hero(visible) {
  const p = data.profile;
  const name = tx(p, 'name');
  const [first, ...rest] = name.split(' ');
  const work = visible.find((s) => s.key === 'projects') || visible.find((s) => s.key !== 'contact');
  const contact = visible.find((s) => s.key === 'contact');
  const initials = (p.name_en || name).split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
  return el('section', { class: 'hero', id: 'home' },
    el('div', { class: 'hero-copy' },
      tx(data.settings, 'eyebrow') ? el('div', { class: 'eyebrow' }, el('i'), el('span', { dir: 'auto' }, tx(data.settings, 'eyebrow'))) : null,
      el('h1', {}, first, rest.length ? [' ', el('em', {}, rest.join(' '))] : null),
      text('h2', tx(p, 'title')), text('p', tx(p, 'intro'), { class: 'pre' }),
      el('div', { class: 'actions' },
        work ? el('a', { class: 'btn gold', href: `#${work.key}` }, work.key === 'projects' ? t().work : t().explore) : null,
        contact ? el('a', { class: 'btn outline', href: '#contact' }, t().touch) : null,
        cvButton('outline')),
      tx(p, 'location') ? el('div', { class: 'meta' }, el('span'), el('b', { dir: 'auto' }, tx(p, 'location'))) : null),
    el('div', { class: 'visual' }, el('div', { class: 'orbit' }),
      p.photo_path ? el('img', { src: publicUrl(p.photo_path), alt: name })
        : el('div', { class: 'portrait', 'aria-hidden': 'true' }, el('strong', {}, initials))));
}

function render() {
  const root = document.documentElement;
  root.lang = lang; root.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.body.dir = root.dir;
  const name = tx(data.profile, 'name');
  document.title = `${name} | ${lang === 'ar' ? 'الملف الشخصي' : 'Portfolio'}`;
  $('brandName').textContent = name.toLocaleUpperCase();
  $('footerName').textContent = `© ${new Date().getFullYear()} ${name}`;
  $('lang').textContent = t().switch;
  $('menu').setAttribute('aria-label', t().menu);
  $('topLink').textContent = t().top;

  const visible = data.sections.filter(hasContent);
  $('nav').replaceChildren(...visible.filter((s) => s.key !== 'values').map((s) =>
    el('a', { href: `#${s.key}`, onclick: () => toggleMenu(false) }, tx(s, 'title'))));
  const cta = $('cta');
  cta.textContent = t().talk; cta.hidden = !visible.some((s) => s.key === 'contact');

  const nodes = [hero(visible)];
  const motto = tx(data.settings, 'motto');
  if (motto) nodes.push(el('div', { class: 'strip' }, el('p', { dir: 'auto' }, motto)));
  let number = 0;
  for (const s of visible) {
    number += 1;
    if (s.key === 'contact') { nodes.push(contactSection(number)); continue; }
    const tone = s.key === 'projects' ? 'dark' : number % 2 === 0 ? 'muted' : '';
    const body = (renderers[s.key] || renderers.timeline)(itemsOf(s.key));
    nodes.push(el('section', { class: `section ${tone}`, id: s.key }, el('div', { class: 'inner' }, heading(number, s), body)));
  }
  $('main').replaceChildren(...nodes);
}

function toggleMenu(open) {
  const now = $('nav').classList.toggle('open', open);
  $('menu').setAttribute('aria-expanded', String(now));
}

$('lang').addEventListener('click', () => {
  lang = lang === 'en' ? 'ar' : 'en'; saved = lang;
  try { localStorage.setItem('portfolioLang', lang); } catch { /* ignore */ }
  if (data) render();
});
$('menu').addEventListener('click', () => toggleMenu());

async function start() {
  $('main').replaceChildren(el('p', { class: 'state', role: 'status' }, t().loading));
  try {
    await load();
    render();
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch (e) {
    console.warn('Content load failed:', e.message);
    $('main').replaceChildren(el('div', { class: 'state', role: 'alert' }, el('p', {}, t().error),
      el('button', { type: 'button', class: 'btn gold', onclick: start }, t().retry)));
  }
}
start();
