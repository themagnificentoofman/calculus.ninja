import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {compileFunction} from 'node:vm';
import {build} from 'esbuild';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

let StudyLibrary;
before(async()=>{
 const {outputFiles}=await build({stdin:{contents:"export {StudyLibrary} from './components/study/StudyLibrary';",resolveDir:process.cwd()},
  bundle:true,write:false,packages:'external',format:'cjs',platform:'node',jsx:'automatic'});
 const compiled={exports:{}};
 compileFunction(outputFiles[0].text,['require','module','exports'])(createRequire(import.meta.url),compiled,compiled.exports);
 ({StudyLibrary}=compiled.exports);
});
const locations=[{id:'series',title:'Power series'}];
const entries=[
 {id:'series',kind:'module',resource:'series@1',resultAnchor:'module-series',title:'Power series module',summary:'Series methods.',href:'/study/lessons/series',searchText:'power series',locations},
 {id:'reference',kind:'reading',resource:'reference',resultAnchor:'reading-reference',title:'Power series reference',href:'/study/lessons/series#reading-reference',searchText:'power series',locations},
 {id:'radius',kind:'exercise',resource:'series/radius@1',resultAnchor:'practice-series-radius',title:'Power series practice',href:'/study/lessons/series#exercise-radius',searchText:'power series',locations},
];
const render=(props={})=>renderToStaticMarkup(createElement(StudyLibrary,{lessons:entries,...props}));
const resourceOptions=html=>{
 const select=html.match(/Resource type<select\b[^>]*>([\s\S]*?)<\/select>/)?.[1];
 assert(select,'The Resource type selector is rendered');
 return [...select.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)].map(([,value,attributes,label])=>({value,label,selected:attributes.includes('selected')}));
};

test('the actual syllabus selector has exactly three distinct resources and starts at Module',()=>{
 const html=render();
 assert.deepEqual(resourceOptions(html),[
  {value:'module',label:'Module',selected:true},{value:'reading',label:'Reading',selected:false},{value:'exercise',label:'Practice',selected:false},
 ]);
 assert.doesNotMatch(html,/Browse modules or search all|All resources/);
 assert.match(html,/id="module-series"/);
 assert.doesNotMatch(html,/id="reading-reference"|id="practice-series-radius"/);
 const searched=render({initialSearch:'q=power+series'});
 assert.equal(resourceOptions(searched).find(option=>option.selected).value,'module');
 assert.match(searched,/id="module-series"/);
 assert.doesNotMatch(searched,/id="reading-reference"|id="practice-series-radius"/);
});

test('explicit Reading and Practice filters retain the term and resource return anchor',()=>{
 for(const [kind,anchor] of [['reading','reading-reference'],['exercise','practice-series-radius']]){
  const html=render({initialSearch:'q=power+series&kind='+kind,restoreResult:anchor});
  assert.equal(resourceOptions(html).find(option=>option.selected).value,kind);
  assert(html.includes('id="'+anchor+'"'));
  assert.match(html,/value="power series"/);
  assert(html.includes('result='+anchor));
  assert(html.includes('kind%3D'+kind));
 }
});

test('a saved result from an earlier unrestricted search restores its resource type and pagination',()=>{
 const readings=Array.from({length:35},(_,index)=>({...entries[1],id:'reference-'+index,resource:'reference-'+index,resultAnchor:'reading-reference-'+index}));
 const html=render({lessons:[entries[0],...readings],initialSearch:'q=power+series',restoreResult:'reading-reference-34'});
 assert.equal(resourceOptions(html).find(option=>option.selected).value,'reading');
 assert.match(html,/id="reading-reference-34"/);
 assert.doesNotMatch(html,/id="module-series"/);
 const practice=render({initialSearch:'q=power+series',restoreResult:'practice-series-radius'});
 assert.equal(resourceOptions(practice).find(option=>option.selected).value,'exercise');
 assert.match(practice,/id="practice-series-radius"/);
});
