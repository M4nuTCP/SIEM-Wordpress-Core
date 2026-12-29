import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateNextRun} from '../src/utils/reportSchedule.ts';

const next=(frequency,day,hour,zone,now,minute=0)=>calculateNextRun(frequency,day,hour,minute,zone,new Date(now)).replace('.000Z','Z');

test('zones with half or quarter hours keep their minutes',()=>{
  assert.equal(next('monthly',10,9,'Asia/Kolkata','2026-11-05T00:00:00Z'),'2026-11-10T03:30:00Z');
  assert.equal(next('monthly',10,9,'Asia/Kathmandu','2026-11-05T00:00:00Z'),'2026-11-10T03:15:00Z');
  assert.equal(next('monthly',10,9,'America/St_Johns','2026-11-05T00:00:00Z'),'2026-11-10T12:30:00Z');
});

test('a weekly run does not break when local and UTC dates are in different months',()=>{
  // Monday 30 Nov, 21:00 in New York is Tuesday 1 Dec, 02:00 UTC.
  assert.equal(next('weekly',1,21,'America/New_York','2026-11-30T15:00:00Z'),'2026-12-01T02:00:00Z');
  assert.equal(next('weekly',1,21,'America/New_York','2026-12-01T02:00:00Z'),'2026-12-08T02:00:00Z');
  // It is already Tuesday 1 Dec, 00:30 in Madrid, but still November in UTC.
  assert.equal(next('weekly',2,8,'Europe/Madrid','2026-11-30T23:30:00Z'),'2026-12-01T07:00:00Z');
  assert.equal(next('weekly',0,9,'Europe/Madrid','2026-11-30T23:30:00Z'),'2026-12-06T08:00:00Z');
});

test('a change of offset does not move the day',()=>{
  assert.equal(next('monthly',10,22,'America/New_York','2026-03-01T12:00:00Z'),'2026-03-11T02:00:00Z');
  assert.equal(next('monthly',1,0,'Europe/Madrid','2026-03-15T12:00:00Z'),'2026-03-31T22:00:00Z');
  assert.equal(next('monthly',1,0,'Europe/Madrid','2026-10-15T12:00:00Z'),'2026-10-31T23:00:00Z');
});

test('an hour skipped by the clock change runs after it, a repeated one runs once',()=>{
  assert.equal(next('monthly',29,2,'Europe/Madrid','2026-03-20T00:00:00Z',30),'2026-03-29T01:30:00Z');
  assert.equal(next('monthly',25,2,'Europe/Madrid','2026-10-20T00:00:00Z',30),'2026-10-25T00:30:00Z');
  assert.equal(next('monthly',25,2,'Europe/Madrid','2026-10-25T00:30:00Z',30),'2026-11-25T01:30:00Z');
});

test('a day the month does not have means its last day',()=>{
  assert.equal(next('monthly',31,9,'UTC','2027-02-01T00:00:00Z'),'2027-02-28T09:00:00Z');
  assert.equal(next('monthly',31,9,'UTC','2028-02-01T00:00:00Z'),'2028-02-29T09:00:00Z');
  assert.equal(next('monthly',31,9,'UTC','2027-02-28T09:00:00Z'),'2027-03-31T09:00:00Z');
  assert.equal(next('monthly',31,9,'UTC','2027-01-31T10:00:00Z'),'2027-02-28T09:00:00Z');
});

test('quarterly and annual runs keep their period across the year',()=>{
  assert.equal(next('quarterly',5,9,'UTC','2026-11-05T09:00:00Z'),'2027-02-05T09:00:00Z');
  assert.equal(next('annual',5,9,'UTC','2026-11-01T00:00:00Z'),'2026-11-05T09:00:00Z');
  assert.equal(next('annual',5,9,'UTC','2026-11-05T09:00:00Z'),'2027-11-05T09:00:00Z');
  assert.equal(next('annual',29,9,'UTC','2028-02-29T09:00:00Z'),'2029-02-28T09:00:00Z');
});

test('an unknown zone falls back to UTC and an unknown frequency to monthly',()=>{
  assert.equal(next('monthly',5,9,'Mars/Olympus','2026-11-01T00:00:00Z'),'2026-11-05T09:00:00Z');
  assert.equal(next('custom',5,9,'UTC','2026-11-06T00:00:00Z'),'2026-12-05T09:00:00Z');
});

test('the next run is always in the future and at the requested local time',()=>{
  const zones=['UTC','Europe/Madrid','America/New_York','Asia/Kolkata','Pacific/Chatham','Pacific/Kiritimati','America/Sao_Paulo'];
  for(const zone of zones)for(const [frequency,days] of [['weekly',[0,1,6]],['monthly',[1,15,31]],['quarterly',[1,31]],['annual',[1,30]]]){
    for(const day of days)for(const hour of [0,9,23])for(let i=0;i<400;i+=7){
      const now=new Date(Date.UTC(2026,0,1,(i*5)%24,i%60)+i*86400000);
      const run=new Date(calculateNextRun(frequency,day,hour,0,zone,now));
      assert.ok(run>now,`${zone} ${frequency} ${day} ${hour} ${now.toISOString()}`);
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,hourCycle:'h23',weekday:'short',day:'numeric',hour:'numeric'}).formatToParts(run).map(p=>[p.type,p.value]));
      assert.equal(Number(parts.hour),hour);
      if(frequency==='weekly')assert.equal(parts.weekday,['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][day]);
      else if(day<=28)assert.equal(Number(parts.day),day);
    }
  }
});
