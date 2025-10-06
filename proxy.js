// proxy.js — RSS → JSON proxy for Expo Web (CORS enabled)
const express = require('express');
const cors = require('cors');
const { XMLParser } = require('fast-xml-parser');

const app = express();
app.use(cors());
app.use(express.json());

// Use global fetch if present (Node ≥18); otherwise dynamically import node-fetch (v3 ESM)
async function getFetch() {
  if (typeof fetch === 'function') return fetch;
  const { default: fetchFn } = await import('node-fetch');
  return fetchFn;
}

app.get('/', (_req, res) => {
  res.send('Proxy is up. Try /news?src=bbc or /news?src=reuters or /news?src=npr');
});

const SOURCES = {
  bbc:     'https://feeds.bbci.co.uk/news/world/rss.xml',
  reuters: 'https://www.reuters.com/world/rss',
  npr:     'https://feeds.npr.org/1001/rss.xml',
};

app.get('/news', async (req, res) => {
  try {
    const src = String((req.query.src || 'bbc')).toLowerCase();
    const url = SOURCES[src] || SOURCES.bbc;

    const _fetch = await getFetch();
    const r = await _fetch(url);
    if (!r.ok) throw new Error(`Upstream HTTP ${r.status}`);

    const xml = await r.text();
    const parser = new XMLParser({ ignoreAttributes: false });
    const obj = parser.parse(xml);

    const items =
      (obj?.rss?.channel?.item || obj?.feed?.entry || []).map(it => ({
        title: it?.title?.['#text'] || it?.title || '',
        link: it?.link?.href || it?.link || '',
        pubDate: it?.pubDate || it?.updated || ''
      }));

    res.json({ source: src, items: items.slice(0, 10) });
  } catch (e) {
    console.error('NEWS ERROR:', e);
    res.status(500).json({ error: String(e.message || e) });
  }
});

const PORT = 3000;
app.listen(PORT, '127.0.0.1', () =>
  console.log(`Proxy running at http://localhost:${PORT}`)
);
