    function chatQuotedSource(room,ref,scope){
      if(!room||!ref||ref.roomId!==room.id||(ref.generation??0)!==(room.generation??0))return null;
      const turn=ref.kind==='user'?room.turns.find(t=>chatUserParts(t).some(part=>part.id===ref.messageId)):room.turns.find(t=>t.id===ref.turnId&&t.attemptId===ref.attemptId);
      if(!turn||(turn.scopeKey??turn.contextKey??null)!==scope)return null;
      const text=ref.kind==='user'?chatUserParts(turn).find(part=>part.id===ref.messageId)?.text:turn.status==='ready'?turn.assistant[ref.index]:null;
      return typeof text==='string'?{turn,text}:null;
    }
    function ChatQuotedMessage({quote,available,onJump,draft=false,onCancel}){
      const [expanded,setExpanded]=React.useState(false),key=JSON.stringify(quote.ref),long=quote.text.length>100||quote.text.includes('\n');
      React.useEffect(()=>setExpanded(false),[key]);
      return h('div',{className:'dsh-persona-chat-quote','data-draft':draft,'data-expanded':expanded,'aria-label':draft?'正在引用的消息':'引用的原消息'},
        h('div',null,h('div',{className:'dsh-persona-chat-quote-heading'},h('strong',null,(draft?'引用 ':'')+(quote.author.role==='user'?'我':quote.author.name)),
          long?h('button',{type:'button','aria-expanded':expanded,'aria-label':expanded?'收起引用全文':'展开引用全文',onClick:()=>setExpanded(!expanded)},expanded?'收起':'全文'):null),
          h('span',{className:'dsh-persona-chat-quote-text',tabIndex:expanded?0:undefined,'aria-label':expanded?'引用原话全文':undefined},quote.text),
          !available?h('small',{role:draft?'status':undefined},'原消息已更改或不在当前参考范围，请重新选择。'):null),
        h('div',{className:'dsh-persona-chat-quote-actions'},onJump?h('button',{type:'button',disabled:!available,'aria-label':'查看引用原消息',title:available?'定位到原消息':'原消息暂不可用',onClick:onJump},'↗'):null,
          draft?h('button',{type:'button','aria-label':'取消引用',title:'取消引用 · Esc',onClick:onCancel},'×'):null));
    }
    function ChatMessageAction({discussion=false,remember=false,saved=false,label,title,onClick,expanded}) {
      // Lucide bookmark and reply, bundled locally; see LICENSE.
      return h('button',{type:'button',className:'dsh-persona-chat-quote-action','data-bookmarked':saved||undefined,'aria-label':label,'aria-expanded':expanded,title,onClick},
        h('svg',{width:16,height:16,viewBox:'0 0 24 24',fill:saved?'currentColor':'none',stroke:'currentColor',strokeWidth:1.8,
          strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,focusable:false},
          !remember && !discussion && h('polyline',{points:'9 17 4 12 9 7'}),
          h('path',{d:discussion?'M4 4h16v12H9l-5 4z M8 10h8 M12 6v8':remember?'m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z':'M20 18v-2a4 4 0 0 0-4-4H4'})));
    }
    function ChatReplyBubbles({turn,frame,avatar,colorStyle,onPresented,latest=true,running=false,showSpeaker=false,showTyping=true,onQuote,onDiscuss,onMemory,memoryOpen}) {
      const animate=latest&&(chatAnimatedAttempts.has(turn.attemptId)||turn.status==='pending');
      const [entrance]=React.useState(()=>animate&&!chatSurfaceMotion);
      const messages=turn.status==='ready'?turn.assistant.map(text=>({text,complete:true}))
        :turn.status==='pending'&&frame?.attemptId===turn.attemptId?frame.messages??[]:[];
      const [count,setCount]=React.useState(()=>animate?1:messages.length);
      const visible=animate?messages.slice(0,count):messages;
      const displayed=visible.map((message,index)=>({message,index})).filter(({message})=>message.text);
      const waiting = (turn.status === 'pending' && running) || (turn.status === 'ready' && animate && count < messages.length);
      const typing = waiting && (!visible.at(-1)?.text || visible.at(-1).complete);
      React.useEffect(()=>{
        if(!animate)return;
        if(turn.status==='pending')markChatAnimation(turn.attemptId);
        if(turn.status!=='pending'&&turn.status!=='ready'){chatAnimatedAttempts.delete(turn.attemptId);return;}
        if(count>=messages.length){if(turn.status==='ready'){chatAnimatedAttempts.delete(turn.attemptId);onPresented?.(turn);}return;}
        if(count===0){setCount(1);return;}
        if(!messages[count-1]?.complete)return;
        const wait=Math.min(500,200+messages[count-1].text.length*5);
        const timer=setTimeout(()=>setCount(n=>n+1),wait);return()=>clearTimeout(timer);
      },[turn.attemptId,turn.status,count,messages.length,messages[Math.max(0,count-1)]?.complete,animate]);
      const portrait=continuation=>continuation?h('span',{className:'dsh-persona-chat-avatar-spacer','aria-hidden':true}):avatar();
      return h(React.Fragment,null,...displayed.map(({message,index},position)=>h('div',{key:index,className:'dsh-persona-chat-message','data-user':'false','data-chat-bubble':index,'data-arriving':entrance||undefined,
        'data-chat-persona':turn.recipientId,'data-chat-speaker':turn.speakerName,style:colorStyle,
        'data-chat-continuation':position>0||undefined,'data-provisional':turn.status==='pending'},portrait(position>0),h('div',{className:'dsh-persona-chat-bubble','data-live':!message.complete},
          showSpeaker&&position===0?h('small',{className:'dsh-persona-chat-speaker'},turn.speakerName):null,
          h('div',{className:'dsh-persona-chat-body','data-chat-find-body':turn.status==='ready'?'':undefined},renderMarkdown(message.text,turn.status==='pending'&&!message.complete,{margin:0}))),
          onQuote&&turn.status==='ready'?h(ChatMessageAction,{label:'引用'+turn.speakerName+'的第'+(index+1)+'条消息',title:'引用这句；回复对象仍按 @ 选择',onClick:()=>onQuote(turn,index,message.text)}):null,
          onDiscuss&&onQuote&&turn.status==='ready'?h(ChatMessageAction,{discussion:true,label:'记为候选 · '+turn.speakerName+'的第'+(index+1)+'条消息',title:'记为候选',onClick:()=>onDiscuss(turn,index)}):null,
          onMemory&&position===0?h(ChatMessageAction,{remember:true,expanded:memoryOpen,label:'查看这次回复的记忆背景',title:'这次回复的记忆背景',onClick:onMemory}):null)),
        typing&&showTyping ? h('div', { key:visible.length, className:'dsh-persona-chat-message dsh-persona-chat-typing', 'data-user':'false',
          'data-chat-persona':turn.recipientId,style:colorStyle,
          'data-chat-continuation':displayed.length>0||undefined,role:'status','aria-label':turn.status==='pending'?'角色输入中':'还有后续消息','aria-live':'polite','aria-atomic':true }, portrait(displayed.length>0),
          h('div',{className:'dsh-persona-chat-bubble'},turn.status==='pending'?'输入中':'',h('span',{className:'dsh-persona-chat-typing-dots','aria-hidden':true},h('span',null,'...')))) : null);
    }
    function chatDateBoundary(at,previous){
      const next=new Date(at),before=new Date(previous);if(!Number.isFinite(next.getTime())||!Number.isFinite(before.getTime()))return false;
      return next.getFullYear()!==before.getFullYear()||next.getMonth()!==before.getMonth()||next.getDate()!==before.getDate();
    }
    function chatMessageTime(at,now=Date.now()){
      if(!Number.isFinite(at))return null;const date=new Date(at);if(!Number.isFinite(date.getTime()))return null;
      const today=new Date(now),yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
      const pad=value=>String(value).padStart(2,'0'),clock=pad(date.getHours())+':'+pad(date.getMinutes());
      const day=date.getFullYear()+'/'+(date.getMonth()+1)+'/'+date.getDate(),full=day+' '+clock+':'+pad(date.getSeconds());
      const label=!chatDateBoundary(at,today.getTime())?clock:!chatDateBoundary(at,yesterday.getTime())?'昨天 '+clock:day+' '+clock;
      return{label,title:full,dateTime:date.toISOString()};
    }
    function ChatMessageTime({at,now}){
      const value=chatMessageTime(at,now);return value?h('p',{className:'dsh-persona-chat-time'},h('time',{dateTime:value.dateTime,title:value.title,'aria-label':value.title},value.label)):null;
    }
    function chatClientTime(){
      const value={};try{const offset=-new Date().getTimezoneOffset();if(Number.isInteger(offset)&&Math.abs(offset)<=840)value.utcOffsetMinutes=offset;}catch{}
      try{const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;if(typeof zone==='string'&&zone.length>0&&zone.length<=80&&!/[\s\u0000-\u001f\u007f]/u.test(zone))value.timeZone=zone;}catch{}
      return Object.keys(value).length?value:undefined;
    }
    const memoryTagList = value => [...new Set(value.trim().split(/[\s,，、]+/u).filter(Boolean))];
    function suggestedMemoryTags(text) {
      if (!Intl.Segmenter) return '';
      const words = [...new Intl.Segmenter('zh',{granularity:'word'}).segment(text)].filter(s=>s.isWordLike)
        .map(s=>s.segment).filter(s=>s.length>=2 && s.length<=12 && !/^(?:以后|今天|昨天|我们|你们|他们|希望|一起|觉得|可以|还是|一下|就是|一个|已经|不要|自己)$/u.test(s));
      return [...new Set(words)].slice(0,3).join('，');
    }
    function MemoryMetadataFields({value, change, controlStyle}) {
      return h(React.Fragment,null,h('label',null,'标签（最多 6 个）',h('input',{style:controlStyle,value:value.tags??'',onChange:e=>change({tags:e.target.value}),placeholder:'用逗号或空格分隔'})),
        h('label',null,'有效期',h('select',{style:controlStyle,'aria-label':'有效期',value:value.ttl??'',onChange:e=>change({ttl:e.target.value})},...['','7','30','long'].map((id,i)=>h('option',{key:id,value:id},['默认','7 天','30 天','长期'][i])))),
        h('label',null,'发生日期（可选）',h('input',{style:controlStyle,type:'date',value:value.date??'',onChange:e=>change({date:e.target.value})})));
    }
    function memoryMetadata(value) {
      return {tags:memoryTagList(value.tags??''),expiresAt:value.ttl==='long'?null:value.ttl?Date.now()+Number(value.ttl)*86400000:undefined,
        occurredAt:value.date?new Date(value.date+'T00:00:00').getTime():undefined};
    }
    function chatMemoryPosition(room,head,part,scopeKey) {
      return {room:room.id,generation:room.generation??0,scopeKey,messageId:head.messageId,part:head.userParts?.findIndex(p=>p.id===part.id)??0};
    }
    const dailyMemoryKinds={'user-preference':'日常偏好','user-fact':'个人事实'};
    const chatMemoryKinds={agreement:'约定',episode:'经历',...dailyMemoryKinds};
    function chatMemoryScope(entry,contacts) {
      if(entry.scope==='shared')return '所有人格共享';
      return entry.scope==='persona'?'仅 '+(contacts.find(p=>p.id===entry.personaId)?.name??entry.personaId):'本房间';
    }
    async function saveChatMemory(body) {
      const response=await fetch(ROUTE+'/chat/memory',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const value=await response.json();
      if(!response.ok)throw Error(value.capacity?'记忆已满（200 条）。请到设置 → 记忆中整理。可清理 '+value.capacity.cleanable+' 条，相近 '+value.capacity.groups+' 组。':value.error);
      if(!value.entry?.id||value.entry.status!=='active')throw Error('memory-save-failed');
      notifyChatMemoryChanged();
      return value.entry;
    }
    function chatMemorySaveError(error) {
      return ({'chat-memory-source':'原话或参考范围已变化，请重新选择。','chat-memory-member':'这位人格已离开房间。',
        'memory-disabled':'请先在设置中开启记忆。','invalid-memory-tags':'最多 6 个标签，每个最多 32 字。','chat-memory-evidence-limit':'这条记忆已有 4 处原话依据。可以调整内容另存。'})[error.message]
        ??(error.message.startsWith('记忆已满')?error.message:'未能保存，请重试。');
    }
    function explicitMemoryContent(text) {
      if(/[?？]\s*$|(?:吗|么)[。！!\s]*$/u.test(text))return null;
      const prefix=/^\s*(?:请你?\s*)?(?:(?:你\s*)?帮我\s*)?记(?:住|着(?:点(?=别|要|不要))?|一下)/u.exec(text);
      const suffix=/(?:[\s，,。；;！!、]+(?:请你?|你)?(?:帮我)?记(?:住|着|一下)|(?:你(?:帮我)?|帮我)记(?:住|着|一下))[哦呀吧啊]?[。.!！\s]*$/u.exec(text);
      if(!prefix&&!suffix)return null;
      const content=text.slice(prefix?.[0].length??0,suffix?.index).replace(/^[\s，,：:、]+/u,'').trim();
      if(prefix&&/^(?:了|着呢|呢|就好|就行)[啦哦呀吧啊了。！!\s]*$/u.test(content))return null;
      if(suffix&&/(?:别|不用|不要|不必|没(?:有)?让|没(?:有)?叫)(?:再|特意|特地)?[\s，,]*$/u.test(content))return null;
      return content&&content.length<=240?content:null;
    }
    function ExplicitChatMemory({room,head,part,content,scopeKey,contacts,saved,onSaved}) {
      const [status,setStatus]=React.useState('idle'),[error,setError]=React.useState('');
      const writing=React.useRef(false),mounted=React.useRef(false);
      React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
      React.useEffect(()=>{if(saved){writing.current=false;setStatus('idle');setError('');}},[saved]);
      if(saved||status==='saved')return null;
      const recipients=head.recipients.map(p=>p.id),roster=head.memberIdsAtSend;
      if(!roster||roster.length!==room.memberIds.length||!room.memberIds.every(id=>roster.includes(id)))return null;
      const solo=recipients.length===1?recipients[0]:!recipients.length&&roster.length===1?roster[0]:null;
      if(solo&&(!room.memberIds.includes(solo)||!contacts.some(p=>p.id===solo&&!p.archived)))return null;
      if(!solo&&recipients.length&&!roster.every(id=>recipients.includes(id)))return null;
      const targets=solo?[{scope:'persona',personaId:solo}]:[];
      if(!solo||roster.length>1)targets.push({scope:'room'});
      const save=async(kind,target)=>{
        if(writing.current)return;
        writing.current=true;setStatus('saving');setError('');
        try{
          const entry=await saveChatMemory({...chatMemoryPosition(room,head,part,scopeKey),...target,kind,content});
          if(mounted.current){setStatus('saved');onSaved('已记住 · '+chatMemoryScope(entry,contacts)+' · '+chatMemoryKinds[entry.kind]);}
        }catch(error){if(mounted.current){writing.current=false;setStatus('idle');setError(chatMemorySaveError(error));}}
      };
      return h('div',{className:'dsh-persona-chat-turn-state dsh-persona-chat-remember-request',role:'group','aria-label':'保存这条长期记忆'},
        h('details',null,h('summary',null,'将记住的内容'),h('blockquote',null,content)),
        ...targets.map(target=>h('div',{key:target.scope,className:'dsh-persona-chat-bookmark-actions'},h('span',null,chatMemoryScope(target,contacts)),
          targets.length>1&&target.scope==='persona'?h('small',null,'仅独处时读取'):null,
          ...Object.entries(dailyMemoryKinds).map(([kind,name])=>h('button',{key:kind,type:'button',disabled:status==='saving',onClick:()=>void save(kind,target),
            'aria-label':targets.length>1&&target.scope==='room'?'记为本房间'+name:undefined},'记为'+name)))),
        status==='saving'?h('span',{role:'status'},'正在保存…'):null,error?h('span',{role:'alert'},error):null);
    }
    function RememberChatPart({room, contacts, head, part, scopeKey, onClose, dismissButton}) {
      const [content,setContent]=React.useState(part.text.slice(0,240)), [kind,setKind]=React.useState('agreement');
      const available=room.memberIds.filter(id=>contacts.some(p=>p.id===id&&!p.archived));
      const initialId=head.recipients.find(p=>available.includes(p.id))?.id??available[0];
      const initialTarget=initialId?'persona:'+initialId:'';
      const [target,setTarget]=React.useState(initialTarget);
      const removed=target.startsWith('persona:')&&!available.includes(target.slice('persona:'.length));
      const daily=Object.hasOwn(dailyMemoryKinds,kind);
      const [busy,setBusy]=React.useState(false), [error,setError]=React.useState('');
      const [selection,setSelection]=React.useState(null),[excerpt,setExcerpt]=React.useState(null);
      const [meta,setMeta]=React.useState(()=>({tags:suggestedMemoryTags(part.text)}));
      const [includeReply,setIncludeReply]=React.useState(false);
      const [capacityData,setCapacityData]=React.useState(null);
      async function organize(action){
        setBusy(true);try{const result=await fetch(ROUTE+'/memory',action?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(action)}:undefined);
          if(!result.ok)throw Error();setCapacityData(await result.json());if(action)notifyChatMemoryChanged();}catch{setError('整理未完成，请重新读取当前记录。');}finally{setBusy(false);}}
      const save=async event=>{
        event.preventDefault(); if (busy || removed || !content.trim()) return;
        const form = event.currentTarget;
        setBusy(true); setError('');
        try {
          const scope=target===''?'room':target==='shared'?'shared':'persona';
          const entry=await saveChatMemory({...chatMemoryPosition(room,head,part,scopeKey),kind,scope,
            personaId:scope==='persona'?target.slice('persona:'.length):undefined,content,includeReply,...memoryMetadata(meta),...excerpt});
          if (form.isConnected) {
            onClose((excerpt ? '片段已留档' : '已记住') + ' · ' + chatMemoryScope(entry,contacts));
          }
        } catch (e) {setBusy(false);setError(chatMemorySaveError(e));}
      };
      const returnToForm=()=>{setCapacityData(null);setError('');};
      if(capacityData)return h('section',{role:'dialog','aria-label':'整理记忆',className:'dsh-persona-chat-info'},h('h3',null,'记忆占用 '+capacityData.capacity.used+' / '+capacityData.capacity.limit),
        h(CapacityTools,{data:capacityData,write:organize,busy}),h('button',{type:'button',ref:dismissButton,autoFocus:true,disabled:busy,onClick:returnToForm},'返回记住这句'),!error.startsWith('记忆已满')?h('p',{role:'status'},error):null);
      return h('form',{onSubmit:save,role:'dialog','aria-label':'记住这句',className:'dsh-persona-chat-info',style:{display:'grid',gap:6,minWidth:0}},h('strong',null,'记住这句'),
        h('label',null,'原话',h('textarea',{readOnly:true,value:part.text,style:{width:'100%',boxSizing:'border-box'},onSelect:e=>{
          const {selectionStart:start,selectionEnd:end}=e.currentTarget;setSelection(start<end && (start>0||end<part.text.length)?{start,end}:null);}})),
        excerpt?h('div',null,h('blockquote',null,part.text.slice(excerpt.start,excerpt.end)),h('span',null,'所选片段仅留档核对，不会自动带入聊天。要在聊天中使用，请选择整段原话。'),
          h('button',{type:'button',onClick:()=>setExcerpt(null)},'使用整段原话')):selection&&!daily?h('button',{type:'button',onClick:()=>setExcerpt(selection)},'以所选片段为依据'):null,
        h('label',null,'类型 ',h('select',{autoFocus:true,value:kind,onChange:e=>{const next=e.target.value;setKind(next);
          if(Object.hasOwn(dailyMemoryKinds,next))setExcerpt(null);else if(target==='shared')setTarget(initialTarget);}},...Object.entries(chatMemoryKinds).map(([id,label])=>h('option',{key:id,value:id},label)))),
        h('label',null,'范围 ',h('select',{value:target,onChange:e=>setTarget(e.target.value)},removed?h('option',{value:target,disabled:true},'原成员已移除，请重新选择'):null,...available.map(id=>h('option',{key:id,value:'persona:'+id},chatMemoryScope({scope:'persona',personaId:id},contacts))),h('option',{value:''},'本房间所有成员'),daily?h('option',{value:'shared'},'跨房间 · 所有人格共享'):null)),
        daily&&target.startsWith('persona:')&&room.memberIds.length>1?h('small',null,'仅在与这个人格单独聊天时读取，可在设置 → 记忆中查看或更正。'):null,
        h('label',null,'内容',h('textarea',{style:{width:'100%',boxSizing:'border-box'},maxLength:240,value:content,onChange:e=>setContent(e.target.value)})),
        h('details',null,h('summary',null,'标签与日期'),h(MemoryMetadataFields,{value:meta,change:patch=>setMeta({...meta,...patch})})),
        room.turns.some(t=>t.messageId===head.messageId && t.phase!=='anchor' && t.status==='ready' && t.assistant?.length)?h('label',null,h('input',{type:'checkbox',checked:includeReply,onChange:e=>setIncludeReply(e.target.checked)}),'附上紧邻回复供设置页核对'):null,
        error?h('span',{role:'alert'},error):null,error.startsWith('记忆已满')?h('button',{type:'button',disabled:busy,onClick:()=>organize()},'去整理'):null,
        h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',disabled:busy||removed||!content.trim()},'记住'),h('button',{type:'button',ref:dismissButton,disabled:busy,onClick:()=>onClose(false)},'取消')));
    }
    function ChatPartBookmarks({room,head,part,scopeKey,contacts,onClose,onAdd,dismissButton}) {
      const [entries,setEntries]=React.useState(null),[edit,setEdit]=React.useState(null);
      const [error,setError]=React.useState(null),[busy,setBusy]=React.useState(false),[reload,setReload]=React.useState(0);
      const request=React.useRef(null),returnFocus=React.useRef(null);
      useLayoutEffect(()=>{
        if(edit||!returnFocus.current)return;
        const {row,action}=returnFocus.current;returnFocus.current=null;
        (row.querySelector('[data-memory-action="'+action+'"]:enabled')??dismissButton.current)?.focus({preventScroll:true});
      },[edit]);
      const readOrWrite=async(action,fields={})=>{
        if(request.current)return;
        const pending={read:action==='bookmarks'?new AbortController():null};request.current=pending;setBusy(true);setError(null);
        try{
          const response=await fetch(ROUTE+'/chat/memory',{method:'POST',signal:pending.read?.signal,headers:{'content-type':'application/json'},
            body:JSON.stringify({...chatMemoryPosition(room,head,part,scopeKey),action,...fields})});
          const value=await response.json();
          if(!response.ok||!Array.isArray(value.entries))throw Error(value.error);
          if(!pending.read)notifyChatMemoryChanged();
          if(request.current!==pending)return;
          if(action==='bookmarks')setEntries(value.entries);
          else onClose((action==='revise'?'已更正':'已忘掉')+' · '+chatMemoryScope(edit.entry,contacts));
        }catch(e){if(request.current===pending)setError(e.message||'request-failed');}
        finally{if(request.current===pending){request.current=null;setBusy(false);}}
      };
      React.useEffect(()=>{
        void readOrWrite('bookmarks');return()=>{request.current?.read?.abort();request.current=null;};
      },[reload]);
      const submit=e=>{
        e.preventDefault();const fields=e.currentTarget.elements,content=fields.content?.value.trim();
        if(edit.action==='revise'&&(!content||content===edit.entry.content)){setError('invalid-memory-replacement');return;}
        void readOrWrite(edit.action,{id:edit.entry.id,version:edit.entry.version,
          content,statement:content??'用户在原消息上撤销了这条记忆'});
      };
      const stale=error==='memory-conflict'||error==='chat-memory-source';
      return h('section',{role:'dialog','aria-label':'这句的记忆',className:'dsh-persona-chat-info dsh-persona-chat-bookmarks'},
        h('div',{className:'dsh-persona-chat-bookmark-actions'},h('strong',null,'这句的记忆'),h('button',{type:'button',ref:edit?null:dismissButton,autoFocus:true,disabled:busy&&!!edit,onClick:()=>onClose()},'关闭')),
        entries===null&&!error?h('span',{role:'status'},'正在读取…'):null,
        entries?.length===0?h('p',null,'这句原话目前没有在用的记忆。'):null,
        ...(entries??[]).map(entry=>h('section',{key:entry.id},h('small',null,chatMemoryScope(entry,contacts)+' · '+(chatMemoryKinds[entry.kind]??entry.kind)+(entry.complete?'':' · 片段仅留档核对')),
          h('p',null,entry.content),(entry.quote||entry.complete)?h('details',null,h('summary',null,'查看原话依据'),h('blockquote',null,entry.quote??part.text)):null,
          edit?.entry.id===entry.id?h('form',{key:edit.action,onSubmit:submit},edit.action==='revise'?
            h('label',null,'更正内容',h('textarea',{name:'content',autoFocus:true,required:true,maxLength:240,defaultValue:entry.content})):h('p',null,'忘掉后，这条记忆会在原适用范围内停用。'),
            h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',autoFocus:edit.action==='retract',disabled:busy||stale},edit.action==='revise'?'确认更正':'确认忘掉'),
              h('button',{type:'button',ref:dismissButton,disabled:busy,onClick:e=>{returnFocus.current={row:e.currentTarget.closest('section'),action:edit.action};setEdit(null);if(!stale)setError(null);}},'取消'))):
            h('div',{className:'dsh-persona-chat-bookmark-actions'},...['revise','retract'].map(action=>h('button',{key:action,type:'button','data-memory-action':action,disabled:busy||!!error,onClick:()=>setEdit({action,entry})},action==='revise'?'更正':'忘掉'))))),
        error?h('div',{role:'alert'},({'memory-conflict':'这条记忆已在别处更新，请重新读取后核对。','chat-memory-source':'这句原话已离开当前参考范围。','invalid-memory-replacement':'请输入更正后的内容。'})[error]??'暂时无法读取或保存这条记忆，请重试。',' ',
          (stale||!entries)?h('button',{type:'button',disabled:busy,onClick:()=>{setEntries(null);setEdit(null);setReload(n=>n+1);}},'重新读取'):null):null,
        entries!==null&&!error&&!edit?h('button',{type:'button',disabled:busy,onClick:onAdd},'另存一条'):null);
    }
    async function chatMemorySpace(room,personaId,change,signal) {
      const res=await fetch(ROUTE+'/chat/memory',{method:'POST',signal,headers:{'content-type':'application/json'},body:JSON.stringify({
        action:change?'space-change':'space',room:room.id,personaId,generation:room.generation??0,configRevision:room.configRevision,...change})});
      const value=await res.json();if(!res.ok)throw Error(value.error);
      if(change)notifyChatMemoryChanged();return value;
    }
    function ReplyMemory({room,turn,revision,onClose,dismissButton}) {
      const [record,setRecord]=React.useState(null),[error,setError]=React.useState('');
      const [edit,setEdit]=React.useState(null),[busy,setBusy]=React.useState(false);
      const summary=React.useRef(null),restoreFocus=React.useRef(false),alive=React.useRef(false);
      React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
      useLayoutEffect(()=>{
        if(busy||!restoreFocus.current)return;
        restoreFocus.current=false;
        if(document.activeElement===document.body)summary.current?.focus({preventScroll:true});
      },[busy]);
      React.useEffect(()=>{
        const abort=new AbortController();setRecord(null);setEdit(null);setError('');
        (async()=>{const res=await fetch(ROUTE+'/chat-references?room='+encodeURIComponent(room.id),{signal:abort.signal});
          if (!res.ok) throw Error();const data=await res.json();if(abort.signal.aborted)return;
          setRecord(data.records.find(r=>r.inScope && r.attemptId===turn.attemptId && r.messageId===turn.messageId)??{memory:[]});
        })().catch(()=>{if(!abort.signal.aborted)setError('暂时读不到参考记录。');});return ()=>abort.abort();
      },[room.id,turn.attemptId,revision]);
      const submit=async e=>{e.preventDefault();if(busy)return;const form=e.currentTarget,fields=form.elements;
        const content=fields.content?.value.trim(),statement=fields.statement?.value.trim();
        if(edit.op==='revise'&&(!content||content===edit.ref.content||!statement)){setError('请输入更正后的内容和说明。');return;}
        setBusy(true);setError('');
        try {await chatMemorySpace(room,turn.recipientId,{operation:edit.op,id:edit.ref.id,version:edit.ref.version,attemptId:turn.attemptId,messageId:turn.messageId,
          statement:statement??'用户在回复中选择忘掉这条记忆',content});
          if(!alive.current)return;
          restoreFocus.current=form.contains(document.activeElement)||document.activeElement===document.body;
          setEdit(null);
        }catch{if(alive.current)setError('未能保存，请重新核对当前版本。');}finally{if(alive.current)setBusy(false);}};
      const refs=record?.memory.filter(r=>r.personal)??[];
      return h('section',{className:'dsh-persona-chat-info dsh-persona-chat-bookmarks',role:'region','aria-label':'这次回复的记忆背景'},
        h('div',{className:'dsh-persona-chat-bookmark-actions'},h('strong',null,'这次回复的记忆背景'),h('button',{type:'button',ref:node=>{summary.current=node;if(!edit)dismissButton.current=node;},disabled:busy,autoFocus:true,onClick:onClose},'收起背景')),
        !record&&!error?h('small',{role:'status'},'正在读取…'):null,
        record&&!refs.length?h('p',null,'这次回复没有可查看的记忆背景。'):null,
        h('div',null,...refs.map(ref=>h('div',{key:ref.id},ref.available?h(React.Fragment,null,
          h('p',null,ref.content+' · '+(ref.scope==='persona'?'仅 '+record.personaName:ref.scope==='shared'?'所有人格共享':'本房间')+(ref.recordedAt?' · '+new Date(ref.recordedAt).toLocaleDateString():'')),
          ...ref.evidence.map((q,i)=>h('blockquote',{key:i},q)),h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'button',disabled:busy,onClick:e=>setEdit({op:'revise',ref,button:e.currentTarget})},'更正'),h('button',{type:'button',disabled:busy,onClick:e=>setEdit({op:'retract',ref,button:e.currentTarget})},'忘掉'))):ref.status??'原版本已不可用')),
          edit?h('form',{key:edit.ref.id+edit.op,onSubmit:submit},edit.op==='revise'?h(React.Fragment,null,h('label',null,'更正内容',h('textarea',{autoFocus:true,required:true,name:'content',maxLength:240,defaultValue:edit.ref.content})),h('label',null,'更正说明',h('input',{name:'statement',required:true,maxLength:1000}))):h('p',null,'忘掉后，这条记忆会在原适用范围内停用。'),
            h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',autoFocus:edit.op==='retract',disabled:busy},edit.op==='revise'?'确认更正':'确认忘掉'),h('button',{type:'button',ref:dismissButton,disabled:busy,onClick:()=>{setEdit(null);setError('');edit.button.focus({preventScroll:true});}},'取消'))):null,
          error?h('span',{role:'status'},error):null));
    }
    function ChatImages({images,roomId,generation=0}){
      const [failed,setFailed]=React.useState({});
      if(!Array.isArray(images)||!images.length||!roomId)return null;
      return h('div',{className:'dsh-persona-chat-images','aria-label':'用户附图'},...images.map((image,index)=>{
        const src=ROUTE+'/chat-image?room='+encodeURIComponent(roomId)+'&generation='+generation+'&id='+encodeURIComponent(image.attachmentId);
        return failed[image.attachmentId]?h('span',{key:image.attachmentId+':'+index,role:'status'},'图片暂时无法读取'):
          h('a',{key:image.attachmentId+':'+index,href:src,target:'_blank',rel:'noopener noreferrer','aria-label':'查看图片 '+(index+1)},
            h('img',{src,alt:image.name||'用户图片 '+(index+1),loading:'lazy',onError:()=>setFailed(old=>({...old,[image.attachmentId]:true}))}));
      }));
    }
    function chatInputHistory(groups,queuedInputs,scopeKey){
      const matches=head=>(head.scopeKey??head.contextKey??null)===scopeKey;
      return [...groups.filter(group=>matches(group.head)).flatMap(group=>group.parts),
        ...queuedInputs.filter(batch=>matches(batch)&&['pending','sending'].includes(batch.status)).flatMap(batch=>batch.parts)]
        .filter(part=>part.text?.trim()&&!part.images?.length).reverse();
    }
    function chatUserParts(turn){
      const parts=turn?.userParts;
      if(Array.isArray(parts)&&!parts.length)return[];
      return Array.isArray(parts)&&parts.length&&parts.every(part=>part&&chatUiId(part.id)&&typeof part.text==='string'&&part.text.length<=4000&&Number.isFinite(part.at))
        ?parts:[{id:turn?.messageId,text:turn?.user??'',at:turn?.at}];
    }
    const chatSupportRequestPrefixes={research:'请先调查公开资料，附上来源，再回答下面的问题：\n',reason:'请使用深入推演，分析下面的问题与关键条件：\n'};
    const chatSupportCards = {
      research:{name:'调查资料',setting:'chatResearchEnabled',description:'联网查公开网页，带回来源。',request:'调查请求'},
      reason:{name:'深入推演',setting:'chatDeepReasoningEnabled',description:'用思考模式分析条件与取舍，不联网。',request:'推演请求'},
      summarize:{name:'整理工作参考',setting:'chatSummarizeEnabled',description:'梳理已接入会话的目标、报告和上轮结果。'},
    };
    function ChatSupportMenu({id,capabilities,disabled,busy,notice,onToggle,onInsert,onClose}){
      const known=typeof capabilities?.research==='boolean'&&typeof capabilities?.reason==='boolean';
      return h('section',{id,className:'dsh-persona-chat-support-menu','aria-label':'聊天室子代理能力','aria-busy':busy,style:{padding:'8px 10px',marginBottom:7,border:'1px solid var(--chat-border)',borderRadius:8,background:'var(--chat-soft)',fontSize:12,maxHeight:'min(240px,30vh)',overflowY:'auto',overflowWrap:'anywhere'}},
        h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}},h('strong',null,'子代理辅助'),h('button',{type:'button','aria-label':'收起子代理入口',onClick:onClose},'收起')),
        h('p',{style:{margin:'4px 0 7px',fontSize:11,color:'var(--chat-muted)'}},'发送消息后，成员可按需调查、推演或整理会话参考。'),
        h('div',{style:{display:'flex',flexWrap:'wrap',gap:8}},...Object.entries(chatSupportCards).filter(([id])=>id!=='summarize'||typeof capabilities?.summarize==='boolean').map(([template,card])=>{
          const {name,description,request}=card,enabled=capabilities?.[template]===true,available=template!=='research'||capabilities?.searchService===true;
          return h('div',{key:template,style:{flex:'1 1 180px',minWidth:0,padding:7,border:'1px solid var(--chat-border)',borderRadius:6}},
            h('strong',null,name),h('p',{style:{margin:'3px 0',fontSize:11}},description),
            h('label',{style:{display:'flex',alignItems:'center',gap:5,fontSize:11,margin:'5px 0'}},h('input',{type:'checkbox',checked:enabled,disabled:disabled||busy||!known||!available&&!enabled,'aria-label':'允许按需'+name,onChange:e=>void onToggle(template,e.target.checked)}),'允许按需调用'),
            !available?h('p',{style:{margin:'3px 0',fontSize:11}},'当前宿主没有搜索服务，暂不能调查资料。'):null,
            request?h('button',{type:'button',disabled:disabled||busy||!known||!available,onClick:()=>void onInsert(template)},(enabled?'填入':'启用并填入')+request):null);
        })),
        h('p',{style:{margin:'6px 0 0',fontSize:11,color:'var(--chat-muted)'}},'开关对所有聊天室生效，开启后也可由判断线程按需使用。更多模型配置见插件设置 → 聊天室。'),
        !known?h('p',{role:'status',style:{margin:'5px 0 0'}},'辅助能力状态暂未就绪，请稍后重试。'):null,
        busy?h('p',{role:'status',style:{margin:'5px 0 0'}},'正在保存辅助设置…'):null,
        notice?h('p',{role:'status',style:{margin:'5px 0 0'}},notice):null);
    }
    function ChatSupportStatus({tasks=[],onStop,minimized=false}){
      const task=tasks.find(t=>t.status==='running')??tasks.at(-1),[,tick]=React.useState(0);
      const received=React.useRef({id:null,elapsed:0,at:0});
      if(task&&(received.current.id!==task.id||received.current.elapsed!==task.elapsedMs))received.current={id:task.id,elapsed:task.elapsedMs??0,at:Date.now()};
      React.useEffect(()=>{if(!task||task.status!=='running'||minimized)return;const timer=setInterval(()=>tick(v=>v+1),1000);return()=>clearInterval(timer);},[task?.id,task?.status,minimized]);
      if(!task)return null;
      const name=chatSupportCards[task.template]?.name??'辅助任务',running=task.status==='running';
      const stages={preparing:'准备任务',thinking:'整理检索方向',searching:'正在搜索',reading:'正在阅读网页',reasoning:'正在深入推演',summarizing:'正在整理会话原文'};
      const terminal={completed:'已完成',partial:'部分完成',failed:'未完成',cancelled:'已停止',interrupted:'上次任务已中断'};
      const errors={timeout:'已到时间上限',budget:'已到调用上限',format:'结果格式未通过检查',capacity:'其他辅助任务正在运行',unavailable:'模型、搜索或网络暂不可用',
        stale:'原话或参考已变化',cancelled:'已停止',interrupted:'没有自动重跑', 'save-failed':'任务记录暂未保存',
        'reference-unavailable':'本次暂未取得可整理的工作会话原文。','thinking-unavailable':'当前模型无法启用已声明的思考模式，请在设置中选择支持思考的推演模型。'};
      const elapsed=Math.max(0,(received.current.elapsed??0)+(running?Date.now()-received.current.at:0));
      return h('section',{className:'dsh-persona-support', 'aria-label':'聊天室辅助任务',style:{flex:'none',margin:'4px 12px',padding:'7px 9px',border:'1px solid var(--chat-border,#dce3eb)',borderRadius:8,fontSize:11,color:'var(--chat-muted)',overflowWrap:'anywhere'}},
        h('div',{style:{display:'flex',alignItems:'center',gap:'4px 8px',flexWrap:'wrap'}},
          h('span',{role:'status','aria-live':'polite'},(task.actorName?task.actorName+' · ':'')+name+' · '+(running?stages[task.stage]??'进行中':terminal[task.status]??'未完成')),
          h('span',{'aria-hidden':true},Math.floor(elapsed/1000)+' 秒'),
          running?h('button',{type:'button',onClick:()=>onStop(task.id),'aria-label':'停止'+name,style:{marginInlineStart:'auto',font:'inherit',padding:'2px 7px',cursor:'pointer'}},'停止'):null),
        task.error?h('p',{style:{margin:'3px 0 0'}},errors[task.error]??'本次任务未完整完成；不会当作已经查明。'):null,
        h('details',null,h('summary',{style:{cursor:'pointer',marginTop:3}},'任务详情'),
          h('p',{style:{margin:'4px 0'}},task.goal),
          h('p',{style:{margin:'4px 0'}},task.countsIncomplete?'上次任务中断，计数可能未完整保存；不会自动重跑。':'模型步骤 '+(task.counts?.calls??0)+' / '+(task.limits?.calls??4)
            +(task.template==='research'?' · 搜索 '+(task.counts?.searches??0)+' / '+(task.limits?.searches??3)+' · 阅读 '+(task.counts?.reads??0)+' / '+(task.limits?.reads??4):' · 未联网')),
          task.model?h('p',{style:{margin:'4px 0'}},'模型：'+task.model.model+(task.model.provider?' · '+task.model.provider:'')+(task.model.thinking?' · 思考：'+task.model.thinking:'')):null,
          ...(task.sources??[]).filter(s=>typeof s.url==='string'&&/^https:\/\//u.test(s.url)).map((source,i)=>h('p',{key:i,style:{margin:'4px 0'}},h('a',{href:source.url,target:'_blank',rel:'noopener noreferrer'},source.title||source.url)))));
    }

    function SlowChatStatus({data,minimized}){
      const [clock,setClock]=React.useState(Date.now()),[visible,setVisible]=React.useState(document.visibilityState!=='hidden');
      const anchor=React.useRef({id:null,elapsed:0,at:Date.now()});
      const reported=Math.max(0,Number(data?.roundElapsedMs)||0);
      if(anchor.current.id!==data?.roundId||reported!==anchor.current.reported)anchor.current={id:data?.roundId,reported,elapsed:reported,at:Date.now()};
      React.useEffect(()=>{const update=()=>setVisible(document.visibilityState!=='hidden');document.addEventListener('visibilitychange',update);return()=>document.removeEventListener('visibilitychange',update);},[]);
      React.useEffect(()=>{if(!data?.running||!data.roundId||minimized||!visible)return;setClock(Date.now());const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[data?.running,data?.roundId,minimized,visible]);
      if(!data?.running||!data.roundId||minimized||!visible)return null;
      const elapsed=Math.max(reported,anchor.current.elapsed+clock-anchor.current.at);if(elapsed<8000)return null;
      const active=data.room?.turns.find(turn=>turn.status==='pending'&&data.activeAttemptIds?.includes(turn.attemptId));
      const stage=data.roundPhase==='preparing'?'还在准备这次回应…':data.roundPhase==='listening'?'还在等这一轮的后续回应…':active?'还在等'+active.speakerName+'的回复…':'还在接收本轮回应…';
      const timing='本轮已用时 '+Math.floor(elapsed/1000)+' 秒',model=typeof data.roundModel?.model==='string'?data.roundModel.model:null;
      return h('details',{className:'dsh-persona-chat-wait','aria-label':'本轮等待情况',title:timing+(model?' · 模型 '+model:'')},
        h('summary',null,stage),h('span',null,timing,model?' · 当前调用模型：'+model+(data.roundModel.provider?'（'+data.roundModel.provider+'）':''):' · 尚未取得模型信息'));
    }
    function ChatExpandIcon({ expanded }) {
      return h('svg', { width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,
        strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,focusable:false },
        h('path', { d:expanded ? 'M20 4l-6 6M14 4v6h6M4 20l6-6M4 14h6v6' : 'M14 4h6v6M20 4l-6 6M10 20H4v-6M4 20l6-6' }));
    }
    function ChatTurnReply({turn,instance,roomId,running,started,onFinish,onSilent,held,memoryRoom,memoryRevision,openScope,setOpenScope,replyDismiss,...props}) {
      const live=useChatLive(turn.recipientId,turn,instance,onFinish,roomId);
      const silent=live.frame?.attemptId===turn.attemptId&&live.frame.status==='silent';
      const opener=React.useRef(null);
      const scope=memoryRoom&&JSON.stringify([turn.attemptId,instance,memoryRoom.generation,memoryRoom.referenceRevision,memoryRoom.configRevision,memoryRoom.memberIds]);
      const open=!!scope&&scope===openScope;
      const close=()=>{setOpenScope(null);opener.current?.focus({preventScroll:true});};
      useLayoutEffect(()=>{if(silent)onSilent?.(turn);},[silent,turn.attemptId]);
      return held||silent?null:h(React.Fragment,null,h(ChatReplyBubbles,{...props,turn,showTyping:!roomId,running:running&&(live.frame?live.frame.status==='streaming':started),frame:live.frame,
        memoryOpen:open,onMemory:scope?e=>{opener.current=e.currentTarget;setOpenScope(open?null:scope);}:undefined}),
        open?h(ReplyMemory,{room:memoryRoom,turn,revision:memoryRevision,onClose:close,dismissButton:replyDismiss}):null);
    }
    function chatMemberStatus(data,id){
      const state=data?.running&&data.memberActivity?.find(item=>item.id===id)?.state;
      if(!['listening','typing'].includes(state))return null;
      const text=state==='typing'?'输入中':'在听',elapsed=(Number.isFinite(data.roundElapsedMs)?' · 本轮 '+Math.floor(Math.max(0,data.roundElapsedMs)/1000)+' 秒':'')
        +(Number.isFinite(data.roundFirstTextMs)?' · 首字 '+(data.roundFirstTextMs/1000).toFixed(1)+' s':'');
      const model=typeof data.roundModel?.model==='string'?' · 模型 '+data.roundModel.model:'';
      return {state,text,detail:text+elapsed+model};
    }
    function ChatMemberActivity({status,name}){
      return status?h('span',{className:'dsh-persona-chat-member-activity','data-state':status.state,role:'status','aria-live':'polite','aria-label':name+'：'+status.text,title:status.detail},
        ...Array.from({length:status.state==='typing'?3:1},(_,index)=>h('i',{key:index,'aria-hidden':true}))):null;
    }
    function RoomAvatar({ memberIds = [], contacts = [] }) {
      const count=memberIds.length,visible=memberIds.slice(0,count>4?3:4);
      const layout=count===1?[[50,50,82,0]]:count===2?[[32,32,64,-2],[68,68,64,2]]
        :count===3?[[27,27,55,-2],[73,27,55,2],[50,73,55,0]]:[[25,25,46,0],[75,25,46,0],[25,75,46,0],[75,75,46,0]];
      const position=index=>{const [left,top,size,angle]=layout[index];return{left:left+'%',top:top+'%',width:size+'%',height:size+'%',
        '--tile-angle':angle+'deg',zIndex:index+1};};
      const names=memberIds.map(id=>contacts.find(p=>p.id===id)?.name??'已移除的人格');
      return h('span',{className:'dsh-persona-room-avatar','data-count':String(count),'data-visible-count':String(visible.length),role:'img',
        'aria-label':count?'聊天室成员：'+names.join('、')+'，共 '+count+' 位':'暂无成员的聊天室'},
        ...visible.map((id,index)=>{const person=contacts.find(p=>p.id===id);return h('span',{key:id,'aria-hidden':true,
          className:'dsh-persona-room-avatar-tile',style:position(index)},h(PersonaAvatar,{id,name:person?.name??'角色',src:person?.avatar,
            style:{display:'grid',placeItems:'center',width:'100%',height:'100%',borderRadius:'inherit',background:'var(--chat-soft)',
              color:'var(--chat-text)',fontSize:'var(--room-avatar-letter)'}}));}),
        count>4?h('span',{className:'dsh-persona-room-avatar-tile dsh-persona-room-avatar-more','aria-hidden':true,style:position(3)},'+'+(count-3)):null);
    }
    function RoomRecipient({ contacts, memberIds, value, disabled, onChange,activityData }) {
      const root=React.useRef(null);
      if(memberIds.length<2)return null;
      const targets=value.filter(id=>memberIds.includes(id)&&contacts.some(p=>p.id===id&&!p.archived));
      return h('div',{className:'dsh-persona-chat-recipient',ref:root,role:'group','aria-label':'回复对象','aria-description':targets.length?'已选 '+targets.length+' 位，第一位优先回应，其余按顺序关注':'发给房间，未指定回复对象','data-density':memberIds.length>6?'large':memberIds.length>4?'medium':'small',title:'不点名时发给房间；第一位点名对象优先，其余依次关注',onKeyDown:e=>{
        if(disabled||!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
        e.preventDefault();const options=[...root.current.querySelectorAll('[role=checkbox]:not(:disabled)')];
        if(!options.length)return;const index=options.indexOf(document.activeElement);
        const next=e.key==='Home'?0:e.key==='End'?options.length-1:(index+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1)+options.length)%options.length;
        options[next].focus({preventScroll:true});
      }},
        !targets.length?h('small',{className:'dsh-persona-chat-recipient-broadcast'},
          h('span',{className:'dsh-persona-chat-recipient-broadcast-full'},'发给房间'),h('span',{className:'dsh-persona-chat-recipient-broadcast-short'},'房间')):null,
        ...memberIds.map(id=>{const person=contacts.find(p=>p.id===id),selected=targets.includes(id);
        const order=selected&&targets.length>1?targets.indexOf(id)+1:undefined,status=chatMemberStatus(activityData,id);
        const hint=person?.archived?'这位角色已移除':selected?targets.indexOf(id)===0?'优先回应，点击取消 @'+person.name:'第 '+order+' 位关注对象，点击取消 @'+person.name:'同时 @'+(person?.name??'角色');
        return h('button',{
        key:id,type:'button',role:'checkbox',className:'dsh-persona-chat-recipient-option','aria-label':person?.name??'已移除的人格',
        'aria-checked':selected,'aria-description':hint+(status?' · '+status.text:''),disabled:disabled||!person||person.archived,
        title:(person?.name??'已移除的人格')+' · '+hint+(status?' · '+status.detail:''),onClick:()=>{const next=selected?targets.filter(p=>p!==id):[...targets,id];void onChange(next);}},
        h('span',{className:'dsh-persona-chat-recipient-portrait','data-order':order},h(PersonaAvatar,{id,name:person?.name??'已移除的人格',src:person?.avatar,className:'dsh-persona-chat-avatar'}),h(ChatMemberActivity,{status,name:person?.name??'角色'})),
        h('span',{className:'dsh-persona-chat-recipient-name'},((id==='大肥鱼（默认）'&&person?.name==='大肥鱼（默认）')?'大肥鱼':(id==='鲸鲸（实验性）'&&person?.name==='小肥鱼（实验性）')?'小肥鱼':person?.name??'已移除的人格')+(person?.archived?'（已移除）':'')));}));
    }
    function roomReferenceHint(context, foreground) {
      if (!context?.initialized) return { text: '连接中', title: '正在初始化参考来源', different: false };
      const sources = Array.isArray(context.sources) ? context.sources : [];
      const primary = sources.find(source => source.sessionId === context.primarySessionId) ?? sources[0];
      const name = typeof primary?.name === 'string' ? primary.name.trim() : '';
      const different = !!foreground && !!primary?.sessionId && foreground !== primary.sessionId;
      const names = sources.map(source => typeof source.name === 'string' ? source.name.trim() : '').filter(Boolean);
      return {
        text: name ? (different ? '固定 · ' : '来源 · ') + name + (sources.length > 1 ? ' +' + (sources.length - 1) : '') : '来源 · ' + sources.length,
        title: '固定参考 · ' + (names.length ? names.join('、') : sources.length + ' 个会话')
          + '。切换工作页不会更换来源。' + (different ? '主要参考与当前工作页不同。' : ''),
        different,
      };
    }

    function WorkDraftPanel({roomId,fromDiscussion,scopeKey,generation,referenceRevision,discussionRevision,primarySource,onClose,onMinimize}){
      const [saved,setSaved]=React.useState(()=>chatWorkDrafts.get(roomId)??{instruction:'',refs:[],draft:'',basis:null});
      const [data,setData]=React.useState(null),[loading,setLoading]=React.useState(false),[busy,setBusy]=React.useState(false),[placing,setPlacing]=React.useState(false);
      const [info,setInfo]=React.useState(''),[filter,setFilter]=React.useState(''),[confirmation,setConfirmation]=React.useState(null),[,redraw]=React.useState(0);
      const own=React.useRef({live:true,token:0,abort:null,requestId:null,busy:false,editing:0}),state=React.useRef(saved),output=React.useRef(null),heading=React.useRef(null);
      const confirmationRoot=React.useRef(null),draftAction=React.useRef(null),localAction=React.useRef(null),conclusionAction=React.useRef(null);
      const receiptRef=React.useRef(null);
      useLayoutEffect(()=>{
        if(confirmation)confirmationRoot.current?.querySelector('button')?.focus();
        else if(own.current.restoreAction){
          own.current.restoreAction.current?.focus({preventScroll:true});
          own.current.restoreAction=null;
        }
      },[confirmation]);
      const cancelConfirmation=()=>{
        own.current.restoreAction=confirmation?.intent.mode==='conclusion'?conclusionAction:confirmation?.intent.mode==='local'?localAction:draftAction;
        setConfirmation(null);
      };
      state.current=saved;
      const refKey=ref=>JSON.stringify(ref),topics=data?.discussion?.entries??[],choices=[...(data?.choices??[])];
      for(const q of topics.flatMap(t=>[t.source,t.evidence]))if(q&&!choices.some(item=>refKey(item.ref)===refKey(q.ref)))choices.push(q);
      const selected=saved.refs.map(ref=>choices.find(q=>refKey(q.ref)===refKey(ref)));
      const unavailable=selected.filter(q=>!q).length,available=selected.filter(Boolean);
      const keep=value=>{state.current=value;keepDraft(chatWorkDrafts,roomId,value);setSaved(value);};
      const stop=(update=true)=>{const current=own.current,id=current.requestId;current.token++;current.abort?.abort();current.abort=null;current.requestId=null;current.busy=false;
        if(id)void fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},keepalive:true,body:JSON.stringify({action:'cancel',roomId,requestId:id})}).catch(()=>{});
        if(update&&current.live){setBusy(false);setPlacing(false);setLoading(false);setConfirmation(null);}};
      const load=async()=>{
        if(own.current.busy)return;const current=own.current,token=++current.token;current.abort?.abort();const abort=new AbortController();current.abort=abort;
        let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        setLoading(true);setInfo('');setData(null);setConfirmation(null);
        try{const response=await fetch(ROUTE+'/chat-work-draft?room='+encodeURIComponent(roomId),{signal:abort.signal}),value=await response.json();
          if(!response.ok)throw Error(value.error);if(value.room?.id!==roomId||!Array.isArray(value.choices))throw Error('invalid');
          if(current.live&&current.token===token&&!abort.signal.aborted)setData(value);
        }catch{if(current.live&&current.token===token&&(!abort.signal.aborted||timedOut))setInfo('暂时无法读取原话，草稿保留。请重试。');}
        finally{clearTimeout(timeout);if(current.live&&current.token===token)setLoading(false);}
      };
      React.useEffect(()=>{own.current.live=true;heading.current?.focus({preventScroll:true});void load();
        const refresh=()=>redraw(v=>v+1);workInputListeners.add(refresh);chatForegroundListeners.add(refresh);
        return()=>{own.current.live=false;stop(false);workInputListeners.delete(refresh);chatForegroundListeners.delete(refresh);};},[]);
      const context=React.useRef({scopeKey,generation,referenceRevision,discussionRevision});
      React.useEffect(()=>{const previous=context.current;context.current={scopeKey,generation,referenceRevision,discussionRevision};
        if(previous.scopeKey===scopeKey&&previous.generation===generation&&previous.referenceRevision===referenceRevision&&previous.discussionRevision===discussionRevision)return;
        stop();setData(null);setInfo('房间参考或讨论状态已变化，请刷新核对原话。已有草稿保留。');
      },[scopeKey,generation,referenceRevision,discussionRevision]);
      const edit=value=>{own.current.editing++;setConfirmation(null);keep({...state.current,...value,lastFill:undefined,...(value.refs||value.instruction!==undefined?{basis:null}:{})});};
      const sameBasis=(basis,expected)=>basis?.roomId===roomId&&basis.scopeKey===expected.scopeKey&&basis.epoch===expected.epoch
        &&(basis.referenceRevision??0)===(expected.referenceRevision??0)&&basis.discussionRevision===expected.discussionRevision&&JSON.stringify(basis.refs)===JSON.stringify(expected.refs);
      const emptyInput=emptyWorkInput;
      const target=chatForegroundSession,binding=workInputBindings.get(target);
      const captureTarget=()=>{
        const fixed=chatForegroundSession,adapter=workInputBindings.get(fixed),snapshot=adapter?.state;
        if(!fixed||!adapter){setInfo('工作输入框暂不可用。可先整理草稿并复制。');return null;}
        if(fixed!==target||adapter!==binding){setInfo('工作会话已切换，请核对填入目标后再试。');return null;}
        if(!emptyInput(snapshot)){setInfo('工作输入框已有文字、附件或正在发送。请先处理原输入，也可以只整理草稿。');return null;}
        let span;try{span=adapter.actions.captureInsertion();}catch{setInfo('工作输入框暂不可用，草稿保留，可以复制。');return null;}
        if(span?.start!==0||span.end!==0||span.draftRev!==snapshot.draftRev){setInfo('工作输入框已变化，请重新核对后再试。');return null;}
        const captured = {fixed,adapter,span,title:adapter.title||'未命名工作会话'};
        own.current.destination = {fixed,title:captured.title};
        return captured;
      };
      const targetUnchanged=captured=>captured&&chatForegroundSession===captured.fixed&&workInputBindings.get(captured.fixed)===captured.adapter
        &&emptyInput(captured.adapter.state)&&captured.adapter.state.draftRev===captured.span.draftRev;
      const insertDraft=async(value,captured,token,editing,abort,automatic)=>{
        const current=own.current;if(!targetUnchanged(captured))throw Error('target-changed');
        setPlacing(true);let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        try{const response=await fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({action:'validate',...value.basis,instruction:value.instruction})}),checked=await response.json();
          if(!response.ok||checked.valid!==true||!sameBasis(checked.basis,value.basis))throw Error('source-changed');
          if(!current.live||current.token!==token||abort.signal.aborted)return false;
          if(current.editing!==editing||!targetUnchanged(captured))throw Error('target-changed');
          if(captured.adapter.actions.insertText(value.draft,captured.span)!==true)throw Error('target-changed');
          try{captured.adapter.actions.persistDraft?.();}catch{/* The native draft already contains the text; never duplicate the insertion. */}
          // Only this in-memory draft remembers the insertion. No copy of the
          // input, no reference to its editor, and no assumption about sending.
          const lastFill={sessionId:captured.fixed,title:captured.title,at:Date.now()};
          if(!automatic)current.revealFill=lastFill;
          keep({...value,lastFill});
          setInfo('');
          if(automatic)onMinimize?.({preserveWorkFocus:true});
          return true;
        }catch(error){if(timedOut)throw Object.assign(Error('source-changed'),{timedOut:true});throw error;}
        finally{clearTimeout(timeout);}
      };
      const begin=async mode=>{
        if(own.current.busy||confirmation||!data||!saved.refs.length||unavailable)return;
        const captured=mode==='conclusion'?captureTarget():null;if(mode==='conclusion'&&!captured)return;
        const current=own.current,editing=current.editing,token=++current.token,abort=new AbortController(),previous=data;
        if(!captured)current.destination=null;
        const intent={mode,captured,editing,basis:{roomId,epoch:data.epoch,scopeKey:data.scopeKey,referenceRevision:data.referenceRevision??0,discussionRevision:data.discussionRevision,refs:saved.refs},instruction:saved.instruction};
        current.abort?.abort();current.abort=abort;current.busy=true;setLoading(true);setInfo('');setConfirmation(null);
        let checkedIntent=null,timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        try{const response=await fetch(ROUTE+'/chat-work-draft?room='+encodeURIComponent(roomId),{signal:abort.signal}),value=await response.json();
          if(!response.ok)throw Error(value.error);
          if(!current.live||current.token!==token||abort.signal.aborted)return;
          if(value.room?.id!==roomId||!Array.isArray(value.choices))throw Error('invalid');
          if(value.epoch!==intent.basis.epoch||value.scopeKey!==intent.basis.scopeKey||(value.referenceRevision??0)!==intent.basis.referenceRevision||value.discussionRevision!==intent.basis.discussionRevision){
            setData(value);setInfo('房间参考或讨论状态已变化，请刷新核对原话。已有草稿保留。');return;}
          if(current.editing!==editing){setData(value);setInfo('你已修改选择或草稿，请核对后重新整理。');return;}
          const missing=intent.basis.refs.filter(ref=>!value.choices.some(q=>refKey(q.ref)===refKey(ref)));
          if(missing.length){
            const validation=await fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
              body:JSON.stringify({action:'validate',...intent.basis,instruction:intent.instruction})}),valid=await validation.json();
            if(!current.live||current.token!==token||abort.signal.aborted)return;
            if(!validation.ok||valid.valid!==true||!sameBasis(valid.basis,intent.basis)){setData(value);setInfo('所选原话已变化，请刷新核对。已有草稿保留。');return;}
            for(const ref of missing){const quote=previous.choices.find(q=>refKey(q.ref)===refKey(ref));if(quote)value.choices.push(quote);}
          }
          if(!current.live||current.token!==token||abort.signal.aborted)return;
          if(current.editing!==editing){setInfo('你已修改选择或草稿，请核对后重新整理。');return;}
          setData(value);checkedIntent={...intent,defaultThinking:value.thinking===true};
        }catch{if(current.live&&current.token===token&&(!abort.signal.aborted||timedOut))setInfo('暂时无法核对原话与思考设置，已有草稿保留。请重试。');}
        finally{clearTimeout(timeout);if(current.live&&current.token===token){current.busy=false;setLoading(false);}}
        if(!checkedIntent||!current.live||current.token!==token)return;
        if(checkedIntent.mode==='conclusion'&&!targetUnchanged(checkedIntent.captured)){setInfo('工作会话或输入框已变化，没有开始整理。请重新核对目标。');return;}
        if(state.current.draft.trim()){setConfirmation({stage:'replace',intent:checkedIntent});return;}chooseThinking(checkedIntent);
      };
      const chooseThinking=intent=>{
        if(own.current.busy||intent.editing!==own.current.editing)return;
        if(intent.mode==='conclusion'&&!targetUnchanged(intent.captured)){setConfirmation(null);setInfo('工作会话或输入框已变化，没有开始整理。请重新核对目标。');return;}
        if(intent.mode==='local'){void generate(intent,false);return;}
        if(intent.defaultThinking===true)void generate(intent,true);else setConfirmation({stage:'thinking',intent});
      };
      const generate=async(intent,thinking)=>{
        if(own.current.busy||!data||intent.editing!==own.current.editing)return;
        if(intent.mode==='conclusion'&&!targetUnchanged(intent.captured)){setConfirmation(null);setInfo('工作会话或输入框已变化，没有开始整理。请重新核对目标。');return;}
        const current=own.current,token=++current.token,editing=current.editing,abort=new AbortController(),requestId=chatNonce();
        const local=intent.mode==='local';
        current.abort?.abort();current.abort=abort;current.requestId=local?null:requestId;current.busy=true;setBusy(true);setInfo('');setConfirmation(null);
        const basis=intent.basis;
        let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();
          if(!local)void fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'cancel',roomId,requestId})}).catch(()=>{});},thinking?70000:25000);
        try{const response=await fetch(ROUTE+'/chat-work-draft',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
          body:JSON.stringify({action:local?'local':'generate',requestId,...basis,instruction:intent.instruction,thinking})}),value=await response.json();
          if(!response.ok)throw Object.assign(Error(value.error),{status:response.status});
          if(current.live&&current.token===token&&!abort.signal.aborted){
            if(!sameBasis(value.basis,basis)||typeof value.draft!=='string'||!value.draft.trim()||value.draft.length>6000
              ||(local?value.local!==true:value.requestId!==requestId||value.thinking!==thinking
              ||!['enabled','unavailable','unknown','off'].includes(value.thinkingStatus)))throw Error('invalid');
            if(current.editing!==editing){setInfo('整理已结束，但你已修改草稿，保留你的编辑。');return;}
            const next={...state.current,draft:value.draft,basis:value.basis,thinking:value.thinking,thinkingStatus:value.thinkingStatus,lastFill:undefined};keep(next);
            clearTimeout(timeout);current.requestId=null;
            if(local){setInfo('已按原话整理，可直接编辑。没有调用模型。');output.current?.focus();return;}
            if(value.reviewRequired){setInfo('所选讨论包含搁置或否决项。请对照本人表态检查草稿后手动填入。');return;}
            if(thinking&&value.thinkingStatus==='unavailable'){setInfo('模型不支持本次思考，已保留草稿。请核对后手动填入。');return;}
            if(intent.mode==='conclusion'&&thinking&&value.thinkingStatus==='unknown'){
              setInfo('无法确认模型本次思考方式，结论已保留为草稿。请核对后手动填入。');return;}
            if(intent.mode==='conclusion')await insertDraft(next,intent.captured,token,editing,abort,true);
            else setInfo(value.thinkingStatus==='unknown'?'草稿已整理；思考方式由模型提供方决定。请核对后使用。':'草稿已整理，可修改后复制，或填入当前工作输入框。不会自动发送。');
          }
        }catch(error){if(current.live&&current.token===token&&(!abort.signal.aborted||timedOut||error.timedOut))setInfo(error.message?.endsWith('too-large')?'所选内容过长，请缩小选择或分批整理。已有草稿保留。':error.status===409
          ?'所选原话或讨论状态已变化，请刷新核对。已有草稿保留。':error.message==='target-changed'
            ?'工作会话或输入框已变化，没有填入。结论草稿已保留，可核对后手动填入或复制。':error.message==='source-changed'
              ?'原话依据已变化或暂不可核对，没有填入。结论草稿已保留。':'这次未能整理完成，要求、选择和已有草稿都保留，可以重试。');}
        finally{clearTimeout(timeout);if(current.live&&current.token===token){current.busy=false;current.requestId=null;setBusy(false);setPlacing(false);}}
      };
      const copy=async()=>{const text=state.current.draft;if(!text.trim())return;
        try{if(typeof navigator.clipboard?.writeText!=='function')throw Error('unavailable');await navigator.clipboard.writeText(text);
          if(own.current.live)setInfo('已复制工作指令草稿；尚未发送到工作会话。');
        }catch{if(own.current.live){output.current?.focus();output.current?.select();setInfo('复制未完成，已选中文本，请按 Ctrl+C 或长按复制。');}};
      };
      const destination = confirmation?.intent?.captured ?? (own.current.busy ? own.current.destination : null);
      const targetTitle = destination ? destination.title
        : target ? binding?.title || '当前工作会话（名称暂不可用）' : '暂无前台工作会话';
      const shownTarget = destination?.fixed ?? target;
      const otherTarget = shownTarget && primarySource && primarySource.sessionId !== shownTarget;
      const targetLabel = h('span', null, '填入目标：', h('bdi', null, targetTitle),
        otherTarget ? h('strong', { 'data-other-target': '' }, '与主要参考「', h('bdi', null, primarySource.name), '」不同。') : null);
      const place=async()=>{
        const value=state.current,current=own.current;if(current.busy||confirmation||!value.draft.trim()||!value.basis)return;
        const captured=captureTarget();if(!captured)return;
        const token=++current.token,abort=new AbortController(),editing=current.editing;current.abort?.abort();current.abort=abort;current.busy=true;setPlacing(true);setInfo('');
        try{await insertDraft(value,captured,token,editing,abort,false);
        }catch(error){if(current.live&&current.token===token&&(!abort.signal.aborted||error.timedOut))setInfo(error.message==='target-changed'
          ?'工作会话或输入框已变化，没有填入。草稿保留，可重新核对或复制。':'原话依据已变化或暂不可核对，没有填入。请刷新后重新整理，也可以复制草稿。');}
        finally{if(current.live&&current.token===token){current.busy=false;setPlacing(false);}}
      };
      const selectedKeys=new Set(saved.refs.map(refKey)),filtered=choices.filter(q=>!filter.trim()||(q.author.name+' '+q.text).toLowerCase().includes(filter.trim().toLowerCase()));
      const related=topics.filter(t=>selectedKeys.has(refKey(t.source.ref))||selectedKeys.has(refKey(t.evidence?.ref)));
      const blocked=data?.discussion?.blocked?.some(ref=>selectedKeys.has(refKey(ref)));
      const tooLarge=available.reduce((n,q)=>n+q.text.length,0)>12000;
      const modelLimit=related.length>8||related.reduce((n,t)=>n+t.title.length+t.source.text.length
        +(t.evidence&&refKey(t.source.ref)!==refKey(t.evidence.ref)?t.evidence.text.length:0),0)>3000;
      const hasDraft=!!saved.draft.trim();
      const staleDraft=hasDraft&&saved.basis&&data&&(saved.basis.scopeKey!==data.scopeKey||saved.basis.discussionRevision!==data.discussionRevision
        ||(saved.basis.referenceRevision??0)!==(data.referenceRevision??0)||saved.basis.epoch!==data.epoch||unavailable||blocked||tooLarge);
      const lastFill = saved.basis && data && !staleDraft && saved.basis.scopeKey === scopeKey ? saved.lastFill : null;
      useLayoutEffect(()=>{
        if(!lastFill||lastFill!==own.current.revealFill)return;
        own.current.revealFill=null;
        receiptRef.current?.scrollIntoView?.({block:'nearest'});
      },[lastFill]);
      const cannotStart=!!confirmation||loading||busy||placing||!data||!saved.refs.length||!!unavailable||blocked||tooLarge;
      const topicRow=(t,selectable)=>{
        const ref=t.source.ref,key=refKey(ref),evidenceKey=refKey(t.evidence?.ref);
        const checked=selectedKeys.has(key)||selectedKeys.has(evidenceKey);
        return h('div',{key:t.id,className:'dsh-persona-work-choice'},
          selectable?h('input',{type:'checkbox','aria-label':'选择讨论 '+t.title,checked,disabled:busy||placing||(!checked&&saved.refs.length>=12),
            onChange:()=>edit({refs:checked?saved.refs.filter(r=>refKey(r)!==key&&refKey(r)!==evidenceKey):[...saved.refs,ref]})}):null,
          h('details',{open:!selectable||checked},h('summary',null,discussionLabels[t.status]+' · '+t.title),
            h('blockquote',null,(t.source.author.role==='user'?'我':t.source.author.name)+' · '+t.source.text),
            t.evidence&&key!==evidenceKey?h('blockquote',null,'我的表态 · '+t.evidence.text):null));
      };
      return h('section',{className:'dsh-persona-work-draft',role:'region','aria-label':'工作指令草稿',onKeyDown:event=>{
        if(event.key==='Escape'&&!event.nativeEvent?.isComposing&&confirmation){event.stopPropagation();event.preventDefault();cancelConfirmation();}
      }},h('style',null,
        `.dsh-persona-work-draft{position:absolute;z-index:4;inset:80px 10px 10px;overflow:auto;overscroll-behavior:contain;background:var(--chat-bg);border:1px solid var(--chat-border);border-radius:11px;box-shadow:0 12px 35px #0002;padding:12px;min-width:0;font-size:12px}.dsh-persona-work-draft header{position:sticky;top:-12px;z-index:1;display:flex;align-items:center;gap:10px;margin:-12px -12px 8px;padding:10px 12px;background:var(--chat-bg);border-bottom:1px solid var(--chat-border)}.dsh-persona-work-draft header strong{flex:1;font-size:14px}.dsh-persona-work-draft p{margin:7px 0;color:var(--chat-muted);line-height:1.65;overflow-wrap:anywhere}.dsh-persona-work-draft label{display:block;margin:9px 0}.dsh-persona-work-draft input[type=search],.dsh-persona-work-draft textarea{width:100%;min-width:0;font:inherit;line-height:1.65;color:var(--chat-text);background:var(--chat-soft);border:1px solid var(--chat-border);border-radius:7px;padding:7px 9px;box-sizing:border-box}.dsh-persona-work-draft textarea{resize:vertical;min-height:62px}.dsh-persona-work-draft .dsh-persona-work-output{min-height:170px}.dsh-persona-work-choice-list{max-height:190px;overflow:auto;border-block:1px solid var(--chat-border);padding:5px 0}.dsh-persona-work-choice{display:flex;align-items:start;gap:7px;padding:5px 0}.dsh-persona-work-choice input{flex:none;margin-top:5px;accent-color:var(--chat-brand)}.dsh-persona-work-choice details{min-width:0;flex:1}.dsh-persona-work-choice summary{cursor:pointer;line-height:1.7;overflow-wrap:anywhere}.dsh-persona-work-choice blockquote{white-space:pre-wrap;overflow-wrap:anywhere;margin:7px 0;padding:7px 9px;border-inline-start:2px solid var(--chat-brand);max-height:130px;overflow:auto}.dsh-persona-work-draft-actions{display:flex;gap:7px;flex-wrap:wrap;margin:10px 0}.dsh-persona-work-draft-actions button{font-size:11px;min-height:29px}.dsh-persona-work-draft-status{font-size:11px}@media(max-width:420px){.dsh-persona-work-draft{inset:70px 7px 7px;padding:10px}.dsh-persona-work-draft header{top:-10px;margin:-10px -10px 8px;padding:9px 10px}.dsh-persona-work-choice-list{max-height:160px}}`),
        h('style',null,'.dsh-persona-work-draft-actions button[data-primary]{background:var(--chat-brand);color:#fff;border-color:transparent}'),
        h('header',null,h('strong',{ref:heading,tabIndex:-1},'整理工作指令'),h('button',{type:'button','aria-label':'收起指令草稿',onClick:onClose},'收起')),
        h('p',null,'选择本房间原话，整理成可编辑的工作指令。生成只在你点击后进行；不会自动发送或写入记忆。'),
        h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',disabled:busy||placing||loading,onClick:load},loading?'正在读取原话…':'刷新可选原话'),h('span',null,'已选 '+saved.refs.length+'/12')),
        data?.discussion?h('details',{open:fromDiscussion||undefined},h('summary',{style:{cursor:'pointer'}},'从讨论整理 · '+topics.length),
          topics.length?h('div',{className:'dsh-persona-work-choice-list'},...topics.map(t=>topicRow(t,true))):h('p',null,'没有可用的讨论，请先在讨论面板核对原话。')):null,
        data?h(React.Fragment,null,h('label',null,'筛选原话',h('input',{type:'search','aria-label':'筛选整理原话',value:filter,onChange:e=>setFilter(e.target.value)})),
          unavailable?h('p',{role:'status'},'有 '+unavailable+' 条原话已失效，请取消选择后重新核对。',h('button',{type:'button',disabled:busy||placing,onClick:()=>edit({refs:available.map(q=>q.ref)})},'清除失效选择')):null,
          h('div',{className:'dsh-persona-work-choice-list','aria-label':'可整理的原话'},...filtered.map((q,index)=>{const key=refKey(q.ref),checked=selectedKeys.has(key),author=q.author.role==='user'?'我':q.author.name;
            return h('div',{key,className:'dsh-persona-work-choice'},h('input',{type:'checkbox','aria-label':'选择原话 '+author+' '+q.text.slice(0,28),checked,disabled:busy||placing||(!checked&&saved.refs.length>=12),onChange:()=>edit({refs:checked?saved.refs.filter(ref=>refKey(ref)!==key):[...saved.refs,q.ref]})}),
              h('details',null,h('summary',null,author+' · '+Array.from(q.text.replace(/\s+/g,' ')).slice(0,70).join('')),h('blockquote',null,q.text)));}),
            !choices.length?h('p',null,'当前范围还没有可整理的原话，先聊几句再来。'):!filtered.length?h('p',null,'没有匹配的原话，试试其他关键词。'):null)) :null,
        related.length?h('div',{className:'dsh-persona-work-choice-list','aria-label':'关联讨论和我的表态'},...related.map(t=>topicRow(t,false))):null,
        blocked||tooLarge?h('p',{role:'status'},blocked?'关联原话已暂停或失效，请到讨论中核对。':'原话超过 12000 字，请缩小选择或分批整理。'):modelLimit?h('p',{role:'status'},'模型整理最多带入 8 项讨论、3000 字。请缩小选择，或先按原话生成清单。'):null,
        data?.discussion?h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',ref:localAction,disabled:cannotStart,onClick:()=>begin('local')},'按原话生成清单'),h('small',null,'本地整理，不调用模型')):null,
        h('label',null,'整理要求（可选）',h('textarea',{'aria-label':'工作指令整理要求',maxLength:2000,rows:2,value:saved.instruction,disabled:busy||placing,onChange:e=>edit({instruction:e.target.value})})),
        h('p',{'data-work-draft-target':'conclusion'},targetLabel,destination?'本次目标已固定，不会改投其他会话。':'只填入空输入框，由你在工作区发送。'),
        h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',ref:draftAction,disabled:cannotStart||modelLimit,onClick:()=>begin('draft')},busy?'正在整理…':'整理草稿'),
          h('button',{type:'button',ref:conclusionAction,'data-primary':'',disabled:cannotStart||modelLimit,onClick:()=>begin('conclusion')},'整理结论并填入'),
          busy?h('button',{type:'button',onClick:()=>{stop();setInfo('已停止这次整理，已有草稿保留。');}},'停止整理'):null),
        confirmation?h('div',{ref:confirmationRoot,className:'dsh-persona-chat-info',role:'group','aria-label':confirmation.stage==='thinking'?'本次结论思考设置':'重新整理确认'},
          destination&&destination.fixed!==target?h('p',{role:'status'},'工作页已切换，请取消后重新核对填入目标。'):null,
          confirmation.stage==='replace'?h(React.Fragment,null,'重新整理会替换下方已有草稿。',
            h('button',{type:'button',onClick:()=>chooseThinking(confirmation.intent)},'确认重新整理'),
            h('button',{type:'button',onClick:cancelConfirmation},'保留当前草稿'))
            :h(React.Fragment,null,h('strong',null,'这次整理是否开启思考？'),h('p',null,'只影响本次整理，不改变聊天室设置。思考能力以模型支持为准。'),
              confirmation.intent.mode==='conclusion'?h('p',null,'结论将填入：',h('bdi',null,confirmation.intent.captured.title),h('br'),'成功后聊天室会最小化，仍由你修改并发送。'):null,
              h('button',{type:'button',onClick:()=>void generate(confirmation.intent,true)},'开启思考并继续'),
              h('button',{type:'button',onClick:()=>void generate(confirmation.intent,false)},'保持关闭并继续'),
              h('button',{type:'button',onClick:cancelConfirmation},'取消本次整理'))):null,
        h('p',{className:'dsh-persona-work-draft-status',role:'status','aria-live':'polite'},info),
        hasDraft&&!saved.basis?h('p',null,'这份草稿可以编辑或复制。按当前选择重新整理后，才能直接填入工作会话。'):null,
        staleDraft?h('p',{role:'status'},'原话依据已变化或暂不可核对，没有填入。请刷新后重新整理，也可以复制草稿。'):null,
        h('label',null,'工作指令草稿',h('textarea',{ref:output,className:'dsh-persona-work-output','aria-label':'可编辑的工作指令草稿',maxLength:6000,rows:7,value:saved.draft,onChange:e=>edit({draft:e.target.value})})),
        saved.thinkingStatus==='unknown'?h('p',null,'本次思考方式由模型提供方决定，请核对结论。'):saved.thinkingStatus==='unavailable'?h('p',null,'模型不支持本次思考。草稿保留供你核对，不会自动填入。'):null,
        h('p',{'data-work-draft-target':'manual'},targetLabel,confirmation?'请先处理上方的整理确认。':!binding?'宿主尚未提供可用的输入框接口，可以复制草稿。':!emptyInput(binding.state)?'输入框已有文字、附件或正在发送时不会填入。':'只填入空输入框，由你在工作区确认发送。'),
        h('div',{className:'dsh-persona-work-draft-actions'},h('button',{type:'button',disabled:!hasDraft,onClick:()=>void copy()},'复制草稿'),
          h('button',{type:'button',disabled:!!confirmation||loading||busy||placing||!data||!hasDraft||!saved.basis||!!staleDraft||!binding||!emptyInput(binding.state),onClick:()=>void place()},placing?'正在核对…':'填入当前工作输入框')),
        lastFill ? h(WorkFillReceipt,{key:lastFill.sessionId,fill:lastFill,receiptRef,minimize:onMinimize,disabled:busy||placing||loading||!!confirmation}) : null);
    }
    function MemberMemoryList({room,personaId,contacts,revision}) {
      const [view,setView]=React.useState(null),[edit,setEdit]=React.useState(null),[notice,setNotice]=React.useState(''),[error,setError]=React.useState('');
      const [busy,setBusy]=React.useState(false),[refresh,setRefresh]=React.useState(0);
      const alive=React.useRef(false),writing=React.useRef(false),reader=React.useRef(null),heading=React.useRef(null),focusAfter=React.useRef(null);
      React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
      React.useEffect(()=>{
        if(writing.current)return;
        const abort=new AbortController();reader.current=abort;
        chatMemorySpace(room,personaId,null,abort.signal).then(result=>{
          if(!abort.signal.aborted){setView(result);setError('');}
        }).catch(()=>{if(!abort.signal.aborted)setError('暂时读不到当前成员的记忆。');});
        return()=>abort.abort();
      },[refresh,revision]);
      useLayoutEffect(()=>{const target=focusAfter.current;if(!target||edit||busy)return;focusAfter.current=null;
        const card=heading.current?.parentElement.querySelector('[data-memory-id="'+CSS.escape(target.id)+'"]');
        (card?.querySelector('[data-memory-action="'+target.op+'"]:enabled')??card?.querySelector('button:enabled')??heading.current)?.focus({preventScroll:true});},[edit,view,busy]);
      const write=async(operation,item,fields={})=>{
        if(writing.current)return;
        reader.current?.abort();writing.current=true;setBusy(true);setError('');setNotice('');
        try{const next=await chatMemorySpace(room,personaId,{operation,id:item.id,version:item.version,...fields});
          if(alive.current){
            const previous=[...view.pending,...view.entries],remaining=[...next.pending,...next.entries];
            const successor=operation==='revise'?next.entries.find(e=>e.content===fields.content&&!view.entries.some(old=>old.id===e.id)):null;
            const previousIndex=previous.findIndex(e=>e.id===item.id);
            focusAfter.current={id:(successor??remaining.find(e=>e.id===item.id)??remaining[Math.min(previousIndex,remaining.length-1)])?.id??item.id,op:operation};
            setView(next);setEdit(null);setNotice(({adopt:'已采用。',ignore:'已忽略。',revise:'已更正。',retract:'已忘掉。'})[operation]);}}
        catch{if(alive.current)setError('未能保存，请重新读取当前版本。');}
        finally{writing.current=false;if(alive.current)setBusy(false);}
      };
      const actions=(item,options)=>h('div',{className:'dsh-persona-chat-bookmark-actions'},...options.map(([op,label])=>h('button',{type:'button',key:op,'data-memory-action':op,disabled:busy||!!error,onClick:()=>{
        setNotice('');if(op==='adopt'||op==='ignore')void write(op,item);
        else setEdit({item,op});}},label)));
      const card=(item,pending)=>h('section',{key:item.id,'data-memory-id':item.id,'aria-label':pending?'待核对记忆':'已记住的条目'},
        h('small',null,chatMemoryScope({...item,personaId:item.personaId??personaId},contacts)+' · '+(chatMemoryKinds[item.kind]??item.kind)),
        item.previous?h('p',null,h('small',null,'原来　'),item.previous):null,h('p',null,item.previous?h('small',null,'改为　'):null,item.content),
        item.quote?h('details',null,h('summary',null,'原话依据'),h('blockquote',null,item.quote)):null,
        edit?.item.id===item.id?h('form',{onSubmit:e=>{e.preventDefault();const content=e.currentTarget.elements.content?.value.trim();
          if(edit.op==='revise'&&(!content||content===edit.item.content)){setNotice('请输入更正后的内容。');return;}
          void write(edit.op,edit.item,{content,statement:content??'用户在成员面板中选择忘掉这条记忆'});}},
          edit.op==='revise'?h('label',null,'更正内容',h('textarea',{autoFocus:true,name:'content',maxLength:240,required:true,defaultValue:edit.item.content})):h('p',null,'忘掉后，这条记忆会在原适用范围内停用。'),
          h('div',{className:'dsh-persona-chat-bookmark-actions'},h('button',{type:'submit',autoFocus:edit.op==='retract',disabled:busy||!!error},edit.op==='revise'?'确认更正':'确认忘掉'),
            h('button',{type:'button','data-room-cancel':'',disabled:busy,onClick:()=>{focusAfter.current={id:item.id,op:edit.op};setEdit(null);}},'取消')))
        :actions(item,pending?[['adopt','采用'],['ignore','忽略']]:[['revise','更正'],['retract','忘掉']]));
      return h('div',{className:'dsh-persona-chat-bookmarks dsh-persona-member-memory'},
        h('p',{ref:heading,tabIndex:-1},room.memberIds.length===1?'独处时可见的记忆':'本房间与所有人格共享的记忆'),
        room.memoryRead===false?h('p',null,'本房间已关闭长期记忆读取，回复时不会参考这些记忆。'):null,
        notice?h('p',{role:'status'},notice):null,error?h('p',{role:'alert'},error,' ',h('button',{type:'button',disabled:busy,onClick:()=>{setEdit(null);setRefresh(n=>n+1);}},'重新读取')):null,
        !view&&!error?h('p',{role:'status'},'正在读取…'):null,
        view?h(React.Fragment,null,view.pending.length?h(React.Fragment,null,h('strong',null,'待核对（'+view.pending.length+'）'),...view.pending.map(item=>card(item,true))):null,
          h('strong',null,'已记住（'+view.entries.length+'）'),...view.entries.map(item=>card(item,false)),!view.entries.length?h('p',null,'还没有可用的记忆。'):null):null);
    }
    function RoomChatWorkspace({sessionId,conversation,onClose}) {
      const [data,setData]=React.useState(null),[roomId,setRoomId]=React.useState(null),[panel,setPanel]=React.useState(null);
      const [notice,setNotice]=React.useState(''),[busy,setBusy]=React.useState(false),[name,setName]=React.useState(''),[members,setMembers]=React.useState([]),[deleting,setDeleting]=React.useState(false);
      const [retractMemories,setRetractMemories]=React.useState(true);
      const [memoryRead,setMemoryRead]=React.useState(true),[memoryCollect,setMemoryCollect]=React.useState(false);
      const [memoryMember,setMemoryMember]=React.useState(null);
      const memoryBack=React.useRef(null),memoryEntry=React.useRef(null),focusMemoryEntry=React.useRef(false),panelRoot=React.useRef(null),panelOpener=React.useRef(null);
      useLayoutEffect(()=>{if(panel==='memory')memoryBack.current?.focus({preventScroll:true});
        if(panel==='edit'&&focusMemoryEntry.current){focusMemoryEntry.current=false;memoryEntry.current?.focus({preventScroll:true});}},[panel]);
      const [search,setSearch]=React.useState('');
      const openingSurface=React.useRef(null);
      const openingFloating=useFloatingWindow({id:'chat',ref:openingSurface,active:!(roomId&&data?.room&&data.chatSchema===3&&data.discussionVersion===2),wide:chatRoomLayout.wide,onWideChange:value=>{chatRoomLayout.wide=value;},minHeight:360});
      // The loading surface already represents this opening. Replacing its content must not restart the fade.
      useLayoutEffect(()=>enterChatSurface(openingSurface.current),[]);
      const lifetime=React.useRef({live:true,sequence:0,busy:false,readAbort:null,needsFirstRoom:true}),selected=React.useRef(null),creation=React.useRef(chatNonce()),editVersion=React.useRef(0);
      const draftMembersEdited=React.useRef(false);
      const accept=value=>{useChatUiNamespace(value.localStateKey,value.instanceId);restoreChatUi(value.room,value.scopeKey);observeRoomReplies(value);
        if(value.ready&&Array.isArray(value.rooms)){const ids=new Set(value.rooms.map(room=>room.id));for(const id of chatUi.keys())if(!ids.has(id))clearChatUi(id);}
        if(value.room&&selected.current!==value.room.id)updateChatUi(value.room.id,{visitedAt:Date.now()});
        setData(value);selected.current=value.room?.id??null;if(selected.current)lifetime.current.needsFirstRoom=false;setRoomId(selected.current);};
      const readChat=async(signal)=>{
        const query=new URLSearchParams(),foreground=chatForegroundSession??sessionId;
        if(selected.current)query.set('room',selected.current);if(foreground)query.set('session',foreground);
        const response=await fetch(ROUTE+'/chat?'+query,{signal}),value=await response.json();
        if(!response.ok)throw Error(value.error);return value;
      };
      const request=async(body)=>{const response=await fetch(ROUTE+'/chat-rooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error),{state:value.state});return value;};
      const load=async(createDefault=false)=>{
        const own=lifetime.current,token=++own.sequence;setNotice('');
        own.readAbort?.abort();const abort=new AbortController();own.readAbort=abort;
        try{let value=await readChat(abort.signal);
          if(!own.live||token!==own.sequence)return;
          if(value.chatSchema!==3||value.discussionVersion!==2){accept(value);setNotice('聊天室后台需要重新加载，请完整退出并重新打开 DSH。');return;}
          if(!value.room&&createDefault&&value.ready){const id=value.reportPersonaId??value.defaultPersonaId,person=value.contacts.find(p=>p.id===id&&!p.archived);
            if(person)value=await request({action:'ensure-first',requestId:creation.current,name:('与'+person.name+'的聊天').slice(0,60),memberIds:[id],targetPersonaId:id,epoch:value.epoch});}
          if(own.live&&token===own.sequence)accept(value);
        }catch(error){if(own.live&&token===own.sequence&&!abort.signal.aborted)setNotice(chatErrorText(error.message));}
      };
      React.useEffect(()=>{lifetime.current.live=true;void load(true);return()=>{lifetime.current.live=false;lifetime.current.sequence++;lifetime.current.readAbort?.abort();lifetime.current.discovery?.abort();};},[]);
      const dismissPanel=(restore=true)=>{setPanel(null);lifetime.current.discovery?.abort();
        if(restore)panelOpener.current?.focus({preventScroll:true});};
      const escapePanel=()=>{const cancel=panelRoot.current?.querySelector('[data-room-cancel]');
        if(cancel)cancel.click();else if(panel==='memory')memoryBack.current?.click();else dismissPanel();};
      const discover=async()=>{
        const own=lifetime.current;if(!own.live||own.busy||selected.current!==roomId)return;
        const abort=new AbortController(),token=++own.sequence;own.discovery=abort;own.busy=true;setBusy(true);setNotice('');
        const current=()=>own.live&&!abort.signal.aborted&&token===own.sequence&&selected.current===roomId;
        try{
          const response=await fetch(ROUTE+'/chat/memory',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,
            body:JSON.stringify({action:'discover',room:roomId,generation:room.generation??0,referenceRevision:room.referenceRevision??0,scopeKey:data.scopeKey})});
          const result=await response.json();if(!current())return;
          if(!response.ok){setNotice('整理未完成，请核对房间与记忆开关后重试。');return;}
          if(result.count>0)notifyChatMemoryChanged();
          const destination=room.memberIds.length===1?'可在「她记得的事」核对。':'房间候选可在「她记得的事」核对，个人候选请到设置 → 记忆核对。';
          setNotice(result.count?'已整理 '+result.count+' 条候选，'+destination:'这次没有新的记忆候选。');
        }catch{if(current())setNotice('整理未完成，请重试。');}
        finally{if(own.discovery===abort){own.discovery=null;own.busy=false;if(own.live)setBusy(false);}}
      };
      const change=async(body)=>{
        const own=lifetime.current;if(own.busy)return;own.busy=true;setBusy(true);setNotice('');const token=++own.sequence;
        chatUiFlushers.get(selected.current)?.();
        try{const value=await request({...body,epoch:data.epoch});if(!own.live||token!==own.sequence)return;
          if(body.action==='delete')clearChatUi(body.roomId);
          accept(value);if(!value.room)setSearch('');setPanel(value.room?null:'rooms');setDeleting(false);return true;
        }catch(error){if(own.live&&token===own.sequence){if(error.state?.room?.id===selected.current)setData(error.state);
          setNotice(error.message==='chat-conflict'?'聊天室资料已变化，草稿保留。请重新载入成员核对后保存。':chatErrorText(error.message));}return false;
        }finally{own.busy=false;if(own.live)setBusy(false);}
      };
      const openCreate=()=>{creation.current=chatNonce();let number=1;while(data?.rooms?.some(r=>r.name==='新聊天室 '+number))number++;
        setName('新聊天室 '+number);draftMembersEdited.current=false;setMembers([]);setMemoryRead(true);setMemoryCollect(false);setPanel('create');setDeleting(false);setNotice('');};
      React.useEffect(()=>{
        if(panel!=='create')return;
        // Read the foreground work persona when starting this draft. Room snapshots normally describe the fixed source.
        const abort=new AbortController();
        void readChat(abort.signal).then(value=>{
          if(abort.signal.aborted)return;
          const id=value.reportPersonaId??value.defaultPersonaId;
          if(!value.ready||!value.contacts.some(p=>p.id===id&&!p.archived))throw Error('persona-unavailable');
          setData(previous=>previous?{...previous,contacts:value.contacts}:previous);
          if(!draftMembersEdited.current)setMembers([id]);
        }).catch(()=>{if(!abort.signal.aborted&&!draftMembersEdited.current)setNotice('暂时无法读取当前汇报人格，请手动选择参与人格。');});
        return()=>abort.abort();
      },[panel]);
      const openEdit=trigger=>{if(!data?.room)return;if(trigger instanceof HTMLElement)panelOpener.current=trigger;setName(data.room.name);setMembers([...data.room.memberIds]);setMemoryRead(data.room.memoryRead!==false);setMemoryCollect(data.room.memoryCollect===true);
        editVersion.current=data.room.configRevision;setPanel('edit');setDeleting(false);setNotice('');};
      const openRooms=trigger=>{setSearch('');panelOpener.current=trigger;lifetime.current.discovery?.abort();setPanel('rooms');setDeleting(false);void load(false);};
      const contacts=data?.contacts??[],room=data?.room;
      const normalizeSearch=text=>text.normalize('NFKC').toLowerCase();
      const keywords=normalizeSearch(search.trim()).split(/\s+/u).filter(Boolean);
      const matchingRooms=(data?.rooms??[]).filter(item=>{
        const label=normalizeSearch([item.name,...item.memberIds.map(id=>contacts.find(person=>person.id===id)?.name??'')].join(' '));
        return keywords.every(word=>label.includes(word));
      })
        .sort((a,b)=>(chatUi.get(b.id)?.visitedAt??b.at??0)-(chatUi.get(a.id)?.visitedAt??a.at??0));
      const unread=item=>item.id!==roomId && item.replyRevision>roomReceipts.get(item.id)?.revision;
      const backgroundRunning=data?.rooms?.some(item=>item.id!==roomId&&item.running);
      React.useEffect(()=>{
        if(panel!=='rooms'||!backgroundRunning||busy)return;
        let active=true,timer;
        const poll=async()=>{
          if(document.visibilityState!=='hidden'&&!chatRuntime.minimized&&!lifetime.current.busy)await load(false);
          if(active)timer=setTimeout(poll,2000);
        };
        timer=setTimeout(poll,2000);
        return()=>{active=false;clearTimeout(timer);};
      },[panel,backgroundRunning,busy,roomId]);
      const availableMembers=room?.memberIds.filter(id=>contacts.some(p=>p.id===id&&!p.archived))??[];
      const viewingMember=availableMembers.includes(memoryMember)?memoryMember:availableMembers[0];
      const panelView=panel?h('div',{key:panel,ref:panelRoot,className:'dsh-persona-chat-room-panel',role:'region','aria-label':panel==='memory'?'她记得的事':panel==='rooms'?'聊天室列表':panel==='create'?'创建聊天室':'管理聊天室'},
        h('header',null,h('strong',null,panel==='memory'?'她记得的事':panel==='rooms'?'聊天室':panel==='create'?'新建聊天室':'房间资料与成员'),h('button',{type:'button',onClick:()=>dismissPanel()},'收起面板')),
        notice?h('p',{role:'status'},notice):null,
        panel==='edit' && data.memoryEnabled?h('div',{className:'dsh-persona-chat-room-buttons'},h('button',{type:'button',ref:memoryEntry,disabled:busy||!availableMembers.length,onClick:()=>{setNotice('');setMemoryMember(room.targetPersonaIds.find(id=>availableMembers.includes(id)));setPanel('memory');}},'她记得的事'),h('button',{type:'button',disabled:busy,onClick:discover},'整理本房近期记忆候选')):null,
        panel==='memory'?h(React.Fragment,null,h('button',{type:'button',ref:memoryBack,onClick:()=>{focusMemoryEntry.current=true;setPanel('edit');}},'返回成员'),
          data.memoryEnabled&&viewingMember?h(React.Fragment,null,availableMembers.length>1?h('label',null,'查看成员 ',h('select',{value:viewingMember,onChange:e=>setMemoryMember(e.target.value)},
            ...availableMembers.map(id=>h('option',{key:id,value:id},contacts.find(p=>p.id===id).name)))):null,
            h(MemberMemoryList,{key:JSON.stringify([data.instanceId,room.id,room.generation,room.configRevision,room.memberIds,viewingMember]),room,personaId:viewingMember,contacts,revision:data.memoryRevision})):h('p',null,'当前没有可读取的记忆。')):
        panel==='rooms'?h(React.Fragment,null,h('input',{type:'search','aria-label':'搜索聊天室',value:search,placeholder:'搜索房间或成员',onChange:event=>setSearch(event.target.value),style:{width:'100%',minWidth:0,marginBottom:10,padding:'7px 9px',border:'1px solid var(--chat-border)',borderRadius:7,background:'var(--chat-soft)',color:'inherit'}}),
          h('div',{className:'dsh-persona-chat-room-list'},...matchingRooms.map(item=>h('button',{
          key:item.id,type:'button','aria-label':'打开聊天室 '+item.name,'aria-description':unread(item)?'有新回复':undefined,'aria-pressed':item.id===roomId,disabled:busy,onClick:()=>void change({action:'select',roomId:item.id})},
          h(RoomAvatar,{memberIds:item.memberIds,contacts}),h('span',null,h('strong',null,item.name),h('small',null,item.memberIds.length+' 位人格 · '+item.turnCount+' 轮聊天'
            +((chatDrafts.get(item.id)?.text.trim()||chatDrafts.get(item.id)?.quote||chatUi.get(item.id)?.draft.text.trim()||chatUi.get(item.id)?.draft.quoteRef)?' · 有草稿':'')+(item.running?' · 正在回复':''),unread(item)?h('span',null,h('span',{'aria-hidden':true,style:{color:'#d54d55'}},' ● '),'有新回复'):null))))),
          !matchingRooms.length?h('p',{role:'status'},'没有找到匹配的聊天室。'):null,
          h('div',{className:'dsh-persona-chat-room-buttons'},h('button',{type:'button',disabled:busy||!data?.ready,onClick:openCreate},'新建聊天室'),h('button',{type:'button',disabled:busy,onClick:()=>void load(false)},'刷新列表')))
          :h(React.Fragment,null,h('label',null,'聊天室名称',h('input',{type:'text','aria-label':'聊天室名称',maxLength:60,value:name,disabled:busy,onChange:e=>setName(e.target.value)})),
            h('strong',null,'参与人格 · '+members.length+'/8'),
            h('div',{className:'dsh-persona-chat-room-members'},...contacts.map(person=>h('label',{key:person.id},h('input',{type:'checkbox','aria-label':'成员 '+person.name,
              checked:members.includes(person.id),disabled:busy||(person.archived&&!members.includes(person.id))||(!members.includes(person.id)&&members.length>=8),onChange:e=>{draftMembersEdited.current=true;const checked=e.target.checked;setMembers(previous=>checked?[...previous,person.id]:previous.filter(id=>id!==person.id));}}),
              h(PersonaAvatar,{id:person.id,name:person.name,src:person.avatar,className:'dsh-persona-chat-avatar'}),h('span',null,person.name+(person.archived?'（已移除）':''))))),
            h('p',null,'加入的角色可以阅读本房间近期聊天。其他房间的记录和各人格的私有记忆仍分别隔离；修改成员不会自动发言。'),
            h('fieldset',null,h('legend',null,'房间长期记忆'),
              h('label',null,h('input',{type:'checkbox',disabled:busy,checked:memoryRead,onChange:e=>setMemoryRead(e.target.checked)}),'回复时读取适用的长期记忆'),
              h('label',null,h('input',{type:'checkbox',disabled:busy,checked:memoryCollect,onChange:e=>setMemoryCollect(e.target.checked)}),'从本房用户原话收集待确认候选'),
              !data.memoryEnabled?h('small',null,'开启全局记忆后生效。'):null),
            h('div',{className:'dsh-persona-chat-room-buttons'},h('button',{type:'button','data-primary':'',disabled:busy||!name.trim()||!members.length,onClick:()=>void change(panel==='create'
              ?{action:'create',requestId:creation.current,name:name.trim(),memberIds:members,targetPersonaId:members[0],memoryRead,memoryCollect}
              :{action:'update',roomId,configRevision:editVersion.current,name:name.trim(),memberIds:members,memoryRead,memoryCollect})},busy?'保存中…':panel==='create'?'创建聊天室':'保存聊天室'),
              panel==='edit'?h('button',{type:'button',disabled:busy,onClick:openEdit},'重新载入成员'):null,
              panel==='edit'?h('button',{type:'button',disabled:busy,onClick:()=>{setRetractMemories(true);setDeleting(true);}},'删除聊天室'):null),
            deleting?h('div',null,h('p',null,'删除「'+room.name+'」？聊天记录和房间讨论状态会一起删除。'),data.roomMemoryCount>0?h('label',null,
              h('input',{type:'checkbox',checked:retractMemories,onChange:e=>setRetractMemories(e.target.checked)}),'同时撤销本房间的 '+data.roomMemoryCount+' 条房间记忆（人格专属记忆保留）'):null,h('div',{className:'dsh-persona-chat-room-buttons'},
              h('button',{type:'button',disabled:busy,onClick:()=>void change({action:'delete',roomId,revision:room.revision,retractMemories:data.roomMemoryCount>0&&retractMemories})},'确认删除聊天室'),
              h('button',{type:'button','data-room-cancel':'',onClick:()=>setDeleting(false)},'取消删除'))):null)) : null;
      if(roomId&&room&&data.chatSchema===3&&data.discussionVersion===2)return h(PersonaChatWindow,{key:roomId,roomId,initialState:data,roomBusy:busy,sessionId:chatForegroundSession??sessionId,conversation,onClose,animateEntrance:false,
        roomPanel:panelView,onEscapePanel:escapePanel,onDismissPanel:dismissPanel,onOpenRooms:openRooms,onOpenMembers:openEdit,
        onRoomState:value=>{if(lifetime.current.live&&value.room?.id===selected.current){observeRoomReplies(value);setData(value);}},onRoomMissing:()=>{setSearch('');selected.current=null;setRoomId(null);setPanel('rooms');void load(false);}});
      return h('section',{ref:openingSurface,className:'dsh-persona-chat',style:{'--chat-brand':readChatTheme().color},'data-wide':String(chatRoomLayout.wide),role:'dialog','aria-label':'聊天室',onKeyDown:e=>{if(e.key==='Escape'&&!e.nativeEvent?.isComposing){e.stopPropagation();if(panel)setPanel(null);else onClose();}}},h('style',null,CHAT_CSS,ROOM_CHAT_CSS,FLOATING_WINDOW_CSS),
        h(FloatingWindowHandles,{controls:openingFloating,label:'聊天室'}),
        h('header',{...openingFloating.dragProps,style:{display:'flex',justifyContent:'space-between',padding:'12px'}},h('strong',null,'聊天室'),h('button',{type:'button','aria-label':'关闭聊天室',onClick:onClose},'关闭')),
        h('div',{className:'dsh-persona-chat-room-loading'},h('p',{role:'status'},notice||(!data?'正在读取聊天室…':!data.ready?'聊天存储正在准备，稍后可重新读取。':'选择一个聊天室，或新建一段讨论。')),
          h('button',{type:'button',onClick:()=>void load(lifetime.current.needsFirstRoom)},'重新读取'),data?.chatSchema===3&&data.ready&&!panel?h('button',{type:'button',onClick:openCreate},'新建聊天室'):null),panelView);
    }
    function ChatSourceActions({ contextState, foreground }) {
      const { value, busy, action } = contextState;
      const projects = value?.projects ?? [];
      const [choice,setChoice] = React.useState();
      const generation = React.useRef(0);
      const selected = projects.find(p => p.id === choice?.id && p.name === choice.name);
      // Never render or submit a session from an obsolete project list.
      useLayoutEffect(() => () => { generation.current++; }, []);
      useLayoutEffect(() => {
        if (choice && !selected) { generation.current++; setChoice(undefined); }
      }, [choice,selected]);
      const choose = async (project, refresh = false) => {
        const ticket = ++generation.current;
        if (refresh) {
          setChoice(undefined);
          const next = await action({action:'refresh'});
          if (ticket !== generation.current) return;
          project = next?.projects?.find(p => p.id === project?.id);
        }
        if (!project) { setChoice(undefined); return; }
        const next = { id:project.id, name:project.name, sessionId:'' };
        setChoice(next);
        const result = await action({action:'sessions',projectId:project.id});
        if (ticket === generation.current) setChoice(result?.items ? {...next,items:result.items} : undefined);
      };
      const attach = async () => {
        const ticket = generation.current;
        const next = await action({action:'attach',projectId:selected.id,sessionId:choice.sessionId});
        if (!next && ticket === generation.current) setChoice(undefined);
      };
      const disabled = busy || !value?.initialized;
      return h('div',{className:'dsh-persona-chat-source-actions'},
        h('button',{type:'button',disabled,onClick:()=>void choose(selected,true)},'刷新参考'),
        h('button',{type:'button',disabled:!foreground||disabled,onClick:()=>action({action:'attach',sessionId:foreground,primary:true})},'接入当前会话'),
        h('select',{'aria-label':'选择项目',value:selected?.id ?? '',disabled,
          onChange:e=>void choose(projects.find(p=>p.id===e.target.value))},
          h('option',{value:''},'其他项目…'),...projects.map(p=>h('option',{key:p.id,value:p.id},p.name))),
        selected ? h('select',{'aria-label':'选择参考会话',value:choice.sessionId,disabled:disabled||!choice.items?.length,
          onChange:e=>setChoice({...choice,sessionId:e.target.value})},
          h('option',{value:''},!choice.items?'正在读取会话…':choice.items.length?'选择会话…':'没有可用会话'),
          ...(choice.items??[]).map(s=>h('option',{key:s.sessionId,value:s.sessionId},s.name))) : null,
        selected && choice.items?.some(s=>s.sessionId===choice.sessionId)
          ? h('button',{type:'button',disabled,onClick:()=>void attach()},'接入所选会话') : null);
    }
    function PersonaChatWindow({ onClose, sessionId, conversation,roomId:explicitRoomId,initialState,roomBusy=false,onRoomState,onRoomMissing,
      roomPanel,onEscapePanel,onDismissPanel,onOpenRooms,onOpenMembers,animateEntrance=true }) {
      const [minimized,setMinimized]=React.useState(()=>chatRuntime.minimized);
      const dockButton=React.useRef(null),dockSession=React.useRef(null),surface=React.useRef(null);
      useFloatingDock(surface,minimized);
      useLayoutEffect(()=>{const update=()=>setMinimized(chatRuntime.minimized);chatLaunchListeners.add(update);update();
        return()=>chatLaunchListeners.delete(update);},[]);
      const contextState=useChatContext(sessionId,explicitRoomId,minimized),context=contextState.value;
      const fixedSessionId=context?.primarySessionId??sessionId;
      const fixedReportPersona=context?.reportPersonaId??conversation?.effectivePersonaId;
      const [foreground,setForeground]=React.useState(chatForegroundSession??sessionId);
      const updatesPanel=React.useRef(null);
      const [sourcesOpen,setSourcesOpen]=React.useState(false);
      const [findOpen,setFindOpen]=React.useState(false);
      const findField=React.useRef(null),findOpener=React.useRef(null),findNavigation=React.useRef(null);
      React.useEffect(()=>{const update=()=>setForeground(chatForegroundSession);chatForegroundListeners.add(update);return()=>chatForegroundListeners.delete(update);},[]);
      const [data, setData] = React.useState(initialState);
      const [silenced,setSilenced]=React.useState({owner:null,attempts:[]});
      const latestData=React.useRef(initialState),roomMembers=React.useRef(initialState?.room?.memberIds??[]);
      const windowOwner = React.useRef({});
      const scope = '@global-chat';
      const [choice, setChoice] = React.useState(() => chatPersonaChoices.get(scope) ?? '');
      const [persona, setPersona] = React.useState(() => explicitRoomId?initialState?.personaId:chatPersonaChoices.get(scope) || fixedReportPersona);
      const personaRef = React.useRef(persona); personaRef.current = persona;
      const draftScope=explicitRoomId??persona;
      const [draft, setDraft] = React.useState(() => chatDrafts.get(explicitRoomId??persona) ?? emptyChatDraft());
      const imageScope=(explicitRoomId??persona)+':'+(data?.room?.generation??0),imageScopeRef=React.useRef(imageScope);imageScopeRef.current=imageScope;
      const [images,setImages]=React.useState(()=>chatImageDrafts.get(imageScope)??[]),[imageBusy,setImageBusy]=React.useState(false),[imageInfo,setImageInfo]=React.useState('');
      const imageInput=React.useRef(null),imageSending=React.useRef(false);
      const [imageDragging,setImageDragging]=React.useState(false),imageDragDepth=React.useRef(0);
      React.useEffect(()=>{setImages(chatImageDrafts.get(imageScope)??[]);setImageInfo('');setImageBusy(false);imageSending.current=false;imageDragDepth.current=0;setImageDragging(false);},[imageScope]);
      const [busy, setBusy] = React.useState(false);
      const busyRef = React.useRef(false);
      const [info, setInfo] = React.useState('');
      const [supportOpen,setSupportOpen]=React.useState(false),[supportSaving,setSupportSaving]=React.useState(false),[supportNotice,setSupportNotice]=React.useState('');
      const supportButton=React.useRef(null),supportWrite=React.useRef(null),supportMenuId=React.useRef('dsh-chat-support-'+chatNonce());
      React.useEffect(()=>()=>supportWrite.current?.abort(),[]);
      React.useEffect(()=>{supportWrite.current?.abort();supportWrite.current=null;setSupportSaving(false);setSupportNotice('');setSupportOpen(false);},[imageScope]);
      const [syncDelayed,setSyncDelayed]=React.useState(false);
      const activityData=syncDelayed?null:data;
      const [wide, setWide] = React.useState(()=>explicitRoomId?chatRoomLayout.wide:false);
      const floating=useFloatingWindow({id:'chat',ref:surface,active:!minimized,wide,onWideChange:value=>{if(explicitRoomId)chatRoomLayout.wide=value;setWide(value);},minHeight:360});
      const [composeExpanded, setComposeExpanded] = React.useState(()=>explicitRoomId?chatRoomLayout.composeExpanded:false);
      const firstSurface=React.useRef(true);
      useLayoutEffect(()=>{const initial=firstSurface.current;firstSurface.current=false;
        if(initial&&!animateEntrance)return;return enterChatSurface(surface.current);},[minimized]);
      const [clearConfirm, setClearConfirm] = React.useState(false);
      const [retryConfirm, setRetryConfirm] = React.useState(null);
      const [appearance, setAppearance] = React.useState(false);
      const { theme, choose:chooseTheme, notice:themeNotice } = useChatTheme();
      const [discussion,setDiscussion]=React.useState(null),discussionButton=React.useRef(null);
      const closeDiscussion=()=>{setDiscussion(null);discussionButton.current?.focus({preventScroll:true});};
      const [workOpen,setWorkOpen]=React.useState(false);
      const [remember,setRemember]=React.useState(null);
      const rememberDismiss=React.useRef(null);
      const [replyScope,setReplyScope]=React.useState(null);
      const replyDismiss=React.useRef(null),sourcesButton=React.useRef(null),clearButton=React.useRef(null),retryButton=React.useRef(null);
      const [memoryReceipt,setMemoryReceipt]=React.useState(null);
      React.useEffect(()=>{
        if (!memoryReceipt) return;
        const timer=setTimeout(()=>setMemoryReceipt(null),6000);
        return ()=>clearTimeout(timer);
      },[memoryReceipt]);
      const [suggestMode, setSuggestMode] = React.useState(false);
      const [suggestions, setSuggestions] = React.useState([]);
      const [suggestBusy, setSuggestBusy] = React.useState(false);
      const [suggestInfo, setSuggestInfo] = React.useState('');
      const suggestRequest = React.useRef({ revision: 0, abort: undefined, busy: false });
      const [scrolledUp, setScrolledUp] = React.useState(false);
      const [newReplies,setNewReplies]=React.useState(0);
      const readRevision = React.useRef(0), live = React.useRef(true), reading = React.useRef(undefined);
      const deferredLoad=React.useRef(null);
      const host = React.useRef({ id: undefined, retired: new Set() });
      const input = React.useRef(null), thread = React.useRef(null), atBottom = React.useRef(chatUi.get(explicitRoomId)?.reading?.atBottom!==false), appearanceButton = React.useRef(null),workButton=React.useRef(null);
      const threadContent=React.useRef(null),threadPosition=React.useRef(null);
      const readingRestore=React.useRef(chatUi.get(explicitRoomId)?.reading??null),readingRestored=React.useRef(false),readingTimer=React.useRef(null);
      const knownReading=React.useRef(new Set(chatUi.get(explicitRoomId)?.reading?.known??(initialState?.room?.turns??[]).filter(turn=>turn.status==='ready'&&turn.phase!=='anchor').map(turn=>turn.attemptId)));
      const knownGeneration=React.useRef(initialState?.room?.generation??0);
      const boundUiScope=React.useRef(chatUiNamespace);
      const layoutTop=(node,root)=>{let top=0;for(let current=node;current&&current!==root;current=current.offsetParent)top+=current.offsetTop;return top;};
      const saveReading=()=>{
        if(!explicitRoomId||!thread.current?.isConnected||!readingRestored.current||chatUi.get(explicitRoomId)?.generation!==(latestData.current?.room?.generation??0))return;
        const element=thread.current;
        const bubble=[...element.querySelectorAll('.dsh-persona-chat-message')].find(node=>layoutTop(node,element)+node.offsetHeight>element.scrollTop+8);
        if(!bubble&&latestData.current?.room?.turns.length)return;
        const owner=bubble?.closest('[data-chat-turn],[data-chat-user-head]'),anchor=owner?{turnId:owner.getAttribute('data-chat-turn')??owner.getAttribute('data-chat-user-head'),kind:bubble.dataset.user==='true'?'user':'assistant',index:Number(bubble.dataset.chatBubble??0),
          ...(bubble.dataset.user==='true'&&bubble.dataset.chatUserPart?{messageId:bubble.dataset.chatUserPart}:{})}:null;
        updateChatUi(explicitRoomId,{selection:{start:input.current?.selectionStart??0,end:input.current?.selectionEnd??0},reading:{
          atBottom:atBottom.current,scrollTop:element.scrollTop,anchor,offset:bubble?layoutTop(bubble,element)-element.scrollTop:0,known:[...knownReading.current].slice(-256)}});
      };
      const scheduleReading=()=>{clearTimeout(readingTimer.current);readingTimer.current=setTimeout(saveReading,120);};
      const noteReadyReplies=value=>{
        const ids=(value?.room?.turns??[]).filter(turn=>turn.status==='ready'&&turn.phase!=='anchor').map(turn=>turn.attemptId);
        if(atBottom.current){knownReading.current=new Set(ids);setNewReplies(0);}
        else{knownReading.current=new Set(ids.filter(id=>knownReading.current.has(id)));setNewReplies(ids.filter(id=>!knownReading.current.has(id)).length);}
      };
      const readThreadPosition=element=>({top:element.scrollTop,height:element.scrollHeight,viewport:element.clientHeight});
      const syncThreadLayout=()=>{
        const element=thread.current;
        if(!element?.clientHeight)return;
        const position=readThreadPosition(element);
        if(atBottom.current&&position.height-position.viewport-position.top>1){
          element.scrollTop=position.height;
          position.top=element.scrollTop;
        }
        threadPosition.current=position;
      };
      const followLatest=value=>{
        atBottom.current=value;
        setScrolledUp(!value);
        syncThreadLayout();
        noteReadyReplies(latestData.current);
        scheduleReading();
      };
      const onThreadScroll=event=>{
        const position=readThreadPosition(event.currentTarget),previous=threadPosition.current;
        const sameLayout=previous?.height===position.height&&previous.viewport===position.viewport;
        const gap=position.height-position.viewport-position.top;
        // Reflow can change the scrollbar range and dispatch its own scroll event.
        // Only movement within the same layout changes which position the user follows.
        if(sameLayout&&position.top!==previous.top){
          if(atBottom.current&&position.top<previous.top&&gap>1){followLatest(false);return;}
          if(!atBottom.current&&position.top>previous.top&&gap<=1){followLatest(true);return;}
        }
        syncThreadLayout();
        scheduleReading();
      };
      useLayoutEffect(()=>{
        const element=thread.current,content=threadContent.current;
        if(minimized||!element||!content)return;
        const observer=new ResizeObserver(syncThreadLayout);
        observer.observe(element);
        observer.observe(content);
        return()=>observer.disconnect();
      },[minimized]);
      const minimize=(options={})=>{
        setFindOpen(false);
        saveReading();
        const snapshot=latestData.current;
        const known=new Set((snapshot?.room?.turns??[]).filter(t=>t.status==='ready'&&t.phase!=='anchor').map(t=>t.attemptId));
        for(const id of known)chatAnimatedAttempts.delete(id);
        dockSession.current={instance:snapshot?.instanceId,generation:snapshot?.room?.generation,known,count:0,
          scroll:thread.current?.scrollTop??0,start:input.current?.selectionStart,end:input.current?.selectionEnd,preserveWorkFocus:options.preserveWorkFocus===true};
        chatRuntime.setMinimized(true);
      };
      useLayoutEffect(()=>{
        if(minimized){if(!dockSession.current?.preserveWorkFocus)dockButton.current?.focus({preventScroll:true});return;}
        const last=dockSession.current;if(!last)return;
        dockSession.current=null;
        if(last.missing){onRoomMissing?.();return;}
        if(thread.current&&!atBottom.current)thread.current.scrollTop=last.scroll;
        syncThreadLayout();
        input.current?.focus({preventScroll:true});if(last.start!=null)input.current?.setSelectionRange(last.start,last.end);
        if(!busyRef.current)void currentLoad.current(undefined,true);
      },[minimized]);
      const closeAppearance = () => { setAppearance(false); appearanceButton.current?.focus(); };
      const closeWorkDraft = () => {setWorkOpen(false);workButton.current?.focus({preventScroll:true});};
      const openHeaderPanel=open=>{
        if(roomPanel)onDismissPanel?.(false);
        setFindOpen(false);
        setDiscussion(null);setAppearance(false);setWorkOpen(false);setSourcesOpen(false);setClearConfirm(false);setRetryConfirm(null);
        open();
      };
      const openFind=trigger=>{
        if(findOpen){findField.current?.focus({preventScroll:true});findField.current?.select();return;}
        findOpener.current=trigger;
        openHeaderPanel(()=>setFindOpen(true));
      };
      const closeFind=()=>{
        setFindOpen(false);
        const opener=findOpener.current;
        if(opener?.isConnected&&!opener.disabled)opener.focus({preventScroll:true});
        if(document.activeElement!==opener||opener?.disabled)input.current?.focus({preventScroll:true});
        findOpener.current=null;
      };
      const focusOnce = React.useRef(true);
      const contact = data?.contacts?.find((p) => p.id === persona);
      const bubbleColors=useChatBubbleColors(data?.contacts,data?.room);
      // Existing replies, unread counts and local drafts live with the room.
      // Only new operations using work references require an active context.
      const roomReady = data?.personaId === persona && (!explicitRoomId||data?.room?.id===explicitRoomId) && data?.ready;
      const ready = roomReady && context?.initialized;
      roomMembers.current=data?.room?.memberIds??[];
      const turns = roomReady ? data.room?.turns ?? [] : [];
      const chatNow=Date.now();
      const committedInputs=new Set(),userPartsByTurn=new Map();
      for(const turn of turns){const parts=chatUserParts(turn).filter(part=>!committedInputs.has(part.id));if(parts.length)userPartsByTurn.set(turn.id,parts);for(const part of parts)committedInputs.add(part.id);}
      const activeAttempts=new Set(data?.activeAttemptIds??[]),emitted=turn=>Number.isSafeInteger(turn.emittedOrder)&&turn.emittedOrder>=0&&turn.emittedOrder<CHAT_ROUND_SEATS;
      const silenceOwner=JSON.stringify([data?.instanceId,explicitRoomId??persona]);
      const silenceKey=turn=>JSON.stringify([turn.id,turn.attemptId]);
      const silentAttempts=new Set(silenced.owner===silenceOwner?silenced.attempts:[]);
      const rememberSilence=turn=>setSilenced(previous=>{
        const attempts=previous.owner===silenceOwner?previous.attempts:[],key=silenceKey(turn);
        return attempts.includes(key)?previous:{owner:silenceOwner,attempts:[...attempts.slice(-255),key]};
      });
      const groups=[],byMessage=new Map();
      for(const turn of turns){let group=byMessage.get(turn.messageId);if(!group){group={id:turn.messageId,head:turn,parts:[],turns:[]};byMessage.set(turn.messageId,group);groups.push(group);}group.parts.push(...(userPartsByTurn.get(turn.id)??[]));group.turns.push(turn);}
      for(const group of groups)group.responses=group.turns.map((turn,index)=>({turn,index})).filter(({turn})=>turn.phase!=='anchor'&&!silentAttempts.has(silenceKey(turn))&&(turn.status!=='pending'||emitted(turn)||activeAttempts.has(turn.attemptId))
          &&!(turn.status==='cancelled'&&!emitted(turn)&&!turn.assistant?.length&&['reaction','followup'].includes(turn.phase)))
        .sort((a,b)=>(emitted(a.turn)?a.turn.emittedOrder:a.index)-(emitted(b.turn)?b.turn.emittedOrder:b.index)||a.index-b.index).map(({turn})=>turn);
      const responseTurns=groups.flatMap(group=>group.responses),responseIndex=new Map(responseTurns.map((turn,index)=>[turn.id,index]));
      const queuedInputs=(roomReady&&Array.isArray(data.queuedInputs)?data.queuedInputs:[]).map(batch=>({...batch,
        parts:(Array.isArray(batch.parts)?batch.parts:[]).filter(part=>part&&chatUiId(part.id)&&typeof part.text==='string'&&!committedInputs.has(part.id))})).filter(batch=>chatUiId(batch.id)&&batch.parts.length);
      const queueWaiting=queuedInputs.some(batch=>batch.status==='pending'||batch.status==='sending');
      const latestMessage=turns.at(-1)?.messageId;
      const directorIssue=data?.directorFailure&&data.directorFailure.messageId===latestMessage?data.directorFailure:null;
      const directorAnswered=!!directorIssue&&turns.some(turn=>turn.messageId===latestMessage&&turn.phase!=='anchor'&&turn.status==='ready'&&turn.assistant?.length);
      const directorIssueReason=directorIssue?chatDirectorIssueReason(directorIssue):'';
      const [presented,setPresented]=React.useState({messageId:null,attempts:[]});
      const afterPresentation=turn=>setPresented(old=>{
        const attempts=old.messageId===turn.messageId?old.attempts:[];
        return attempts.includes(turn.attemptId)?old:{messageId:turn.messageId,attempts:[...attempts.slice(1-CHAT_ROUND_SEATS),turn.attemptId]};
      });
      // A queued speaker can receive stream updates, but cannot appear ahead of an earlier speaker's last bubble.
      // Historical groups render immediately, including when the user sends a new message during local playback.
      const presentationPending=t=>t.status==='pending'||(t.status==='ready'&&chatAnimatedAttempts.has(t.attemptId)
        &&!(presented.messageId===latestMessage&&presented.attempts.includes(t.attemptId)));
      const barrier=responseTurns.findIndex(t=>t.messageId===latestMessage&&presentationPending(t));
      const responseHeld=t=>barrier>=0&&responseIndex.get(t.id)>barrier&&(t.status!=='ready'||presentationPending(t));
      const pending = roomReady && data.running;
      const stopMessageId=pending && data.roundId && (data.roundMessageId??latestMessage);
      const pendingTurn=stopMessageId?turns.find(t=>t.messageId===stopMessageId && t.status==='pending'):undefined;
      const stopTurn=pendingTurn??(stopMessageId && ['preparing','listening','support'].includes(data.roundPhase)?turns.find(t=>t.messageId===stopMessageId):undefined);
      const currentContextKey = context?.id ? context.id + ':' + context.revision : null;
      // /chat can trail a source edit by a poll. Take the scope and the
      // presence of references from the same, current room snapshot.
      const summaryScope = explicitRoomId ? context?.scopeKey : data?.scopeKey;
      const summaryAvailable = !!summaryScope && (explicitRoomId
        ? !!context?.sources?.length : data?.supportCapabilities?.workReferences === true);
      const quoteScope=context?.scopeKey??data?.scopeKey??null;
      const discussionOpen=discussion&&discussion.roomId===explicitRoomId&&discussion.scopeKey===quoteScope
        &&discussion.generation===data?.room?.generation&&discussion.instanceId===data?.instanceId;
      React.useEffect(()=>{setDiscussion(null);},[explicitRoomId,quoteScope,data?.room?.generation,data?.instanceId]);
      const openDiscussion=ref=>openHeaderPanel(()=>setDiscussion({roomId:explicitRoomId,scopeKey:quoteScope,
        generation:data.room.generation,instanceId:data.instanceId,ref,nonce:chatNonce()}));
      const showMemoryReceipt=(part,message)=>{
        setMemoryReceipt({roomId:explicitRoomId,generation:data.room.generation,scopeKey:quoteScope,partId:part.id,message});
      };
      React.useEffect(()=>{setRemember(null);setMemoryReceipt(null);},[explicitRoomId,quoteScope,data?.room?.generation,data?.room?.referenceRevision,data?.memoryEnabled,data?.instanceId]);
      useLayoutEffect(()=>{
        if(!ready||minimized||readingRestored.current||!thread.current)return;
        const saved=readingRestore.current,element=thread.current;
        if(saved){atBottom.current=saved.atBottom;const owner=[...element.querySelectorAll('[data-chat-turn],[data-chat-user-head]')].find(node=>(node.getAttribute('data-chat-turn')??node.getAttribute('data-chat-user-head'))===saved.anchor?.turnId);
          const bubble=saved.anchor?.kind==='user'?(saved.anchor.messageId?[...element.querySelectorAll('[data-user=true][data-chat-user-part]')].find(node=>node.dataset.chatUserPart===saved.anchor.messageId):owner?.querySelector('[data-user=true]')):owner?.querySelector('[data-chat-bubble="'+(saved.anchor?.index??0)+'"]');
          if(!saved.atBottom)element.scrollTop=bubble?layoutTop(bubble,element)-saved.offset:saved.scrollTop;
          setScrolledUp(!saved.atBottom);
        }else atBottom.current=true;
        syncThreadLayout();
        const selection=chatUi.get(explicitRoomId)?.selection;if(selection)input.current?.setSelectionRange(selection.start,selection.end);
        readingRestored.current=true;noteReadyReplies(latestData.current);saveReading();
      },[ready,minimized,turns.length,data?.instanceId,data?.localStateKey,data?.room?.generation]);
      useLayoutEffect(()=>{const save=()=>saveReading();window.addEventListener('pagehide',save);if(explicitRoomId)chatUiFlushers.set(explicitRoomId,save);
        return()=>{clearTimeout(readingTimer.current);saveReading();window.removeEventListener('pagehide',save);if(chatUiFlushers.get(explicitRoomId)===save)chatUiFlushers.delete(explicitRoomId);};},[]);
      React.useEffect(()=>{
        if(!explicitRoomId||!data?.room)return;
        const next=restoreChatUi(data.room,quoteScope);if(next)setDraft(next);
      },[quoteScope,data?.room?.generation]);
      React.useEffect(()=>{const update=()=>{
        const snapshot=latestData.current;if(!snapshot?.room||!explicitRoomId)return;
        if(chatUiIssues.has(explicitRoomId))setInfo(chatUiIssues.get(explicitRoomId));
        if(!chatUi.has(explicitRoomId)||chatUi.get(explicitRoomId).generation>(snapshot.room.generation??0)){void currentLoad.current();return;}
        const old=chatDrafts.get(explicitRoomId),next=restoreChatUi(snapshot.room,snapshot.scopeKey);
        if(next&&old?.requestId!==next.requestId){setDraft(next);setInfo('此房间的草稿已在另一页面更新，已同步最新内容。');}
      };chatUiListeners.add(update);return()=>chatUiListeners.delete(update);},[]);
      const quoteAvailable=!draft.quote||!!chatQuotedSource(data?.room,draft.quote.ref,quoteScope);
      const avatar = (id, name) => h(PersonaAvatar, { src:data?.contacts?.find(p=>p.id===id)?.avatar, id, name, className: 'dsh-persona-chat-avatar' });
      const accept = (value, token) => {
        if (!live.current || token !== readRevision.current || (explicitRoomId?value.room?.id!==explicitRoomId:personaRef.current && value.personaId !== personaRef.current)) return;
        if (host.current.retired.has(value.instanceId) || retiredInstances.has(value.instanceId)) return;
        if(latestData.current?.instanceId===value.instanceId&&latestData.current.room?.id===value.room?.id
          &&latestData.current.room?.revision>value.room?.revision)return;
        const previousInput=latestData.current;
        if(previousInput?.instanceId===value.instanceId&&previousInput.room?.id===value.room?.id
          &&previousInput.room?.generation===value.room?.generation&&previousInput.scopeKey===value.scopeKey
          &&Number.isSafeInteger(value.inputRevision)&&previousInput.inputRevision>value.inputRevision)
          value={...value,inputRevision:previousInput.inputRevision,queuedInputs:previousInput.queuedInputs,nextReplyAt:previousInput.nextReplyAt};
        if (host.current.id && host.current.id !== value.instanceId) host.current.retired.add(host.current.id);
        host.current.id = value.instanceId;
        personaRef.current = value.personaId; setPersona(value.personaId);
        // Reactions or retry successors may finish between two snapshots. Pace those new attempts
        // just like the original recipients, without replaying a room's saved history on opening.
        useChatUiNamespace(value.localStateKey,value.instanceId);restoreChatUi(value.room,value.scopeKey);
        if(knownGeneration.current!==(value.room?.generation??0)||boundUiScope.current!==chatUiNamespace){knownGeneration.current=value.room?.generation??0;boundUiScope.current=chatUiNamespace;
          const stored=chatUi.get(explicitRoomId)?.reading;knownReading.current=new Set(stored?.known??[]);readingRestore.current=stored??null;
          readingRestored.current=false;atBottom.current=stored?.atBottom!==false;setScrolledUp(!atBottom.current);setNewReplies(0);}
        const previous=latestData.current,lastMessage=value.room?.turns.at(-1)?.messageId;
        if(lastMessage&&previous?.instanceId===value.instanceId&&previous.room?.id===value.room.id
          &&(previous.room.turns.at(-1)?.messageId===lastMessage||chatAnimatedAttempts.has(lastMessage))){
          const known=new Set(previous.room.turns.filter(t=>t.messageId===lastMessage).map(t=>t.attemptId));
          for(const t of value.room.turns)if(t.phase!=='anchor'&&t.messageId===lastMessage&&!known.has(t.attemptId))markChatAnimation(t.attemptId);
        }
        if(previous?.instanceId===value.instanceId&&previous.room?.id===value.room.id){const queuedIds=new Set((previous.queuedInputs??[]).flatMap(batch=>(batch.parts??[]).map(part=>part.id)));
          for(const turn of value.room.turns)if(turn.messageId===lastMessage&&chatUserParts(turn).some(part=>queuedIds.has(part.id)))markChatAnimation(turn.attemptId);}
        latestData.current=value;
        noteReadyReplies(value);
        setData((previous) => previous?.instanceId === value.instanceId && (previous.userProfile?.revision ?? -1) > (value.userProfile?.revision ?? -1)
          ? { ...value, userProfile: previous.userProfile } : value);
        const key=explicitRoomId??value.personaId;
        const imageKey=key+':'+(value.room?.generation??0),submitted=chatImageSends.get(imageKey);
        const imageParts=[...(value.queuedInputs??[]).flatMap(b=>b.parts??[]),...(value.room?.turns??[]).flatMap(t=>chatUserParts(t))];
        if(submitted&&imageParts.some(p=>p.id===submitted.requestId&&(p.images?.length??0)>0)){
          const remaining=(chatImageDrafts.get(imageKey)??[]).filter(image=>!submitted.ids.includes(image.id));
          rememberChatImages(imageKey,remaining);chatImageSends.delete(imageKey);
          if(imageScopeRef.current===imageKey)setImages(remaining);
        }
        for(const turn of value.room?.turns??[])if(chatRetryIds.get(key+':'+turn.id)===turn.attemptId)chatRetryIds.delete(key+':'+turn.id);
        const current = chatDrafts.get(key);
        const acknowledged=current&&((value.queuedInputs??[]).some(batch=>batch.parts?.some(part=>part.id===current.requestId&&part.text===current.text))
          ||value.room?.turns.some(turn=>chatUserParts(turn).some(part=>part.id===current.requestId&&part.text===current.text)));
        if (acknowledged) {
          for(const turn of value.room.turns)if(turn.phase!=='anchor'&&turn.messageId===current.requestId)markChatAnimation(turn.attemptId);
          const empty = saveChatDraft(key,emptyChatDraft(),current.requestId,value.room,value.scopeKey);setDraft(empty);
        } else setDraft(current ?? emptyChatDraft());
        // Only durable replies completed while this particular room was tucked away are unread.
        // A streaming delta, a cancelled attempt and the three bubbles of a single answer are not three replies.
        const dock=dockSession.current;
        if(dock&&chatRuntime.minimized){
          const reset=dock.instance!==value.instanceId||dock.generation!==value.room?.generation;
          if(reset){dock.instance=value.instanceId;dock.generation=value.room?.generation;dock.known.clear();dock.count=0;}
          for(const t of value.room?.turns??[])if(t.status==='ready'&&t.phase!=='anchor'){
            if(!reset&&!dock.known.has(t.attemptId))dock.count++;
            dock.known.add(t.attemptId);chatAnimatedAttempts.delete(t.attemptId);
          }
        }
        onRoomState?.(value);
      };
      const load = async (id = personaRef.current, background = false) => {
        // Keep the action's acknowledgement authoritative, then read any changes made while it was pending.
        if(busyRef.current){deferredLoad.current={id,background};return;}
        reading.current?.abort();
        const abort = new AbortController(); reading.current = abort;
        let timedOut=false;
        const timeout=setTimeout(()=>{timedOut=true;abort.abort();},10000);
        const token = ++readRevision.current;
        try {
          const query = new URLSearchParams(); if(explicitRoomId)query.set('room',explicitRoomId);else if (id) query.set('persona', id); if (fixedSessionId) query.set('session', fixedSessionId);
          const response = await fetch(ROUTE + '/chat' + (query.size ? '?' + query : ''), { signal: abort.signal });
          if (!live.current || token !== readRevision.current) return;
          if (response.status === 404 && id) {
            if(explicitRoomId){
              if(chatRuntime.minimized&&dockSession.current){
                // Another window removed the room. Stay tucked away until the user opens the room list.
                dockSession.current.missing=true;setSyncDelayed(false);setData(old=>old?.running?{...old,running:false}:old);return true;
              }
              onRoomMissing?.();return;
            }
            personaRef.current = undefined; chatPersonaChoices.delete(scope); setChoice(''); setPersona(undefined); void load(undefined); return;
          }
          const value = await response.json();
          if (!live.current||token!==readRevision.current||abort.signal.aborted)return;
          if (!response.ok) throw new Error(value.error);
          accept(value, token);setSyncDelayed(false);return true;
        } catch (error) {
          if (live.current && token === readRevision.current && (!abort.signal.aborted||timedOut)) {
            setSyncDelayed(true);
            if(!background&&error.message!=='Failed to fetch')setInfo(chatErrorText(error.message));
          }
          return false;
        }finally{clearTimeout(timeout);}
      };
      const currentLoad=React.useRef(load);currentLoad.current=load;
      React.useEffect(() => {
        live.current = true; const previous = typeof document !== 'undefined' ? document.activeElement : undefined;
        const update = (id, owner) => { if (owner !== windowOwner.current && (explicitRoomId?id===explicitRoomId||roomMembers.current.includes(id):id === personaRef.current) && !busyRef.current) void load(id); };
        const profileUpdate = (value) => setData((previous) => previous?.instanceId === value.instanceId
          && (previous.userProfile?.revision ?? -1) <= value.revision ? { ...previous, userProfile: value } : previous);
        chatUpdates.add(update);
        const updateMemory=()=>void currentLoad.current(undefined,true);
        chatMemoryUpdates.add(updateMemory);
        chatProfileUpdates.add(profileUpdate);
        void load(); input.current?.focus();
        return () => { live.current = false; chatUpdates.delete(update); chatMemoryUpdates.delete(updateMemory); chatProfileUpdates.delete(profileUpdate); readRevision.current += 1; reading.current?.abort();
          if(explicitRoomId)for(const turn of latestData.current?.room?.turns??[])chatAnimatedAttempts.delete(turn.attemptId);
          suggestRequest.current.revision += 1; suggestRequest.current.abort?.abort(); if (previous?.isConnected) previous.focus(); };
      }, []);
      React.useEffect(()=>{if(explicitRoomId&&initialState)accept(initialState,readRevision.current);},[initialState]);
      React.useEffect(() => {
        if (explicitRoomId || choice || !fixedReportPersona || personaRef.current === fixedReportPersona) return;
        const id = fixedReportPersona;
        personaRef.current = id; setPersona(id); setData(undefined); setInfo(''); setClearConfirm(false);
        atBottom.current = true; setScrolledUp(false); void load(id);
      }, [choice, fixedReportPersona]);
      const accountAvatar = useAccountAvatar(!minimized && !!data?.userProfile && userAvatarMode(data.userProfile) === 'account');
      React.useEffect(() => {
        if (roomReady && focusOnce.current) { input.current?.focus(); focusOnce.current = false; }
      }, [roomReady]);
      React.useEffect(() => {
        if ((!pending&&!queueWaiting&&!syncDelayed) || busy) return;
        let timer,sequence=0,alive=true,interval=1000;
        const streamKey=JSON.stringify([explicitRoomId,data?.instanceId]);
        const poll=async()=>{
          if(!alive||busyRef.current||document.visibilityState==='hidden')return;
          const token=++sequence,ok=await currentLoad.current(undefined,true);
          if(!alive||token!==sequence||document.visibilityState==='hidden'||(ok&&!latestData.current?.running&&!(latestData.current?.queuedInputs??[]).some(batch=>batch.status==='pending'||batch.status==='sending')))return;
          const state=latestData.current,stream=roomLiveConnections.get(streamKey);
          const covered=ok&&state?.roundPhase==='speaking'&&!state.queuedInputs?.length&&stream?.connected
            &&stream.frames.some(frame=>frame.status==='streaming'&&state.activeAttemptIds?.includes(frame.attemptId));
          interval=ok?(covered?8000:1000):Math.min(8000,interval*2);
          timer=setTimeout(poll,interval);
        };
        const visibility=()=>{sequence++;clearTimeout(timer);interval=1000;
          if(document.visibilityState!=='hidden')void poll();else reading.current?.abort();
        };
        if(document.visibilityState!=='hidden')timer=setTimeout(poll,interval);
        const disconnected=key=>{if(key===streamKey&&interval===8000){clearTimeout(timer);interval=1000;timer=setTimeout(poll,0);}};
        roomLiveDisconnects.add(disconnected);document.addEventListener('visibilitychange',visibility);
        return()=>{alive=false;sequence++;clearTimeout(timer);roomLiveDisconnects.delete(disconnected);document.removeEventListener('visibilitychange',visibility);};
      }, [pending,queueWaiting,syncDelayed,busy,explicitRoomId,persona,data?.instanceId]);
      const resetSuggestions = () => {
        suggestRequest.current.revision += 1; suggestRequest.current.abort?.abort(); suggestRequest.current.busy = false;
        setSuggestions([]); setSuggestBusy(false); setSuggestInfo('');
      };
      const chatGeneration=explicitRoomId?(data?.room?.generation??0):data?.epoch;
      React.useEffect(resetSuggestions, [persona, data?.room?.id, data?.room?.revision, data?.instanceId, chatGeneration, suggestMode, context?.id, context?.revision]);
      React.useEffect(() => setRetryConfirm(null), [persona, data?.room?.revision, data?.instanceId, chatGeneration, currentContextKey]);
      const historyCursor = React.useRef(null);
      const edit = (text) => {
        historyCursor.current=null;
        resetSuggestions();
        const next = { ...draft,text, requestId: chatNonce() }; saveChatDraft(draftScope, next); setDraft(next);
      };
      const toggleSupport=async(template,enabled)=>{
        if(!Object.hasOwn(chatSupportCards,template)||supportWrite.current)return false;
        const owner=imageScope,field=chatSupportCards[template].setting,abort=new AbortController();
        supportWrite.current=abort;setSupportSaving(true);setSupportNotice('');const timeout=setTimeout(()=>abort.abort(),10000);
        try{
          const response=await fetch(ROUTE+'/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({[field]:enabled}),signal:abort.signal}),value=await response.json();
          if(!live.current||imageScopeRef.current!==owner||abort.signal.aborted)return false;
          if(!response.ok||value.settings?.[field]!==enabled)throw Error('support-settings-save');
          const current=latestData.current;if(!current)return false;
          const next={...current,supportCapabilities:{...current.supportCapabilities,[template]:enabled}};latestData.current=next;setData(next);void currentLoad.current(undefined,true);return true;
        }catch{if(live.current&&imageScopeRef.current===owner)setSupportNotice('辅助设置暂未保存，草稿保持原样；请重试。');return false;}
        finally{clearTimeout(timeout);if(supportWrite.current===abort)supportWrite.current=null;if(live.current&&imageScopeRef.current===owner)setSupportSaving(false);}
      };
      const insertSupportRequest=async template=>{
        const prefix=chatSupportRequestPrefixes[template];if(!prefix||supportWrite.current)return;
        const owner=imageScope;
        const build=current=>{const existing=Object.values(chatSupportRequestPrefixes).find(value=>current.text.startsWith(value));return prefix+(existing?current.text.slice(existing.length):current.text);};
        if(build(chatDrafts.get(draftScope)??draft).length>4000){setSupportNotice('当前草稿较长，请先缩短后再填入辅助请求。');return;}
        if(!latestData.current?.supportCapabilities?.[template]&&!await toggleSupport(template,true))return;
        if(!live.current||imageScopeRef.current!==owner)return;
        const current=chatDrafts.get(draftScope)??draft,text=build(current);
        if(text.length>4000){setSupportNotice('草稿已更新，请先缩短后再填入辅助请求。');return;}
        resetSuggestions();const next={...current,text,requestId:chatNonce()};saveChatDraft(draftScope,next);setDraft(next);setSupportOpen(false);
        setInfo('已填入'+(template==='research'?'调查':'推演')+'请求，可修改后发送。');input.current?.focus();
      };
      const messageRef=(turn,index,partId)=>({roomId:explicitRoomId,generation:data.room.generation??0,...(index===null?{kind:'user',messageId:partId??turn.messageId}
          :{kind:'assistant',turnId:turn.id,attemptId:turn.attemptId,index})});
      const chooseQuote=(turn,index,text,partId)=>{
        resetSuggestions();
        const ref=messageRef(turn,index,partId);
        const author=index===null?{role:'user',name:'我'}:{role:'assistant',id:turn.recipientId,name:turn.speakerName};
        const next={...draft,requestId:chatNonce(),quote:{ref,author,text}};saveChatDraft(draftScope,next);setDraft(next);input.current?.focus();
      };
      const cancelQuote=()=>{const {quote,...rest}=draft;const next={...rest,requestId:chatNonce()};saveChatDraft(draftScope,next);setDraft(next);resetSuggestions();input.current?.focus();};
      const jumpQuote=ref=>{
        const source=chatQuotedSource(data.room,ref,quoteScope);if(!source||!thread.current)return;
        const node=[...thread.current.querySelectorAll('[data-chat-turn]')].find(el=>el.getAttribute('data-chat-turn')===source.turn.id);
        const target=ref.kind==='user'?[...thread.current.querySelectorAll('[data-user=true]')].find(element=>element.dataset.chatUserPart===ref.messageId):node?.querySelector('[data-chat-bubble="'+ref.index+'"]');
        if(!target)return;
        thread.current.querySelectorAll('.dsh-persona-chat-quoted-highlight').forEach(el=>el.classList.remove('dsh-persona-chat-quoted-highlight'));
        atBottom.current=false;target.scrollIntoView({block:'center',behavior:'instant'});followLatest(false);target.tabIndex=-1;target.focus({preventScroll:true});
        target.classList.add('dsh-persona-chat-quoted-highlight');target.addEventListener('blur',()=>target.classList.remove('dsh-persona-chat-quoted-highlight'),{once:true});
      };
      const generateSuggestions = async () => {
        if (!ready || !suggestMode || suggestRequest.current.busy || pending || queueWaiting || contact?.archived) return;
        const suggestionPersona=explicitRoomId?(data.room.targetPersonaIds[0]??data.room.memberIds.find(id=>data.contacts.some(p=>p.id===id&&!p.archived))):persona;
        if(!suggestionPersona)return;
        const abort = new AbortController(), token = ++suggestRequest.current.revision;
        suggestRequest.current.abort = abort; suggestRequest.current.busy = true;
        setSuggestBusy(true); setSuggestInfo(''); setSuggestions([]);
        try {
          const response = await fetch(ROUTE + '/chat/suggestions', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ personaId: suggestionPersona, roomId: data.room?.id ?? null, revision: data.room?.revision ?? 0, epoch: data.epoch, instruction: draft.text,
              contextKey:context?.id?context.id+':'+context.revision:undefined }), signal: abort.signal });
          const value = await response.json();
          if (!live.current || token !== suggestRequest.current.revision || abort.signal.aborted) return;
          if (!response.ok) throw new Error(value.error);
          setSuggestions(value.suggestions);
        } catch (error) {
          if (live.current && token === suggestRequest.current.revision && !abort.signal.aborted) setSuggestInfo(error.message === 'suggestions-context-changed'
            ? '讨论或参考来源已经更新，请重新生成参考。' : error.message==='suggestions-no-context'
              ?'请先在当前参考范围下聊几句，或在输入框中说明希望生成什么。':'暂时没有生成参考，输入仍保留，可以重试。');
        } finally {
          if (token === suggestRequest.current.revision) { suggestRequest.current.busy = false; if (live.current) setSuggestBusy(false); }
        }
      };
      const act = async (body,endpoint='chat') => {
        if (busyRef.current || !ready) return;
        busyRef.current = true; setBusy(true); setInfo(''); reading.current?.abort();
        const id = persona, token = ++readRevision.current;
        try {
          const { ok, value } = await actionRequest(endpoint, { ...body,roomId:explicitRoomId, personaId: id, epoch: data.epoch,
            contextKey:context?.id?context.id+':'+context.revision:undefined });
          if(ok&&body.action==='send')for(const turn of (value?.state??value)?.room?.turns??[])if(turn.phase!=='anchor'&&chatUserParts(turn).some(part=>part.id===body.requestId))markChatAnimation(turn.attemptId);
          if (value?.state) accept(value.state, token); else if (ok) accept(value, token);
          if (!ok) throw new Error(value.error);
          if (body.action === 'clear' && live.current && personaRef.current === id) {
            setClearConfirm(false); setInfo('已清空聊天记录，已保存的长期记忆可在设置 → 记忆中管理。');
            if (!value.contacts?.some((p) => p.id === id)) { personaRef.current = undefined; setPersona(undefined); void load(); }
          }
        } catch (error) {
          if (live.current && token === readRevision.current) { setInfo(chatErrorText(error.message)); void load(id); }
        } finally {
          busyRef.current = false;
          const deferred=deferredLoad.current;deferredLoad.current=null;
          if (live.current) {setBusy(false);if(deferred)void currentLoad.current(deferred.id,deferred.background);}
          for (const update of chatUpdates) update(explicitRoomId??id, windowOwner.current);
        }
      };
      const inspectImageModel=async(owner)=>{
        try{
          const response=await fetch(ROUTE+'/chat-model-options?room='+encodeURIComponent(explicitRoomId),{signal:AbortSignal.timeout(8500)});
          const value=await response.json();
          if(!live.current||imageScopeRef.current!==owner)return null;
          const status=value.vision??'unknown';
          setImageInfo(status==='unsupported'?'当前模型只支持文字。可切换视觉模型，或仅发送文字；图片会保留。':status==='unknown'?'当前模型未声明视觉能力，将尝试发送；若不支持，可换模型重试。':'');
          return status;
        }catch{return live.current&&imageScopeRef.current===owner?'unknown':null;}
      };
      const addImages=async(files)=>{
        if(!explicitRoomId||!ready||imageSending.current||imageBusy)return;
        if(data?.imagesAvailable===false){setImageInfo(chatErrorText('chat-images-unavailable'));return;}
        if(busyRef.current){setImageInfo('正在发送，请稍候再添加图片。');return;}
        const owner=imageScopeRef.current,old=chatImageDrafts.get(owner)??[],chosen=Array.from(files??[]);
        if(!chosen.length)return;
        if(old.length+chosen.length>3||chosen.some(f=>!['image/png','image/jpeg','image/webp','image/gif'].includes(chatImageType(f))||!f.size||f.size>4*1024*1024)
          ||old.reduce((n,i)=>n+i.bytes,0)+chosen.reduce((n,f)=>n+f.size,0)>8*1024*1024){setImageInfo(chatErrorText('invalid-chat-images'));return;}
        imageSending.current=owner;setImageBusy(true);setImageInfo('');
        try{
          const selected=await Promise.all(chosen.map(file=>new Promise((resolve,reject)=>{
            const reader=new FileReader();reader.onerror=reject;reader.onload=()=>resolve({id:chatNonce(),mediaType:chatImageType(file),data:String(reader.result).split(',')[1],name:file.name,bytes:file.size});
            reader.readAsDataURL(file);
          })));
          if(!live.current||imageScopeRef.current!==owner)return;
          const next=[...(chatImageDrafts.get(owner)??[]),...selected];
          rememberChatImages(owner,next);setImages(next);
          const changed={...(chatDrafts.get(draftScope)??draft),requestId:chatNonce()};saveChatDraft(draftScope,changed);setDraft(changed);
          void inspectImageModel(owner);
        }catch{if(live.current&&imageScopeRef.current===owner)setImageInfo('图片暂时无法读取，原输入保留。');}
        finally{if(imageSending.current===owner)imageSending.current=false;if(live.current&&imageScopeRef.current===owner)setImageBusy(false);}
      };
      const removeImage=id=>{
        const next=(chatImageDrafts.get(imageScope)??[]).filter(i=>i.id!==id);rememberChatImages(imageScope,next);setImages(next);setImageInfo('');
        const changed={...draft,requestId:chatNonce()};saveChatDraft(draftScope,changed);setDraft(changed);
      };
      const send = async (textOnly=false) => {
        const selected=textOnly===true?[]:[...(chatImageDrafts.get(imageScope)??[])];
        if (!ready || (!draft.text.trim()&&!selected.length) || imageBusy || imageSending.current || !quoteAvailable || (pending&&!data?.canQueue&&!data?.canYield) || roomBusy || contact?.archived || !data?.modelReady || contextState.busy) return;
        const owner=imageScope;imageSending.current=owner;setImageBusy(true);
        try{
        if(selected.length&&await inspectImageModel(owner)==='unsupported')return;
        if(!live.current||imageScopeRef.current!==owner)return;
        resetSuggestions();
        const current={...draft,text:draft.text.trim()?draft.text:'（发送了 '+selected.length+' 张图片）',...(textOnly===true&&images.length?{requestId:chatNonce()}:{})};
        if(selected.length)chatImageSends.set(owner,{requestId:current.requestId,ids:selected.map(i=>i.id)});
        else chatImageSends.delete(owner);
        while(chatImageSends.size>32)chatImageSends.delete(chatImageSends.keys().next().value);
        if((chatDrafts.get(draftScope)?.requestId??draft.requestId)===draft.requestId){saveChatDraft(draftScope, current);setDraft(current);}
        followLatest(true);
        markChatAnimation(current.requestId);
        return await act({ action: 'send', requestId: current.requestId, content: current.text, revision: data.room?.revision ?? 0,clientTime:chatClientTime(),
          ...(summaryAvailable&&current.summaryScope===summaryScope?{summarize:true}:{}),
          ...(selected.length?{images:selected.map(({mediaType,data,name})=>({mediaType,data,name}))}:{}),
          ...(textOnly===true?{withoutImages:true}:{}),
          ...(draft.quote?{quote:draft.quote.ref}:{}),
          ...(explicitRoomId?{recipientIds:data.room.targetPersonaIds}:{}),
          ...(data.canYield&&!data.canQueue?{afterMessageId:data.roundMessageId,configRevision:data.room.configRevision}:{}) });
        }finally{if(imageSending.current===owner)imageSending.current=false;if(live.current&&imageScopeRef.current===owner)setImageBusy(false);}
      };
      const retry = (turn, confirmed = false) => {
        if (!ready || busyRef.current || roomBusy || contextState.busy || pending || !data.modelReady) return;
        const sameScope=explicitRoomId&&turn.scopeKey&&turn.scopeKey===(context?.scopeKey??data.scopeKey);
        if ((turn.contextKey ?? null) !== currentContextKey && !sameScope && !confirmed) { setRetryConfirm(turn); return; }
        setRetryConfirm(null); resetSuggestions(); followLatest(true);
        const key = draftScope + ':' + turn.id, id = chatRetryIds.get(key) ?? chatNonce();
        keepDraft(chatRetryIds, key, id); markChatAnimation(id);
        return act({ action: 'retry', id: turn.id, attemptId: id, revision: data.room.revision,clientTime:chatClientTime(),
          ...(confirmed ? { previousContextKey: turn.contextKey ?? null } : {}) });
      };
      const unread=dockSession.current?.count??0;
      const sourceHint = roomReferenceHint(context, foreground);
      const resetImageDrag=()=>{imageDragDepth.current=0;setImageDragging(false);};
      const dragImages=event=>{
        if(!explicitRoomId||!chatTransferHasFiles(event.dataTransfer))return;
        event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';setImageDragging(true);
      };
      const themeStyle = {'--chat-brand':theme.color};
      const view = minimized?h('aside',{ref:surface,className:'dsh-persona-chat-dock',style:themeStyle,'data-dock-order':0,'aria-label':'已最小化的聊天室'},
        h('style',null,ROOM_CHAT_CSS),
        h('button',{type:'button',ref:dockButton,'aria-label':'还原聊天室'+(unread?'，'+unread+' 条新回复':''),title:'还原 · '+(data?.room?.name??'聊天室'),onClick:()=>chatRuntime.setMinimized(false)},
          h('span',{'aria-hidden':true},h(RoomAvatar,{memberIds:data?.room?.memberIds,contacts:data?.contacts})),h('span',null,'聊天室'),
          unread?h('span',{key:unread,className:'dsh-persona-chat-dock-count','aria-hidden':true},unread>99?'99+':String(unread)):null),
        h('button',{type:'button','aria-label':'关闭聊天室',title:pending?'关闭窗口，已发送的回复会继续保存；需要中止请先停止回复。':'关闭聊天室',onClick:onClose},'×'),
        h('span',{className:'dsh-persona-chat-dock-status',role:'status','aria-live':'polite','aria-atomic':true},unread?'聊天室收到 '+unread+' 条新回复':'')):
        h('section', { ref:surface,className: 'dsh-persona-chat', style:themeStyle, 'data-wide': String(wide), 'data-compose-expanded':String(composeExpanded), role: 'dialog', 'aria-modal': false,
        onDragEnterCapture:event=>{if(explicitRoomId&&chatTransferHasFiles(event.dataTransfer)){imageDragDepth.current++;dragImages(event);}},
        onDragOverCapture:dragImages,onDragEndCapture:resetImageDrag,
        onDragLeaveCapture:()=>{if(imageDragDepth.current>0&&!--imageDragDepth.current)setImageDragging(false);},
        onDropCapture:event=>{if(!explicitRoomId||!chatTransferHasFiles(event.dataTransfer))return;event.preventDefault();event.stopPropagation();resetImageDrag();
          const files=chatTransferImages(event.dataTransfer);if(files.length)void addImages(files);else setImageInfo('这里只支持图片；文字草稿已保留。');},
        'aria-label': '聊天室', onKeyDown: (event) => {
          if(event.nativeEvent?.isComposing||event.keyCode===229)return;
          if(explicitRoomId&&!roomPanel&&!discussionOpen&&!workOpen&&!sourcesOpen&&!appearance&&!remember&&!clearConfirm&&!retryConfirm
              &&!updatesPanel.current?.open&&!supportOpen&&!replyDismiss.current&&!event.altKey){
            const cycle=event.key==='F3'&&!event.ctrlKey&&!event.metaKey;
            if(cycle||((event.ctrlKey||event.metaKey)&&!event.shiftKey&&event.key?.toLowerCase()==='f')){
              event.preventDefault();event.stopPropagation();
              if(cycle&&findOpen)findNavigation.current?.(event.shiftKey?-1:1);
              else openFind(event.target);
              return;
            }
          }
          if (event.key === 'Escape') {
          event.stopPropagation();event.preventDefault();
          if(roomPanel)onEscapePanel?.();
          else if(discussionOpen)closeDiscussion();
          else if(workOpen)closeWorkDraft();
          else if(appearance)closeAppearance();
          else if(rememberDismiss.current)rememberDismiss.current.click();
          else if(clearConfirm){setClearConfirm(false);clearButton.current?.focus();}
          else if(retryConfirm){setRetryConfirm(null);retryButton.current?.focus();}
          else if(sourcesOpen){setSourcesOpen(false);sourcesButton.current?.focus();}
          else if(updatesPanel.current?.open){updatesPanel.current.open=false;updatesPanel.current.querySelector('summary')?.focus();}
          else if(supportOpen){setSupportOpen(false);supportButton.current?.focus();}
          else if(replyDismiss.current)replyDismiss.current.click();
          else if(findOpen)closeFind();
          else if(draft.quote)cancelQuote();else onClose();
        } } },
        h('style', null, CHAT_CSS, CHAT_APPEARANCE_CSS,ROOM_CHAT_CSS,FLOATING_WINDOW_CSS),
        h(FloatingWindowHandles,{controls:floating,label:'聊天室'}),
        h('header', { ...floating.dragProps,className: 'dsh-persona-chat-top','data-room':String(!!explicitRoomId) }, explicitRoomId?h('span',{className:'dsh-persona-room-avatar-display',title:data?.room?.memberIds.length===1?chatMemberStatus(activityData,data.room.memberIds[0])?.detail:undefined},
          h(RoomAvatar,{memberIds:data?.room?.memberIds,contacts:data?.contacts}),data?.room?.memberIds.length===1?h(ChatMemberActivity,{status:chatMemberStatus(activityData,data.room.memberIds[0]),name:data.contacts.find(p=>p.id===data.room.memberIds[0])?.name??'角色'}):null):avatar(persona, contact?.name),
          explicitRoomId?h('div',{className:'dsh-persona-chat-room-heading'},
            h('button',{type:'button',className:'dsh-persona-chat-room-title','aria-label':'切换聊天室',disabled:roomBusy,title:'切换聊天室 · '+(data?.room?.name??'聊天室'),onClick:e=>openHeaderPanel(()=>onOpenRooms?.(e.currentTarget))},
              h('span',null,data?.room?.name??'聊天室'),h('span',{'aria-hidden':true},'⌄')),
            h('nav',{className:'dsh-persona-chat-room-tools','aria-label':'聊天室管理'},
              h('button',{type:'button','aria-label':'管理聊天室成员',disabled:roomBusy,
                title:'管理成员 · '+(data?.room?.memberIds.length??0)+' 位人格',onClick:e=>openHeaderPanel(()=>onOpenMembers?.(e.currentTarget))},'成员'),
              h('button',{type:'button',ref:sourcesButton,'aria-label':sourcesOpen?'收起来源':'参考来源','aria-expanded':sourcesOpen,'aria-controls':'dsh-persona-chat-source-panel',
                title:sourceHint.title,'data-source-different':sourceHint.different,'data-source-count':context?.initialized?context.sources?.length??0:undefined,style:{flex:'0 1 auto',minWidth:0,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis'},
                onClick:()=>openHeaderPanel(()=>setSourcesOpen(!sourcesOpen))},
                h('span',{className:'dsh-persona-chat-source-full'},sourceHint.text),h('span',{className:'dsh-persona-chat-source-short'},sourceHint.different?'固定':'来源')),
              h('button',{type:'button',ref:discussionButton,'aria-label':'房间讨论','aria-expanded':!!discussionOpen,disabled:roomBusy||!ready,
                onClick:()=>discussionOpen?closeDiscussion():openDiscussion()},'讨论'),
              h('button',{type:'button',ref:workButton,'aria-label':'整理工作指令','aria-expanded':!!workOpen,disabled:roomBusy||!ready,
                onClick:()=>openHeaderPanel(()=>setWorkOpen(!workOpen))},'整理指令'),
              h('button',{type:'button',className:'dsh-room-find-toggle','aria-label':'查找房间消息','aria-expanded':findOpen,
                title:'查找房间消息 · Ctrl / ⌘ + F',onClick:e=>findOpen?closeFind():openFind(e.currentTarget)},
                h('svg',{width:14,height:14,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},
                  h('circle',{cx:8,cy:8,r:5.8}),h('path',{d:'M12.5 12.5 18 18',strokeLinecap:'round'}))))):h('strong', { className:'dsh-persona-chat-title' }, '聊天室'),
          h('div', { className:'dsh-persona-chat-actions' },
            h('button', { type: 'button', ref:clearButton,onClick:()=>openHeaderPanel(()=>setClearConfirm(!clearConfirm)), disabled: !turns.length || busy || roomBusy }, '清空'),
            h('button', { type: 'button', ref: appearanceButton, 'aria-label':'聊天室设置','aria-expanded': appearance, onClick:()=>openHeaderPanel(()=>setAppearance(!appearance)) }, '设置'),
            h('button', { type:'button',disabled:roomBusy,'aria-label':'最小化聊天室',title:'最小化到右下角，收到回复时提醒',onClick:minimize },
              h('svg',{width:13,height:13,viewBox:'0 0 16 16',fill:'none','aria-hidden':true,style:{verticalAlign:'middle'}},
                h('path',{d:'M3 11h10',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round'}))),
            h('button', { type: 'button', onClick: () => {if(explicitRoomId)chatRoomLayout.wide=!wide;setWide(!wide);} }, wide ? '还原' : '放大'),
            h('button', { type: 'button', 'aria-label': '关闭聊天室', title:pending?'关闭窗口，已发送的回复会继续保存；需要中止请先停止回复。':'关闭聊天室', onClick: onClose }, '关闭')),
          !explicitRoomId?h('div', { className:'dsh-persona-chat-context-row' },
            h('select', { 'aria-label': '聊天人格',title:choice?contact?.name:'跟随主要参考会话的汇报人格', value: choice, disabled: busy || !data,
              onChange: (event) => {
                resetSuggestions();
                const selected = event.target.value; setChoice(selected);
                if (selected) keepDraft(chatPersonaChoices, scope, selected); else chatPersonaChoices.delete(scope);
                const id = selected || fixedReportPersona || data?.reportPersonaId || data?.defaultPersonaId;
                personaRef.current = id; setPersona(id);
                setDraft(chatDrafts.get(id) ?? emptyChatDraft()); setInfo(''); setClearConfirm(false); atBottom.current = true; setScrolledUp(false); void load(id);
              } }, !data ? h('option', { value: '' }, '正在读取…') : null,
              data ? h('option', { value: '' }, '跟随汇报 · ' + (data.contacts?.find(p => p.id === (fixedReportPersona || data.reportPersonaId || data.defaultPersonaId))?.name ?? '默认人格')) : null,
              ...(data?.contacts ?? []).map((p) => h('option', { key: p.id, value: p.id }, p.name + (p.archived ? '（已移除）' : '')))),
            h('button',{type:'button',ref:sourcesButton,'aria-label':sourcesOpen?'收起来源':'参考来源','aria-expanded':sourcesOpen,'aria-controls':'dsh-persona-chat-source-panel',
              title:sourceHint.title,'data-source-different':sourceHint.different,'data-source-count':context?.initialized?context.sources?.length??0:undefined,style:{flex:'0 1 auto',minWidth:0,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis'},
              onClick:()=>openHeaderPanel(()=>setSourcesOpen(!sourcesOpen))},sourceHint.text)):null),
        findOpen?h(RoomMessageFinder,{key:data?.room?.generation,thread,field:findField,navigation:findNavigation,followLatest,close:closeFind}):null,
        sourcesOpen || contextState.error || contextState.notice ? h('div', { id:'dsh-persona-chat-source-panel', className: 'dsh-persona-chat-info dsh-persona-chat-sources' },
          contextState.notice?h('p',{role:'status'},contextState.notice,h('button',{type:'button',onClick:contextState.clearNotice},'知道了')):null,
          contextState.error?h('p',{role:'status'},contextState.error,h('button',{type:'button',disabled:contextState.busy,onClick:()=>contextState.action({action:'open',sessionId,visible:true})},'重试连接')):null,
          sourcesOpen?h('div',null,
            h('p',null,'切换工作页会保留这些来源。接入后，后续聊天可参考该会话近期的工作内容。'),
            ...(context?.sources??[]).map(source=>h('div',{key:source.sessionId,className:'dsh-persona-source-item'},
              h('span',null,source.sessionId===context.primarySessionId?'主要 · ':'',source.name,source.focused?' · 焦点':'',source.error?' · 更新暂未完成':!source.available?' · 暂不可读':''),
              h(OpenWorkSession,{sessionId:source.sessionId,name:source.name,disabled:roomBusy||contextState.busy,minimize}),
              h('button',{type:'button',disabled:contextState.busy,'aria-label':'移除来源'+source.name,onClick:()=>contextState.action({action:'detach',sessionId:source.sessionId})},'移除'))),
            h(ChatSourceActions,{contextState,foreground}),
            h(WorkSessionSearch,{key:'work-search',context,busy:roomBusy||contextState.busy,action:contextState.action,minimize}),
            h('p',null,'焦点依据近期查看、接入和聊天操作计算，仅调整已接入来源的更新频率。改变参考范围后，后续回复使用新的来源；旧范围的聊天不自动提供给模型。')):null) : null,
        context?.initialized&&!sourcesOpen&&!findOpen&&!roomPanel&&!discussionOpen&&!workOpen&&!appearance&&!clearConfirm&&!retryConfirm
          ?h(ChatRelatedSessions,{context,busy:roomBusy||contextState.busy,action:contextState.action,minimize,detailsRef:updatesPanel,input}):null,
        appearance ? h('section', { className: 'dsh-persona-chat-appearance','aria-label':'聊天室设置' },
          h('div',{className:'dsh-persona-chat-settings-heading'},h('strong',null,'聊天室设置'),h('button',{type:'button',onClick:closeAppearance},'收起设置')),
          h('div',{className:'dsh-persona-chat-settings-body'},
            h('fieldset',{className:'dsh-persona-chat-themes'},h('legend',null,'主题色'),
              h('div',{className:'dsh-persona-chat-swatches'},...CHAT_THEMES.map(option=>
                h('label',{key:option.id,style:{'--swatch':option.color}},
                  h('input',{type:'radio',name:'dsh-persona-chat-theme',value:option.id,checked:option.id===theme.id,onChange:()=>chooseTheme(option)}),option.name))),
              themeNotice?h('small',{role:'status'},themeNotice):null),
            h(ChatThinkingControls,{visible:!minimized,roomId:explicitRoomId,routeKey:context?.primarySessionId??fixedSessionId}),
            h('div',{className:'dsh-persona-chat-settings-appearance'},h(ChatUserSettings)))) : null,
        discussionOpen&&roomReady?h(RoomReferencesPanel,{key:discussion.nonce,visible:true,inline:discussion,
          onClose:closeDiscussion,onDraft:()=>openHeaderPanel(()=>setWorkOpen('discussion')),onSaved:()=>void load(undefined,true)}):null,
        workOpen&&explicitRoomId?h(WorkDraftPanel,{key:explicitRoomId,fromDiscussion:workOpen==='discussion',roomId:explicitRoomId,scopeKey:quoteScope,generation:data?.room?.generation,
          primarySource:context?.sources?.find(source=>source.sessionId===context.primarySessionId),
          referenceRevision:data?.room?.referenceRevision??0,discussionRevision:data?.room?.discussion?.revision??0,onClose:closeWorkDraft,onMinimize:minimize}):null,
        roomPanel,
        remember&&data?.memoryEnabled&&remember.roomId===explicitRoomId&&remember.scopeKey===quoteScope&&remember.generation===data?.room?.generation&&remember.referenceRevision===(data.room.referenceRevision??0)&&groups.some(g=>g.id===remember.head.messageId)?h(remember.saved?ChatPartBookmarks:RememberChatPart,{...remember,key:JSON.stringify([remember.head.messageId,remember.part.id]),room:data.room,contacts:data.contacts,
          dismissButton:rememberDismiss,onAdd:()=>setRemember({...remember,saved:false}),
          onClose:message=>{
            setRemember(null);(remember.button?.isConnected?remember.button:input.current)?.focus({preventScroll:true});
            if(message)showMemoryReceipt(remember.part,message);
          }}):null,
        clearConfirm ? h('div', { className: 'dsh-persona-chat-info' }, explicitRoomId?'清空这个聊天室的记录？成员、参考来源和长期记忆仍保留。':'清空这个角色的聊天？已保存偏好仍保留。',
          h('button', { type: 'button', disabled: busy, onClick: () => act({ action: 'clear', revision: data.room?.revision ?? 0 }) }, '确认清空聊天'),
          h('button', { type: 'button', onClick: () => setClearConfirm(false) }, '取消清空')) : null,
        info ? h('div', { className: 'dsh-persona-chat-info', role: 'status', 'aria-live': 'polite' }, info,
          h('button', { type: 'button', onClick: () => { setInfo(''); void load(); } }, '刷新')) : null,
        syncDelayed?h('div',{className:'dsh-persona-chat-info',role:'status'},'连接暂时中断，正在重新读取回复…'):null,
        contact?.archived ? h('div', { className: 'dsh-persona-chat-info' }, explicitRoomId?'这位角色已移除，请选择其他回复对象，或在成员管理中加入新角色。原有聊天保留。':'角色已移除，可以查看或清空历史记录。') : null,
        h('div', { className: 'dsh-persona-chat-thread-wrap' }, h('div', { className: 'dsh-persona-chat-thread', ref: thread, 'aria-label': '聊天消息', 'data-following':!scrolledUp,onScroll:onThreadScroll }, turns.length === 0 && queuedInputs.length === 0 ? h('div', { className: 'dsh-persona-chat-empty' },
          explicitRoomId?h(RoomAvatar,{memberIds:data?.room?.memberIds,contacts:data?.contacts}):avatar(persona, contact?.name),
          h('strong', null, roomReady ? data?.room?.targetPersonaIds.length!==1?'和大家聊点什么吧':`和${contact?.name ?? '这位角色'}聊点什么吧` : '正在读取聊天记录…'),
          h('p', null, explicitRoomId&&data?.room?.memberIds.length>1?'不点名时发给房间，也可以在下方 @ 想先听的人。':'从一个想法，或今天的小事开始。')) : null,
          h('div',{className:'dsh-persona-chat-thread-content',ref:threadContent},...groups.map((group,groupIndex)=>h('div',{key:group.id,'data-chat-message':group.id},
            h('div',{'data-chat-user-head':group.head.id},
            (groupIndex === 0 || group.head.at - groups[groupIndex-1].head.at > 300000 || chatDateBoundary(group.head.at,groups[groupIndex-1].head.at)) ? h(ChatMessageTime,{at:group.head.at,now:chatNow}) : null,
            group.parts.map((part,partIndex)=>{
              const inScope=explicitRoomId&&(group.head.scopeKey??group.head.contextKey??null)===quoteScope;
              const memoryContent=inScope&&data.memoryEnabled&&explicitMemoryContent(part.text);
              return h(React.Fragment,{key:part.id},h('div', { className: 'dsh-persona-chat-message', 'data-user': 'true','data-chat-user-part':part.id,
              'data-arriving':group.id===latestMessage&&(group.head.status==='pending'||chatAnimatedAttempts.has(group.head.attemptId))||undefined },
              h(UserChatAvatar, { profile: data.userProfile, accountUrl: accountAvatar, className: 'dsh-persona-chat-avatar' }), h('div', { className: 'dsh-persona-chat-bubble' },
                explicitRoomId&&(group.head.memberIdsAtSend?.length>1||group.head.recipients.length>1)?h('small',{className:'dsh-persona-chat-mentions'},group.head.recipients.map(p=>'@'+p.name).join(' ')):null,
                partIndex===0&&group.head.quote?h(ChatQuotedMessage,{quote:group.head.quote,available:!!chatQuotedSource(data.room,group.head.quote.ref,quoteScope),onJump:()=>jumpQuote(group.head.quote.ref)}):null,h('span',{'data-chat-find-body':''},part.text),
                h(ChatImages,{images:part.images,roomId:data.room?.id,generation:data.room?.generation??0})),
              inScope?h(React.Fragment,null,
                h(ChatMessageAction,{label:'引用我的消息',title:'引用这句',onClick:()=>chooseQuote(group.head,null,part.text,part.id)}),
                part.text?h(ChatMessageAction,{discussion:true,label:'记为候选 · 我的消息',title:'记为候选',onClick:()=>openDiscussion(messageRef(group.head,null,part.id))}):null,
                part.text&&data.memoryEnabled?h(ChatMessageAction,{remember:true,saved:data.bookmarkCounts?.[part.id]>0,
                  label:data.bookmarkCounts?.[part.id]>0?'查看这句的记忆':'记住我的这句',title:data.bookmarkCounts?.[part.id]>0?'查看这句保存的 '+data.bookmarkCounts[part.id]+' 条记忆':'记住这句',
                  onClick:e=>{setMemoryReceipt(null);setRemember({part,head:group.head,saved:data.bookmarkCounts?.[part.id]>0,roomId:explicitRoomId,scopeKey:quoteScope,generation:data.room.generation,referenceRevision:data.room.referenceRevision??0,button:e.currentTarget});}}):null):null),
              memoryReceipt?.partId===part.id && memoryReceipt.roomId===explicitRoomId && memoryReceipt.generation===data.room.generation && memoryReceipt.scopeKey===quoteScope
                ? h('div',{className:'dsh-persona-chat-turn-state',role:'status'},memoryReceipt.message) : null,
              memoryContent?h(ExplicitChatMemory,{key:JSON.stringify([data.instanceId,data.room.generation,data.room.referenceRevision,quoteScope]),room:data.room,contacts:data.contacts,
                head:group.head,part,content:memoryContent,scopeKey:quoteScope,saved:data.bookmarkCounts?.[part.id]>0,onSaved:message=>showMemoryReceipt(part,message)}):null);})),
            ...group.responses.map(turn=>h('div',{key:turn.id,'data-chat-turn':turn.id},
            h(ChatTurnReply,{key:turn.attemptId,turn,instance:data.instanceId,roomId:explicitRoomId,running:data.running,
              held:responseHeld(turn),latest:turn.messageId===latestMessage,onPresented:afterPresentation,onSilent:rememberSilence,
              started:data.activeAttemptIds?.includes(turn.attemptId),
              onFinish:()=>{if(live.current&&!busyRef.current&&document.visibilityState!=='hidden')void load(undefined,true);},
              showSpeaker:!!explicitRoomId&&(data.room.memberIds.length>1||turn.recipientId!==persona),
              onDiscuss:(turn,index)=>openDiscussion(messageRef(turn,index)),
              onQuote:explicitRoomId&&(turn.scopeKey??turn.contextKey??null)===quoteScope?chooseQuote:undefined,
              openScope:replyScope,setOpenScope:setReplyScope,replyDismiss,
              memoryRoom:explicitRoomId&&turn.status==='ready'&&data.personalCounts?.[turn.attemptId]&&(turn.scopeKey??turn.contextKey??null)===quoteScope?data.room:null,memoryRevision:data.memoryRevision,
              avatar:()=>avatar(turn.recipientId??persona,turn.speakerName),
              colorStyle:chatPalette.style(bubbleColors.get(turn.recipientId??persona))}),
            !responseHeld(turn)&&turn.status !== 'ready' && !(turn.status === 'pending' && data.running)
              && !(turn.status==='interrupted'&&turn.messageId!==latestMessage&&['reaction','followup'].includes(turn.phase)) ? h('div', { className: 'dsh-persona-chat-turn-state', role: 'status', 'aria-live': 'polite' },
              explicitRoomId&&(data.room.memberIds.length>1||turn.recipients.length>1||turn.phase==='reaction')?h('strong',null,turn.speakerName+' · '):null,
              h('span',null,chatReplyStateText(turn, data.running)),
              turn.messageId === turns.at(-1)?.messageId && !pending
                &&(!explicitRoomId||data.room.memberIds.includes(turn.recipientId)&&!data.contacts.find(p=>p.id===turn.recipientId)?.archived)
                ? h('button', { type: 'button', disabled: busy || roomBusy || contextState.busy || !ready || !data.modelReady,
                  title:turn.directedPlanId?'只重试 '+turn.speakerName+' 的这条回复，其他已完成回复保留。':'从 '+turn.speakerName+' 开始重试；后续接话会重新生成，前面的回复保留。',onClick:e=>{retryButton.current=e.currentTarget;void retry(turn);} },
                  !turn.directedPlanId&&group.responses.indexOf(turn)<group.responses.length-1?'从这里重试':'重试回复') : null) : null)))),
          ...queuedInputs.map(batch=>h('div',{key:'input-'+batch.id,'data-chat-user-head':batch.id,'data-queued-input':batch.id,role:'group','aria-label':'待回应的消息'},
            ...batch.parts.map((part,partIndex)=>h('div',{key:part.id,className:'dsh-persona-chat-message','data-user':'true','data-chat-user-part':part.id},
              h(UserChatAvatar,{profile:data.userProfile,accountUrl:accountAvatar,className:'dsh-persona-chat-avatar'}),
              h('div',{className:'dsh-persona-chat-bubble'},batch.recipients?.length?h('small',{className:'dsh-persona-chat-mentions'},batch.recipients.map(person=>'@'+person.name).join(' ')):null,
                partIndex===0&&batch.quote?.ref&&typeof batch.quote.text==='string'?h(ChatQuotedMessage,{quote:batch.quote,available:!!chatQuotedSource(data.room,batch.quote.ref,quoteScope),onJump:()=>jumpQuote(batch.quote.ref)}):null,h('span',{'data-chat-find-body':''},part.text),
                h(ChatImages,{images:part.images,roomId:data.room?.id,generation:data.room?.generation??0})))),
            h('div',{className:'dsh-persona-chat-input-state',role:'status','aria-live':'polite'},batch.status==='failed'
              ?h(React.Fragment,null,h('span',null,'这几条暂时没接上，原话已保留。'),
                h('button',{type:'button',disabled:busy||roomBusy||!ready,'aria-label':'重试这组消息',onClick:()=>act({action:'retry-input',requestId:batch.id})},'重试'),
                h('button',{type:'button',disabled:busy||roomBusy||!ready,'aria-label':'取消这组消息',onClick:()=>act({action:'cancel-input',requestId:batch.id})},'取消'))
              :batch.status==='sending'?'正在接上这几句…':'等待回应'))))),
        scrolledUp&&(turns.length||queuedInputs.length)?h('button',{type:'button',className:'dsh-persona-chat-jump',onClick:()=>followLatest(true)},newReplies?newReplies+' 条新回复 · 回到最新消息':'回到最新消息'):null),
        !explicitRoomId&&pending&&(data.roundPhase==='preparing'||barrier<0)?h('div',{role:'status',style:{fontSize:11,color:'var(--chat-muted)',padding:'0 12px 6px'}},data.roundPhase==='preparing'?'正在接上这句话…':data.roundPhase==='listening'?'大家在听…':'等待回应'):null,
        h(ChatSupportStatus,{tasks:(data?.supportTasks??[]).filter(t=>t.messageId===(data?.roundMessageId??turns.at(-1)?.messageId)),minimized,onStop:jobId=>act({action:'cancel-support',jobId})}),
        directorIssue&&!data?.activeAttemptIds?.length?h('div',{className:'dsh-persona-chat-info',role:'status','aria-live':'polite',style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'4px 8px'}},
          h('span',null,directorAnswered?'后续接话暂未继续':'暂时没接上，原话已保留'),h('small',{style:{color:'var(--chat-muted)'}},directorIssueReason),
          h('button',{type:'button',disabled:busy||roomBusy||contextState.busy||!ready||!data.modelReady,title:'重新判断接话安排',
            onClick:()=>act({action:'retry-director',messageId:directorIssue.messageId})},directorAnswered?'继续接话':'重试回应')):null,
        !explicitRoomId?h(SlowChatStatus,{data,minimized}):null,
        retryConfirm ? h('div', { className: 'dsh-persona-chat-info', role: 'status' },
          '参考来源与这条消息发送时不同。按当前来源重试同一句话？旧范围的聊天不会带入，用户消息不会重复。',
          h('button', { type: 'button', disabled: busy || contextState.busy, onClick: () => void retry(retryConfirm, true) }, '按当前来源重试'),
          h('button', { type: 'button', onClick: () => setRetryConfirm(null) }, '暂不重试')) : null,
        h('div', { className: 'dsh-persona-chat-compose','data-image-dragging':imageDragging||undefined,style:supportOpen?{maxHeight:'calc(100% - 100px)',overflowY:'auto'}:undefined,
          onPasteCapture:event=>{const files=chatTransferImages(event.clipboardData);if(files.length){event.stopPropagation();if(!event.clipboardData.getData('text/plain'))event.preventDefault();void addImages(files);}} },
          imageDragging?h('span',{className:'dsh-persona-chat-drop-hint',role:'status'},'松开以添加图片'):null,
          h('input',{ref:imageInput,type:'file',hidden:true,multiple:true,accept:'image/png,image/jpeg,image/webp,image/gif','aria-label':'选择聊天图片',
            onChange:event=>{const files=Array.from(event.target.files??[]);event.target.value='';void addImages(files);}}),
          images.length?h('div',{className:'dsh-persona-chat-image-drafts','aria-label':'待发送图片'},...images.map((image,index)=>
            h('div',{key:image.id},h('img',{src:'data:'+image.mediaType+';base64,'+image.data,alt:image.name||'待发图片 '+(index+1)}),
              h('button',{type:'button',disabled:imageBusy||busy,'aria-label':'移除图片 '+(index+1),title:'移除图片',onClick:()=>removeImage(image.id)},'×')))):null,
          imageInfo?h('div',{className:'dsh-persona-chat-image-note',role:'status'},imageInfo,
            images.length&&draft.text.trim()?h('button',{type:'button',disabled:imageBusy||busy,onClick:()=>void send(true)},'仅发送文字'):null):null,
          explicitRoomId&&data?.room?.memberIds.length>1?h('div',{className:'dsh-persona-chat-participants'},
            h(RoomRecipient,{contacts:data?.contacts??[],memberIds:data?.room?.memberIds??[],value:data.room.targetPersonaIds,disabled:busy||roomBusy||!data,activityData,
              onChange:ids=>act({action:'update',targetPersonaIds:ids,configRevision:data.room.configRevision},'chat-rooms')})):null,
          draft.quote?h(ChatQuotedMessage,{quote:draft.quote,available:quoteAvailable,draft:true,onCancel:cancelQuote,onJump:()=>jumpQuote(draft.quote.ref)}):null,
          suggestMode ? h('div', { className: 'dsh-persona-chat-suggest' }, h('div', { className: 'dsh-persona-chat-suggest-head' },
            h('small',null,'点选参考后，可修改再发送。'),
            h('button', { type: 'button', onClick: generateSuggestions, disabled: suggestBusy || busy || !ready || pending || queueWaiting || contact?.archived
              || !data?.modelReady || (!draft.text.trim() && !turns.length) }, suggestBusy ? '正在生成…' : '生成参考')),
            suggestInfo ? h('small', { role: 'status', 'aria-live': 'polite' }, suggestInfo) : null,
            h('div', { className: 'dsh-persona-chat-suggestions', 'aria-label': '参考快捷回复' }, ...suggestions.map((text, index) =>
              h('button', { type: 'button', key: index, onClick: () => {
                const next = { ...draft,text, requestId: chatNonce() }; saveChatDraft(draftScope, next); setDraft(next); input.current?.focus(); setSuggestInfo('已填入，可修改后发送。');
              } }, text)))) : null,
          supportOpen?h(ChatSupportMenu,{id:supportMenuId.current,capabilities:data?.supportCapabilities,disabled:busy||roomBusy||!ready,busy:supportSaving,notice:supportNotice,onToggle:toggleSupport,onInsert:insertSupportRequest,onClose:()=>{setSupportOpen(false);supportButton.current?.focus();}}):null,
          h('textarea', { id:'dsh-persona-chat-input', ref: input, value: draft.text, maxLength: 4000, rows:2,
          'aria-label': '发送给角色的消息', title:'Enter 发送 · Shift+Enter 换行', placeholder: contact?.archived ? '这位角色已移除' : '说点什么…', disabled: !roomReady, readOnly: contact?.archived === true,
          onSelect:()=>{if(explicitRoomId)updateChatUi(explicitRoomId,{selection:{start:input.current?.selectionStart??0,end:input.current?.selectionEnd??0}});},
          onChange: (event) => edit(event.target.value), onKeyDown: (event) => {
            if (explicitRoomId && ready && ['ArrowUp','ArrowDown'].includes(event.key) && !event.nativeEvent?.isComposing && event.keyCode!==229
              && !event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && !draft.quote && !images.length && !supportOpen && !imageBusy
              && !busy && !roomBusy && !contact?.archived && event.target.selectionStart===event.target.selectionEnd) {
              const scope=JSON.stringify([data.instanceId,explicitRoomId,quoteScope,data.room.generation]);
              const rows=chatInputHistory(groups,queuedInputs,quoteScope);
              const cursor=historyCursor.current;
              const index=!draft.text?-1:cursor?.scope===scope&&cursor.requestId===draft.requestId?rows.findIndex(part=>part.id===cursor.id):-1;
              const caret=event.target.selectionStart;
              const boundary=event.key==='ArrowUp'?!draft.text.slice(0,caret).includes('\n'):!draft.text.slice(caret).includes('\n');
              if (boundary && (!draft.text || index>=0) && (event.key==='ArrowUp'||index>=0)) {
                const position=index+(event.key==='ArrowUp'?1:-1);
                if (position<rows.length) {
                  event.preventDefault();
                  const next={...draft,text:rows[position]?.text??'',requestId:chatNonce()};
                  historyCursor.current=position<0?null:{scope,id:rows[position].id,requestId:next.requestId};
                  resetSuggestions();saveChatDraft(draftScope,next);setDraft(next);return;
                }
              }
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing && event.keyCode !== 229) { event.preventDefault(); void send(); }
          } }),
          !data?.modelReady && ready ? h('p', { style: { fontSize: '11px', margin: '0 0 7px' } }, '请先在插件设置中选择聊天室或转述模型。') : null,
          h('div', { className: 'dsh-persona-chat-compose-row' },
            h('div', { className: 'dsh-persona-chat-compose-tools' },
            explicitRoomId?h('button',{type:'button',disabled:!ready||busy||imageBusy||data?.imagesAvailable===false||images.length>=3,title:data?.imagesAvailable===false?'当前宿主没有图片附件服务':'添加图片，也可粘贴截图或拖入','aria-label':'添加图片',onClick:()=>imageInput.current?.click()},'图片'):null,
            explicitRoomId?h('button',{type:'button',ref:supportButton,'aria-label':'聊天室子代理','aria-expanded':supportOpen,'aria-controls':supportMenuId.current,title:'调查资料、深入推演和整理工作参考',onClick:()=>{setSupportOpen(!supportOpen);setSupportNotice('');}},'子代理'):null,
            summaryAvailable?h('label',{title:'仅整理下一条消息用到的工作会话原文'},h('input',{
              type:'checkbox',checked:draft.summaryScope===summaryScope,disabled:!ready||imageBusy||contextState.busy,'aria-label':'本条整理工作参考',onChange:event=>{
                const next={...draft,summaryScope:event.target.checked?summaryScope:undefined,requestId:chatNonce()};saveChatDraft(draftScope,next);setDraft(next);
              }}),h('span',{className:'dsh-persona-chat-compose-full'},'整理工作参考'),h('span',{className:'dsh-persona-chat-compose-short'},'整理参考')):null,
            h('label', {title:'快捷回复参考'}, h('input', { type: 'checkbox', checked: suggestMode, 'aria-label': '快捷回复参考', onChange: (event) => setSuggestMode(event.target.checked) }),
              h('span',{className:'dsh-persona-chat-compose-full'},'快捷回复参考'),h('span',{className:'dsh-persona-chat-compose-short'},'回复参考'))),
            h('div', { className: 'dsh-persona-chat-compose-actions' },
            h('small', {title:'Enter 发送 · Shift+Enter 换行'}, 'Enter 发送'),
            h('button', {type:'button',className:'dsh-persona-chat-compose-expand','aria-label':composeExpanded?'收起输入框':'展开输入框',
              title:composeExpanded?'收起输入框':'展开输入框','aria-expanded':composeExpanded,'aria-controls':'dsh-persona-chat-input',
              onClick:()=>{if(explicitRoomId)chatRoomLayout.composeExpanded=!composeExpanded;setComposeExpanded(!composeExpanded);input.current?.focus({preventScroll:true});}},h(ChatExpandIcon,{expanded:composeExpanded})),
            stopTurn && !((data.canQueue||data.canYield)&&(draft.text.trim()||images.length)) ? h('button', { type: 'button', disabled: busy, onClick: () => {
              void act({ action: 'cancel', id: stopTurn.id, attemptId: stopTurn.attemptId,messageId:stopTurn.messageId,roundId:data.roundId,
                attempts:turns.filter(t=>t.messageId===stopTurn.messageId&&t.status==='pending').map(t=>({id:t.id,attemptId:t.attemptId})) });
            } }, data.roundPhase==='listening'?'停止接话':'停止回复') : h('button', { type: 'button', 'data-primary': '', disabled: !quoteAvailable || (pending&&!data.canQueue&&!data.canYield) || busy || imageBusy || roomBusy || contextState.busy || !ready || (!draft.text.trim()&&!images.length) || contact?.archived || !data?.modelReady,
              title:data?.canQueue&&draft.text.trim()?'发送后先保留这几句，再一起回应':data?.canYield&&draft.text.trim()?'发送新消息，结束本轮接话':undefined,
              onClick:()=>void send() }, pending&&!data.canQueue&&!data.canYield ? (data.roundPhase==='preparing'?'正在确认…':'同步中…') : busy||imageBusy ? '发送中…' : '发送')))));
      // The workspace already has a dedicated body root; another portal would remount the loaded window.
      return view;
    }

