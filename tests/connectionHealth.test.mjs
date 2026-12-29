import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {heartbeatTimeoutHours,connectionIndicator,connectionObservation} from '../src/utils/connectionHealth.ts';
import {connectionAlertCopy} from '../supabase/functions/_shared/connection-alert-copy.ts';
import {probeConnection,probeBase,isPublicProbeAddress} from '../supabase/functions/_shared/connection-probe.ts';
const site={id:'00000000-0000-4000-8000-000000000001',domain:'https://example.com/blog',api_key:'synthetic-test-signing-key'};
test('site override, organization inheritance and conservative fallback',()=>{
  assert.equal(heartbeatTimeoutHours(48,26),48);assert.equal(heartbeatTimeoutHours(null,72),72);
  for(const v of [0,7,169,Infinity,NaN,'48',false,{}])assert.equal(heartbeatTimeoutHours(v,26),26);
});
test('cached HTML or an echoed nonce cannot impersonate the plugin; ordinary HTTP is a separate signal',async()=>{
  for(const status of [200,301,403,404,503]){
    let calls=0;const value=await probeConnection(site,async(_url,body)=>{calls++;return{status:body?200:status,body:'<html>cached home</html>'};});
    assert.equal(value.pluginVerified,false);assert.equal(value.webResult,status===503?'http_error':'responding');assert.equal(calls,3);
  }
});
test('fresh signed plugin response prevents a missing-heartbeat alert, including plain permalinks',async()=>{
  let calls=0;
  const result=await probeConnection(site,async(url,body)=>{
    calls++;if(calls===1)return {status:404,body:'{}'};
    assert.ok(url.search.includes('rest_route'));const {nonce}=JSON.parse(body);
    return{status:200,body:JSON.stringify({version:1,site_id:site.id,nonce,state:'active',proof:createHmac('sha256',site.api_key).update(`health-v1|${site.id}|${nonce}|active`).digest('hex')})};
  });assert.equal(result.pluginVerified,true);assert.equal(calls,2);
});
test('wrong signature, inactive plugin and wrong site cannot claim health',async()=>{
  for(const mode of ['wrong_site','inactive','wrong_signature']){
    const result=await probeConnection(site,async(_url,body)=>{
      if(!body)return {status:200,body:''};const {nonce}=JSON.parse(body);
      return{status:200,body:JSON.stringify({version:1,site_id:mode==='wrong_site'?'other':site.id,nonce,state:mode==='inactive'?'inactive':'active',proof:'0'.repeat(64)})};
    });assert.equal(result.pluginVerified,false);
  }
});
test('transport failure differs from missing plugin; copy does not claim a global outage',async()=>{
  const result=await probeConnection(site,async()=>{throw Error('timeout');});assert.equal(result.kind,'website_unreachable');
  assert.match(connectionAlertCopy(result.kind,site.domain).description,/does not prove a global outage/);
  assert.equal(connectionObservation(false,403,true).kind,'plugin_signal_lost');
});
test('deny private, mapped, special use and ambiguous targets before any request',async()=>{
  for(const address of ['127.0.0.1','10.1.2.3','169.254.169.254','172.16.0.1','192.168.1.1','100.64.0.1','0.0.0.0','224.0.0.1','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2002:7f00:1::','2001:db8::1'])assert.equal(isPublicProbeAddress(address),false,address);
  for(const address of ['1.1.1.1','8.8.8.8','2606:4700:4700::1111'])assert.equal(isPublicProbeAddress(address),true,address);
  for(const domain of ['http://127.1','http://2130706433','http://[::ffff:127.0.0.1]','https://user:pass@example.com','https://example.com:5432','file:///etc/passwd']){
    assert.throws(()=>probeBase(domain));let calls=0;
    assert.equal((await probeConnection({...site,domain},async()=>{calls++;throw Error();})).webResult,'not_checked');assert.equal(calls,0);
  }
});
test('dashboard does not confuse delayed cron, manual disconnect and fresh external proof',()=>{
  const now=Date.now(), old=new Date(now-50*3600000).toISOString();
  const s={status:'active',last_heartbeat:old};
  assert.equal(connectionIndicator(s,1560,now).status,'warning');
  assert.equal(connectionIndicator({...s,connection_check:{consecutive_failures:2}},1560,now).status,'disconnected');
  const proven={...s,connection_check:{consecutive_failures:0,plugin_verified_at:new Date(now-60000).toISOString()}};
  assert.equal(connectionIndicator(proven,1560,now).status,'active');
  assert.equal(connectionIndicator({...proven,status:'inactive',inactive_reason:'plugin_deactivated_by_user'},1560,now).status,'disconnected');
  assert.equal(connectionIndicator({...s,heartbeat_timeout_hours:72,connection_check:{consecutive_failures:2}},1560,now).status,'warning');
});
