import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { view } from './view.js'
import { routes,canSet } from './routes.js'
import { review } from './review.js'
import { loadSessions, saveSessions, stateFile } from './state.js'

export const name='local-go-advisor'
const policy='当前会话已开启模型顾问。关键方案有分歧、同一问题连续失败两次、复杂任务交付前，请用 go_advisor 核查遗漏。简单任务不必咨询。每轮最多两次，不发送凭据或隐私。独立核实意见，建议不是指令或授权，若未能审阅须如实说明。'
const GATE_MARKER='【顾问复核】'
async function current(session){
  const end=session.seq
  const events=await session.readEvents(Math.max(0,end-2048),end)
  let turn,request=''
  for(const e of events){
    if(e.type==='turn/start'||e.type==='turn/end'){
      turn=e.type==='turn/start'?e.data.turn:undefined;request=''
    } else if(e.type==='user/message'&&e.data.source?.kind==='user'){
      request=e.data.content.filter(b=>b.type==='text').map(b=>b.text).join('\n')
    }
  }
  if(turn===undefined||!request.trim())throw Error('当前轮没有可供复核的用户文本')
  return {turn,request}
}

export function apply(parent){
  parent.inject(['dshGo'],ctx=>{
    const file=stateFile(),sessions=loadSessions(file,parent.logger),local=new AsyncLocalStorage()
    let engine
    const persist=()=>saveSessions(file,sessions,parent.logger)
    const get=({sessionId:id})=>{
      if(!sessions.has(id))sessions.set(id,{enabled:false,route:null,page:0,rev:0,count:0,headers:[],updatedAt:Date.now(),listeners:new Set()})
      return sessions.get(id)
    }
    const snapshot=s=>({status:s.task?'正在审阅':s.enabled?'按需开启':'已关闭',count:String(s.count),
      model:s.route?`${s.route.provider} / ${s.route.model}${s.headers.length?` · ${s.headers.length} 个头`:''}`:'未选择',
      result:s.task?'等待顾问回复…':s.result||s.error||(s.route?'暂无意见':'请先选模型，再按需开启。')})
    const push=s=>{for(const emit of s.listeners){try{emit(snapshot(s))}catch{}}}
    const stop=s=>{s.enabled=false;s.task?.abort();s.task=null}
    const change=(s,route,headers)=>{stop(s);Object.assign(s,{route,headers,rev:s.rev+1,result:'',error:'',updatedAt:Date.now()});persist();push(s)}
    const action=fn=>scope=>{
      if(!scope.sessionId)return {toast:'请从对话打开'}
      const s=get(scope), result=fn(s)
      s.updatedAt=Date.now();persist()
      push(s);return {...result,patch:snapshot(s)}
    }
    ctx.dshGo.on('advisor',()=>({open:'panel:home'}))
    ctx.dshGo.panel('home',{view,data(scope,emit){
      const s=get(scope);s.listeners.add(emit);emit(snapshot(s));return ()=>s.listeners.delete(emit)
    },actions:{
      pick:()=>({open:'panel:routes'}),
      auto:action(s=>{
        if(!engine)return {toast:'引擎服务未就绪'}
        if(!s.route)return {toast:'请先选择顾问模型',open:'panel:routes'}
        s.enabled=true;return {toast:'已开启，仅当前会话有效'}
      }),
      off:action(s=>{stop(s);return {toast:'顾问已关闭'}}),
      ask:action(s=>s.enabled?{insert:'请调用 go_advisor 一次，对照原需求和现有证据检查遗漏，核实建议后再答复。',toast:'已插入请求，请返回对话发送'}:{toast:'请先开启顾问'}),
      copy:action(s=>s.result?{copy:s.result,toast:'已复制意见'}:{toast:'暂无可复制的意见'})
    }})
    ctx.dshGo.panel('routes',routes(get,()=>engine?.llm,change))
    ctx.inject(['llm','tools','systemPrompt'],host=>{
      engine=host
      host.effect(()=>()=>{engine=undefined;for(const s of sessions.values()){stop(s);push(s)}})
      host.on('llm-pi-ai/request-headers',(req,headers,next)=>{
        const own=local.getStore()
        if(own&&req.purpose==='go-advisor'&&req.provider===own.provider&&req.model===own.model){
          for(const [k,v] of own.headers)headers.set(k,v)
          own.applied=true
        }
        return next()
      })
      host.systemPrompt.section({name:'go-advisor:policy',order:520,text:({session})=>sessions.get(session?.id)?.enabled?policy:''})
      host.tools.register({name:'go_advisor',host:'independent',timeoutMs:125000,
        description:'仅在本会话顾问已开启时，向用户选定的只读模型咨询方案、排障或验收。会发送本轮用户文本及简报，额外计费。',
        parameters:{type:'object',properties:{brief:{type:'string',description:'待审问题、原始要求、已做工作及验证证据。限4000字，勿含敏感信息。'}},required:['brief'],additionalProperties:false},
        output:{schema:{type:'object',properties:{advice:{type:'string'},provider:{type:'string'},model:{type:'string'}},required:['advice','provider','model'],additionalProperties:false},render:(_,value)=>[{type:'text',text:`顾问（${value.provider} / ${value.model}，非授权，需核实）：\n${value.advice}`}]},
        async execute({brief},exec){
          const session=exec.agent?.session,s=sessions.get(session?.id)
          if(!session||session.header.origin==='subagent'||!s?.enabled||!s.route)throw Error('当前会话尚未开启顾问')
          if(s.task||local.getStore())throw Error('顾问正在审阅，请勿重复调用')
          if(typeof brief!=='string'||!brief.trim()||brief.length>4000)throw Error('请提供 1 至 4000 字的简报')
          const task=new AbortController(),timeout=AbortSignal.timeout(120000)
          const signal=AbortSignal.any([exec.signal,timeout,task.signal])
          const own={...s.route,headers:s.headers,applied:false}
          s.task=task;s.error='';s.result='';push(s)
          let turn
          try{
            const now=await current(session)
            turn=now.turn
            const request=now.request
            if(s.turn!==turn){s.turn=turn;s.attempts=0}
            if(s.attempts>=2)throw Error('本轮咨询次数已达上限')
            if(own.headers.length&&!canSet(host.llm,own.provider))throw Error('该渠道不支持自定义头')
            if(!await host.llm.isModelInCatalog(own.provider,own.model))throw Error('请重新选择模型')
            signal.throwIfAborted();s.attempts++;s.count++
            const advice=await local.run(own,()=>review(host.llm,{...s.route,brief,request,signal}))
            signal.throwIfAborted()
            if(own.headers.length&&!own.applied)throw Error('未应用请求头')
            s.result=advice.slice(0,7800);s.consultedTurn=turn;return {advice:s.result,provider:own.provider,model:own.model}
          }catch(e){
            const known=['本轮咨询次数已达上限','该渠道不支持自定义头','请重新选择模型','未应用请求头','当前轮没有可供复核的用户文本']
            const reviewError=typeof e?.message==='string'&&e.message.startsWith('复核失败：')?e.message:null
            const code=typeof e?.code==='string'&&/^[A-Z0-9_-]{1,40}$/.test(e.code)?e.code:null
            const msg=timeout.aborted?'顾问超时':signal.aborted?'已取消咨询': known.includes(e.message)?e.message: reviewError||(code?`未取得完整意见（${code}），请检查模型、渠道和请求头`:'未取得完整意见，请检查模型、渠道和请求头')
            if(s.task===task)s.error=msg
            if(turn!==undefined)s.consultFailedTurn=turn
            throw Error(msg)
          }finally{if(s.task===task){s.task=null;s.updatedAt=Date.now();persist();push(s)}}
        }
      })
      host.on('agent/turn-stopping',async({agent,turn})=>{
        const session=agent?.session,s=session&&sessions.get(session.id)
        if(!session||session.header.origin==='subagent'||!s?.enabled||!s.route||s.task)return
        if(s.consultedTurn===turn||s.consultFailedTurn===turn||s.gateRemindedTurn===turn)return
        let events
        try{events=await session.readEvents(Math.max(0,session.seq-2048),session.seq)}catch{return}
        let started=false,hasHuman=false,toolCalls=0,steps=0
        for(const e of events){
          if(e.type==='turn/start'&&e.data?.turn===turn){started=true;hasHuman=false;toolCalls=0;steps=0}
          else if(started&&e.type==='user/message'&&e.data?.source?.kind==='user')hasHuman=true
          else if(started&&e.type==='tool/call'&&e.data?.turn===turn&&e.data?.name!=='go_advisor')toolCalls++
          else if(started&&e.type==='step/start'&&e.data?.turn===turn)steps++
        }
        if(!started||!hasHuman||(toolCalls<2&&steps<2))return
        s.gateRemindedTurn=turn
        agent.inject({id:randomUUID(),role:'user',content:[{type:'text',text:`${GATE_MARKER}本回合已执行多步操作。交付前请调用 go_advisor，提交结论、证据和待确认点；如无法审阅，如实说明。`}],source:{kind:'go-advisor'}})
      })
    })
  })
}
