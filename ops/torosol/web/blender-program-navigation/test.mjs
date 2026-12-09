import assert from 'node:assert/strict';
import vm from 'node:vm';
import worker from './worker.mjs';
const src = '<html><body><script src="/blender/assets/index-BYBIhj43.js"></script></body></html>';
globalThis.fetch = async (request) => request.url.endsWith('.js') ? new Response('exact unchanged JS', {headers:{'Content-Type':'text/javascript'}}) : new Response(src, {headers:{'Content-Type':'text/html'}});
globalThis.HTMLRewriter = class {
  on(_selector, handler) { this.handler = handler; return this; }
  async transform(response) {
    let added;
    this.handler.element({prepend(s) { added = s; }});
    return new Response((await response.text()).replace('<body>', '<body>' + added));
  }
};
const html = await (await worker.fetch(new Request('https://torosol.fun/blender/?tab=short'))).text();
assert.ok(html.includes('index-BYBIhj43.js'));
assert.ok(html.includes('Legacy Vaults and Venue programs are retired'));
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
class Form {
  constructor({ role, parent, product } = {}) { Object.assign(this, {role,parent,product}); }
  closest(selector) {
    if (selector === this.parent) return this;
    if (selector === '.bmx-ticket-col-inner' && this.role) return {querySelector:()=>({textContent:this.role})};
    if (selector === 'section.hero-card' && this.product) return {querySelector:()=>({textContent:'Launch a blend'})};
    return null;
  }
  querySelector() { return this.product ? {value:this.product} : null; }
}
class Button {
  constructor(form, text='Submit', type='submit', parent) { Object.assign(this,{form,textContent:text,type,parent,hidden:false}); }
  closest(s) { if (s === 'button' || s === this.parent) return this; return null; }
  hasAttribute() { return this.hidden; }
  toggleAttribute(_key, value) { this.hidden = value; }
}
const cases = [
  [new Button(new Form({role:'Tokenized vault'})),true],
  [new Button(new Form({role:'Spot AMM · 0.30%'})),true],
  [new Button(new Form({parent:'.trade-ticket-wrap'})),true],
  [new Button(new Form({parent:'#credit-markets'})),true],
  [new Button(null,'Freeze new borrowing','button','#credit-markets'),true],
  [new Button(new Form({product:'Vault'})),true],
  [new Button(new Form({product:'Leveraged pool'})),true],
  [new Button(new Form({product:'Lending bank'})),true],
  [new Button(new Form({product:'Binary market'})),false],
  [new Button(new Form({role:'Router'}),'Buy TORO'),false],
  [new Button(new Form({role:'Tranches'}),'Create series'),false],
  [new Button(new Form({role:'Spot AMM · 0.30%'}),'See receipt','button'),false],
];
const events = {};
const document = {querySelectorAll:()=>cases.map(([b])=>b),body:{},addEventListener(type,f,capture){assert.equal(capture,true);events[type]=f;}};
vm.runInNewContext(script,{HTMLFormElement:Form,HTMLButtonElement:Button,Element:Button,document,MutationObserver:class{observe(){}},queueMicrotask:f=>f()});
for (const [button, expected] of cases) {
  assert.equal(button.hidden,expected,button.textContent);
  let prevented = false;
  events.click({target:button,stopImmediatePropagation(){},preventDefault(){prevented = true;}});
  assert.equal(prevented,expected,button.textContent);
}
cases[5][0].form.product='Binary market';
events.change();
assert.equal(cases[5][0].hidden,false);
let blocked=false;
events.submit({target:cases[0][0].form,stopImmediatePropagation(){},preventDefault(){blocked=true}});
assert.ok(blocked);
const asset = await worker.fetch(new Request('https://torosol.fun/blender/assets/live.js'));
assert.equal(await asset.text(),'exact unchanged JS');
console.log('Passed: retired action selector/capture fixtures; Binary, Router, Tranches and read-only control preservation; query-path injection; exact JS passthrough');

