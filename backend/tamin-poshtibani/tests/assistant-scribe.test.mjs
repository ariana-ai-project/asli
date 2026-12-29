import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const src=readFileSync(new URL("../../../frontend/tamin-poshtibani/assistant-scribe.js",import.meta.url),"utf8");
const session={available:true,model:"scribe_v2_realtime",token:"test only+"};

async function fixture(t, options={}){
  const window={}, partials=[], sockets=[];
  const controller=new AbortController();
  t.after(()=>controller.abort());
  class Socket {
    packets=[];
    constructor(url){this.url=new URL(url);sockets.push(this);}
    message(message_type,text){this.onmessage?.({data:JSON.stringify({message_type,text})});}
    send(data){this.packets.push(JSON.parse(data));}
    close(){this.closed=true;}
  }
  runInNewContext(src,{window,WebSocket:Socket,setTimeout,clearTimeout,AbortController,btoa,URLSearchParams});
  const args={signal:controller.signal,rate:16000,token:async()=>session,onPartial:text=>partials.push(text),...options};
  const start=()=>window.TP.createScribeTurn(args);
  const turn=start();
  await new Promise(setImmediate);
  return {turn,socket:sockets[0],partials,controller,sockets,start};
}

test("Scribe buffers leading PCM, streams live and resolves a single final commit",async t=>{
  const {turn,socket,partials}=await fixture(t);
  assert.equal(socket.url.origin,"wss://api.elevenlabs.io");
  assert.equal(socket.url.searchParams.get("token"),session.token);
  assert.equal(socket.url.searchParams.get("model_id"),session.model);
  assert.equal(socket.url.searchParams.get("language_code"),"fa");
  assert.equal(socket.url.searchParams.get("audio_format"),"pcm_16000");
  const frame=new Float32Array(512);
  frame.set([1,-1,.5]);
  for(let i=0;i<5;i++)turn.push(frame);
  assert.equal(socket.packets.length,0);
  socket.message("session_started");
  assert.equal(socket.packets.length,1);
  const bytes=Buffer.from(socket.packets[0].audio_base_64,"base64");
  assert.equal(bytes.length,5120);
  assert.deepEqual([0,2,4].map(i=>bytes.readInt16LE(i)),[32767,-32768,16384]);
  socket.message("partial_transcript","تأیید");
  turn.push(frame);
  const final=turn.finish();
  assert.equal(turn.finish(),final);
  socket.message("partial_transcript","ارسال");
  assert.deepEqual(partials,["تأیید"]);
  assert.deepEqual(socket.packets.map(x=>x.commit),[false,true]);
  assert.equal(socket.packets[1].sample_rate,16000);
  assert.equal(Buffer.from(socket.packets[1].audio_base_64,"base64").length,1024);
  socket.message("committed_transcript","  کارتابل  ");
  assert.equal(await final,"کارتابل");
  assert.ok(socket.closed);
});

test("stop during connection still sends the entire turn once at the real sample rate",async t=>{
  const {turn,socket}=await fixture(t,{rate:48000});
  turn.push(new Float32Array(22000));
  const result=turn.finish();
  socket.message("session_started");
  assert.equal(socket.packets.length,1);
  assert.equal(socket.packets[0].commit,true);
  assert.equal(socket.packets[0].sample_rate,48000);
  socket.message("committed_transcript","سلام");
  assert.equal(await result,"سلام");
});

test("socket failures, aborted turns and unexpected segments never promote partial approvals",async t=>{
  for(const event of ["abort","auth_error","close","committed_transcript","empty","backpressure","malformed"]){
    const {turn,socket,controller}=await fixture(t);
    socket.message("session_started");
    turn.push(new Float32Array(4096));
    socket.message("partial_transcript","تأیید می‌کنم");
    if(event==="abort")controller.abort();
    else if(event==="close")socket.onclose();
    else if(event==="malformed")socket.onmessage({data:"["});
    else if(event==="backpressure"){socket.bufferedAmount=2000000;turn.finish();}
    else if(event==="empty"){turn.finish();socket.message("committed_transcript","");}
    else socket.message(event,"تأیید می‌کنم");
    assert.equal(await turn.finish(),null,event);
    assert.ok(socket.closed);
  }
});

test("unavailable direct access uses batch immediately and backs off in this tab",async t=>{
  const {turn,sockets,start}=await fixture(t,{token:async()=>({available:false,providerStatus:403})});
  assert.equal(turn.failed,true);
  assert.equal(await turn.finish(),null);
  assert.equal(sockets.length,0);
  assert.equal(start(),null);
  assert.equal((await fixture(t,{rate:96000})).turn,null);
});

test("cancelling while obtaining a token does not connect afterwards",async t=>{
  let issue,signal;
  const {turn,controller,sockets}=await fixture(t,{token:s=>{signal=s;return new Promise(r=>{issue=r;});}});
  controller.abort();
  issue(session);
  assert.equal(await turn.finish(),null);
  assert.equal(signal.aborted,true);
  assert.equal(sockets.length,0);
});
