import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import http from 'node:http';
import { createWeatherServer } from './serve.mjs';

const key = 'SYNTHETIC_WEATHER_TEST_ONLY';
const weather = { name: 'Lleida', main: { temp: 283.15, temp_min: 280.15, temp_max: 285.15 } };
async function withServer(fn, options = {}) {
    const calls = [];
    const server = createWeatherServer({
        keys: { OPENWEATHERMAP_API_KEY: key },
        fetcher: async target => {
            const url = new URL(target);
            assert.equal(url.origin, 'https://api.openweathermap.org');
            assert.equal(url.pathname, '/data/2.5/weather');
            assert.equal(url.searchParams.get('appid'), key);
            calls.push(url.searchParams.get('q'));
            return Response.json(weather);
        }, ...options
    });
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        assert.equal(server.address().address, '127.0.0.1');
        const origin = 'http://127.0.0.1:' + server.address().port;
        await fn(origin, calls, server);
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        assert.equal(server.listening, false);
    }
}
const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
test('the original page and all three public assets are served, with no external browser connection', async () => {
    await withServer(async origin => {
        for (const [route,file] of [['/','index.html'], ['/index.html','index.html'], ['/css/styles.css','css/styles.css'], ['/css/tailwind.min.css','css/tailwind.min.css'], ['/js/app.js','js/app.js']]) {
            const r = await fetch(origin+route);
            assert.equal(r.status,200);
            assert.equal(await r.text(),read(file));
            assert.match(r.headers.get('content-security-policy'), /connect-src 'self'/);
        }
        const head = await fetch(origin+'/js/app.js', {method:'HEAD'});
        assert.equal(head.status,200); assert.equal(await head.text(),'');
    });
});
test('private configuration, source server and traversal paths are unavailable', async () => {
    await withServer(async (origin,calls) => {
        for(const p of ['/gateway/.env.local','/gateway/.env.example','/gateway/gateway.mjs','/serve.mjs','/serve.test.mjs','/.git/config','/../gateway/.env.local','/%2e%2e/gateway/.env.local','/gateway%2f.env.local','/README.md']){
            const r=await fetch(origin+p); assert.equal(r.status,404);
        }
        assert.equal(calls.length,0);
    });
});
test('weather data is returned via the same-origin gateway, without the provider key', async () => {
    await withServer(async (origin,calls) => {
        const r=await fetch(origin+'/api/weather?q=Lleida,ES');
        assert.equal(r.status,200);
        const body=await r.text();
        assert.equal(body.includes(key),false);
        assert.deepEqual(JSON.parse(body),weather);
        assert.deepEqual(calls,['Lleida,ES']);
    });
});
test('invalid input, additional parameters and unrelated API endpoints are rejected', async () => {
    await withServer(async (origin,calls) => {
        for(const p of ['/api/weather?q=Lleida,X','/api/weather?q=Lleida,ES&appid=fake','/api/weather?q=Lleida,ES&q=Other,ES','/api/news?country=es&category=general']){
            assert.equal((await fetch(origin+p)).status,400);
        }
        assert.equal((await fetch(origin+'/api/weather?q=Lleida,ES',{method:'POST'})).status,405);
        assert.equal(calls.length,0);
    });
});
test('cross-origin browser calls and foreign Host headers are rejected', async () => {
    await withServer(async (origin,calls,server) => {
        assert.equal((await fetch(origin+'/api/weather?q=Lleida,ES',{headers:{Origin:'https://example.invalid'}})).status,403);
        const status=await new Promise((resolve,reject)=>{
            const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:'/api/weather?q=Lleida,ES',headers:{Host:'example.invalid'}},res=>{res.resume();resolve(res.statusCode);});
            req.on('error',reject);req.end();
        });
        assert.equal(status,403);assert.equal(calls.length,0);
    });
});
test('no configured key returns 503 without reaching a provider', async () => {
    await withServer(async (origin,calls) => {
        assert.equal((await fetch(origin+'/api/weather?q=Lleida,ES')).status,503);
        assert.equal(calls.length,0);
    },{keys:{OPENWEATHERMAP_API_KEY:''}});
});
test('provider failures and unexpected payloads are contained', async () => {
    for(const response of [new Response('not json',{status:200}),Response.json({error:key},{status:401}),Response.json({name:key,main:weather.main})]){
        await withServer(async origin=>{
            const r=await fetch(origin+'/api/weather?q=Lleida,ES');assert.equal(r.status,502);assert.equal((await r.text()).includes(key),false);
        },{fetcher:async()=>response});
    }
});
test('request quota is enforced without extra provider requests', async () => {
    await withServer(async (origin,calls)=>{
        assert.equal((await fetch(origin+'/api/weather?q=Lleida,ES')).status,200);
        assert.equal((await fetch(origin+'/api/weather?q=Lleida,ES')).status,429);
        assert.equal(calls.length,1);
    },{maxRequests:1});
});
test('the legacy browser logic invokes the local route, renders success and handles failure', async () => {
    await withServer(async (origin,calls)=>{
        let shown=null,error=null,cleared=0,spinners=0;
        const src=read('js/app.js');
        assert.doesNotMatch(src,/api\.openweathermap\.org|\b[a-f0-9]{32}\b|\bappid\s*[:=]/i);
        const ctx=vm.createContext({document:{querySelector:()=>({})},window:{addEventListener:()=>{}},URLSearchParams,fetch:async(url,opts)=>{
            assert.ok(url.startsWith('/api/weather?'));assert.ok(!url.includes(key));return fetch(origin+url,opts);
        }});
        new vm.Script(src).runInContext(ctx);
        ctx.Spinner=()=>spinners++;
        ctx.limpiarHTML=()=>cleared++;
        ctx.mostrarClima=data=>shown=data;
        ctx.mostrarError=message=>error=message;
        await ctx.consultarAPI('Lleida','ES');assert.equal(shown.name,'Lleida');assert.equal(error,null);
        shown=null;await ctx.consultarAPI('Lleida','X');assert.equal(shown,null);assert.equal(typeof error,'string');
        assert.equal(cleared,2);assert.equal(spinners,2);assert.deepEqual(calls,['Lleida,ES']);
    });
});
