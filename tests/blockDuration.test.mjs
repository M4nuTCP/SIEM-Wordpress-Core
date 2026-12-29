import { normalizeIPAddress, canonicalizeIPAddressList } from '../src/utils/ipAddress.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { parseBlockDuration, blockExpiration, countWindowMinutes, withCountingWindow, BLOCK_MINUTES } from '../src/utils/blockDuration.ts';
import { validateMitigationUpdate, isValidUUID } from '../supabase/functions/_shared/validation.ts';
import { isCloudflareIP } from '../src/utils/cloudflareRanges.ts';
import { isMarkedBehindCloudflare } from '../supabase/functions/_shared/proxy-detection.ts';

const site = '11111111-1111-4111-8111-111111111111';
const blockedAt = '2026-09-25T12:00:00Z';
test('all catalog and legacy durations are exact, bounded and permanent is null', () => {
  for (const [duration, minutes] of Object.entries(BLOCK_MINUTES)) {
    assert.equal(parseBlockDuration(duration).minutes, minutes);
    assert.equal(Date.parse(blockExpiration(duration, undefined, undefined, blockedAt)) - Date.parse(blockedAt), minutes * 60000);
  }
  assert.equal(blockExpiration('permanent'), null);
  assert.equal(parseBlockDuration('custom', 37).duration, 'custom:37');
  assert.equal(parseBlockDuration('custom:37').minutes, 37);
  for (const duration of ['custom:37junk','custom:0','custom:1.5','custom:525601','1hzzz','__proto__']) assert.throws(() => parseBlockDuration(duration));
  for (const minutes of [undefined, 0, -1, 1.2, '37', Infinity, 525601]) assert.throws(() => parseBlockDuration('custom', minutes));
});
test('UTC and explicit offsets agree; retries keep applied expiry instead of extending', () => {
  const expiry = '2026-09-25T12:37:00.000Z';
  for (const value of [expiry, '2026-09-25 12:37:00', '2026-09-25T14:37:00+02:00']) {
    assert.equal(blockExpiration('custom:37', undefined, value, blockedAt, Date.parse('2026-09-26T00:00:00Z')), expiry);
  }
  assert.throws(() => blockExpiration('permanent', undefined, expiry));
  assert.throws(() => blockExpiration('1h', undefined, null));
  assert.throws(() => blockExpiration('1h', undefined, 'nonsense'));
});
test('legacy counting windows are preserved and become independent before a duration edit', () => {
  for (const [duration, minutes] of Object.entries({ '15min':15, '6h':360, '24h':1440, '7days':10080, '1week':60, '1month':1, permanent:60 })) {
    assert.equal(countWindowMinutes({ duration }), minutes);
  }
  const original = { duration: '6h', threshold: 3, minSeverity: 'high' };
  const edited = { ...withCountingWindow(original), duration:'permanent' };
  assert.equal(countWindowMinutes(edited), 360);
  assert.equal(edited.threshold, original.threshold);
  assert.equal(edited.minSeverity, original.minSeverity);
  assert.equal(countWindowMinutes({ duration:'custom', customMinutes:37 }),37);
  assert.throws(() => countWindowMinutes({ countWindowMinutes:0 }));
});
test('actual callback validation accepts custom + metadata and rejects contradictory expiries', () => {
  const input = { site_id:site, ip_address:'192.0.2.1', action:'ip_blocked', block_duration:'custom', customMinutes:37, blocked_at:blockedAt };
  const result = validateMitigationUpdate(input);
  assert.equal(result.success,true); assert.equal(result.data.duration,'custom:37');
  assert.equal(result.data.duration_seconds,2220); assert.equal(result.data.expires_at,'2026-09-25T12:37:00.000Z');
  assert.equal(validateMitigationUpdate({ ...input, customMinutes:undefined }).success,false);
  assert.equal(validateMitigationUpdate({ ...input, block_duration:'permanent', expires_at:result.data.expires_at }).success,false);
  assert.equal(validateMitigationUpdate({ ...input, block_duration:'permanent', expires_at:null }).success,true);
});

