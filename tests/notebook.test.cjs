const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Compile the actual TypeScript modules in memory; no test-only production routes or credentials.
function load(relative, overrides = {}) {
  const filename = path.resolve(__dirname, '..', relative);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const requireModule = (id) => {
    if (Object.hasOwn(overrides, id)) {
      if (overrides[id] instanceof Error) throw overrides[id];
      return overrides[id];
    }
    if (id.startsWith('.')) return load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), `${id}.ts`)), overrides);
    return require(id);
  };
  new Function('require', 'module', 'exports', source)(requireModule, mod, mod.exports);
  return mod.exports;
}
const model = load('app/notes/workspace/model.ts');
const note = (id, extra = {}) => ({ ...model.freshEntry(), id, title: id, updated_at: '2026-11-01T12:00:00Z', ...extra });

test('capture needs no category, title, or published visibility', () => {
  const a = model.freshEntry(), b = model.freshEntry();
  assert.notEqual(a.id, b.id);
  assert.equal(a.title, 'Untitled note');
  assert.equal(a.is_published, false);
  assert.ok(a.tags.includes('notebook:markdown'));
});
test('title comes from first nonempty line and supports fenced code', () => {
  assert.equal(model.titleFromContent('\n## A passing thought\nDetails'), 'A passing thought');
  assert.equal(model.titleFromContent(''), 'Untitled note');
  assert.equal(model.titleFromContent('```javascript\nconst x = 2;'), 'javascript');
});
test('title-free notes do not repeat their opening line in the list preview', () => {
  const content='when i add notes without header sdadsda';
  const entry=note('plain',{title:'when i add notes without header',content});
  const before=JSON.stringify(entry);
  assert.equal(model.notePreview(entry),'');
  assert.equal(model.notePreview({...entry,content:content+'\n\nThe next thought.'}),'The next thought.');
  const long='A long opening line '.repeat(12);
  assert.equal(model.notePreview({...entry,title:model.titleFromContent(long),content:long}),'');
  assert.equal(JSON.stringify(entry),before);
});
test('previews retain independent titles and handle Markdown headings and legacy HTML', () => {
  assert.equal(model.notePreview(note('custom',{title:'Study plan',content:'Read about Java collections.'})),'Read about Java collections.');
  assert.equal(model.notePreview(note('heading',{title:'Java',content:'# Java\n\nLearn collections.'})),'Learn collections.');
  assert.equal(model.notePreview(note('prefix',{title:'Java',content:'JavaScript is different.'})),'JavaScript is different.');
  assert.equal(model.notePreview(note('html',{tags:[],title:'Java & SQL',content:'<h2>Java &amp; SQL</h2><p>Practice queries.</p>'})),'Practice queries.');
  assert.equal(model.notePreview(note('empty',{title:'Untitled note',content:''})),'');
});
test('search spans all domains and includes previously archived notes', () => {
  const rows = [note('code', { domain: 'software', content: 'const greeting = "hello";', tags: ['javascript'] }), note('life', { content: 'hello', tags: [model.ARCHIVE] })];
  assert.deepEqual(model.filterEntries(rows, 'notes', 'hello javascript').map(n => n.id), ['code']);
  assert.equal(model.filterEntries(rows, 'notes', 'hello').length, 2);
});
test('old untagged notes and pinned notes remain accessible', () => {
  const rows = [note('legacy', {tags:[],pinned:true}), note('capture')];
  assert.equal(model.filterEntries(rows, 'notes', '').length, 2);
  assert.deepEqual(model.filterEntries(rows, 'pinned', '').map(n => n.id), ['legacy']);
});
test('random note respects pinned scope and avoids the current note when possible', () => {
  const rows = [note('a'),note('b',{pinned:true}),note('c',{pinned:true}),note('folder',{kind:'folder'}),note('deleted',{deleted_at:'2026-11-25'})];
  assert.equal(model.randomEntry(rows,false,'a',()=>0).id,'b');
  assert.equal(model.randomEntry(rows,true,'b',()=>0).id,'c');
  assert.equal(model.randomEntry([rows[1]],true,'b',()=>0).id,'b');
  assert.equal(model.randomEntry([rows[0]],true),null);
  assert.equal(model.randomEntry([],false),null);
});
test('nested folders are browseable without modifying parent relationships', () => {
  const folders=[note('root',{kind:'folder',title:'Java'}),note('child',{kind:'folder',title:'Collections',parent_id:'root'})];
  const entry=note('hashmap',{parent_id:'child'});
  assert.equal(model.folderPath(entry,folders),'Java / Collections');
  assert.equal(model.isInFolder(entry,'root',folders),true);
  assert.equal(model.isInFolder(entry,'missing',folders),false);
  assert.equal(entry.parent_id,'child');
  assert.equal(model.isInFolder(entry,'missing',[...folders,note('loop',{kind:'folder',parent_id:'loop'})]),false);
});
test('note links use stable IDs, escape titles, and insert at the cursor', () => {
  const entry=note('target',{title:'Java [Map]'});
  const result=model.insertNoteLink('Before AFTER',entry,7,12);
  assert.equal(result.content,'Before [Java \\[Map\\]](/notes?note=target)');
  assert.equal(result.cursor,result.content.length);
});
test('HTML compatibility does not misclassify Markdown containing HTML code examples', () => {
  assert.equal(model.isHtmlNote(note('html',{content:'<p>Keep <mark>this</mark></p>',tags:[]})),true);
  assert.equal(model.isHtmlNote(note('markdown',{content:'```html\n<p>Hello</p>\n```'})),false);
});

