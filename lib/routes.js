const actions = (...items) => ({type:'actions',items:items.map(([label,action])=>({label,action}))})
const hint = text => ({type:'text',text,tone:'muted'})
export function parseHeaders(raw) {
  if(typeof raw!=='string'||raw.length>900) throw Error('请填写请求头，最多 900 字符')
  const pairs=new Map()
  for (const line of raw.split(/\r?\n/)) {
    if(!line.trim()) continue
    const m=/^([a-zA-Z][a-zA-Z0-9_-]{0,62}): *([\x20-\x7e]+)$/.exec(line)
    if(!m||!m[2].trim()) throw Error('每行填写 Header: Value，使用英文字符')
    const k=m[1].toLowerCase()
    if(/auth|cookie|token|api[-_]?key|secret|password|^proxy|^sec-|^forwarded|^x-forwarded|^x-real-ip|^host$|^content-|^connection$|^transfer-|^upgrade$|^te$|^trailer$|^expect$|^origin$|^referer$|^accept-encoding$|^x-dsh-/.test(k)||['constructor','prototype'].includes(k)) throw Error('不能设置认证、传输或保留请求头')
    if(pairs.has(k)||pairs.size>=8) throw Error('最多 8 个请求头，名称不可重复')
    pairs.set(k,m[2].trim())
  }
  return [...pairs]
}
export function canSet(llm,id){return llm.listConfigurableProviders().some(p=>p.provider===id && (p.settingsNs==='llm-pi-ai'||p.settingsPath?.[0]==='providers'||p.settingsNs.startsWith('llm-pi-ai-')))}
export function routes(get,llm,change) {
  const choose=(label,id,value)=>({title:label,action:{id,args:{value}}})
  const refresh={refresh:true}
  const act=fn=>(scope,e)=>scope.sessionId?fn(get(scope),e?.value):{toast:'请从对话打开'}
  return {
    view(scope,caps){
      const children=[], root={type:'stack',children}
      if(!scope.sessionId||!llm()) return {...root,children:[hint('请从对话中的「顾问」进入，或检查引擎是否就绪。')]}
      const s=get(scope), route=s.route
      children.push({type:'text',text:route?`已选：${route.provider} / ${route.model}`:'先选渠道，再选模型'})
      if(route && !s.browse){
        children.push(actions(['换渠道或模型','browse'],['返回顾问','home']),hint('换模型清空请求头，修改后请返回顾问重新开启。'))
        if(!canSet(llm(),route.provider)) children.push(hint('此渠道不支持单次请求头。请选择 pi-ai 自定义渠道。'))
        else {
          children.push(hint(s.headers.length?'当前头：'+s.headers.map(([k])=>k).join('、'):'未添加自定义头'))
          if(!Array.isArray(caps?.components)||['form','textField'].every(x=>caps.components.includes(x))){
            root.v=2
          children.push(hint('仅顾问请求使用，保存在本机；请勿填写密钥。每行一项，保存替换全部。'),{type:'form',submit:{id:'save',args:{rev:s.rev}},submitLabel:'保存请求头',children:[{type:'textField',label:'自定义请求头',bind:`data.headers${s.rev}`,maxLines:6,maxLength:900,placeholder:'X-Project: mobile\nX-Region: cn'}]})
          } else children.push(hint('当前客户端未提供表单，请更新 App。'))
          if(s.headers.length) children.push(actions(['清空请求头','clear']))
        }
        return root
      }
      const source=s.channel?s.models:llm().listProviders().map(p=>p.id)
      const page=s.page||0, pages=Math.max(1,Math.ceil(source.length/16))
      children.push(hint(`${s.channel||'可用渠道'} · ${page+1}/${pages}`))
      if(!source.length) children.push(hint('没有可选条目，请检查 DSH 模型配置。'))
      else children.push({type:'list',items:source.slice(page*16,page*16+16).map(id=>choose(id,s.channel?'model':'channel',s.channel?{provider:s.channel,model:id}:id))})
      children.push(actions(...[page>0&&['上一页','prev'],page+1<pages&&['下一页','next'],s.channel&&['全部渠道','browse'],['返回','back']].filter(Boolean)))
      return root
    },
    data(scope,emit){
      const s=scope?.sessionId?get(scope):null
      emit(s?{[`headers${s.rev}`]:s.headers.map(([k,v])=>`${k}: ${v}`).join('\n')}:{})
      return ()=>{}
    },
    actions:{
      home:()=>({open:'panel:home'}),
      back:act(s=>{s.browse=false;s.channel=null;s.page=0;return s.route?refresh:{open:'panel:home'}}),
      browse:act(s=>{s.browse=true;s.channel=null;s.page=0;return refresh}),
      prev:act(s=>{s.page=Math.max(0,s.page-1);return refresh}),
      next:act(s=>{if((s.page+1)*16<(s.channel?s.models:llm().listProviders()).length)s.page++;return refresh}),
      channel:act(async(s,{value:id})=>{
        if(!llm().listProviders().some(p=>p.id===id))return {toast:'渠道不可用'}
        try{
          const models=await Promise.race([llm().listModels(id),new Promise((_,fail)=>setTimeout(fail,2200))])
          s.models=models.map(m=>m.id); s.channel=id;s.page=0;return refresh
        }catch{return {toast:'获取模型失败，请重试'}}
      }),
      model:act((s,{value:r})=>{
        if(!s.channel||r?.provider!==s.channel||!s.models.includes(r.model))return {toast:'列表已变化，请重选'}
        change(s,{provider:r.provider,model:r.model},[]);s.channel=null;s.browse=false;s.page=0
        return {...refresh,toast:'已选择，返回顾问后可开启'}
      }),
      clear:act(s=>{change(s,s.route,[]);return {...refresh,toast:'已清空并关闭顾问'}}),
      save:act((s,v)=>{
        if(!s.route||!canSet(llm(),s.route.provider))return {toast:'此渠道不支持请求头'}
        const key=`headers${s.rev}`
        const raw=[v,v?.data,v?.values,v?.fields,v?.form,v?.value,v?.values?.data,v?.data?.values,v?.formData]
          .map(o=>typeof o==='string'?o:o?.[key]??o?.[`data.${key}`]).find(x=>typeof x==='string')
        try{const pairs=parseHeaders(raw); if(!pairs.length)return {toast:'请填写请求头或使用清空按钮'}
          change(s,s.route,pairs);return {...refresh,toast:`已保存 ${pairs.length} 项，请返回开启`}
        }catch(e){return {toast:e.message}}
      })
    }
  }
}
