export const ENTRY_LIMITS=Object.freeze({source:2048,draft:8192,depth:32,commands:384});
export const STRUCTURE_LIMITS=Object.freeze({elements:16,rows:16,columns:16,cells:64,pieces:16});

// These are names for display, not new algebraic identities or checker rules.
// MathLive and KaTeX do not share the same built-in function dictionary.
export const ENTRY_FUNCTION_MACROS=Object.freeze(Object.fromEntries(
 'arcsinh arccosh arctanh arccot arcsec arccsc arccoth arcsech arccsch csch sech'.split(' ')
  .map(name=>[name,`\\operatorname{${name}}`]),
));
export const ENTRY_FUNCTION_SHORTCUTS=Object.freeze(Object.fromEntries(
 [...Object.keys(ENTRY_FUNCTION_MACROS),'coth'].map(name=>[name,`\\${name}`]),
));

const forbiddenCommand=/^(?:html\w*|href|url|include\w*|input|def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|newenvironment|renewenvironment|require|style|class|css\w*|textcolor|color|colorbox|fcolorbox|bbox|definecolor|global|csname|endcsname|expandafter|catcode|write|openout|read|special|usepackage|documentclass)$/i;
// A chained comparison such as x<y>z is still math. Markup boundaries,
// attributes and active elements remain blocked before LaTeX rendering.
const htmlTag=/(?<![A-Za-z0-9}\]])<[A-Za-z][A-Za-z0-9:-]*(?:\s[^<>]*|\/)?>|<\/[A-Za-z][^<>]*>|<[A-Za-z][\w:-]*\s+[A-Za-z_:][^<>]*>|<(?:script|style|iframe|object|embed|img|svg|math|link|meta|base)\b[^<>]*>|<!--|<!DOCTYPE/i;

/** Bound untrusted entry before either renderer sees it. Mathematical command
 * support belongs to the renderer, not to a second, narrower allowlist here. */
export function entrySafety(source){
 if(typeof source!=='string')return 'Enter mathematical text.';
 if(source.length>ENTRY_LIMITS.source)return 'Preview is paused above 2,048 characters. Shorten the answer; the source is retained.';
 if(htmlTag.test(source)||/[`#$]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(source))return 'Preview is paused: use mathematical notation without HTML or control characters.';
 let depth=0,commands=0;
 for(const c of source){if('({['.includes(c)&&++depth>ENTRY_LIMITS.depth)return 'Preview is paused: use fewer nested groups.';if(')}]'.includes(c))depth=Math.max(0,depth-1);}
 for(const[,name]of source.matchAll(/\\([A-Za-z]+)/g)){
  if(++commands>ENTRY_LIMITS.commands)return 'Preview is paused: too many commands.';
  if(forbiddenCommand.test(name))return 'Preview is paused: links, HTML, style commands and command definitions are not supported. Your source is retained.';
 }
 // A short source can still request an enormous spacer or repeated array.
 for(const[,value]of source.matchAll(/([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:em|ex|pt|px|cm|mm|in|mu)\b/g))if(value.length>16||Math.abs(Number(value))>20)return 'Preview is paused: use smaller explicit spacing.';
 if(/\*\s*\{\s*\d{3,}\s*\}/.test(source))return 'Preview is paused: use fewer repeated columns.';
 return null;
}

/** Templates keep the selected expression in their first slot. Dimensions
 * describe the inserted object; changing the controls never truncates an answer. */
export function structureTemplate(kind,{elements=2,orientation='column',rows=2,columns=2,pieces=2}={}){
 const size=(value,limit)=>Number.isInteger(value)&&value>=1&&value<=limit;
 const cells=count=>Array.from({length:count},(_,i)=>i===0?'#0':'#?');
 if(kind==='tuple'){
  if(!size(elements,STRUCTURE_LIMITS.elements))return null;
  return `\\left(${cells(elements).join(',')}\\right)`;
 }
 if(kind==='vector'){
  if(!size(elements,STRUCTURE_LIMITS.elements)||!['row','column'].includes(orientation))return null;
  return `\\begin{pmatrix}${cells(elements).join(orientation==='row'?'&':'\\\\')}\\end{pmatrix}`;
 }
 if(kind==='matrix'){
  if(!size(rows,STRUCTURE_LIMITS.rows)||!size(columns,STRUCTURE_LIMITS.columns)||rows*columns>STRUCTURE_LIMITS.cells)return null;
  const values=cells(rows*columns);
  return `\\begin{pmatrix}${Array.from({length:rows},(_,i)=>values.slice(i*columns,(i+1)*columns).join('&')).join('\\\\')}\\end{pmatrix}`;
 }
 if(kind==='piecewise'){
  if(!size(pieces,STRUCTURE_LIMITS.pieces))return null;
  return `\\begin{cases}${Array.from({length:pieces},(_,i)=>`${i===0?'#0':'#?'}&#?`).join('\\\\')}\\end{cases}`;
 }
 return null;
}

export function insertRawTemplate(source,template,start,end=start){
 const selected=source.slice(start,end),inserted=template.replaceAll('#0',selected).replaceAll('#?','');
 return {source:source.slice(0,start)+inserted+source.slice(end),position:start+inserted.length};
}
export const draftKey=scope=>`cn:math-draft:1:${JSON.stringify([scope.uid,scope.roundId,scope.problemId,scope.problemRevision,scope.contentHash,scope.contractHash,'free-response'])}`;
/** Access to the property itself can throw in blocked/private storage contexts. */
export function browserDraftStorage(){try{return globalThis.localStorage;}catch{return null;}}
export function readDraft(storage,scope){try{const text=storage.getItem(draftKey(scope));if(!text||text.length>24000)return null;const d=JSON.parse(text);if(d.version!==1||typeof d.source!=='string'||d.source.length>ENTRY_LIMITS.draft||!['raw','visual'].includes(d.mode))return null;return d;}catch{return null;}}
export function writeDraft(storage,scope,draft){try{if(typeof draft.source!=='string'||draft.source.length>ENTRY_LIMITS.draft)return false;storage.setItem(draftKey(scope),JSON.stringify({...draft,version:1}));return true;}catch{return false;}}
export function clearDraft(storage,scope){try{storage.removeItem(draftKey(scope));}catch{}}