function routeWith(session, rest) {
  return load('app/api/notes/admin/notes/[id]/route.ts', {
    'next/server': { NextResponse: { json: (body, init = {}) => ({ body, status: init.status ?? 200 }) } },
    '../../../../../notes/admin/supabase.server': { getAdminSession: async () => session, supabaseAdminRestRequest: rest },
    '../tree-shared': { fetchNoteIndex: async () => ({ok:true, data:[]}), validateParentSelection: () => null },
  });
}
test('conditional saves reject stale versions instead of overwriting another session', async () => {
  let query;
  const route = routeWith({ ok: true }, async (_s, _t, options) => { query = options.query; return { ok: true, data: [] }; });
  const n = note('test-note');
  const result = await route.PATCH(new Request('https://example.com', { method: 'PATCH', body: JSON.stringify({ ...n, expected_updated_at: n.updated_at }) }), { params: Promise.resolve({id:n.id}) });
  assert.equal(result.status, 409);
  assert.equal(query.get('updated_at'), `eq.${n.updated_at}`);
  assert.equal(query.get('deleted_at'), 'is.null');
});
test('private saves reject unauthenticated requests before accessing notes', async () => {
  const route = routeWith({ ok: false, reason: 'unauthenticated' }, () => { throw new Error('Must not query'); });
  const result = await route.PATCH(new Request('https://example.com'), { params: Promise.resolve({id:'test-note'}) });
  assert.equal(result.status, 401);
});

