    // The official matcher indexes rendered messages only for the lifetime of
    // the open find bar. Keep its positions tied to the same DOM text we paint.
    const roomMessageKeys = row => ({ fuzzy:row.user ? ['我','用户'] : [row.name], substring:[row.text] });
    function findRoomMessages(index, term, foldText = createRoomTextSearch().foldText) {
      // DSH returns the full catalog for an empty folded query.
      if (!foldText(term).trim()) return [];
      return [...index.search(term)].sort((a,b) => b.position - a.position);
    }

    const roomBodySelector = '[data-chat-find-body]';
    const roomFindExcluded = 'button,[role="button"],[data-code-block-banner],[data-text-interaction-exclude],'
      + 'input,textarea,select,svg,math,.katex-mathml,script,style,[hidden],[aria-hidden="true"]:not(.katex-html)';
    function roomBodyText(body) {
      const runs = [];
      let text = '';
      const boundary = () => { if (text && !text.endsWith('\n')) text += '\n'; };
      function visit(node) {
        if (node.nodeType === 3) {
          if (!node.data) return;
          runs.push({node,start:text.length});
          text += node.data;
          return;
        }
        if (node.nodeType !== 1) return;
        if (node.matches(roomFindExcluded) || node.style.display==='none' || node.style.visibility==='hidden') return;
        const block = node.matches('br,p,pre,div,li,td,th,tr,h1,h2,h3,h4,h5,h6,blockquote');
        if (block) boundary();
        for (const child of node.childNodes) visit(child);
        if (block) boundary();
      }
      visit(body);
      return {text,runs};
    }
    function visibleRoomMessages(root,cache) {
      const rows = [];
      for (const body of root.querySelectorAll(roomBodySelector)) {
        const bubble = body.closest('.dsh-persona-chat-message');
        if (!bubble || bubble.dataset.provisional==='true' || body.closest('[hidden]')) continue;
        if (!cache.has(body)) cache.set(body,roomBodyText(body));
        const content = cache.get(body);
        if (!content.text.trim()) continue;
        const user = bubble.dataset.user==='true';
        rows.push({body,bubble,content,text:content.text,user,name:user?'我':bubble.dataset.chatSpeaker||'角色',position:rows.length});
      }
      return rows;
    }
    function roomBodiesChanged(records,cache) {
      let changed = false;
      const containsBody = node => node.nodeType===1 && (node.matches(roomBodySelector) || node.querySelector(roomBodySelector));
      for (const record of records) {
        const el = record.target.nodeType===1 ? record.target : record.target.parentElement;
        if (!el) continue;
        if (record.attributeName==='data-chat-find-body') {
          cache.delete(el);
          changed = true;
          continue;
        }
        if (el.closest('[data-provisional="true"]') && record.attributeName!=='data-provisional') continue;
        const body = el.closest(roomBodySelector);
        if (body) {
          if (record.type!=='attributes' && el.closest(roomFindExcluded)) continue;
          cache.delete(body);
          changed = true;
        } else if (record.type==='attributes' ? containsBody(el)
          : Array.from(record.addedNodes).some(containsBody) || Array.from(record.removedNodes).some(containsBody)) changed = true;
      }
      return changed;
    }

    // A folded match can be shorter (combining marks) or longer (ligatures)
    // than the source. DOM Range offsets are UTF-16 positions in the original.
    function roomMatchOffsets(text,folded,foldText) {
      if (text.length===folded.length && !/\p{M}/u.test(text) && text.normalize('NFKC')===text) return (i,end)=>end?i+1:i;
      const offsets = [];
      const clusters = typeof Intl.Segmenter==='function'
        ? new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)
        : text.matchAll(/\P{M}\p{M}*|\p{M}+/gu);
      for (const item of clusters) {
        const raw = item.segment ?? item[0];
        const span = {start:item.index,end:item.index+raw.length};
        const length = foldText(raw).length;
        for (let i=0;i<length;i++) offsets.push(span);
      }
      return (i,end)=>end?offsets[i]?.end:offsets[i]?.start;
    }
    function roomMessageRanges(row,term,library) {
      const {foldText,TextSearchIndex} = library;
      const speaker = new TextSearchIndex([row],r=>({fuzzy:roomMessageKeys(r).fuzzy}));
      const words = new Set(term.split(/\s+/u).filter(word=>!speaker.search(word).length).map(foldText).filter(Boolean));
      if (!words.size) return [];
      const {text,runs} = row.content;
      const folded = foldText(text), offset = roomMatchOffsets(text,folded,foldText);
      const matches = [];
      for (const word of words) {
        let start = folded.indexOf(word);
        for (let n=0;start!==-1 && n<64;n++) {
          matches.push({start:offset(start,false),end:offset(start+word.length-1,true)});
          start = folded.indexOf(word,start+word.length);
        }
      }
      const ranges = [];
      let pos = 0, lastEnd = -1;
      for (const {start,end} of matches.sort((a,b)=>a.start-b.start || b.end-a.end)) {
        if (end<=lastEnd || start==null || end==null) continue;
        while (pos+1<runs.length && runs[pos+1].start<=start) pos++;
        const first = runs[pos];
        let last = first;
        for (let j=pos+1;j<runs.length && runs[j].start<end;j++) last=runs[j];
        if (start>=first.start+first.node.length || end>last.start+last.node.length) continue;
        const range = document.createRange();
        range.setStart(first.node,start-first.start);
        range.setEnd(last.node,end-last.start);
        ranges.push(range);
        lastEnd = end;
        if (ranges.length===64) break;
      }
      return ranges;
    }
    function highlightRoomMessage(row,term,library) {
      const {bubble} = row;
      bubble.dataset.findCurrent = 'true';
      const registry = globalThis.CSS?.highlights;
      let paint,first;
      try {
        const ranges = roomMessageRanges(row,term,library);
        first = ranges[0];
        if (first && registry && typeof Highlight==='function') {
          paint = new Highlight(...ranges);
          registry.set('dsh-persona-room-hit',paint);
        }
      } catch { /* The bubble outline also works in older WebViews. */ }
      return {first,clear(){
        delete bubble.dataset.findCurrent;
        if (paint && registry.get('dsh-persona-room-hit')===paint) registry.delete('dsh-persona-room-hit');
      }};
    }
    function revealRoomMatch(thread,bubble,range,followLatest) {
      if (!thread?.clientHeight) return;
      const viewport = thread.getBoundingClientRect();
      const target = range?.getClientRects()[0] ?? bubble.getBoundingClientRect();
      if (target.top<viewport.top || target.bottom>viewport.bottom) {
        thread.scrollTop += target.top-viewport.top-Math.max(0,(thread.clientHeight-target.height)/2);
      }
      followLatest(thread.scrollHeight-thread.clientHeight-thread.scrollTop<=1);
    }
    function RoomMessageFinder({thread,field,navigation,followLatest,close}) {
      const [library] = React.useState(createRoomTextSearch);
      const [index,setIndex] = React.useState(null);
      const [query,setQuery] = React.useState(''), [chosen,choose] = React.useState(null);
      const [term,setTerm] = React.useState('');
      const composing = React.useRef(false), selection = React.useRef(null);
      useLayoutEffect(() => {
        const root = thread.current;
        if (!root) return;
        const cache = new WeakMap();
        let rows = [], current, frame;
        const refresh = () => {
          frame = undefined;
          const next = visibleRoomMessages(root,cache);
          if (current && next.length===rows.length && next.every((r,i) =>
            r.body===rows[i].body && r.content===rows[i].content && r.name===rows[i].name && r.user===rows[i].user)) return;
          rows = next;
          current = current ? current.update(rows,roomMessageKeys) : new library.TextSearchIndex(rows,roomMessageKeys);
          setIndex(current);
        };
        const observer = new MutationObserver(records => {
          if (roomBodiesChanged(records,cache) && frame===undefined) frame = requestAnimationFrame(refresh);
        });
        observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,
          attributeFilter:['data-provisional','data-chat-speaker','data-user','data-chat-find-body','hidden','aria-hidden']});
        refresh();
        field.current?.focus({preventScroll:true});
        return () => {
          observer.disconnect();
          if (frame!==undefined) cancelAnimationFrame(frame);
          library.cleanup();
        };
      }, []);
      const hits = React.useMemo(() => index ? findRoomMessages(index,term,library.foldText) : [], [index,term]);
      const position = Math.max(0,hits.findIndex(row=>row.body===chosen));
      const current = hits[position];
      useLayoutEffect(() => {
        if (!current?.body.isConnected) { selection.current = null;return; }
        if (current.body!==chosen) choose(current.body);
        const highlight = highlightRoomMessage(current,term,library);
        const previous = selection.current;
        selection.current = {body:current.body,term,range:highlight.first};
        if (previous?.body!==current.body || previous.term!==term)
          revealRoomMatch(thread.current,current.bubble,highlight.first,followLatest);
        return highlight.clear;
      }, [current,term]);
      const move = delta => {
        if (composing.current || !hits.length) return;
        if (hits.length===1) revealRoomMatch(thread.current,current.bubble,selection.current?.range,followLatest);
        else choose(hits[(position+delta+hits.length)%hits.length].body);
      };
      useLayoutEffect(() => {
        navigation.current = move;
        return () => { navigation.current = null; };
      });
      const commit = value => { choose(null);setTerm(value.trim()); };
      const status = term ? hits.length ? (position+1)+' / '+hits.length : '无匹配' : '';
      return h('div',{className:'dsh-chat-query dsh-room-find',role:'search','aria-label':'查找本房间消息'},
        h('input',{ref:field,type:'search',maxLength:160,autoComplete:'off',value:query,
          'aria-label':'查找房间消息',placeholder:'查找消息或发言人',
          title:'回车或 F3 查找更早的消息，按住 Shift 反向查找。',
          onChange:e=>{setQuery(e.target.value);if(!composing.current&&!e.nativeEvent?.isComposing)commit(e.target.value);},
          onCompositionStart:()=>{composing.current=true;},
          onCompositionEnd:e=>{composing.current=false;setQuery(e.target.value);commit(e.target.value);},
          onKeyDown:e=>{
            if (composing.current || e.nativeEvent?.isComposing || e.keyCode===229) {e.stopPropagation();return;}
            if (e.key==='Enter') {e.preventDefault();e.stopPropagation();move(e.shiftKey?-1:1);}
          }}),
        h('span',{role:'status',title:current?.name,'aria-label':current?status+' · '+current.name:undefined},status),
        ...[[1,'上一条匹配消息','↑'],[-1,'下一条匹配消息','↓']].map(([delta,label,symbol])=>
          h('button',{key:label,type:'button','aria-label':label,title:label,disabled:!hits.length,onClick:()=>move(delta)},symbol)),
        h('button',{type:'button','aria-label':'关闭消息查找',title:'关闭查找 · Esc',onClick:close},'×'));
    }
