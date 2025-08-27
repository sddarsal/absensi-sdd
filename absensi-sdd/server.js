import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import fetch from 'node-fetch';

dotenv.config();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const COOKIE_FILE = process.env.COOKIE_FILE || 'cookies.json';

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

async function saveCookies(page) {
  try {
    const cookies = await page.cookies();
    await fs.writeFile(path.join(__dirname, COOKIE_FILE), JSON.stringify(cookies, null, 2), 'utf8');
  } catch (e) {
    console.warn('Gagal simpan cookies:', e.message);
  }
}

async function loadCookies(page) {
  try {
    const file = path.join(__dirname, COOKIE_FILE);
    const exists = await fs.stat(file).then(()=>true).catch(()=>false);
    if (!exists) return false;
    const raw = await fs.readFile(file, 'utf8');
    const cookies = JSON.parse(raw);
    if (!Array.isArray(cookies) || cookies.length === 0) return false;
    await page.setCookie(...cookies);
    return true;
  } catch (e) {
    console.warn('Gagal load cookies:', e.message);
    return false;
  }
}

async function launchBrowser() {
  const headless = String(process.env.PUPPETEER_HEADLESS || 'true') === 'true';
  const browser = await puppeteer.launch({ headless, args: ['--no-sandbox','--disable-setuid-sandbox'] });
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(90000);
  page.setDefaultTimeout(90000);
  return { browser, page };
}

async function portalLogin(page) {
  const base = process.env.PORTAL_BASE_URL.replace(/\/$/,'') || 'https://portal.blokagung.net';
  const loginPath = process.env.PORTAL_LOGIN_PATH || '/login';
  const loginUrl = base + loginPath;
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
  // wait inputs - selectors based on portal HTML you provided
  await page.waitForSelector('input[name="username"]', { timeout: 30000 });
  await page.type('input[name="username"]', process.env.PORTAL_USERNAME, { delay: 30 });
  await page.type('input[name="password"]', process.env.PORTAL_PASSWORD, { delay: 30 });
  // click login
  await Promise.all([
    page.click('button[name="login"], button[type="submit"]'),
    page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 60000 }).catch(()=>{})
  ]);
  // save cookies after login
  await saveCookies(page);
}

async function ensureLoggedIn(page) {
  // try load cookies, go to dashboard, check if still logged in
  await loadCookies(page);
  // go to a page that requires auth (absensi input)
  const absensiUrl = process.env.PORTAL_BASE_URL.replace(/\/$/,'') + '/absensi/input';
  await page.goto(absensiUrl, { waitUntil: 'domcontentloaded' }).catch(()=>{});
  // If page contains login form, need to login
  const needsLogin = await page.$('input[name="username"], input#username, form[action*="login"]');
  if (needsLogin) {
    // perform full login flow
    await portalLogin(page);
    return true;
  }
  // otherwise ok
  // also try click anything to ensure page loaded table later
  return true;
}

async function openAbsensi(page, { unit='1', kelas='1', bagian='A', tanggal }) {
  // ensure page is at absensi input
  try {
    await page.goto(process.env.PORTAL_BASE_URL.replace(/\/$/,'') + '/absensi/input', { waitUntil: 'domcontentloaded' });
  } catch(e){}
  // Wait for form or selects
  await page.waitForSelector('form#formGetDataSiswa, select[name="unit"], select#kelas, select#bagian, input#date, input[name="date"]', { timeout: 60000 });
  // set filters if exist
  if (await page.$('select[name="unit"]')) await page.select('select[name="unit"]', String(unit));
  if (await page.$('select#kelas')) await page.select('select#kelas', String(kelas));
  if (await page.$('select#bagian')) await page.select('select#bagian', String(bagian));
  if (tanggal) {
    try { await page.$eval('input#date', (el,v)=>el.value=v, tanggal); } catch(e){}
    try { await page.$$eval('input[name="date"]', (els,v)=>els.forEach(el=>el.value=v), tanggal); } catch(e){}
  }
  // click submit/show
  const [submit] = await page.$x("//button[contains(., 'Submit') or contains(., 'Tampilkan') or contains(., 'Cari') or contains(., 'Show')]");
  if (submit) {
    await Promise.all([submit.click(), page.waitForSelector('table tbody tr', { timeout: 60000 }).catch(()=>{})]);
  } else {
    try { await page.$eval('form#formGetDataSiswa, form', f=>f.submit()); await page.waitForSelector('table tbody tr', { timeout: 60000 }).catch(()=>{}); } catch(e){}
  }
}

