import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIPTarget as normalize, ipTargetContains as contains, equivalentIPTargetRecords, deduplicateIPTargetRecords, acknowledgesBlockTargets } from '../src/utils/ipTarget.ts';
import { normalizeIPAddress } from '../src/utils/ipAddress.ts';
import { validateMitigationUpdate } from '../supabase/functions/_shared/validation.ts';
import { assertIdentityPostcondition } from '../src/utils/release-identity-pagination.ts';

const vectors = [
  ['192.0.2.129/24','192.0.2.0/24'], ['192.0.2.129/0','0.0.0.0/0'], ['192.0.2.129/32','192.0.2.129'],
  ['2001:DB8::ffff/64','2001:db8::/64'], ['2001:db8::1/0','::/0'], ['2001:db8::1/128','2001:db8::1'],
  ['::ffff:192.0.2.129/120','192.0.2.0/24'], ['::ffff:c000:0281/128','192.0.2.129'],
  ['::ffff:192.0.2.129/96','0.0.0.0/0'], ['::192.0.2.1/128','::c000:201'],
  [' 2001:db8:ABCD::1234/48 ','2001:db8:abcd::/48'], ['2001:db8::1/127','2001:db8::/127'],
];
test('canonical networks, host bits, boundary prefixes and mapped families', () => {
  for (const [input, expected] of vectors) { assert.equal(normalize(input), expected,input); assert.equal(normalize(expected),expected); }
  for (const input of ['1.2.3.4/33','::/129','1.2.3.4/-1','1.2.3.4/024','::/1e2','::/1.2','::/','::/64/64','::ffff:1.2.3.4/95','[::1]','192.0.2.1:80','fe80::1%eth0','1.02.3.4/24','1.2.3.4 /24',null,{},1]) assert.equal(normalize(input),'',String(input));
});
test('containment is family aware; exact removal preserves covering and contained entries', () => {
  for(const [range,ip,want] of [['192.0.2.128/25','192.0.2.255',true],['192.0.2.128/25','192.0.2.127',false],['2001:db8::/32','2001:db8:ffff::1',true],['::/0','192.0.2.1',false],['0.0.0.0/0','2001:db8::1',false],['192.0.2.0/24','::ffff:192.0.2.1',true],['::ffff:192.0.2.1/120','192.0.2.99',true]]) assert.equal(contains(range,ip),want);
  const rows=['192.0.2.77/24','192.0.2.0/24','192.0.2.0/25','192.0.2.77'].map((ip_address,id)=>({id,ip_address}));
  assert.deepEqual(equivalentIPTargetRecords(rows,'192.0.2.5/24').map(r=>r.id),[0,1]);
  assert.deepEqual(deduplicateIPTargetRecords(rows).map(r=>r.ip_address),['192.0.2.0/24','192.0.2.0/25','192.0.2.77']);
  assertIdentityPostcondition([{id:'1',ip_address:'192.0.2.77/24',expires_at:null}], '192.0.2.0/24',null);
  assert.throws(()=>assertIdentityPostcondition(rows,'192.0.2.0/24',false));
});
test('host-only whitelist and observed IP contract remains strict; callback permits manual networks only', () => {
  assert.equal(normalizeIPAddress('192.0.2.0/24'),'');
  const body={site_id:'11111111-1111-4111-8111-111111111111',action:'ip_blocked',ip_address:'192.0.2.129/24',block_duration:'permanent',expires_at:null,block_type:'manual'};
  const result=validateMitigationUpdate(body); assert.equal(result.success,true); assert.equal(result.data.ip_address,'192.0.2.0/24'); assert.equal(result.data.expires_at,null);
  assert.equal(validateMitigationUpdate({...body,block_type:'automatic'}).success,false);
  assert.equal(validateMitigationUpdate({...body,action:'ip_unblocked'}).success,true);
});
test('CIDR application requires explicit support; old plugins retain host-only compatibility', () => {
  assert.equal(acknowledgesBlockTargets(['192.0.2.1'], {success:true}),true);
  for (const ack of [{success:true},{success:true,applied:true},{success:false,applied:true,block_target_format:'cidr-v1'},{success:true,applied:false,block_target_format:'cidr-v1'}]) {
    assert.equal(acknowledgesBlockTargets(['192.0.2.1','192.0.2.129/24'],ack),false);
  }
  assert.equal(acknowledgesBlockTargets(['192.0.2.129/24'],{success:true,applied:true,block_target_format:'cidr-v1'}),true);
});