async function moduleWithoutIO(path, globals, extra = '') {
  const source = await readFile(new URL(path, import.meta.url),'utf8');
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest,true);
  const code = file.statements.filter(s => !ts.isImportDeclaration(s)).map(s=>s.getText(file).replace(/^export\s+/, '')).join('\n');
  const context = vm.createContext({ console:{log(){},warn(){},error(){}}, crypto, TextEncoder, Request, Response, Date, ...globals });
  vm.runInContext(ts.transpileModule(code + extra,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText,context);
  return context;
}
const aliases = await moduleWithoutIO('../supabase/functions/_shared/siemwp-utils.ts', {}, '\nglobalThis.aliases = getEventTypeAliases;');
const whitelistModule = await moduleWithoutIO('../supabase/functions/_shared/organization-whitelist.ts', {canonicalizeIPAddressList}, '\nglobalThis.effectiveWhitelist = effectiveWhitelistForSite;');
function fakeDatabase({ rule, authorized = true, pushSuccess = true, invokeError = null, alerts = [], trusted = [], localTrusted = [], detection = null }) {
  const calls=[]; const filters=[];
  return { calls, filters,
    auth:{getUser:async()=>({data:{user:{id:'test'}},error:null})},
    functions:{invoke:async(name,options)=>{calls.push({name,...options});return {data:{success:pushSuccess},error:invokeError};}},
    from(table){
      let rows = table==='sites' ? (authorized?{id:site,organization_id:'synthetic-org'}:null) : table==='organization_whitelist_policies'?{entries:trusted.map(ip=>({ip})),revision:1}:table==='site_configurations'?{config_value:[rule]} : table==='site_tokens'?{token_hash:'synthetic'} : table==='alerts'?alerts:[];
      const query=new Proxy({}, {get:(_,key)=>key==='then' ? resolve=>Promise.resolve({data:rows,error:null}).then(resolve) : (...args)=>{
        filters.push([table,key,...args]);
        if(table==='site_configurations' && key==='in') rows=[{config_value:localTrusted}];
        if(table==='site_configurations' && key==='eq' && args[1]==='cloudflare_detection') rows=detection?{config_value:detection}:null;
        if(table==='alerts' && key==='gte') rows=rows.filter(a=>Date.parse(a[args[0]])>=Date.parse(args[1]));
        return query;
      }});return query;
    },
  };
}
async function runAnalysis(database, authorization='Bearer synthetic') {
  let handler;
  await moduleWithoutIO('../supabase/functions/auto-mitigation-trigger/index.ts', {
    normalizeIPAddress,parseBlockDuration,blockExpiration,countWindowMinutes,getEventTypeAliases:aliases.aliases,effectiveWhitelistForSite:whitelistModule.effectiveWhitelist,
    createClient:()=>database,Deno:{env:{get:()=> 'synthetic'}},serve:fn=>{handler=fn;},
    // _shared/channel-token.ts: el fixture representa un sitio emparejado.
    pickChannelToken:async()=> 'synthetic',
    isCloudflareIP,isMarkedBehindCloudflare,
    // _shared/mfa-assurance.ts: el fixture no usa 2FA, se comporta como getUser.
    getUserEnforcingMfa:(client,_req,token)=>token===undefined?client.auth.getUser():client.auth.getUser(token),
  });
  return handler(new Request('https://synthetic.invalid',{method:'POST',headers:authorization?{Authorization:authorization}:{},body:JSON.stringify({site_id:site})}));
}
test('automatic analyzer never turns a network in alert metadata into a range block', async () => {
  const db=fakeDatabase({rule:{alertType:'scanner_detected',enabled:true,threshold:1,duration:'permanent',minSeverity:'low'},alerts:[
    {event_type:'scanner_detected',severity:'high',source:{ip:'192.0.2.129/24'},occurred_at:new Date().toISOString()},
  ]});
  assert.equal((await runAnalysis(db)).status,200);
  assert.equal(db.calls.length,0);
});
test('actual analyzer uses independent window and aliases, pushes first with an immutable expiry', async () => {
  for (const type of ['brute_force','brute_force_breach','php_file_uploaded','suspicious_query','scanner_detected','manage-user','file_editor_used']) {
    for (const eventType of aliases.aliases(type)) {
      const now=Date.now();
      const db=fakeDatabase({rule:{alertType:type,enabled:true,threshold:2,duration:'custom',customMinutes:37,countWindowMinutes:360,minSeverity:'high'},alerts:[
        {event_type:eventType,severity:'high',source:{ip:'192.0.2.10'},occurred_at:new Date(now-2*3600000).toISOString()},
        {event_type:eventType,severity:'critical',source:{ip:'192.0.2.10'},occurred_at:new Date(now-1000).toISOString()},
        {event_type:eventType,severity:'low',source:{ip:'192.0.2.10'},occurred_at:new Date(now).toISOString()},
      ]});
      const response=await runAnalysis(db);assert.equal(response.status,200);
      const result=await response.json();assert.equal(result.analysis[0].count,2,eventType);assert.equal(result.triggered.length,1);
      assert.equal(db.calls[0].name,'push-mitigation');assert.equal(db.calls[1].name,'mitigation-update');
      assert.equal(db.calls[0].body.payload.duration,'custom:37');
      assert.equal(db.calls[0].body.payload.expires_at,db.calls[1].body.expires_at);
      assert.equal(db.calls[1].body.rule_triggered.countWindowMinutes,360);
    }
  }
});
test('actual analyzer rejects anonymous/other organization and does not confirm a failed push',async()=>{
  const rule={alertType:'suspicious_query',enabled:true,threshold:1,duration:'permanent',minSeverity:'high'};
  const alerts=[{event_type:'suspicious_query',severity:'critical',source:{ip:'192.0.2.10'},occurred_at:new Date().toISOString()}];
  assert.equal((await runAnalysis(fakeDatabase({rule}),null)).status,401);
  assert.equal((await runAnalysis(fakeDatabase({rule,authorized:false}))).status,403);
  for(const failure of [{pushSuccess:false},{invokeError:{message:'timeout'}}]) {
    const db=fakeDatabase({rule,alerts,...failure});const response=await runAnalysis(db);const result=await response.json();
    assert.equal(result.triggered.length,0);assert.equal(db.calls.length,1);assert.equal(db.calls[0].body.payload.expires_at,null);
  }
});

