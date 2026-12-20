/* Untrusted Python stays in a worker created by an opaque-origin iframe. */
globalThis.runStudyPython = (code, inputs, onReady, signal) => new Promise((resolve, reject) => {
 const cdn = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
 if(signal?.aborted) { reject(new Error('已停止运行')); return; }
 const token = crypto.randomUUID();
 const frame = document.createElement('iframe');
 frame.hidden = true;
 frame.sandbox = 'allow-scripts';
 frame.referrerPolicy = 'no-referrer';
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
  self.onmessage = ({data:{code,inputs}}) => {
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
     py.runPython(code,{globals:scope,filename:'main.py'});
    } catch(e) {
     error=String(e).split('\n').slice(-9).join('\n').slice(-4000);
    } finally {scope.destroy();}
    const bytes=new Uint8Array(Math.min(total,32768));
    let i=0;
    for(const chunk of chunks){bytes.set(chunk,i);i+=chunk.length;}
    if(total>32768&&!error)error='输出过长（最多保留 32 KB）。';
    results.push({output:new TextDecoder().decode(bytes),error});
   }
   postMessage({type:'result',results});
  };
 };
 const bridge = (token, source) => {
  const upstream=parent.postMessage.bind(parent);
  const send=(m)=>upstream({token,...m},'*');
  let worker;
  addEventListener('message', e=>{
   if(e.source!==parent || e.data?.token!==token || !worker) return;
   worker.postMessage({code:e.data.code,inputs:e.data.inputs});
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
 let timer, finished = false;
 function finish(error,result){
  if(finished)return;
  finished=true;
  clearTimeout(timer);
  removeEventListener('message',receive);
  signal?.removeEventListener('abort',stop);
  frame.remove();
  if(error)reject(new Error(error));else resolve(result);
 }
 const stop=()=>finish('已停止运行');
 let running=false;
 function receive(e){
  if(e.source!==frame.contentWindow||e.origin!=='null'||e.data?.token!==token)return;
  if(e.data.type==='error')finish(String(e.data.message||'运行失败').slice(0,300));
  if(e.data.type==='ready'&&!running){
   running=true;
   clearTimeout(timer);timer=setTimeout(()=>finish('运行超时。检查是否有死循环，或尝试缩小输入。'),6000);
   onReady?.();
   frame.contentWindow.postMessage({token,code,inputs},'*');
  }
  if(running&&e.data.type==='result'){
   const res=e.data.results;
   if(!Array.isArray(res)||res.length!==inputs.length||res.some(x=>typeof x?.output!=='string'||typeof x?.error!=='string'))return finish('没有收到有效的运行结果。');
   finish(null,res.map(x=>({output:x.output.slice(0,32768),error:x.error.slice(0,4000)})));
  }
 }
 const csp="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' 'unsafe-eval' "+cdn+"; connect-src "+cdn+"; worker-src blob:; base-uri 'none'; form-action 'none'";
 const source='('+workerBody.toString()+')('+JSON.stringify(cdn)+');';
 frame.srcdoc='<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><scr'+'ipt>('+bridge.toString()+')('+JSON.stringify(token)+','+JSON.stringify(source)+');</scr'+'ipt>';
 addEventListener('message',receive);
 signal?.addEventListener('abort',stop,{once:true});
 timer=setTimeout(()=>finish('Python 环境加载超时，请检查网络后重试。'),45000);
 document.body.append(frame);
});
