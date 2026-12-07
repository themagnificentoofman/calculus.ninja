import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'vite';
import {mkdir,writeFile,unlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {validateLatex,convertLatexToMarkup} from 'mathlive/ssr';
import {entrySafety,ENTRY_FUNCTION_MACROS,ENTRY_FUNCTION_SHORTCUTS,structureTemplate,insertRawTemplate} from '../lib/math-entry.mjs';
import {renderAnswerEntry,renderMath} from '../lib/render-math.mjs';

test('inverse and reciprocal functions render in both entry renderers',()=>{
 for(const name of ['arcsinh','arccot','arccoth','csch','coth','arccosh','arctanh','arcsec','arccsc','arcsech','arccsch','sech']){
  const source=`\\${name}\\left(x\\right)`;
  assert.equal(entrySafety(source),null,name);
  assert.deepEqual(validateLatex(source,{macros:ENTRY_FUNCTION_MACROS}),[],name);
  const visual=convertLatexToMarkup(source,{macros:ENTRY_FUNCTION_MACROS});
  assert.ok(visual.includes('ML__base'),name);
  assert.match(renderAnswerEntry(source),new RegExp(`<mi(?: mathvariant="normal")?>${name}</mi>`),name);
  assert.equal(ENTRY_FUNCTION_SHORTCUTS[name],`\\${name}`);
 }
});

test('safe mathematical commands and environments reach the real renderer',()=>{
 for(const source of [
  String.raw`\binom{n}{k}+\underbrace{x+x}_{2x}`,
  String.raw`\det(A),\quad \mathsf{R},\quad \overset{a}{=}`,
  String.raw`\begin{aligned}a&=b+c\\d&=e\end{aligned}`,
  String.raw`\begin{cases}x^2&x<0\\x&x\geq0\end{cases}`,
  String.raw`x>0,\quad x<2`,
  String.raw`x<y>z`,
 ]){
  assert.equal(entrySafety(source),null,source);
  assert.doesNotThrow(()=>renderAnswerEntry(source),source);
 }
 // Safety and syntactic support are distinct. Unknown notation is retained,
 // while the renderer still reports its actual unsupported-command error.
 assert.equal(entrySafety(String.raw`\unknown{x}`),null);
 assert.throws(()=>renderAnswerEntry(String.raw`\unknown{x}`),/Undefined control sequence/);
});

test('answer preview preserves logarithm bases and source spelling',()=>{
 const source=String.raw`\log(x)+\log_{2}(x)+\arcsinh(x)`;
 const html=renderAnswerEntry(source);
 assert.match(html,/<mi>log<\/mi>/);
 assert.ok(html.includes(source));
 assert.notEqual(renderAnswerEntry(String.raw`\log(x)`),renderMath(String.raw`\log(x)`));
 assert.doesNotThrow(()=>renderAnswerEntry('x +\ny'));
});

test('untrusted entry cannot introduce HTML, links, macros or unbounded work',()=>{
 for(const source of [
  String.raw`\href{javascript:alert(1)}{x}`,
  String.raw`\htmlData{onclick=alert(1)}{x}`,
  String.raw`\htmlClass{fixed}{x}`,
  String.raw`\includegraphics{https://example.invalid/x}`,
  String.raw`\gdef\loop{\loop}\loop`,
  String.raw`\csname href\endcsname{x}{y}`,
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  'x'.repeat(2049),
  ')'.repeat(40)+'('.repeat(33)+'x',
  String.raw`\pi`.repeat(385),
  String.raw`\rule{999999em}{1em}`,
  String.raw`\begin{array}{*{999}{c}}x\end{array}`,
 ]){
  assert.ok(entrySafety(source),source.slice(0,100));
  assert.throws(()=>renderAnswerEntry(source));
 }
});

test('sized templates have the requested order, orientation and shape',()=>{
 assert.equal(structureTemplate('tuple',{elements:4}),String.raw`\left(#0,#?,#?,#?\right)`);
 assert.equal(structureTemplate('vector',{elements:3,orientation:'row'}),String.raw`\begin{pmatrix}#0&#?&#?\end{pmatrix}`);
 assert.equal(structureTemplate('vector',{elements:3,orientation:'column'}),String.raw`\begin{pmatrix}#0\\#?\\#?\end{pmatrix}`);
 assert.equal(structureTemplate('matrix',{rows:2,columns:3}),String.raw`\begin{pmatrix}#0&#?&#?\\#?&#?&#?\end{pmatrix}`);
 assert.equal(structureTemplate('piecewise',{pieces:3}),String.raw`\begin{cases}#0&#?\\#?&#?\\#?&#?\end{cases}`);
 for(const [kind,options] of [['tuple',{elements:16}],['vector',{elements:16,orientation:'row'}],['vector',{elements:16,orientation:'column'}],['matrix',{rows:4,columns:16}],['piecewise',{pieces:16}]]){
  const template=structureTemplate(kind,options),source=template.replaceAll('#0','1').replaceAll('#?','2');
  assert.equal(entrySafety(source),null);
  assert.doesNotThrow(()=>renderAnswerEntry(source));
  assert.deepEqual(validateLatex(source,{macros:ENTRY_FUNCTION_MACROS}),[]);
 }
 for(const value of [0,-1,1.5,NaN,Infinity,17])for(const kind of ['tuple','vector','matrix','piecewise'])assert.equal(structureTemplate(kind,{elements:value,rows:value,pieces:value}),null);
 assert.equal(structureTemplate('matrix',{rows:9,columns:8}),null);
 assert.equal(structureTemplate('matrix',{rows:1,columns:17}),null);
 assert.equal(structureTemplate('vector',{orientation:'diagonal'}),null);
});

test('raw insertion preserves the selected expression and surrounding source',()=>{
 const source='a+x^2+b',template=structureTemplate('vector',{elements:3,orientation:'row'});
 const inserted=insertRawTemplate(source,template,2,5);
 assert.equal(inserted.source,String.raw`a+\begin{pmatrix}x^2&&\end{pmatrix}+b`);
 assert.equal(inserted.source.slice(inserted.position),'+b');
 assert.equal(insertRawTemplate('x',String.raw`\frac{#0}{#?}`,0,1).source,String.raw`\frac{x}{}`);
});

test('actual MathDisplay previews functions and gives a source-preserving syntax message',async()=>{
 const result=await build({configFile:false,logLevel:'silent',resolve:{alias:{'@':process.cwd()}},build:{write:false,minify:true,lib:{entry:'components/MathDisplay.tsx',formats:['es']},rolldownOptions:{external:['react','react/jsx-runtime']}}});
 const chunk=result[0].output.find(item=>item.type==='chunk'&&item.isEntry);
 await mkdir('.sites-runtime/tests',{recursive:true});
 const filename=path.resolve('.sites-runtime/tests/math-entry-display.mjs');
 await writeFile(filename,chunk.code);
 try{
  const {MathDisplay}=await import(pathToFileURL(filename).href+'?test='+Date.now());
  const math=String.raw`\arcsinh(x)+\arccot(x)+\arccoth(x)+\csch(x)+\coth(x)`;
  const rendered=renderToStaticMarkup(createElement(MathDisplay,{math,block:true,answerEntry:true}));
  assert.ok(rendered.includes(renderAnswerEntry(math,true)));
  assert.ok(!rendered.includes('math-source'));
  const unsupported=renderToStaticMarkup(createElement(MathDisplay,{math:String.raw`\unknown{x}`,answerEntry:true}));
  assert.ok(unsupported.includes('This expression cannot be previewed yet.'));
  assert.ok(unsupported.includes(String.raw`\unknown{x}`));
  const unsafe=renderToStaticMarkup(createElement(MathDisplay,{math:'<img src=x onerror=alert(1)>',answerEntry:true}));
  assert.ok(unsafe.includes('&lt;img'));
  assert.ok(!unsafe.includes('<img'));
 }finally{await unlink(filename);}
});