async function scrapeStudents(page) {
  try {
    const students = await page.$$eval('table tbody tr', rows => rows.map(r => {
      const tds = Array.from(r.querySelectorAll('td'));
      return {
        no_induk: (tds[1]?.innerText || '').trim(),
        nama: (tds[2]?.innerText || '').trim(),
        kamar: (tds[3]?.innerText || '').trim()
      };
    }).filter(s=>s.nama));
    return students;
  } catch(e){ return []; }
}

async function applyStatusesAndSave(page, students) {
  const rows = await page.$$('table tbody tr');
  for (let i=0;i<students.length;i++) {
    const s = students[i];
    const value = (s.status || 'H').toUpperCase();
    try {
      const sel = `input[type="radio"][name="${s.no_induk}"][value="${value}"]`;
      if (await page.$(sel)) {
        await page.click(sel);
      } else {
        const row = rows[i];
        if (row) {
          const el = await row.$(`input[type="radio"][value="${value}"]`);
          if (el) await el.click();
        }
      }
    } catch(e){}
  }
  const [saveBtn] = await page.$x("//button[contains(., 'Simpan') or contains(., 'Submit') or contains(., 'SIMPAN')]");
  if (saveBtn) {
    await Promise.all([saveBtn.click(), page.waitForTimeout(1500)]);
  } else {
    try {
      await page.$$eval('form', forms=>forms.forEach(f=>{ const h = f.querySelector('input[name="unit"], input[name="kls"]'); if(h) f.submit(); }));
      await page.waitForTimeout(1500);
    } catch(e){}
  }
}

async function sendToAppsScript(records, meta={}) {
  const url = process.env.APPSCRIPT_URL;
  if (!url) return;
  for (const r of records) {
    try {
      await fetch(url, {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify(Object.assign({ tanggal: meta.tanggal, kelas: meta.kelas, bagian: meta.bagian }, r))
      });
      await new Promise(res=>setTimeout(res, 120));
    } catch(e){ console.warn('send failed', e.message); }
  }
}

// API
app.get('/api/students', async (req, res) => {
  const { unit='1', kelas='1', bagian='A', tanggal } = req.query;
  if (!tanggal) return res.json({ ok:false, error:'tanggal required' });
  let browser;
  try {
    const { browser: b, page } = await launchBrowser();
    browser = b;
    // load cookies and ensure logged in
    await loadCookies(page);
    await ensureLoggedIn(page);
    // now open absensi and scrape
    await openAbsensi(page, { unit, kelas, bagian, tanggal });
    const students = await scrapeStudents(page);
    await saveCookies(page);
    await browser.close();
    res.json({ ok:true, students });
  } catch (e) {
    if (browser) await browser.close();
    res.json({ ok:false, error: e.message });
  }
});

app.post('/api/submit', async (req, res) => {
  const { unit='1', kelas, bagian, tanggal, students=[] } = req.body;
  if (!kelas || !bagian || !tanggal) return res.json({ ok:false, error:'param kurang' });
  let browser;
  try {
    const { browser: b, page } = await launchBrowser();
    browser = b;
    await loadCookies(page);
    await ensureLoggedIn(page);
    await openAbsensi(page, { unit, kelas, bagian, tanggal });
    const tidakHadir = students.filter(s=> (s.status||'H') !== 'H');
    await sendToAppsScript(tidakHadir, { tanggal, kelas, bagian });
    await applyStatusesAndSave(page, students);
    await saveCookies(page);
    await browser.close();
    res.json({ ok:true, summary:`Total: ${students.length}, Tidak Hadir: ${tidakHadir.length}` });
  } catch (e) {
    if (browser) await browser.close();
    res.json({ ok:false, error: e.message });
  }
});

app.get('/api/health', (_,res)=>res.json({ ok:true }));

app.get('/', (_,res)=>res.sendFile(path.join(__dirname, 'public', 'index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=>console.log(`Server listening on http://localhost:${PORT}`));
