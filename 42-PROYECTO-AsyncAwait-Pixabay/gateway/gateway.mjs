import { readFileSync, mkdirSync, readdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const envNames = ['OPENWEATHERMAP_API_KEY', 'NEWSAPI_API_KEY', 'PIXABAY_API_KEY'];
const countries = /^[A-Z]{2}$/;
const categories = new Set(['business','entertainment','general','health','science','sports','technology']);
const LIMIT = 2 * 1024 * 1024;
const configFile = fileURLToPath(new URL('./.env.local', import.meta.url));
const defaultCacheDir = fileURLToPath(new URL('./.cache/', import.meta.url));
const CACHE_TTL = 24 * 60 * 60 * 1000;
const CACHE_CAPACITY = 128;

export function readGatewayKeys() {
  let local = {};
  try { local = parseEnv(readFileSync(configFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('No se pudo leer la configuración local del intermediario.'); }
  return Object.fromEntries(envNames.map(name => [name, String(process.env[name] || local[name] || '').trim()]));
}

const cleanText = (value, max = 500) => typeof value === 'string' ? value.slice(0, max) : '';
const safeURL = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};
function exactParams(params, names) {
  return [...params.keys()].every(key => names.includes(key)) && names.every(key => params.getAll(key).length <= 1);
}
function getProvider(app, url, keys) {
  const params = url.searchParams;
  if (app === 'clima' && url.pathname === '/api/weather' && exactParams(params, ['q'])) {
    const q = params.get('q') || '';
    const match = /^([\p{L}\p{M}\d][\p{L}\p{M}\d .'\-]{0,79}),([A-Za-z]{2})$/u.exec(q.trim());
    if (!match || !countries.test(match[2].toUpperCase())) return null;
    const target = new URL('https://api.openweathermap.org/data/2.5/weather');
    target.searchParams.set('q', match[1] + ',' + match[2].toUpperCase());
    target.searchParams.set('appid', keys.OPENWEATHERMAP_API_KEY || '');
    return { target, key: keys.OPENWEATHERMAP_API_KEY, headers: {},
      project(data) {
        const { temp, temp_max, temp_min } = data.main || {};
        if (![temp,temp_max,temp_min].every(Number.isFinite) || typeof data.name !== 'string') throw Error('shape');
        return { name: cleanText(data.name, 100), main: { temp, temp_max, temp_min } };
      }
    };
  }
  if (app === 'noticias' && url.pathname === '/api/news' && exactParams(params,['country','category'])) {
    const country = params.get('country');
    const category = params.get('category');
    if (country !== 'gb' || !categories.has(category)) return null;
    const target = new URL('https://newsapi.org/v2/top-headlines');
    target.searchParams.set('country', country);
    target.searchParams.set('category', category);
    target.searchParams.set('pageSize', '20');
    return { target, key: keys.NEWSAPI_API_KEY, headers: { 'X-Api-Key': keys.NEWSAPI_API_KEY || '' },
      project(data) {
        if (!Array.isArray(data.articles)) throw Error('shape');
        return { articles: data.articles.slice(0,20).map(a => ({
          title: cleanText(a?.title), description: cleanText(a?.description, 1500),
          source: {name: cleanText(a?.source?.name,100)}, url: safeURL(a?.url), urlToImage: safeURL(a?.urlToImage)
        })) };
      }
    };
  }
  if (app === 'pixabay' && url.pathname === '/api/images' && exactParams(params,['q','per_page','page'])) {
    const q = (params.get('q') || '').trim();
    const page = params.get('page');
    if (!q || q.length > 100 || /[\u0000-\u001f\u007f]/u.test(q) ||
        params.get('per_page') !== '30' || !/^(?:[1-9]|1[0-7])$/.test(page || '')) return null;
    const target = new URL('https://pixabay.com/api/');
    for (const [k,v] of Object.entries({q,per_page:'30',page,image_type:'photo',safesearch:'true',key:keys.PIXABAY_API_KEY || ''})) target.searchParams.set(k,v);
    return { target, key: keys.PIXABAY_API_KEY, headers: {},
      project(data) {
        if (!Array.isArray(data.hits) || !Number.isSafeInteger(data.totalHits) || data.totalHits < 0) throw Error('shape');
        return { totalHits: Math.min(data.totalHits,500), hits: data.hits.slice(0,30).filter(h => Number.isSafeInteger(h?.id)).map(h => ({
          id:h.id, tags:cleanText(h.tags), previewURL:safeURL(h.previewURL), largeImageURL:safeURL(h.largeImageURL), pageURL:safeURL(h.pageURL),
          likes:Number.isFinite(h.likes)?h.likes:0, views:Number.isFinite(h.views)?h.views:0
        })) };
      }
    };
  }
  return null;
}
async function boundedJSON(response) {
  if (!response.ok || !(response.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
    await response.body?.cancel().catch(() => {});
    throw Error('upstream');
  }
  const length = Number(response.headers.get('content-length'));
  if (length > LIMIT) { await response.body?.cancel().catch(() => {}); throw Error('size'); }
  if (!response.body) throw Error('empty');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) throw Error('size');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { await reader.cancel().catch(() => {}); }
}

function pixabayCache(dir, now) {
  function file(id) { return join(dir, id + '.json'); }
  function lookup(id) {
    try {
      const row = JSON.parse(readFileSync(file(id),'utf8'));
      if (Number.isFinite(row.created) && now()-row.created >= 0 && now()-row.created < CACHE_TTL) return row.result;
      unlinkSync(file(id));
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Cache unavailable');
    }
    return null;
  }
  function available() {
    mkdirSync(dir,{recursive:true});
    let used = 0;
    for (const name of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      if (lookup(name.slice(0,-5))) used++;
    }
    return used < CACHE_CAPACITY;
  }
  function save(id,result) {
    const tmp = join(dir, id + '.' + randomUUID() + '.tmp');
    try {
      writeFileSync(tmp,JSON.stringify({created:now(),result}),{encoding:'utf8',flag:'wx'});
      renameSync(tmp,file(id));
    } finally {try {unlinkSync(tmp);} catch(error) {if(error.code!=='ENOENT')throw error;}}
  }
  return { lookup, available, save };
}

export function createGateway(app, {keys = readGatewayKeys(), fetcher = globalThis.fetch, now = Date.now, maxRequests = 20, cacheDir = defaultCacheDir} = {}) {
  if (!['clima','noticias','pixabay'].includes(app)) throw Error('Aplicación no admitida');
  let windowStart = now(), count = 0, active = 0;
  const cache = app === 'pixabay' ? pixabayCache(cacheDir, now) : null;
  const pending = new Set();
  const json = (res,status,value) => {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
    res.end(JSON.stringify(value));
  };
  return async (req,res,next) => {
    if (!req.url?.startsWith('/api/')) return next ? next() : json(res,404,{error:'No encontrado'});
    const host = req.headers.host || '';
    const origin = req.headers.origin;
    const fetchSite = req.headers['sec-fetch-site'];
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host) ||
        (origin && origin !== 'http://' + host) ||
        (fetchSite && !['same-origin','none'].includes(fetchSite))) return json(res,403,{error:'Origen no permitido'});
    if (req.method !== 'GET') return json(res,405,{error:'Método no permitido'});
    if (req.url.length > 1024) return json(res,400,{error:'Consulta no válida'});
    let url;
    try { url = new URL(req.url,'http://' + host); } catch { return json(res,400,{error:'Consulta no válida'}); }
    const route = getProvider(app,url,keys);
    if (!route) return json(res,400,{error:'Consulta no válida'});
    if (!route.key) return json(res,503,{error:'Servicio sin configurar'});
    let cacheId;
    if (cache) {
      cacheId = createHash('sha256').update(JSON.stringify([route.target.searchParams.get('q'),route.target.searchParams.get('page')])).digest('hex');
      try {
        const cached = cache.lookup(cacheId);
        if (cached) return json(res,200,cached);
        if (pending.has(cacheId) || !cache.available()) return json(res,429,{error:'Capacidad de consultas alcanzada'});
      } catch {return json(res,503,{error:'Almacenamiento local no disponible'});}
    }
    const time = now();
    if (time-windowStart >= 60000) {windowStart=time;count=0;}
    if (count >= maxRequests || active >= 2) return json(res,429,{error:'Demasiadas consultas'});
    count++; active++;
    if (cacheId) pending.add(cacheId);
    try {
      const response = await fetcher(route.target, {method:'GET',headers:{Accept:'application/json',...route.headers},redirect:'error',signal:AbortSignal.timeout(10000)});
      const result = route.project(await boundedJSON(response));
      if (JSON.stringify(result).includes(route.key)) throw Error('Unexpected provider response');
      if (cacheId) cache.save(cacheId,result);
      return json(res,200,result);
    } catch { return json(res,502,{error:'Servicio externo no disponible'}); }
    finally { active--; if(cacheId) pending.delete(cacheId); }
  };
}

export function gatewayPlugin(app, options) {
  const middleware = createGateway(app,options);
  return {
    name:'local-api-gateway-' + app,
    configureServer(server) { server.middlewares.use(middleware); },
    configurePreviewServer(server) { server.middlewares.use(middleware); }
  };
}
