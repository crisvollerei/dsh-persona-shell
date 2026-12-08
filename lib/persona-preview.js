import {mask,unmask} from './mask.js';
import {normalizePack} from './pack.js';
import {prepareReportRequest} from './report-request.js';
import {buildPreparedRewritePrompt,validateRewrite} from './prompt.js';
import {checkReportFidelity,strictSelfReference} from './report-fidelity.js';
import {assessRewrite} from './review.js';
import {buildChatPrompt} from './chat-prompt.js';
import {parseChatDecision} from './persona-chat.js';
import {personaTrialDefaults} from './persona-trial-defaults.js';

export function reportTrial({original,pack,name,persona}, {masked,literals}=mask(original)) {
  const prepared=prepareReportRequest({pack,persona,masked,literalCount:literals.length});
  return {...buildPreparedRewritePrompt(prepared),check(wire){
    const verdict=validateRewrite({...prepared.validationOptions,original:masked,candidate:wire});
    if(!verdict.ok)return {text:original,fallback:verdict.reason,reasons:[]};
    const text=unmask(verdict.text,literals), fidelity=checkReportFidelity({...prepared.fidelityOptions,original,candidate:text,maskedOriginal:masked,maskedCandidate:verdict.text});
    if(!fidelity.ok)return {text:original,fallback:'source-'+fidelity.reasons[0],reasons:[]};
    const {reasons}=assessRewrite({original,candidate:text,maskedOriginal:masked,maskedCandidate:verdict.text});
    if(pack.narration?.selfReference==='none' && strictSelfReference(verdict.text,name,pack))reasons.push('self-reference');
    return {text,fallback:null,reasons};
  }};
}

export function personaTrial({mode,pack:raw,name='当前人格',persona,original:customOriginal}) {
  if(!['report','strict','chat'].includes(mode) || !raw || typeof raw.identity!=='string' || raw.identity.length>24000 || typeof name!=='string' || name.length>80)throw Error('invalid-preview');
  const { samples, maxChars } = personaTrialDefaults();
  if (customOriginal !== undefined && (mode === 'chat' || typeof customOriginal !== 'string'
    || !customOriginal.trim() || [...customOriginal].length > maxChars)) throw Error('invalid-preview');
  const original = customOriginal ?? samples[mode];
  const pack=normalizePack(mode==='strict'?{...raw,narration:{...raw.narration,mode:'relay',selfReference:'none'}}:raw);
  if(mode==='chat'){
    const speaker={id:'preview',name};
    const prompt=buildChatPrompt({pack,persona,speaker,participants:[speaker],recipients:[speaker],history:[],message:original});
    return {...prompt,original,check(wire){const parsed=parseChatDecision(wire);
      if(!parsed)throw Error('preview-format');return {text:parsed.messages?.join('\n')||'（保持沉默）',reasons:[],fallback:null};}};
  }
  const source=mask(original);
  if(customOriginal !== undefined && !source.masked.replace(/\[\[\d+\]\]/g,'').trim()) {
    return {original,text:original,fallback:'no-prose',reasons:[]};
  }
  return {original,...reportTrial({original,pack,name,persona},source)};
}