test('automatic analyzer excludes both organization and local trusted sources without excluding other sources',async()=>{
  for(const trust of [{trusted:['192.0.2.10']},{localTrusted:['192.0.2.10']}]){
    const db=fakeDatabase({rule:{alertType:'suspicious_query',enabled:true,threshold:1,duration:'permanent',minSeverity:'high'},...trust,alerts:['192.0.2.10','192.0.2.11'].map(ip=>({event_type:'suspicious_query',severity:'critical',source:{ip},occurred_at:new Date().toISOString()}))});
    const response=await runAnalysis(db);assert.equal(response.status,200);
    const result=await response.json();assert.equal(result.triggered.length,1);
    assert.equal(db.calls[0].body.payload.ip_address,'192.0.2.11');
  }
});

test('actual callback persists exact expiry across retries, rejects cross-site and reports storage failure', async()=>{
  let row=null; let failWrite=false;
  const db={from(table){
    let operation='read';let value;let single=false;
    const q=new Proxy({}, {get:(_,key)=>key==='then'? resolve=>{
      if(table==='blocked_ips' && operation!=='read' && !failWrite) row={id:'fixture-block',...row,...value};
      const data=table==='site_tokens'?{site_id:site,sites:{id:site,domain:'example.test',user_id:site,status:'active'}}:table==='blocked_ips'?row:null;
      return Promise.resolve({data:single?data:data,error:table==='blocked_ips'&&operation!=='read'&&failWrite?{message:'fixture failure'}:null}).then(resolve);
    }:(...args)=>{if(key==='insert'||key==='update'){operation=key;value=args[0];}if(key==='single'||key==='maybeSingle')single=true;return q;}});return q;
  }};
  let handler;
  const errorResponse=status=>()=>new Response('{}',{status});
  await moduleWithoutIO('../supabase/functions/mitigation-update/index.ts',{
    parseBlockDuration,blockExpiration,validateMitigationUpdate,isValidUUID,
    invalidInputError:errorResponse(400),authenticationError:errorResponse(401),authorizationError:errorResponse(403),serverError:errorResponse(500),
    createClient:()=>db,Deno:{env:{get:()=> 'synthetic'}},serve:fn=>{handler=fn;},
  });
  const payload={site_id:site,ip_address:'192.0.2.1',action:'ip_blocked',block_type:'manual',block_duration:'custom',customMinutes:37,blocked_at:blockedAt,expires_at:'2026-09-25T12:37:00Z',applied:true};
  const send=input=>handler(new Request('https://synthetic.invalid',{method:'POST',headers:{'x-siemwp-token':'synthetic'},body:JSON.stringify(input)}));
  assert.equal((await send(payload)).status,200);
  assert.equal(row.expires_at,'2026-09-25T12:37:00.000Z');assert.equal(row.blocked_at,'2026-09-25T12:00:00.000Z');assert.equal(row.duration_seconds,2220);assert.equal(row.sync_status,'applied');
  const original=row.expires_at;assert.equal((await send(payload)).status,200);assert.equal(row.expires_at,original);
  assert.equal((await send({...payload,site_id:'22222222-2222-4222-8222-222222222222'})).status,403);
  failWrite=true;assert.equal((await send(payload)).status,500);failWrite=false;
  assert.equal((await send({...payload,block_duration:'permanent',expires_at:null,applied:undefined})).status,200);assert.equal(row.expires_at,null);assert.equal(row.sync_status,'unknown');
});

test('automatic analyzer never counts Cloudflare edges on a site marked behind Cloudflare', async () => {
  const rule={alertType:'scanner_detected',enabled:true,threshold:1,duration:'permanent',minSeverity:'low'};
  const alerts=['104.16.0.10','2606:4700::1'].map(ip=>({event_type:'scanner_detected',severity:'high',source:{ip},occurred_at:new Date().toISOString()}));
  const marked=fakeDatabase({rule,alerts,detection:{behind:true}});
  const result=await (await runAnalysis(marked)).json();
  assert.equal(result.analysis[0].count,0); assert.equal(marked.calls.length,0);
  // Without the mark an edge is still a legitimate target (Workers, WARP).
  const unmarked=fakeDatabase({rule,alerts});
  assert.equal((await (await runAnalysis(unmarked)).json()).triggered.length,1);
});
