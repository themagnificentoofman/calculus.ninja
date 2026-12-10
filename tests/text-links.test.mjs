import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

let styles;
before(async()=>{
 const file=path.resolve('app/globals.css');
 const source=await readFile(file,'utf8');
 const result=await postcss([tailwind({base:process.cwd(),optimize:false})]).process(source,{from:file});
 styles=postcss.parse(result.css);
});
const declarations=rule=>Object.fromEntries(rule.nodes.filter(node=>node.type==='decl').map(node=>[node.prop,node.value]));
const parents=rule=>{const result=[];for(let parent=rule.parent;parent;parent=parent.parent)result.push(parent);return result;};
const rules=predicate=>{const found=[];styles.walkRules(rule=>{if(predicate(rule))found.push(rule);});return found;};

test('compiled global link styles override utility/prose defaults without targeting mathematical underlines',()=>{
 const [resting]=rules(rule=>rule.selector.startsWith('a[href],'));
 assert(resting);
 assert.equal(declarations(resting)['text-decoration-line'],'none');
 assert.match(resting.selector,/button\[data-link-style="text"\]/);
 assert(!parents(resting).some(parent=>parent.type==='atrule'&&parent.name==='layer'),'the shared rule outranks layered utility and typography rules');
 const [color]=rules(rule=>rule.selector.startsWith('a[href]:not(')&&declarations(rule).color);
 assert(color);
 assert.equal(declarations(color).color,'var(--text-link-color)');
 assert.match(color.selector,/\[data-link-style="control"\]/);
 assert.match(color.selector,/\[data-link-style="control"\] \*/);
 assert.match(color.selector,/\[role="button"\]/);
 assert.match(color.selector,/button\[data-link-style="text"\]/);
 assert(!parents(color).some(parent=>parent.type==='atrule'&&parent.name==='layer'));
 const [utility]=rules(rule=>rule.selector==='.underline');
 assert(utility,'the real Tailwind underline utility is present in this compiled stylesheet');
 assert.equal(declarations(utility)['text-decoration-line'],'underline');
 assert(parents(utility).some(parent=>parent.type==='atrule'&&parent.name==='layer'));
 // The shared reset selects anchors and explicit text actions. It does not
 // alter <u>, KaTeX spans, fraction bars or mathematical underlines.
 assert.deepEqual(resting.selector.split(',').map(value=>value.trim()),['a[href]','button[data-link-style="text"]']);
 assert(!rules(rule=>rule.selector.includes('.katex')&&declarations(rule)['text-decoration-line']).length);
});

test('compiled text links underline only on eligible hover or active press; focus keeps its outline',()=>{
 const underlines=rules(rule=>rule.selector.startsWith('a[href]:not(')&&declarations(rule)['text-decoration-line']==='underline');
 assert.equal(underlines.length,2);
 const hovered=underlines.find(rule=>rule.selector.endsWith(':hover'));
 assert(hovered);
 const media=parents(hovered).find(parent=>parent.type==='atrule'&&parent.name==='media');
 assert(media);
 assert.match(media.params,/\(hover:\s*hover\)/);
 assert.match(media.params,/\(pointer:\s*fine\)/);
 const pressed=underlines.find(rule=>rule.selector.endsWith(':active'));
 assert(pressed);
 assert.match(hovered.selector,/button\[data-link-style="text"\]:hover/);
 assert.match(pressed.selector,/button\[data-link-style="text"\]:active/);
 assert(!parents(pressed).some(parent=>parent.type==='atrule'&&parent.name==='media'),'active presses work on touch devices without hover');
 const [focus]=rules(rule=>rule.selector.startsWith(':where(')&&rule.selector.endsWith(':focus-visible'));
 assert(focus);
 assert.equal(declarations(focus).outline,'2px solid #34d399');
 assert.equal(declarations(focus)['outline-offset'],'3px');
 assert.equal(declarations(focus)['text-decoration-line'],undefined);
});
