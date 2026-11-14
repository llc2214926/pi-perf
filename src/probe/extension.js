// Only a temporary -e bridge. Loading this file without the dedicated preload is a no-op.
export default function bridge(pi) {
  const probe=globalThis[Symbol.for('pi-perf.probe.v1')];if(!probe)return;
  let generation=probe.generation(),commands=false,captureId=probe.captureId();
  const calls=new Map();
  const active=()=>{if(captureId!==probe.captureId()){captureId=probe.captureId();calls.clear();}return generation===probe.generation()&&probe.isRecording();};
  function toolSource(name) {
    // Read at invocation, never backfill from a newer same-named tool at capture end.
    try {
      const tools=pi.getAllTools();
      if(tools.length>1024)return null;
      const tool=tools.find(t=>t.name===name),info=tool?.sourceInfo;
      return info?.path??null;
    } catch {return null;}
  }
  pi.on('session_start',()=>{
    generation=probe.generation();calls.clear();probe.capability('public-events','pi public events; delivery boundaries, not handler dispatch duration');probe.marker('session_start delivery');
    if(!commands) {
      const names=['perf-start','perf-stop','perf-status'];
      const taken=pi.getCommands();
      const ownsName=name=>typeof name==='string'&&names.includes(name.replace(/:\d+$/,''));
      if(taken.some(c=>ownsName(c.name)||ownsName(c.invocationName))){probe.marker('perf command conflict; commands not registered');return;}
      for(const name of names)pi.registerCommand(name,{description:`pi-perf ${name.slice(5)} (diagnostic session only)`,handler:async (_args,ctx)=>{
        if(generation!==probe.generation())return;
        if(name==='perf-start')probe.requestStart();else if(name==='perf-stop')await probe.stop();
        ctx.ui.notify(probe.status(),'info');
      }});
      commands=true;
    }
  });
  pi.on('tool_execution_start',event=>{
    if(!active()||calls.size>=1024||typeof event.toolCallId!=='string')return;
    const parent=calls.get(event.parentToolCallId)?.id??null,path=toolSource(event.toolName);
    const token=probe.begin(path,'tool',event.toolName,{parentId:parent,kind:path?.startsWith('builtin:')?'core':'extension',status:'partial',method:'public source snapshot; execute version not independently verified'});
    if(token)calls.set(event.toolCallId,token);
  });
  pi.on('tool_execution_end',event=>{
    if(!active())return;
    const token=calls.get(event.toolCallId);calls.delete(event.toolCallId);
    const duration=typeof event.durationMs==='number'&&Number.isFinite(event.durationMs)&&event.durationMs>=0?event.durationMs:null;
    if(token)probe.end(token,event.isError?'error':'ok',duration);
    else {const tail=probe.begin(null,'tool',event.toolName,{startKnown:false});probe.end(tail,event.isError?'error':'ok',duration);}
  });
  for(const event of ['agent_start','agent_end','agent_settled','turn_start','turn_end','before_provider_request','after_provider_response'])pi.on(event,()=>{if(active())probe.marker(event);});
  pi.on('session_shutdown',async()=>{if(generation!==probe.generation())return;await probe.invalidate();calls.clear();});
}
