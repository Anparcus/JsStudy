import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {createPixabayServer} from './serve.mjs';

const key='SYNTHETIC_PIXABAY_TEST_ONLY';
const hit={id:123,tags:'flower <example>',likes:7,views:21,previewURL:'https://cdn.pixabay.com/photo/test.jpg',pageURL:'https://pixabay.com/photos/test-123/',largeImageURL:'https://pixabay.com/get/test.jpg'};
const data={totalHits:61,hits:[hit]};
const root=path.dirname(fileURLToPath(import.meta.url));
const read=f=>fs.readFileSync(path.join(root,f),'utf8');

async function withServer(fn,options={}){
    const calls=[];
    const cacheDir=fs.mkdtempSync(path.join(root,'.test-cache-'));
    const server=createPixabayServer({
        keys:{PIXABAY_API_KEY:key},
        cacheDir,
        fetcher:async target=>{
            const u=new URL(target);
            assert.equal(u.origin,'https://pixabay.com');
            assert.equal(u.pathname,'/api/');
            assert.equal(u.searchParams.get('key'),key);
            assert.equal(u.searchParams.get('per_page'),'30');
            assert.equal(u.searchParams.get('safesearch'),'true');
            assert.equal(u.searchParams.get('image_type'),'photo');
            calls.push([u.searchParams.get('q'),u.searchParams.get('page')]);
            return Response.json(data);
        },...options
    });
    try{
        await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
        assert.equal(server.address().address,'127.0.0.1');
        await fn('http://127.0.0.1:'+server.address().port,calls,server);
    }finally{
        server.closeAllConnections();
        await new Promise(resolve=>server.close(resolve));
        assert.equal(server.listening,false);
        fs.rmSync(cacheDir,{recursive:true,force:true});
    }
}
const query='/api/images?q=flowers&per_page=30&page=1';

test('page and original public assets; CSP restricts API connections',async()=>{
    await withServer(async origin=>{
        for(const [route,file] of [['/','index.html'],['/index.html','index.html'],['/css/custom.css','css/custom.css'],['/css/tailwind.min.css','css/tailwind.min.css'],['/js/app.js','js/app.js']]){
            const r=await fetch(origin+route);
            assert.equal(r.status,200);assert.equal(await r.text(),read(file));
            assert.match(r.headers.get('content-security-policy'),/connect-src 'self'/);
        }
    });
});
test('private configuration and arbitrary files are not served',async()=>{
    await withServer(async(origin,calls)=>{
        for(const p of ['/gateway/.env.local','/gateway/.env.example','/gateway/gateway.mjs','/serve.mjs','/serve.test.mjs','/.git/config','/README.md','/%2e%2e/gateway/.env.local']){
            assert.equal((await fetch(origin+p)).status,404);
        }
        assert.equal(calls.length,0);
    });
});
test('search returns projected data, no key, and caches repeated requests',async()=>{
    await withServer(async(origin,calls)=>{
        for(let i=0;i<2;i++){
            const r=await fetch(origin+query);
            assert.equal(r.status,200);
            const text=await r.text();
            assert.ok(!text.includes(key));assert.deepEqual(JSON.parse(text),data);
        }
        assert.deepEqual(calls,[['flowers','1']]);
        assert.equal((await fetch(origin+query.replace('page=1','page=2'))).status,200);
        assert.deepEqual(calls,[['flowers','1'],['flowers','2']]);
    });
});
test('invalid input, page limits, extraneous parameters and methods are rejected',async()=>{
    await withServer(async(origin,calls)=>{
        for(const p of ['/api/images?q=&per_page=30&page=1','/api/images?q=x&per_page=40&page=1','/api/images?q=x&per_page=30&page=18',query+'&key=foo',query+'&page=2','/api/weather?q=Lleida,ES']){
            assert.equal((await fetch(origin+p)).status,400);
        }
        assert.equal((await fetch(origin+query,{method:'POST'})).status,405);assert.equal(calls.length,0);
    });
});
test('foreign Origin and Host rejected',async()=>{
    await withServer(async(origin,calls,server)=>{
        assert.equal((await fetch(origin+query,{headers:{Origin:'https://example.invalid'}})).status,403);
        const status=await new Promise((resolve,reject)=>{
            const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:query,headers:{Host:'example.invalid'}},res=>{res.resume();resolve(res.statusCode)});
            req.on('error',reject);req.end();
        });
        assert.equal(status,403);assert.equal(calls.length,0);
    });
});
test('missing key fails closed',async()=>{
    await withServer(async(origin,calls)=>{
        assert.equal((await fetch(origin+query)).status,503);assert.equal(calls.length,0);
    },{keys:{PIXABAY_API_KEY:''}});
});
test('provider errors and malformed data are contained',async()=>{
    for(const response of [new Response('not json'),Response.json({error:key},{status:401}),Response.json({totalHits:-1,hits:[]})]){
        await withServer(async origin=>{
            const r=await fetch(origin+query);
            assert.equal(r.status,502);assert.ok(!(await r.text()).includes(key));
        },{fetcher:async()=>response});
    }
});
test('frontend performs local search, pagination, attribution, new query reset and blocks unsafe URLs',async()=>{
    await withServer(async(origin,calls)=>{
        const dom={};
        class Element {
            constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.textContent='';this.classList={add:(...args)=>{this.className=args.join(' ')}};}
            appendChild(x){if(x.tagName==='fragment')this.children.push(...x.children);else this.children.push(x);return x;}
            replaceChildren(){this.children=[];}
            setAttribute(n,v){this.attributes[n]=v;}
            addEventListener(){}
            remove(){}
        }
        for(const id of ['#resultado','#formulario','#paginacion','#termino'])dom[id]=new Element(id);
        const document={querySelector:s=>dom[s]||null,createElement:t=>new Element(t),createDocumentFragment:()=>new Element('fragment')};
        const requests=[];
        const ctx=vm.createContext({document,window:{},URL,URLSearchParams,setTimeout:()=>{},fetch:async(url,opts)=>{
            assert.ok(url.startsWith('/api/images?'));assert.ok(!url.includes(key));requests.push(url);
            return fetch(origin+url,opts);
        }});
        const src=read('js/app.js');
        assert.doesNotMatch(src,/pixabay\.com\/api|\b\d{5,}-[a-f0-9]{12,}\b|innerHTML/i);
        new vm.Script(src).runInContext(ctx);
        const e={preventDefault(){}};
        dom['#termino'].value='flowers';
        await ctx.validarFormulario(e);
        assert.equal(dom['#resultado'].children.length,1);
        const card=dom['#resultado'].children[0].children[0];
        assert.equal(card.children[0].src,hit.previewURL);
        assert.equal(card.children[1].children[2].href,hit.pageURL);
        assert.equal(card.children[1].children[2].textContent,'Ver en Pixabay');
        assert.equal(dom['#paginacion'].children.length,3);
        await dom['#paginacion'].children[1].onclick(e);
        assert.deepEqual(calls,[['flowers','1'],['flowers','2']]);
        dom['#termino'].value='forest';
        await ctx.validarFormulario(e);
        assert.deepEqual(calls[2],['forest','1']);
        ctx.mostrarImagenes([{...hit,previewURL:'https://example.invalid/track.jpg'},{...hit,pageURL:'javascript:alert(1)'}]);
        assert.equal(dom['#resultado'].children.length,1);
        assert.equal(dom['#resultado'].children[0].textContent,'No se encontraron imágenes.');
        dom['#termino'].value='';
        const before=requests.length;
        await ctx.validarFormulario(e);
        assert.equal(requests.length,before);
    });
});
