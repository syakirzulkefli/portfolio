const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
function load(relative,overrides={}){
 const filename=path.resolve(__dirname,'..',relative);const mod={exports:{}};
 const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const requireModule=id=>{if(Object.hasOwn(overrides,id))return overrides[id];if(id.startsWith('.')){const base=path.resolve(path.dirname(filename),id);return load(path.relative(path.resolve(__dirname,'..'),['.ts','.tsx'].map(ext=>base+ext).find(fs.existsSync)),overrides);}return require(id);};
 new Function('require','module','exports',compiled)(requireModule,mod,mod.exports);return mod.exports;
}
test('signed-out note links go directly to the credential login and preserve the browse destination',async()=>{
 const page=load('app/notes/page.tsx',{
  'next/navigation':{redirect:url=>{const error=new Error('Redirect');error.url=url;throw error;}},
  './workspace/Notebook':{__esModule:true,default:()=>null},
  './admin/supabase.server':{getAdminSession:async()=>({ok:false,reason:'unauthenticated'})},
 }).default;
 await assert.rejects(()=>page({searchParams:Promise.resolve({tab:'pinned',note:'some-note',q:'SELECT *'})}),error=>{
  const url=new URL(error.url,'https://example.com');assert.equal(url.pathname,'/login');assert.equal(url.searchParams.get('next'),'/notes?tab=pinned&note=some-note&q=SELECT+*');return true;
 });
});
test('an authenticated owner still opens the selected note directly',async()=>{
 const Notebook=()=>null;const page=load('app/notes/page.tsx',{
  'next/navigation':{redirect:()=>{throw new Error('Unexpected redirect');}},'./workspace/Notebook':{__esModule:true,default:Notebook},
  './admin/supabase.server':{getAdminSession:async()=>({ok:true,user:{id:'owner'}})},
 }).default;
 const result=await page({searchParams:Promise.resolve({note:'selected'})});assert.equal(result.type,Notebook);assert.equal(result.props.initialNoteId,'selected');assert.equal(result.props.userId,'owner');
});
test('legacy note HTML cannot execute scripts, event handlers or active embedded content',()=>{
 const {sanitizeNoteHtml}=load('app/notes/sanitize-html.ts');
 const safe=sanitizeNoteHtml('<p>Hello<script>alert(1)</script><img src="https://example.com/image.png" onerror="alert(1)"><a href="java&#x73;cript:alert(1)">bad</a><svg onload="alert(2)"></svg><iframe srcdoc="<script>alert(3)</script>"></iframe></p>');
 assert.ok(safe.includes('Hello'));assert.ok(safe.includes('https://example.com/image.png'));assert.doesNotMatch(safe,/<script|onerror|onload|javascript:|<svg|<iframe|srcdoc/i);
});
test('HTML sanitizing preserves text, highlights, lists, code and safe links while removing unsafe styles',()=>{
 const {sanitizeNoteHtml}=load('app/notes/sanitize-html.ts');
 const safe=sanitizeNoteHtml('<p style="color:#123456;position:fixed;background:url(https://evil.example/)"><mark data-color="#6600ff" style="background-color:#6600ff">Keep</mark></p><ol><li>One</li></ol><pre><code class="language-sql">SELECT &lt;tag&gt;</code></pre><a href="/notes?note=other" target="_blank">Link</a>');
 assert.match(safe,/background-color:#6600ff/);assert.match(safe,/color:#123456/);assert.match(safe,/<ol><li>One<\/li><\/ol>/);assert.match(safe,/language-sql/);assert.match(safe,/SELECT &#x3C;tag>|SELECT &lt;tag&gt;|SELECT &#x3C;tag&#x3E;/);assert.match(safe,/noopener noreferrer/);assert.doesNotMatch(safe,/position:|url\(/);
});
test('note images allow raster data and block HTML or SVG data URLs',()=>{
 const {sanitizeNoteHtml}=load('app/notes/sanitize-html.ts');
 assert.match(sanitizeNoteHtml('<img src="data:image/png;base64,aGVsbG8=">'),/data:image\/png/);
 for(const src of ['data:image/svg+xml;base64,aGVsbG8=','data:text/html;base64,aGVsbG8=','javascript:alert(1)'])assert.doesNotMatch(sanitizeNoteHtml(`<img src="${src}">`),/src=/);
});
const {NextRequest}=require('next/server');
test('private routes have no-store, clickjacking and referrer protections',()=>{
 const {middleware}=load('middleware.ts');const response=middleware(new NextRequest('https://example.com/notes'));
 assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-frame-options'),'DENY');assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('referrer-policy'),'same-origin');assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(response.headers.get('strict-transport-security'),/max-age=31536000/);
});
test('native sign-in pages preserve their form origin and accept same-origin password posts',()=>{
 const {middleware}=load('middleware.ts');
 for (const origin of ['http://localhost:33333','https://syakir.dev']) {
  const page=middleware(new NextRequest(`${origin}/login`));
  assert.equal(page.headers.get('referrer-policy'),'same-origin');
  for(const action of ['signin','update']) {
   const response=middleware(new NextRequest(`${origin}/api/auth/password/${action}`,{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'}}));
   assert.equal(response.status,200);assert.equal(response.headers.get('location'),null);
  }
 }
});
test('opaque or cross-site form origins remain blocked and return to the login UI without reflecting credentials',()=>{
 const {middleware}=load('middleware.ts');
 for(const origin of ['null','https://evil.example']) {
  const response=middleware(new NextRequest('https://syakir.dev/api/auth/password/signin',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:'email=private&password=secret&next=https://evil.example'}));
  assert.equal(response.status,303);assert.equal(response.headers.get('location'),'https://syakir.dev/login?error=forbidden_origin');
  const json=middleware(new NextRequest('https://syakir.dev/api/auth/password/signin',{method:'POST',headers:{origin,'content-type':'application/json'}}));assert.equal(json.status,403);
 }
 const metadata=middleware(new NextRequest('https://syakir.dev/api/auth/password/signin',{method:'POST',headers:{origin:'https://syakir.dev','sec-fetch-site':'cross-site','content-type':'application/json'}}));assert.equal(metadata.status,403);
});
test('cross-site API writes are rejected while normal same-origin requests keep working',()=>{
 const {middleware}=load('middleware.ts');
 const blocked=middleware(new NextRequest('https://example.com/api/auth/password/signin',{method:'POST',headers:{origin:'https://evil.example'}}));assert.equal(blocked.status,403);
 const accepted=middleware(new NextRequest('https://example.com/api/auth/password/signin',{method:'POST',headers:{origin:'https://example.com'}}));assert.equal(accepted.status,200);
 const publicPage=middleware(new NextRequest('http://localhost:33333/'));assert.equal(publicPage.headers.get('cache-control'),null);assert.equal(publicPage.headers.get('strict-transport-security'),null);
});
test('the Drive image proxy refuses HTML and SVG responses served from the app origin',async()=>{
 const {GET}=load('app/api/drive-image/[id]/route.ts');const previous=global.fetch;
 try{for(const type of ['text/html','image/svg+xml','application/octet-stream']){global.fetch=async()=>new Response('<script>bad</script>',{headers:{'content-type':type}});const response=await GET(new Request('https://example.com'),{params:Promise.resolve({id:'valid_drive_id_123'})});assert.equal(response.status,415);}}finally{global.fetch=previous;}
});
test('the Drive image proxy keeps working for raster images and enforces a byte limit',async()=>{
 const {GET}=load('app/api/drive-image/[id]/route.ts');const previous=global.fetch;
 try{
  global.fetch=async()=>new Response(new Uint8Array([137,80,78,71]),{headers:{'content-type':'image/png'}});
  const good=await GET(new Request('https://example.com'),{params:Promise.resolve({id:'valid_drive_id_123'})});assert.equal(good.status,200);assert.equal(good.headers.get('x-content-type-options'),'nosniff');assert.equal((await good.arrayBuffer()).byteLength,4);
  global.fetch=async()=>new Response(new Uint8Array(10*1024*1024+1),{headers:{'content-type':'image/png'}});
  assert.equal((await GET(new Request('https://example.com'),{params:Promise.resolve({id:'valid_drive_id_123'})})).status,413);
 }finally{global.fetch=previous;}
});
