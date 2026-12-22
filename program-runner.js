/* Keep a single isolated Python worker warm; dispose on abort, failure, or timeout. */
(() => {
 const cdn = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
 let runtime=null;
 const workerBody = async (cdn) => {
  let py;
  try {
   importScripts(cdn + 'pyodide.js');
   py = await loadPyodide({indexURL:cdn});
   postMessage({type:'ready'});
  } catch {
   postMessage({type:'error',message:'Python 环境没有加载成功。请检查网络后重试。'});
   return;
  }
  self.onmessage = ({data:{job,code,inputs}}) => {
   const results=[];
   for(const input of inputs){
    const lines=input.replace(/\r\n?/g,'\n').split('\n');
    if(lines.at(-1)==='')lines.pop();
    let error='', total=0, chunks=[];
    let pos=0;
    const sink={write(bytes){
     const remaining=Math.max(0,32768-total);
     if(remaining)chunks.push(bytes.slice(0,remaining));
     total+=bytes.length;
     return bytes.length;
    }};
    py.setStdin({stdin:()=>lines[pos++],isatty:false});
    py.setStdout(sink);
    py.setStderr({batched:s=>{if(error.length<4000)error+=(s+'\n').slice(0,4000-error.length)}});
    const scope=py.toPy({__name__:'__main__',__file__:'main.py'});
    try {
     const value=py.runPython(code,{globals:scope,filename:'main.py'});
     if(value&&typeof value.destroy==='function')value.destroy();
    } catch(e) {
     error=String(e).split('\n').slice(-9).join('\n').slice(-4000);
    } finally {scope.destroy();}
    const bytes=new Uint8Array(Math.min(total,32768));
    let i=0;
    for(const chunk of chunks){bytes.set(chunk,i);i+=chunk.length;}
    if(total>32768&&!error)error='输出过长（最多保留 32 KB）。';
    results.push({output:new TextDecoder().decode(bytes),error});
   }
   postMessage({type:'result',job,results});
  };
 };
 const bridge = (token, source) => {
  const upstream=parent.postMessage.bind(parent);
  const send=(m)=>upstream({token,...m},'*');
  let worker;
  addEventListener('message', e=>{
   if(e.source!==parent || e.data?.token!==token || !worker) return;
   worker.postMessage({job:e.data.job,code:e.data.code,inputs:e.data.inputs});
  });
  try{
   const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
   worker=new Worker(url);
   worker.onmessage=e=>{
    const d=e.data;
    if(d?.type==='ready'||d?.type==='result'||d?.type==='error')send(d);
   };
   worker.onerror=()=>send({type:'error',message:'Python 运行中断。请重新运行。'});
  } catch { send({type:'error',message:'此浏览器无法启动 Python。请试试浏览器最新版。'}); }
 };

 function createRuntime(){
  const token=crypto.randomUUID(),frame=document.createElement('iframe');
  frame.hidden=true;frame.sandbox='allow-scripts';frame.referrerPolicy='no-referrer';
  let resolveReady,rejectReady;
  const r={frame,token,job:null,ready:false,dead:false};
  r.loading=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});
  // Prewarming may fail while no one is awaiting it; the next run can retry.
  r.loading.catch(()=>{});
  function destroy(message){
   if(r.dead)return;
   r.dead=true;clearTimeout(r.loadTimer);
   removeEventListener('message',receive);
   if(!r.ready)rejectReady(new Error(message));
   r.job?.finish(new Error(message));
   frame.remove();if(runtime===r)runtime=null;
  }
  r.destroy=destroy;
  function receive(e){
   if(r.dead||e.source!==frame.contentWindow||e.origin!=='null'||e.data?.token!==token)return;
   const d=e.data;
   if(d.type==='error'){destroy(String(d.message||'运行失败').slice(0,300));return;}
   if(d.type==='ready'&&!r.ready){r.ready=true;clearTimeout(r.loadTimer);resolveReady();return;}
   const j=r.job;
   if(d.type!=='result'||!j||d.job!==j.id)return;
   const results=d.results;
   if(!Array.isArray(results)||results.length!==j.count||results.some(x=>typeof x?.output!=='string'||typeof x?.error!=='string')){
    destroy('没有收到有效的运行结果。');return;
   }
   j.finish(null,results.map(x=>({output:x.output.slice(0,32768),error:x.error.slice(0,4000)})));
  }
  const csp="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' 'unsafe-eval' "+cdn+"; connect-src "+cdn+"; worker-src blob:; base-uri 'none'; form-action 'none'";
  const source='('+workerBody.toString()+')('+JSON.stringify(cdn)+');';
  frame.srcdoc='<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><scr'+'ipt>('+bridge.toString()+')('+JSON.stringify(token)+','+JSON.stringify(source)+');</scr'+'ipt>';
  addEventListener('message',receive);
  r.loadTimer=setTimeout(()=>destroy('Python 环境加载超时，请检查网络后重试。'),45000);
  document.body.append(frame);
  return r;
 }
 const getRuntime=()=>runtime&&!runtime.dead?runtime:(runtime=createRuntime());
 globalThis.prewarmStudyPython=()=>getRuntime().loading.catch(()=>{});
 globalThis.runStudyPython=async(code,inputs,onReady,signal)=>{
  if(signal?.aborted)throw new Error('已停止运行');
  const r=getRuntime();
  const stop=()=>r.destroy('已停止运行');
  signal?.addEventListener('abort',stop,{once:true});
  try {
   await r.loading;
   if(r.dead||signal?.aborted)throw new Error('已停止运行');
   if(r.job)throw new Error('已有代码正在运行。');
   onReady?.();
   return await new Promise((resolve,reject)=>{
    let timer;
    const id=crypto.randomUUID();
    const finish=(err,results)=>{
     clearTimeout(timer);r.job=null;
     if(err)reject(err);else resolve(results);
    };
    r.job={id,count:inputs.length,finish};
    timer=setTimeout(()=>r.destroy('运行超时。检查是否有死循环，或尝试缩小输入。'),6000);
    r.frame.contentWindow.postMessage({token:r.token,job:id,code,inputs},'*');
   });
  } finally {signal?.removeEventListener('abort',stop);}
 };
 addEventListener('pagehide',()=>runtime?.destroy('页面已关闭'));
})();