// Exercise save/recovery transitions with persistent hook slots and a fake HTTP boundary.
// Effects are intentionally not run: these tests drive the same public actions the UI uses.
function notebookHarness(rows = [], storedDraft) {
  const slots = []; let cursor = 0;
  const storage = new Map(storedDraft ? [['notebook:owner:draft', JSON.stringify(storedDraft)]] : []);
  global.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) };
  const fakeReact = {
    useState: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initial => { const index = cursor++; return slots[index] ?? (slots[index] = {current: initial}); },
    useCallback: fn => fn,
    useEffect: () => {},
  };
  const {useNotebook} = load('app/notes/workspace/useNotebook.ts', {react: fakeReact});
  const database = new Map(rows.map(row => [row.id, row]));
  const writes = []; let fail = false, delay = null;
  global.fetch = async (url, init = {}) => {
    const id = url.split('/').at(-1);
    if (!init.method) return url.endsWith('/notes') ? Response.json({ok:true, notes:[...database.values()]}) : database.has(id) ? Response.json({ok:true,note:database.get(id)}) : Response.json({ok:false}, {status:404});
    if (fail) throw new Error('Offline');
    const body = JSON.parse(init.body);
    const saved = {...body, updated_at: `2026-11-25T12:00:${String(writes.length).padStart(2,'0')}Z`};
    delete saved.expected_updated_at;
    database.set(saved.id, saved); writes.push(saved);
    if (delay) { const wait = delay; delay = null; await wait; }
    return Response.json({ok:true,note:saved});
  };
  return { render: () => { cursor = 0; return useNotebook('owner', null); }, storage, writes, database, setFail: value => {fail=value;}, setDelay: value => {delay=value;} };
}
test('capture saves Markdown and derives a title without metadata entry', async () => {
  const h = notebookHarness(); let book = h.render(); await book.load(); book = h.render();
  await book.create(); book = h.render(); book.edit({content:'# My first idea\n\n```js\nconst x = 1;\n```'});
  assert.equal(await book.save(), true);
  book = h.render();
  assert.equal(book.active.title, 'My first idea');
  assert.ok(book.active.content.includes('```js'));
  assert.equal(book.state, 'saved');
  assert.equal(h.storage.has('notebook:owner:draft'), false);
  assert.equal(h.writes.length, 1);
});
test('note creation, autosave updates and reopening preserve document whitespace exactly', async () => {
  let stored;
  const backend={
    getAdminSession:async()=>({ok:true}),
    supabaseAdminRestRequest:async(_session,_table,{method,body})=>{
      if(method==='POST') stored=body[0];
      if(method==='PATCH') stored={...stored,...body};
      return {ok:true,data:stored?[stored]:[]};
    },
  };
  const overrides={
    '../../../../notes/admin/supabase.server':backend,
    '../../../../../notes/admin/supabase.server':backend,
  };
  const collection=load('app/api/notes/admin/notes/route.ts',overrides);
  const detail=load('app/api/notes/admin/notes/[id]/route.ts',overrides);
  const entry=note('spacing-note',{title:'Demara',content:'\n\n  KWSP – MYR1064.65  \n\t\n'});
  const url='https://example.com/api/notes/admin/notes';
  const params={params:Promise.resolve({id:entry.id})};
  const request=(method,body)=>new Request(`${url}/${entry.id}`,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const created=await collection.POST(request('POST',entry));
  assert.equal(created.status,201);assert.equal((await created.json()).note.content,entry.content);
  for(const content of ['\n\n\n  KWSP – MYR1064.65  \n\t\n','  \t\n\n','\n```java\n    run();\n```\n\n','\n<p>Legacy HTML</p>\n\n']) {
    const saved=await detail.PATCH(request('PATCH',{...entry,content}),params);
    assert.equal(saved.status,200);assert.equal((await saved.json()).note.content,content);
    const reopened=await detail.GET(new Request(`${url}/${entry.id}`),params);
    assert.equal((await reopened.json()).note.content,content);
  }
});
test('preserving document whitespace retains metadata validation and empty-content defaults',()=>{
  const {normalizeCreatePayload}=load('app/api/notes/admin/notes/note-shared.ts');
  const entry=note('spacing-note',{title:'  Valid title  ',content:'\n\nText  \n'});
  const normalized=normalizeCreatePayload(entry);
  assert.equal(normalized.ok,true);assert.equal(normalized.value.title,'Valid title');assert.equal(normalized.value.content,entry.content);
  for(const content of [undefined,null,{},123])assert.equal(normalizeCreatePayload({...entry,content}).value.content,'');
  assert.equal(normalizeCreatePayload({...entry,kind:'folder'}).value.content,'');
});
test('failed save retains device draft and retry syncs it exactly once', async () => {
  const h = notebookHarness(); let book = h.render(); await book.load(); await book.create(); book = h.render();
  book.edit({content:'Keep this thought'}); h.setFail(true);
  assert.equal(await book.save(), false);
  assert.match(h.storage.get('notebook:owner:draft'), /Keep this thought/);
  assert.equal(h.render().state, 'failed');
  h.setFail(false);
  assert.equal(await h.render().save(), true);
  assert.equal(h.writes.length, 1);
  assert.equal(h.render().state, 'saved');
});
test('switching during a save flushes subsequent typing before leaving the note', async () => {
  const other = note('other-note', {tags:[],content:'Existing note'});
  const h = notebookHarness([other]); let book = h.render(); await book.load(); await book.create(); book = h.render();
  book.edit({content:'First edit'});
  let release; h.setDelay(new Promise(resolve => {release=resolve;}));
  const saving = book.save();
  await new Promise(resolve => setImmediate(resolve));
  book = h.render(); book.edit({content:'Second edit while saving'});
  const switching = h.render().select(other);
  release(); await saving;
  assert.equal(await switching, true);
  assert.equal(h.writes.length, 2);
  assert.equal(h.writes[1].content, 'Second edit while saving');
  assert.equal(h.render().active.id, other.id);
});
test('device recovery preserves writing without blocking note opening or creation', async () => {
  const cloud = note('old-note', {content:'New cloud version'});
  const h = notebookHarness([cloud], {note:{...cloud,content:'Recovered device version'},savedAt:'2026-11-24'});
  let book = h.render(); await book.load(); book = h.render();
  const recovered=book.notes.find(n=>n.id!==cloud.id);
  assert.ok(recovered);
  assert.equal(await book.select(cloud),true);
  assert.ok(await h.render().create());
  assert.equal(await h.render().select(recovered),true); book = h.render();
  assert.notEqual(book.active.id, cloud.id);
  assert.equal(book.active.content, 'Recovered device version');
  assert.equal(h.database.get(cloud.id).content, 'New cloud version');
  assert.equal(await book.save(), true);
  assert.equal(h.database.size, 2);
});
test('library listing reads past the default Supabase row limit', async () => {
  const offsets = [];
  const route = load('app/api/notes/admin/notes/route.ts', {
    'next/server': { NextResponse: { json: (body, init = {}) => ({ body, status: init.status ?? 200 }) } },
    '../../../../notes/admin/supabase.server': {
      getAdminSession: async () => ({ok:true}),
      supabaseAdminRestRequest: async (_session, _table, {query}) => {
        const offset = Number(query.get('offset')); offsets.push(offset);
        return {ok:true,data:Array.from({length:Math.min(500,1200-offset)}, (_, i) => ({id:`note-${offset+i}`}))};
      },
    },
    './tree-shared': {},
  });
  const response = await route.GET(new Request('https://example.com/api/notes/admin/notes'));
  assert.deepEqual(offsets, [0,500,1000]);
  assert.equal(response.body.notes.length,1200);
});
test('opening old HTML notes and folders performs no writes; title edits preserve content and chapter metadata', async () => {
  const original = note('old-html', { tags:[], title:'Original title', content:'<h2>Heading</h2><p>A <a href="https://example.com">link</a> and <mark>highlight</mark></p><img src="/existing.png" alt="original">', parent_id:'folder-java', chapter_id:'chapter-1', chapter_title:'Collections' });
  const folder = note('folder-java',{kind:'folder',title:'Java'});
  const h = notebookHarness([original,folder]); let book=h.render(); await book.load(); book=h.render();
  assert.equal(book.notes.length,1);
  assert.equal(book.folders[0].id,folder.id);
  await book.select(original);
  assert.equal(h.writes.length,0);
  book=h.render(); book.edit({title:'Renamed title'});
  assert.equal(await book.save(),true);
  const saved=h.database.get(original.id);
  assert.equal(saved.content,original.content);
  assert.equal(saved.parent_id,original.parent_id);
  assert.equal(saved.chapter_id,'chapter-1');
  assert.equal(saved.chapter_title,'Collections');
  const {normalizeUpdatePayload}=load('app/api/notes/admin/notes/note-shared.ts');
  const payload=normalizeUpdatePayload(saved);
  assert.equal(payload.ok,true);
  assert.equal(payload.value.content,original.content);
  assert.equal(payload.value.chapter_id,'chapter-1');
});
test('recovering HTML content keeps its original format', async () => {
  const original=note('html-draft',{tags:[],content:'<p>Unsynced <strong>HTML</strong></p>'});
  const h=notebookHarness([],{note:original,savedAt:'2026-11-25'});
  let book=h.render(); await book.load(); book=h.render(); await book.select(book.notes[0]);
  assert.equal(model.isHtmlNote(h.render().active),true);
  assert.equal(h.render().active.content,original.content);
});

const {NoteNavigation,parseNoteRoute,noteRouteUrl,HISTORY_KEY}=load('app/notes/workspace/navigation.ts');
function navigationHarness(url='/notes', guard=async()=>true) {
  const stack=[{url,state:{next:'preserved'}}]; let cursor=0,scroll=0,rendered;
  const port={url:()=>`https://example.com${stack[cursor].url}`,state:()=>stack[cursor].state,
    replace:(state,url)=>{stack[cursor]={state,url:url ?? stack[cursor].url};},
    push:(state,url)=>{stack.splice(cursor+1);stack.push({state,url});cursor++;},
    go:delta=>{cursor+=delta;},
  };
  const navigation=new NoteNavigation(port,guard,location=>{rendered=location;scroll=location.scroll;},()=>scroll);
  return {navigation,stack,port,get rendered(){return rendered;},setScroll:value=>{scroll=value;},
    back:async()=>{port.go(-1);return navigation.pop(port.state());},
    forward:async()=>{port.go(1);return navigation.pop(port.state());},
  };
}
test('opening a note pushes history; browser Back and Forward restore the actual browse context',async()=>{
  const h=navigationHarness('/notes?tab=pinned&q=Java&folder=chapter');await h.navigation.start();
  h.setScroll(620);
  await h.navigation.visit({...parseNoteRoute(h.port.url()),noteId:'java-note'});
  assert.equal(h.stack.length,2);
  assert.equal(h.rendered.scroll,0);
  await h.back();
  assert.equal(h.rendered.route.noteId,null);
  assert.equal(h.rendered.route.view,'pinned');
  assert.equal(h.rendered.route.query,'Java');
  assert.equal(h.rendered.route.folderId,'chapter');
  assert.equal(h.rendered.scroll,620);
  await h.forward();
  assert.equal(h.rendered.route.noteId,'java-note');
  assert.equal(h.port.state()[HISTORY_KEY].route.noteId,'java-note');
});
test('direct links get a real notes-list entry before the note, instead of returning straight to OAuth',async()=>{
  const h=navigationHarness('/notes?note=old-note');await h.navigation.start();
  assert.equal(h.stack.length,2);
  assert.equal(h.stack[0].url,'/notes');
  await h.back();assert.equal(h.rendered.route.noteId,null);
  await h.forward();assert.equal(h.rendered.route.noteId,'old-note');
});
test('refreshing a note with managed history does not add duplicate browse entries',async()=>{
  const h=navigationHarness('/notes?note=old-note');await h.navigation.start();
  const refreshed=new NoteNavigation(h.port,async()=>true,()=>{},()=>0);
  await refreshed.start();
  assert.equal(h.stack.length,2);
});
test('failed navigation keeps the note, URL and draft in place',async()=>{
  let allowed=true;
  const h=navigationHarness('/notes',async()=>allowed);await h.navigation.start();
  await h.navigation.visit({...parseNoteRoute(h.port.url()),noteId:'draft'});
  allowed=false;
  assert.equal(await h.navigation.visit({...parseNoteRoute(h.port.url()),noteId:'other'}),false);
  assert.equal(h.rendered.route.noteId,'draft');
  assert.equal(h.stack.length,2);
  assert.equal(await h.back(),false);
  assert.ok(h.port.url().includes('note=draft'));
  assert.equal(h.rendered.route.noteId,'draft');
});
test('typing a search replaces the current browse filter rather than adding history for every character',async()=>{
  const h=navigationHarness();await h.navigation.start();
  for(const query of ['j','ja','java'])await h.navigation.visit({...parseNoteRoute(h.port.url()),query},true);
  assert.equal(h.stack.length,1);
  assert.equal(h.rendered.route.query,'java');
});
test('linked notes and random selection keep their own Back destinations',async()=>{
  const h=navigationHarness();await h.navigation.start();
  for(const noteId of ['a','b','c'])await h.navigation.visit({...parseNoteRoute(h.port.url()),noteId});
  await h.back();assert.equal(h.rendered.route.noteId,'b');
  await h.back();assert.equal(h.rendered.route.noteId,'a');
  await h.back();assert.equal(h.rendered.route.noteId,null);
});
test('old URLs and encoded filters remain valid',()=>{
  assert.equal(parseNoteRoute('/notes?view=classic&note=java').noteId,'java');
  const route={view:'pinned',query:'a & b',folderId:'folder',noteId:'java'};
  assert.deepEqual(parseNoteRoute(noteRouteUrl(route)),route);
});
test('HTML entities in old notes are readable in search previews',()=>{
  assert.equal(model.searchableText('<p>price &gt; 300 &amp; &lt; 400 &#x41; &#66;</p>').trim(),'price > 300 & < 400 A B');
});
test('router-owned fields are not copied into URL changes; scroll writes have no URL change',async()=>{
  let state={__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:['framework']};let url='https://example.com/notes';
  const changes=[];
  const port={url:()=>url,state:()=>state,replace:(s,u)=>{state=s;if(u)url=u;changes.push({state:s,url:u});},push:(s,u)=>{state=s;url=u;changes.push({state:s,url:u});},go:()=>{}};
  const nav=new NoteNavigation(port,async()=>true,()=>{},()=>120);
  await nav.start();
  assert.equal(changes[0].state.__NA,undefined);
  assert.equal(changes[0].state.__PRIVATE_NEXTJS_INTERNALS_TREE,undefined);
  nav.rememberScroll();
  assert.equal(changes.at(-1).url,undefined);
  assert.equal(changes.at(-1).state[HISTORY_KEY].scroll,120);
});
test('light and dark theme text, secondary text and code comments meet readable contrast',()=>{
  const css=fs.readFileSync(path.resolve(__dirname,'../app/notes/workspace/notebook.module.css'),'utf8');
  const postcss=require('postcss');const tree=postcss.parse(css);
  const dark={},light={};
  tree.nodes.filter(n=>n.type==='rule').forEach(rule=>{
    const target=rule.selector==='.notebook'?dark:rule.selector==='.notebook[data-theme=light]'?light:null;
    if(target)rule.nodes.forEach(d=>{if(d.type==='decl')target[d.prop]=d.value;});
  });
  const luminance=hex=>{
    const s=hex.slice(1);const expanded=s.length===3?s.split('').map(c=>c+c).join(''):s;
    return [0,2,4].map(i=>parseInt(expanded.slice(i,i+2),16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  };
  const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  for(const theme of [dark,{...dark,...light}]){
    assert.equal(theme['--note-body-text'],'var(--text)');
    for(const color of ['--text','--muted'])assert.ok(contrast(theme[color],theme['--bg'])>=4.5,`${color} is readable`);
    assert.ok(contrast(theme['--note-syntax-comment'],theme['--note-code-bg'])>=4.5);
  }
});
test('OAuth sign-in performs document navigation, never client routing or prefetch',()=>{
  const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');
  const Gate=load('app/notes/workspace/NotebookGate.tsx',{
    './notebook.module.css':{},
    'next/link':{__esModule:true,default:({href,children,...props})=>{
      assert.ok(!href.startsWith('/api/auth/signin'),'OAuth must use a regular anchor');
      assert.equal(props.prefetch,false);
      delete props.prefetch;
      return React.createElement('a',{...props,href},children);
    }},
  }).default;
  const html=renderToStaticMarkup(React.createElement(Gate,{reason:'unauthenticated'}));
  assert.match(html,/href="\/api\/auth\/signin\?provider=google/);
  assert.match(html,/href="\/api\/auth\/signin\?provider=github/);
});
test('offline analytics failures do not become unhandled page errors',async()=>{
  const previousNavigator=Object.getOwnPropertyDescriptor(global,'navigator');
  const previousFetch=global.fetch;
  let requests=0;
  try{
    Object.defineProperty(global,'navigator',{configurable:true,value:{sendBeacon:()=>false}});
    global.fetch=async()=>{requests++;throw new Error('Failed to fetch');};
    const {sendTrackEvent}=load('app/components/AnalyticsTracker.tsx',{'next/navigation':{usePathname:()=>'/notes'}});
    sendTrackEvent({path:'/notes'});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(requests,1);
  }finally{
    global.fetch=previousFetch;
    if(previousNavigator)Object.defineProperty(global,'navigator',previousNavigator);else delete global.navigator;
  }
});
test('the complete notebook stylesheet passes strict CSS parsing used by the dev toolchain',()=>{
  const {transform}=require('lightningcss');
  const filename=path.resolve(__dirname,'../app/notes/workspace/notebook.module.css');
  assert.doesNotThrow(()=>transform({filename,code:fs.readFileSync(filename),cssModules:true,errorRecovery:false}));
});
test('reading notes is available immediately and optional chunk failures render recovery messages',async()=>{
  const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');
  const loaders=[];
  load('app/notes/workspace/Notebook.tsx',{
    'next/dynamic':{__esModule:true,default:loader=>{loaders.push(loader);return()=>null;}},
    './NoteReader':{__esModule:true,default:()=>null},
    './useNotebook':{},'./notebook.module.css':{},'./ChapterDialog':{__esModule:true,default:()=>null},
    './LegacyEditor':new Error('Failed to load editor chunk'),
    '../TrashDrawer':new Error('Failed to load trash chunk'),
  });
  assert.equal(loaders.length,2,'NoteReader must not require an extra on-demand chunk');
  const editor=await loaders[0]();
  const trash=await loaders[1]();
  assert.match(renderToStaticMarkup(React.createElement(editor.default)),/editor could not load/);
  assert.match(renderToStaticMarkup(React.createElement(trash.default,{onClose:()=>{}})),/Trash could not load/);
});
function chapterRoute(rows, writes, authorised=true) {
 return load('app/api/notes/chapters/route.ts',{
  'next/server':{NextResponse:{json:(body,init={})=>({body,status:init.status??200})}},
  '../../../notes/admin/supabase.server':{getAdminSession:async()=>authorised?{ok:true}:{ok:false,reason:'unauthenticated'},supabaseAdminRestRequest:async(_s,_t,options)=>{writes.push(options);return {ok:true,data:[options.body]};}},
  '../admin/notes/tree-shared':{...load('app/api/notes/admin/notes/tree-shared.ts',{'../../../../notes/admin/supabase.server':{}}),fetchNoteIndex:async()=>({ok:true,data:rows})},
 });
}
const chapterRequest=body=>new Request('https://example.com/api/notes/chapters',{method:'POST',body:JSON.stringify(body)});
test('create and rename chapters use real folder records and preserve content fields',async()=>{
 const writes=[];const parent=note('java',{kind:'folder',title:'Java'});const api=chapterRoute([parent],writes);
 const created=await api.POST(chapterRequest({action:'create',title:'Collections',parentId:'java'}));
 assert.equal(created.status,200);assert.equal(writes[0].body.kind,'folder');assert.equal(writes[0].body.parent_id,'java');
 const renamed=await api.POST(chapterRequest({action:'rename',ids:['java'],title:'Java programming'}));
 assert.equal(renamed.status,200);assert.deepEqual(writes[1].body,{title:'Java programming',label:'Java programming'});
});
test('bulk moves update only parent IDs in one write, across original subjects',async()=>{
 const writes=[];const rows=[note('java',{kind:'folder'}),note('sql',{domain:'software',section:'mysql'}),note('thought',{domain:'motivation'})];
 const response=await chapterRoute(rows,writes).POST(chapterRequest({action:'move',ids:['sql','thought'],parentId:'java'}));
 assert.equal(response.status,200);assert.equal(writes.length,1);assert.deepEqual(writes[0].body,{parent_id:'java'});
 assert.ok(writes[0].query.get('id').includes('sql'));assert.ok(writes[0].query.get('id').includes('thought'));
});
test('chapter moves reject cycles and unavailable destinations before writing',async()=>{
 const rows=[note('root',{kind:'folder'}),note('child',{kind:'folder',parent_id:'root'}),note('deleted',{kind:'folder',deleted_at:'2026-11-26'})];const writes=[];const api=chapterRoute(rows,writes);
 assert.equal((await api.POST(chapterRequest({action:'move',ids:['root'],parentId:'child'}))).status,400);
 assert.equal((await api.POST(chapterRequest({action:'move',ids:['child'],parentId:'deleted'}))).status,400);
 assert.equal(writes.length,0);
});
test('chapter operations require owner authentication and valid names',async()=>{
 const writes=[];
 assert.equal((await chapterRoute([],writes,false).POST(chapterRequest({action:'create',title:'Java'}))).status,401);
 assert.equal((await chapterRoute([],writes).POST(chapterRequest({action:'create',title:'   '}))).status,400);
 assert.equal(writes.length,0);
});
test('new notes inherit the selected chapter and its compatible subject defaults',async()=>{
 const folder=note('java',{kind:'folder',domain:'software',section:'java'});const h=notebookHarness([folder]);let book=h.render();await book.load();book=h.render();await book.create('java');
 const draft=h.render().active;assert.equal(draft.parent_id,'java');assert.equal(draft.domain,'software');assert.equal(draft.section,'java');
});
test('removing a chapter lifts its children before soft deletion, never deleting note contents',async()=>{
 const rows=[note('java',{kind:'folder'}),note('arrays',{parent_id:'java'})];const writes=[];
 const route=load('app/api/notes/admin/notes/[id]/route.ts',{
 'next/server':{NextResponse:{json:(body,init={})=>({body,status:init.status??200})}},
 '../../../../../notes/admin/supabase.server':{getAdminSession:async()=>({ok:true}),supabaseAdminRestRequest:async(_s,_t,options)=>{writes.push(options);return {ok:true,data:[rows[0]]};}},
 '../tree-shared':{fetchNoteIndex:async()=>({ok:true,data:rows})},
 });
 const response=await route.DELETE(new Request('https://example.com/api/notes/admin/notes/java'),{params:Promise.resolve({id:'java'})});
 assert.equal(response.status,200);assert.equal(writes[0].method,'PATCH');assert.deepEqual(writes[0].body,{parent_id:null});assert.ok(writes[1].body.deleted_at);assert.ok(writes.every(w=>w.method!=='DELETE'));
});
test('empty device drafts are ignored, without showing a recovery prompt or locking notes',async()=>{
 const cloud=note('normal',{content:'Saved note'});
 const h=notebookHarness([cloud],{note:model.freshEntry(),savedAt:'2026-11-26'});
 let book=h.render();await book.load();book=h.render();assert.equal(book.notes.length,1);assert.equal(await book.select(cloud),true);assert.ok(await h.render().create());
});

test('header search and random actions follow the list or open-note context',async()=>{
 const React=require('react');
 const previous={window:global.window,localStorage:global.localStorage,requestAnimationFrame:global.requestAnimationFrame,random:Math.random};
 const slots=[];let cursor=0,mounting=true;const effects=[];
 const fakeReact={...React,
  useState:initial=>{const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
  useRef:initial=>{const i=cursor++;return slots[i]??(slots[i]={current:initial});},
  useMemo:fn=>fn(),useEffect:fn=>{if(mounting)effects.push(fn);},
 };
 const a=note('pin-a',{pinned:true,content:'SELECT one; SELECT two;'}),b=note('pin-b',{pinned:true});
 const book={notes:[note('unpinned',{content:'SELECT other;'}),a,b],folders:[],active:null,loading:false,loadError:'',error:'',state:'saved',save:async()=>true,select:async row=>{book.active=row;return true;}};
 let url='https://example.com/notes',state=null;
 try{
  global.window={location:{get href(){return url;}},history:{get state(){return state;},replaceState:(next,_unused,target)=>{state=next;if(target)url=new URL(target,url).href;},pushState:(next,_unused,target)=>{state=next;url=new URL(target,url).href;}},addEventListener:()=>{},removeEventListener:()=>{}};
  global.localStorage={getItem:()=>null};global.requestAnimationFrame=fn=>{fn();return 0;};Math.random=()=>0;
  const Notebook=load('app/notes/workspace/Notebook.tsx',{
   react:fakeReact,'next/dynamic':{__esModule:true,default:()=>()=>null},
   './useNotebook':{useNotebook:()=>book},'./notebook.module.css':{__esModule:true,default:new Proxy({},{get:(_target,key)=>key})},
   './useNoteFind':{useNoteFind:()=>({current:0,total:0,move:()=>{}})},
   './NoteReader':{__esModule:true,default:()=>null},'./ChapterDialog':{__esModule:true,default:()=>null},
  }).default;
  const render=()=>{cursor=0;return Notebook({userId:'owner',initialNoteId:null});};
  const elements=(tree)=>Array.isArray(tree)?tree.flatMap(elements):tree&&typeof tree==='object'?[tree,...elements(tree.props?.children)]:[];
  const textOf=tree=>Array.isArray(tree)?tree.map(textOf).join(''):tree&&typeof tree==='object'?textOf(tree.props?.children):typeof tree==='string'?tree:'';
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  render();mounting=false;effects.forEach(fn=>fn());await settle();
  const randomButton=()=>elements(render()).find(element=>element.type==='button'&&element.props.className==='randomButton');
  randomButton().props.onClick();await settle();assert.equal(book.active.id,'unpinned');
  const pinnedButton=elements(render()).find(element=>element.type==='button'&&textOf(element).startsWith('Pinned'));
  pinnedButton.props.onClick();await settle();assert.equal(book.active,null);
  const searchInput=()=>elements(render()).find(element=>element.type==='input'&&element.props.type==='search');
  searchInput().props.onChange({target:{value:'SELECT'}});await settle();
  assert.deepEqual(elements(render()).filter(element=>element.type==='button'&&element.props.className==='noteRow').map(textOf),['pin-aSELECT one; SELECT two;1 Nov']);
  searchInput().props.onChange({target:{value:''}});await settle();
  assert.equal(textOf(randomButton()),'Random pinned');
  for(const expected of ['pin-a','pin-b','pin-a','pin-b']){
   randomButton().props.onClick();await settle();assert.equal(book.active.id,expected);assert.equal(book.active.pinned,true);assert.equal(new URL(url).searchParams.get('tab'),'pinned');
  }
  const beforeUrl=url,currentNote=book.active;
  assert.equal(searchInput().props['aria-label'],'Find in this note');
  searchInput().props.onChange({target:{value:'SELECT'}});await settle();
  assert.equal(searchInput().props.value,'SELECT');assert.equal(book.active,currentNote);assert.equal(url,beforeUrl);
  searchInput().props.onKeyDown({key:'Escape',preventDefault:()=>{}});assert.equal(searchInput().props.value,'');
  book.notes=[a];book.active=a;randomButton().props.onClick();await settle();assert.equal(book.active.id,'pin-a');
  book.notes=[note('unpinned')];book.active=null;randomButton().props.onClick();await settle();assert.equal(book.active,null);assert.match(textOf(render()),/No pinned notes/);
 }finally{global.window=previous.window;global.localStorage=previous.localStorage;global.requestAnimationFrame=previous.requestAnimationFrame;Math.random=previous.random;}
});

test('find in note matches literal text case-insensitively with correct Unicode offsets',()=>{
 const {findTextMatches}=load('app/notes/workspace/find-in-note.ts');
 assert.deepEqual(findTextMatches('SELECT x; select y;','SELECT'),[{start:0,end:6},{start:10,end:16}]);
 assert.deepEqual(findTextMatches('C++ [a] a.b','[a]'),[{start:4,end:7}]);
 assert.deepEqual(findTextMatches('😀 select','select'),[{start:3,end:9}]);
 assert.deepEqual(findTextMatches('SELECT','  '),[]);
 assert.deepEqual(findTextMatches('SELECT','missing'),[]);
});

test('rendered find ranges span inline syntax tokens while keeping paragraphs separate',()=>{
 const {noteMatchRanges}=load('app/notes/workspace/find-in-note.ts');
 const previous=global.NodeFilter;global.NodeFilter={SHOW_TEXT:4};
 try{
  const first={},second={};
  const node=(data,block)=>({data,parentElement:{closest:selector=>selector.startsWith('script')?null:block}});
  const nodes=[node('SE',first),node('LECT FROM',first),node('other paragraph',second)];
  const root={ownerDocument:{createTreeWalker:()=>{let i=0;return {nextNode:()=>nodes[i++]??null};},createRange:()=>({setStart(n,i){this.start=[n,i];},setEnd(n,i){this.end=[n,i];}})}};
  const hits=noteMatchRanges(root,'SELECT');assert.equal(hits.length,1);assert.deepEqual(hits[0].start,[nodes[0],0]);assert.deepEqual(hits[0].end,[nodes[1],4]);
  assert.equal(noteMatchRanges(root,'FROMother').length,0);
 }finally{global.NodeFilter=previous;}
});

test('refreshing rendered search highlights keeps the current match without a render loop',()=>{
 const saved={CSS:global.CSS,Highlight:global.Highlight,MutationObserver:global.MutationObserver};
 let result,commits=0,effect,observer;const refs=[];let cursor=0;
 const ranges=[0,1].map(id=>({id,startContainer:{parentElement:{scrollIntoView:()=>{},closest:()=>null}}}));
 try{
  global.CSS={highlights:new Map()};global.Highlight=class extends Set{constructor(...items){super(items);}};
  global.MutationObserver=class{constructor(callback){this.callback=callback;observer=this;}observe(){}disconnect(){this.disconnected=true;}};
  const {useNoteFind}=load('app/notes/workspace/useNoteFind.ts',{
   react:{useRef:initial=>{const i=cursor++;return refs[i]??(refs[i]={current:initial});},useState:initial=>{result??=initial;return [result,value=>{const next=typeof value==='function'?value(result):value;if(!Object.is(next,result)){result=next;commits++;}}];},useEffect:callback=>{effect=callback;}},
   './find-in-note':{noteMatchRanges:()=>ranges},
  });
  const finder=useNoteFind({current:{}},'SELECT','html-note');const cleanup=effect();
  assert.deepEqual(result,{current:1,total:2});finder.move(1);assert.deepEqual(result,{current:2,total:2});
  const before=commits;
  for(let i=0;i<25;i++)observer.callback();
  assert.equal(commits,before,'unchanged highlights must not schedule further renders');
  assert.deepEqual(result,{current:2,total:2},'DOM refreshes must not reset Next to the first match');
  assert.equal([...global.CSS.highlights.get('syakir-note-find-current')][0],ranges[1]);
  finder.move(1);assert.deepEqual(result,{current:1,total:2});finder.move(-1);assert.deepEqual(result,{current:2,total:2});
  cleanup();assert.equal(global.CSS.highlights.size,0);assert.equal(observer.disconnected,true);
 }finally{global.CSS=saved.CSS;global.Highlight=saved.Highlight;global.MutationObserver=saved.MutationObserver;}
});

test('Markdown writing tools toggle lists without changing text outside the selection',()=>{
 const {formatMarkdown}=load('app/notes/workspace/writing.ts');
 const original='Before\n\nFirst\nSecond\n\nAfter',start=original.indexOf('First'),end=original.indexOf('\n\nAfter');
 const bullets=formatMarkdown(original,start,end,'bullet');
 assert.equal(bullets.content,'Before\n\n- First\n- Second\n\nAfter');
 const numbers=formatMarkdown(bullets.content,bullets.start,bullets.end,'numbered');
 assert.equal(numbers.content,'Before\n\n1. First\n2. Second\n\nAfter');
 const plain=formatMarkdown(numbers.content,numbers.start,numbers.end,'numbered');assert.equal(plain.content,original);
 const caret=formatMarkdown('Hello',2,2,'bullet');assert.equal(caret.content,'- Hello');assert.equal(caret.start,4);assert.equal(caret.end,4);
 assert.equal(formatMarkdown('One\nTwo',0,4,'bullet').content,'- One\nTwo','ending at a newline must not format the following line');
});

test('code insertion keeps selected code verbatim and places the caret inside a new block',()=>{
 const {formatMarkdown}=load('app/notes/workspace/writing.ts');
 const code='const value = `<p>Hello</p>`;';
 const edit=formatMarkdown(`Before ${code} after`,7,7+code.length,'code');
 assert.equal(edit.content,`Before \n\n\`\`\`\n${code}\n\`\`\`\n\n after`);
 assert.equal(edit.content.slice(edit.start,edit.end),code);
 const empty=formatMarkdown('',0,0,'code');assert.equal(empty.content,'```\n\n```\n\n');assert.equal(empty.start,4);assert.equal(empty.end,4);
 const nested=formatMarkdown('```js\nx\n```',0,11,'code');assert.ok(nested.content.startsWith('````\n'));assert.equal(nested.content.slice(nested.start,nested.end),'```js\nx\n```');
});

test('Enter continues and exits Markdown lists while leaving fenced code alone',()=>{
 const {continueMarkdownList}=load('app/notes/workspace/writing.ts');
 assert.equal(continueMarkdownList('- First',7,7).content,'- First\n- ');
 assert.equal(continueMarkdownList('9. Item',7,7).content,'9. Item\n10. ');
 assert.deepEqual(continueMarkdownList('- First\n- ',10,10),{content:'- First\n',start:8,end:8});
 assert.equal(continueMarkdownList('  - nested',10,10).content,'  - nested\n  - ');
 assert.equal(continueMarkdownList('```sql\n- code',13,13),null);
 assert.equal(continueMarkdownList('~~~\n1. code',11,11),null);
 assert.equal(continueMarkdownList('Plain text',10,10),null);
 assert.equal(continueMarkdownList('- selected',2,5),null);
 const after='```\n- code\n```\n- Real';assert.equal(continueMarkdownList(after,after.length,after.length).content,after+'\n- ');
});

function realLegacyEditor(content){
 const {Editor}=require('@tiptap/core');
 return new Editor({element:null,extensions:[require('@tiptap/starter-kit').default,require('@tiptap/extension-image').default,require('@tiptap/extension-highlight').default.configure({multicolor:true})],content});
}
test('Remove highlight preserves words, other formatting and images, including when used at the caret',()=>{
 const {formatLegacy}=load('app/notes/workspace/legacy-format.ts');
 const editor=realLegacyEditor({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Keep '},{type:'text',text:'purple',marks:[{type:'highlight',attrs:{color:'#6600ff'}},{type:'bold'}]},{type:'text',text:' ending'}]},{type:'image',attrs:{src:'https://example.com/image.png'}}]});
 try{
  editor.commands.setTextSelection(8);const beforeText=editor.state.doc.textContent;
  assert.equal(formatLegacy(editor,'remove-highlight'),true);
  assert.equal(editor.state.doc.textContent,beforeText);
  const json=editor.getJSON();assert.equal(json.content[1].attrs.src,'https://example.com/image.png');
  const word=json.content[0].content.find(node=>node.text==='purple');assert.deepEqual(word.marks,[{type:'bold'}]);
  editor.commands.command(({tr})=>{tr.insertText('X');return true;});
  editor.state.doc.descendants(node=>{if(node.isText)assert.ok(!node.marks.some(mark=>mark.type.name==='highlight'));});
 }finally{editor.destroy();}
});
test('removing a selected highlight only affects the selected words',()=>{
 const {formatLegacy}=load('app/notes/workspace/legacy-format.ts');
 const editor=realLegacyEditor({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'first second',marks:[{type:'highlight',attrs:{color:'#6600ff'}}]}]}]});
 try{editor.commands.setTextSelection({from:1,to:6});formatLegacy(editor,'remove-highlight');const nodes=editor.getJSON().content[0].content;assert.equal(nodes[0].text,'first');assert.equal(nodes[0].marks,undefined);assert.equal(nodes[1].marks[0].type,'highlight');}finally{editor.destroy();}
});
test('existing-note lists and code tools use real editor commands and keep text intact',()=>{
 const {formatLegacy}=load('app/notes/workspace/legacy-format.ts');
 const editor=realLegacyEditor({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'One'}]},{type:'paragraph',content:[{type:'text',text:'Two'}]}]});
 try{
  editor.commands.selectAll();assert.equal(formatLegacy(editor,'bullet'),true);assert.equal(editor.getJSON().content[0].type,'bulletList');assert.equal(editor.state.doc.textContent,'OneTwo');
  assert.equal(formatLegacy(editor,'numbered'),true);assert.equal(editor.getJSON().content[0].type,'orderedList');assert.equal(editor.state.doc.textContent,'OneTwo');
 }finally{editor.destroy();}
 const code=realLegacyEditor({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'SELECT * FROM customers;'}]}]});
 try{formatLegacy(code,'code');assert.equal(code.getJSON().content[0].type,'codeBlock');assert.equal(code.state.doc.textContent,'SELECT * FROM customers;');formatLegacy(code,'code');assert.equal(code.getJSON().content[0].type,'paragraph');}finally{code.destroy();}
});
