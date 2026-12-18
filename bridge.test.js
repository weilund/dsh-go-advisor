import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createTestHost} from './test/kit/lib/testing.js'
import {checkView} from './test/kit/lib/view-check.js'
import {apply} from './lib/index.js'
import {parseHeaders} from './lib/routes.js'
test('拒绝认证、重复和注入头',()=>{
 for(const x of ['Authorization: a','Cookie: x','X: a\rB: x','X: a\nx: b','Host: evil','Content-Length: 1'])assert.throws(()=>parseHeaders(x))
})
test('面板选择、请求隔离、取消和限次',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'go-advisor-bridge-'))
 process.env.DSH_HOME=home
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
 let tool,section,blocked=false,started
 const provider='test',model='a/b',scope={sessionId:'one'}
 const llm={listProviders:()=>[{id:provider}],listConfigurableProviders:()=>[{provider,settingsNs:'llm-pi-ai'}],listModels:async()=>[{id:model}],isModelInCatalog:async()=>true,
 async *stream(options){
   assert.equal(options.model,model);assert.equal(options.provider,provider);assert.ok(!options.tools?.length)
   const headers=new Headers(),other=new Headers()
   host.emitEvent('llm-pi-ai/request-headers',{...options,purpose:'chat'},other,()=>other)
   host.emitEvent('llm-pi-ai/request-headers',options,headers,()=>headers)
   assert.equal(headers.get('x-project'),'mobile');assert.equal(other.has('x-project'),false)
   if(blocked){started();await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}))}
   yield {type:'text-delta',text:'结论：通过\n证据：测试完成\n建议：无'}; yield {type:'finish',reason:{kind:'stop'}}
 }}
 const host=createTestHost({dir:import.meta.dirname,services:{llm,tools:{register:x=>tool=x},systemPrompt:{section:x=>section=x}}})
 apply(host.ctx);t.after(()=>host.dispose())
 const tap=async(id,action,value)=>{const r=await host.invoke(id,{scope,action,value,surface:'panel'});assert.deepEqual(r.issues,[]);return r.effects}
 const check=async()=>{const {view}=await host.view('routes',scope,{components:['form','textField']});assert.deepEqual(checkView(view,{budget:'panel'}).issues.filter(x=>x.kind!=='note'),[]);return view}
 const session={header:{},id:'one',seq:2,readEvents:async()=>[{type:'turn/start',data:{turn:1}},{type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'测试需求'}]}}]}
 const run=(id='one')=>tool.execute({brief:'验收'},{agent:{session:{...session,id}},signal:new AbortController().signal})
 assert.equal(section.text({session}),'');await assert.rejects(run(),/尚未开启/)
 await check();await tap('routes','channel',{value:provider});await check();await tap('routes','model',{value:{provider,model}})
 const form=(await check()).children.find(c=>c.type==='form');assert.ok(form)
 await tap('routes','save',{values:{headers1:'X-Project: mobile'}});await check();await tap('home','auto');assert.ok(section.text({session}))
 await assert.rejects(run('two'),/尚未开启/);assert.match((await run()).advice,/通过/)
 blocked=true;const ready=new Promise(r=>started=r);const pending=run();await ready;await assert.rejects(run(),/重复/);await tap('home','off');await assert.rejects(pending,/取消/)
 await tap('home','auto');await assert.rejects(run(),/上限/)
})
