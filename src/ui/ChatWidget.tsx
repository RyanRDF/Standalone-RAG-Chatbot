'use client';

import { useEffect, useRef, useState } from 'react';

export interface ChatWidgetProps {
  botName?: string; welcomeMessage?: string; suggestions?: string[]; placeholder?: string;
  accentColor?: string; logoUrl?: string; endpoint?: string; clientId?: string;
}
interface Citation { id:string; title:string; page?:number; previewUrl?:string }
interface Media { id:string; type:'image'|'document'|'link'; url:string; title:string; alt?:string; downloadable:boolean }
interface Message { role:'user'|'assistant'; content:string; citations?:Citation[]; media?:Media[] }
interface Conversation { id:string; token?:string; expiresAt:string }

export default function ChatWidget({ botName='Assistant', welcomeMessage='Hi! How can I help you today?', suggestions=[], placeholder='Type your question...', accentColor, logoUrl, endpoint='/api/v1/chat', clientId }:ChatWidgetProps){
  const [open,setOpen]=useState(false); const [messages,setMessages]=useState<Message[]>([{role:'assistant',content:welcomeMessage}]); const [input,setInput]=useState(''); const [sending,setSending]=useState(false); const [conversation,setConversation]=useState<Conversation>(); const bottomRef=useRef<HTMLDivElement>(null);
  const accent=accentColor?({'--chat-accent':accentColor} as React.CSSProperties):undefined;
  useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:'smooth'})},[messages,sending]);

  async function send(question:string){const trimmed=question.trim();if(!trimmed||sending)return;setInput('');setMessages(v=>[...v,{role:'user',content:trimmed}]);setSending(true);
    try{const browserLocale=navigator.language.split('-')[0];const locale=browserLocale==='id'||browserLocale==='en'?browserLocale:undefined;const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(clientId?{'X-Chat-Client':clientId}:{})},body:JSON.stringify({message:trimmed,conversation,locale,stream:false})});const data=await response.json();if(response.ok&&data.conversation)setConversation(data.conversation);setMessages(v=>[...v,{role:'assistant',content:response.ok&&data.answer?.markdown?data.answer.markdown:(data.error??FALLBACK_ERROR),citations:response.ok?data.citations:undefined,media:response.ok?data.media:undefined}]);}catch{setMessages(v=>[...v,{role:'assistant',content:FALLBACK_ERROR}])}finally{setSending(false)}}
  function reset(){if(conversation){const base=endpoint.replace(/\/chat\/?$/,'');void fetch(`${base}/conversations/${conversation.id}`,{method:'DELETE',headers:{...(conversation.token?{'X-Conversation-Token':conversation.token}:{}),...(clientId?{'X-Chat-Client':clientId}:{})}})}setConversation(undefined);setMessages([{role:'assistant',content:welcomeMessage}])}
  const fresh=messages.length===1;
  return <div style={accent}>
    <button type="button" onClick={()=>setOpen(v=>!v)} aria-label={open?'Close chat':'Open chat'} className="fixed bottom-5 right-5 z-50 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition hover:brightness-110" style={{backgroundColor:'var(--chat-accent)'}}>{open?<CloseIcon/>:<ChatIcon/>}</button>
    {open&&<div className="fixed bottom-24 right-5 z-50 flex h-[36rem] w-[min(25rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
      <header className="flex items-center justify-between px-4 py-3 text-white" style={{backgroundColor:'var(--chat-accent)'}}><div className="flex items-center gap-3">{logoUrl&&<img src={logoUrl} alt="" className="h-9 w-9 rounded-full bg-white object-contain"/>}<div><p className="font-semibold">{botName}</p><p className="flex items-center gap-1.5 text-xs text-white/80"><span className="h-2 w-2 rounded-full bg-emerald-300"/>Online</p></div></div><button onClick={reset} className="rounded px-2 py-1 text-xs text-white/80 hover:bg-white/15">Reset</button></header>
      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4">{messages.map((m,i)=><Bubble key={i} message={m}/>)}{sending&&<TypingIndicator/>}<div ref={bottomRef}/></div>
      {fresh&&suggestions.length>0&&<div className="flex flex-wrap gap-2 border-t border-slate-200 px-4 py-3">{suggestions.map(s=><button key={s} onClick={()=>send(s)} className="rounded-full bg-slate-100 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-200">{s}</button>)}</div>}
      <form onSubmit={e=>{e.preventDefault();void send(input)}} className="flex gap-2 border-t border-slate-200 p-3"><input value={input} onChange={e=>setInput(e.target.value)} placeholder={placeholder} disabled={sending} className="flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm outline-none focus:border-slate-400"/><button disabled={!input.trim()||sending} aria-label="Send" className="flex h-10 w-10 items-center justify-center rounded-full text-white disabled:opacity-40" style={{backgroundColor:'var(--chat-accent)'}}><SendIcon/></button></form>
    </div>}
  </div>
}
const FALLBACK_ERROR='Sorry, I could not reach the server. Please try again.';
function Bubble({message}:{message:Message}){const user=message.role==='user';return <div className={`flex ${user?'justify-end':'justify-start'}`}><div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${user?'rounded-br-sm text-white':'rounded-bl-sm bg-white text-slate-700 shadow-sm ring-1 ring-slate-200'}`} style={user?{backgroundColor:'var(--chat-accent)'}:undefined}>
  <div>{message.content}</div>
  {!user&&message.citations&&message.citations.length>0&&<div className="mt-3 border-t border-slate-100 pt-2"><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Sources</p>{message.citations.map(c=>c.previewUrl?<a key={c.id} href={c.previewUrl} target="_blank" rel="noreferrer" className="block text-xs text-blue-600 hover:underline">{c.title}{c.page?` · page ${c.page}`:''}</a>:<p key={c.id} className="text-xs text-slate-500">{c.title}{c.page?` · page ${c.page}`:''}</p>)}</div>}
  {!user&&message.media&&message.media.length>0&&<div className="mt-3 space-y-2">{message.media.map(item=>item.type==='image'?<a key={item.id} href={item.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-slate-200 bg-slate-50"><img src={item.url} alt={item.alt??item.title} className="max-h-48 w-full object-contain"/><span className="block px-2 py-1 text-xs text-slate-500">{item.title}</span></a>:<a key={item.id} href={item.url} target="_blank" rel="noreferrer" className="block rounded-lg border border-slate-200 px-3 py-2 text-xs text-blue-600 hover:bg-slate-50">{item.type==='document'?(item.downloadable?'Download':'Preview'):'Open link'}: {item.title}</a>)}</div>}
 </div></div>}
function TypingIndicator(){return <div className="flex justify-start"><div className="flex gap-1 rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200">{[0,150,300].map(delay=><span key={delay} className="h-2 w-2 animate-bounce rounded-full bg-slate-300" style={{animationDelay:`${delay}ms`}}/>)}</div></div>}
function ChatIcon(){return <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.86 9.86 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"/></svg>}
function CloseIcon(){return <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>}
function SendIcon(){return <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>}
