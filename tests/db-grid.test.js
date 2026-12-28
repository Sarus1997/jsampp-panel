'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');

test('DB Admin range copy preserves line breaks, tabs, quotes and zero', async()=>{
  const {toTSV,summarize}=await import('../admin/components/sheet.js');
  assert.equal(toTSV([['ชา\tเย็น','a"b',0],['a\nb',null,'']]),'"ชา\tเย็น"\t"a""b"\t0\r\n"a\nb"\t\t');
  assert.throws(()=>toTSV([[{blob:70}]]),/binary/);
  assert.equal(summarize([[null,'',{},true,'   ','2025-01-01']]),null);
  assert.deepEqual(summarize([['2.5','',null],[-4,0,'5.5']]),{count:4,sum:4,avg:1,min:-4,max:5.5});
});

test('DB Admin remembers layouts by table and reconciles changed schemas', async()=>{
  const {layout}=await import('../admin/components/columns.js');
  const {store}=await import('../admin/core/state.js');
  const cache=new Map();
  global.localStorage={getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)};
  try {
    const key='columns.'+JSON.stringify(['db','orders']);
    store.set(key,{order:['removed','name','name','id'],frozen:'id',hidden:['price']});
    const b={};
    const cols=layout(b,'db','orders',['price','id','name','stock']);
    assert.deepEqual(cols.visible(),['id','name','stock']);
    b.hiddenCols=['id','name','stock','price'];
    cols.save();
    assert.deepEqual(layout({},'db','orders',['id','price']).visible(),['id','price']);
    assert.deepEqual(layout({},'db','other',['name','id']).visible(),['name','id']);
  } finally { delete global.localStorage; }
});

test('JOIN autocomplete groups composite keys, quotes identifiers and reverses relationships',async()=>{
  const {joinSuggestions}=await import('../admin/views/sql.js');
  const keys=['id','year'].map(col=>({t:'items',refTable:'orders',name:'item_order',col:'order_'+col,refCol:col}));
  const q=joinSuggestions(keys,'items');
  assert.equal(q.length,1);
  assert.equal(q[0].text,'JOIN `orders` ON `items`.`order_id` = `orders`.`id` AND `items`.`order_year` = `orders`.`year`');
  assert.match(joinSuggestions(keys,'orders')[0].text,/^JOIN .items. ON /);
  assert.deepEqual(joinSuggestions(keys,'products'),[]);
});
