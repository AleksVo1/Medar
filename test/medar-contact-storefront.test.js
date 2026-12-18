'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const start = source.indexOf('    let contactRequest = null, contactAttempt = null;');
const end = source.indexOf('    // PAGE 5:', start);
assert.ok(start >= 0 && end > start);
const topic = 'Допомога з вибором меду';
const draft = {name:'Synthetic Visitor', contact:'@fixture_one', message:'Synthetic contact fixture'};

function setup(fetch) {
  const status = {textContent:'', classList:{add(){}, remove(){}}};
  const fields = {disabled:false};
  const attrs = new Map();
  const form = {
    isConnected:true, resetCount:0, reportValidity:() => true,
    querySelector:selector => selector === '#cf-status' ? status : fields,
    setAttribute:(key, value) => attrs.set(key, value), removeAttribute:key => attrs.delete(key),
    reset(){ this.resetCount++; },
  };
  const submit = vm.runInNewContext(source.slice(start,end)+'\nsubmitContactForm;', {
    window:{addEventListener(){}},
    FormData:class { get(key) { return draft[key]; } },
    ui:{contactTopic:topic}, contactTopicOptions:() => [{val:topic}], selectContactTopic(){},
    crypto:{randomUUID:() => '11111111-2222-4333-8444-555555555555'}, AbortController,
    setTimeout:() => 1, clearTimeout(){}, fetch,
  });
  return {status, fields, attrs, form, submit:() => submit({preventDefault(){}, currentTarget:form})};
}

test('storefront uses approved wording only after a confirmed commit or acknowledged retry', async () => {
  for (const status of [201, 200]) {
    let reply;
    const run = setup(() => new Promise(resolve => { reply = resolve; }));
    const result = run.submit();
    assert.equal(run.status.textContent, '');
    assert.equal(run.form.resetCount, 0);
    assert.equal(run.fields.disabled, true);
    reply(Response.json({received:true}, {status}));
    await result;
    assert.equal(run.status.textContent, 'Повідомлення надіслано.');
    assert.equal(run.form.resetCount, 1);
    assert.equal(run.fields.disabled, false);
    assert.equal(run.attrs.has('aria-busy'), false);
  }
});

test('an unavailable or unconfirmed request never clears the form or shows success', async () => {
  for (const response of [Response.json({error:'unavailable'}, {status:503}),
    Response.json({received:false}, {status:201}),
    Response.json({received:'true'}, {status:200}),
    new Response('not JSON', {status:200})]) {
    const run = setup(async () => response);
    await run.submit();
    assert.equal(run.status.textContent, 'Спробуйте ще раз.');
    assert.equal(run.form.resetCount, 0);
    assert.equal(run.fields.disabled, false);
  }
});
