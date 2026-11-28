const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
function load(relative,overrides={}){
 const filename=path.resolve(__dirname,'..',relative);
 const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const mod={exports:{}};
 const requireModule=id=>{
  if(Object.hasOwn(overrides,id))return overrides[id];
  if(id.startsWith('.')){const base=path.resolve(path.dirname(filename),id);const file=['.ts','.tsx'].map(ext=>base+ext).find(fs.existsSync);return load(path.relative(path.resolve(__dirname,'..'),file),overrides);}
  return require(id);
 };
 new Function('require','module','exports',compiled)(requireModule,mod,mod.exports);return mod.exports;
}
const config={supabaseUrl:'https://supabase.example',anonKey:'public-test-key'};
const owner={id:'owner-uuid',email:'owner@example.com'};
const session={ok:true,user:owner,config,accessToken:'owner-test-token'};
const shared=load('app/api/auth/shared.ts');
function signIn(access={ok:true,user:owner}){
 return load('app/api/auth/password/signin/route.ts',{'../../shared':{...shared,getSupabaseConfig:()=>config,ensureOwnerAccess:async()=>access},'../../owner':{isNotesOwnerEmail:email=>email===owner.email}});
}
function update(sessionValue=session){return load('app/api/auth/password/update/route.ts',{'../../../../notes/admin/supabase.server':{getAdminSession:async()=>sessionValue}});}
const nativeForm=(fields,endpoint='signin')=>new Request(`http://localhost:33333/api/auth/password/${endpoint}`,{method:'POST',body:new URLSearchParams(fields)});
const jsonRequest=(fields,endpoint='signin')=>new Request(`http://localhost:33333/api/auth/password/${endpoint}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(fields)});
const credentials={email:owner.email,password:'test-password',next:'/notes?tab=pinned'};
test('native password form signs in, preserves password whitespace and sets HttpOnly session cookies',async()=>{
 const previous=global.fetch;let sent;
 try{
  global.fetch=async(url,options)=>{assert.equal(url,'https://supabase.example/auth/v1/token?grant_type=password');sent=JSON.parse(options.body);return Response.json({access_token:'test-access',refresh_token:'test-refresh'});};
  const response=await signIn().POST(nativeForm({...credentials,email:' OWNER@example.com ',password:' test-password '}));
  assert.equal(response.status,303);assert.equal(response.headers.get('location'),'http://localhost:33333/notes?tab=pinned');assert.deepEqual(sent,{email:owner.email,password:' test-password '});
  const cookies=response.headers.get('set-cookie');assert.match(cookies,/sb-access-token=test-access/);assert.match(cookies,/sb-refresh-token=test-refresh/);assert.match(cookies,/HttpOnly/);assert.match(cookies,/SameSite=lax/i);
 }finally{global.fetch=previous;}
});
test('password JSON clients keep the existing response contract',async()=>{
 const previous=global.fetch;try{global.fetch=async()=>Response.json({access_token:'test-access',refresh_token:'test-refresh'});const response=await signIn().POST(jsonRequest(credentials));assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true,next:credentials.next});}finally{global.fetch=previous;}
});
test('unknown users and non-admin accounts cannot obtain a notes session',async()=>{
 const previous=global.fetch;let calls=0;try{
  global.fetch=async()=>{calls++;return Response.json({access_token:'test-access',refresh_token:'test-refresh'});};
  const outsider=await signIn().POST(jsonRequest({...credentials,email:'outsider@example.com'}));assert.equal(outsider.status,403);assert.equal(calls,0);assert.equal(outsider.headers.get('set-cookie'),null);
  const denied=await signIn({ok:false,error:'forbidden'}).POST(jsonRequest(credentials));assert.equal(denied.status,403);assert.equal(denied.headers.get('set-cookie'),null);
 }finally{global.fetch=previous;}
});
test('incorrect password redirects native forms to an actionable error without exposing credentials',async()=>{
 const previous=global.fetch;try{
  global.fetch=async()=>Response.json({msg:'Invalid login credentials'},{status:400});
  const response=await signIn().POST(nativeForm(credentials));const location=new URL(response.headers.get('location'));
  assert.equal(response.status,303);assert.equal(location.pathname,'/login');assert.equal(location.searchParams.get('error'),'invalid_credentials');assert.equal(location.searchParams.get('next'),credentials.next);assert.ok(!location.href.includes(credentials.password));assert.equal(response.headers.get('set-cookie'),null);
  const json=await signIn().POST(jsonRequest(credentials));assert.equal(json.status,401);
 }finally{global.fetch=previous;}
});
test('password sign-in rejects malformed bodies and handles provider outages',async()=>{
 const previous=global.fetch;try{
  for(const body of ['null','[]','bad-json']){const response=await signIn().POST(new Request('http://localhost:33333/api/auth/password/signin',{method:'POST',headers:{'content-type':'application/json'},body}));assert.equal(response.status,400);}
  global.fetch=async()=>{throw new Error('Offline');};const response=await signIn().POST(jsonRequest(credentials));assert.equal(response.status,503);assert.equal(response.headers.get('set-cookie'),null);
 }finally{global.fetch=previous;}
});
test('auth return destinations stay internal and preserve valid note URLs',()=>{
 const {safeAuthNext}=load('app/api/auth/redirect.ts');
 for(const value of [null,{},'https://evil.example','//evil.example','/\\evil.example','/\nevil'])assert.equal(safeAuthNext(value),'/notes');
 assert.equal(safeAuthNext('/notes?tab=pinned&note=abc'),'/notes?tab=pinned&note=abc');
 assert.equal(safeAuthNext('/login?mode=password&next=%2Fnotes'),'/login?mode=password&next=%2Fnotes');
});
test('setting a password updates only the authenticated existing owner account',async()=>{
 const previous=global.fetch;let call;try{
  global.fetch=async(url,options)=>{call={url,...options};return Response.json({id:owner.id});};
  const response=await update().POST(nativeForm({email:'ignored@example.com',password:' chosen password ',confirmPassword:' chosen password ',next:credentials.next},'update'));
  assert.equal(response.status,303);const destination=new URL(response.headers.get('location'));assert.equal(destination.pathname,'/login');assert.equal(destination.searchParams.get('password'),'updated');assert.equal(destination.searchParams.get('next'),credentials.next);
  assert.equal(call.url,'https://supabase.example/auth/v1/user');assert.equal(call.method,'PUT');assert.equal(call.headers.authorization,'Bearer owner-test-token');assert.deepEqual(JSON.parse(call.body),{password:' chosen password '});assert.ok(!destination.href.includes('chosen'));
 }finally{global.fetch=previous;}
});
test('password setup requires an owner session, matching passwords and same-origin form submission',async()=>{
 const previous=global.fetch;let calls=0;try{
  global.fetch=async()=>{calls++;throw new Error('Unexpected request');};
  const fields={password:'test-password',confirmPassword:'test-password'};
  assert.equal((await update({ok:false,reason:'unauthenticated'}).POST(jsonRequest(fields,'update'))).status,401);
  assert.equal((await update({ok:false,reason:'forbidden'}).POST(jsonRequest(fields,'update'))).status,403);
  assert.equal((await update().POST(jsonRequest({...fields,password:'short',confirmPassword:'short'},'update'))).status,400);
  assert.equal((await update().POST(jsonRequest({...fields,confirmPassword:'different'},'update'))).status,400);
  const crossSite=new Request('http://localhost:33333/api/auth/password/update',{method:'POST',headers:{origin:'https://elsewhere.example','content-type':'application/json'},body:JSON.stringify(fields)});
  assert.equal((await update().POST(crossSite)).status,403);assert.equal(calls,0);
 }finally{global.fetch=previous;}
});
test('Supabase password policy and reauthentication failures remain visible',async()=>{
 const previous=global.fetch;try{
  const fields={password:'test-password',confirmPassword:'test-password'};
  for(const [code,expected,status] of [['weak_password','invalid_password',400],['same_password','same_password',400],['reauthentication_needed','reauthentication_needed',403]]){
   global.fetch=async()=>Response.json({code},{status:422});const response=await update().POST(jsonRequest(fields,'update'));assert.equal(response.status,status);assert.equal((await response.json()).error,expected);
  }
 }finally{global.fetch=previous;}
});
function renderLogin(extra={}){
 const Login=load('app/login/LoginClient.tsx',{
  '../notes/workspace/notebook.module.css':{__esModule:true,default:new Proxy({},{get:(_target,key)=>key})},
  'next/link':{__esModule:true,default:({children,prefetch,...props})=>{assert.equal(prefetch,false);assert.ok(!props.href.startsWith('/api/auth/signin'));return React.createElement('a',props,children);}},
 }).default;
 return renderToStaticMarkup(React.createElement(Login,{next:credentials.next,initialError:null,configured:true,mode:'signin',ownerEmail:null,passwordUpdated:false,...extra}));
}
test('the light login page has browser-saveable native credential fields and working SSO links',()=>{
 const html=renderLogin();assert.match(html,/data-theme="light"/);assert.match(html,/<form[^>]+action="\/api\/auth\/password\/signin"[^>]+method="post"/);
 const email=html.match(/<input[^>]*name="email"[^>]*>/)?.[0];const password=html.match(/<input[^>]*name="password"[^>]*>/)?.[0];
 assert.match(email,/autoComplete="username"/i);assert.match(password,/type="password"/);assert.match(password,/autoComplete="current-password"/i);
 assert.match(html,/provider=google&amp;next=%2Fnotes%3Ftab%3Dpinned/);assert.match(html,/provider=github/);assert.doesNotMatch(html,/Locked\. Personal|bg-black|bg-\[#040608\]/);
});
test('first-time password setup authenticates with SSO before exposing a new-password form',()=>{
 const unsigned=renderLogin({mode:'password'});assert.doesNotMatch(unsigned,/<form/);assert.match(unsigned,/Continue with Google/);assert.match(unsigned,/next=%2Flogin%3Fmode%3Dpassword/);
 const signed=renderLogin({mode:'password',ownerEmail:owner.email});assert.match(signed,/action="\/api\/auth\/password\/update"/);assert.match(signed,/autoComplete="new-password"/i);assert.match(signed,/name="confirmPassword"/);assert.match(signed,/readOnly=""/i);assert.doesNotMatch(signed,/\/auth\/password\/signup/);
});
