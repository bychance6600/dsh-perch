import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { perchRecall } from '../../src/toolnotes.js';
import { writeNote } from '../../src/capture.js';

const OWNER={kind:'owner',id:null};
function seed() {
  const dir=mkdtempSync(join(tmpdir(),'review-recall-')); const file=join(dir,'events.jsonl');
  const now=()=>new Date('2026-12-26T02:00:00Z');
  writeNote({file,kind:'judgment',body:'咖啡 晚上 睡不着 早上 清醒',stance:'adopt',refs:[],audience:OWNER,now,id:'r1'});
  writeNote({file,kind:'judgment',body:'咖啡 晚上 睡不着 下午 犯困',stance:'adopt',refs:[],audience:OWNER,now,id:'r2'});
  writeNote({file,kind:'judgment',body:'咖啡 早上 清醒 下午 犯困',stance:'adopt',refs:[],audience:OWNER,now,id:'r3'});
  writeNote({file,kind:'refusal',body:'我不想再熬夜了',refs:[],audience:OWNER,now,id:'r4'});
  return { dir, file };
}

test('T-109: perch_recall kind=review 只读返回经验与关系回看候选，不写账本', () => {
  const {dir,file}=seed();
  try {
    const before=readFileSync(file);
    const deps={file,reader:{viewer:'owner',instanceId:'i1'}};
    const r=perchRecall({kind:'review'},deps);
    assert.equal(r.ok,true);
    assert.ok(Array.isArray(r.items)&&r.items.length>=1);
    assert.match(r.items[0].text,/主题「/);
    assert.equal(r.items[0].citable,false);
    const off=perchRecall({kind:'review'},{...deps,settings:{day:{growthIntegrationMode:'off'}}});
    assert.equal(off.ok,true); assert.equal(off.items.length,0,'off 应返回空');
    const small=perchRecall({kind:'review'},{...deps,settings:{day:{growthIntegrationMaxChars:200}}});
    assert.equal(small.ok,true); assert.ok([...small.items[0].text].length <= 200,'设置 200 字应生效');
    const guest=perchRecall({kind:'review'},{...deps,reader:{viewer:'guest',instanceId:'i1'}});
    assert.equal(guest.ok,true); assert.equal(guest.items.length,0,'guest 返回空');
    assert.deepEqual(readFileSync(file),before,'只读：不得写账本');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
