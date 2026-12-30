import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compareRank, numericRank, moveRank, orderSnapshot} from '../src/sorting/rank.ts'
const rows=ranks=>ranks.map((rank,index)=>({slug:'sku-'+((index*13)%181),rank,locked:''})).sort(compareRank)

test('a reviewed sort includes the original live revision, pending state, category tree and ordered selections',()=>{
  const item={id:'item',groupId:'product',slug:'sku',rank:0,version:5,liveRevisionId:'v5',updatedAt:'today',locked:'',
    groups:['leaf','root'],related:['a','b']}
  const tree=[{...item,id:'category',groupId:'leaf',slug:'cat',groups:['root'],related:[]}]
  const original=orderSnapshot({rows:[item],categories:tree})
  for (const diff of [{rank:null},{version:6},{liveRevisionId:'v6'},{locked:'draft'},{updatedAt:'later'},
    {groups:['root','leaf']},{related:['b','a']},{groupId:'other'},{id:'new'},{slug:'changed'}])
    assert.notDeepEqual(orderSnapshot({rows:[{...item,...diff}],categories:tree}),original)
  for (const diff of [{groups:[]},{rank:-1},{version:7},{locked:'draft'}])
    assert.notDeepEqual(orderSnapshot({rows:[item],categories:[{...tree[0],...diff}]}),original)
})

test('rank is numeric, 0 precedes null, equal and blank ranks use the same slug order',()=>{
  for(const value of [undefined,'','   ',null,true,'NaN',Infinity]) assert.equal(numericRank(value),null)
  assert.equal(numericRank('0'),0)
  assert.deepEqual([['z',0],['a',''],['b',null],['aa','  '],['y',0],['c',-3],['q','2'],['x',11]]
    .map(([slug,rank])=>({slug,rank})).sort(compareRank).map(r=>r.slug),['c','y','z','q','x','a','aa','b'])
})
test('all 30,976 source/destination combinations, dense lists, duplicates and empty tails',()=>{
  for(const ranks of [Array.from({length:176},(_,i)=>i===175?null:i+1),[null,null,null,null],
    [2,2,2,2,2,2],[1,2,2,3,3,4,null,null,null,null],[-4,-3,-2,0,null,null]]) {
    const list=rows(ranks)
    for(let from=0;from<list.length;from++)for(let to=0;to<list.length;to++){
      const result=moveRank(list,from,to)
      const expected=[...list]
      expected.splice(to,0,...expected.splice(from,1))
      assert.ok(result,from+' -> '+to)
      for(let i=0;i<result.length;i++){
        assert.equal(result[i].slug,expected[i].slug)
        if(i>0)assert.ok(compareRank(result[i-1],result[i])<0)
        assert.ok(result[i].rank===null || Number.isSafeInteger(result[i].rank))
      }
    }
  }
})
test('locked records cannot be moved or changed by indirect rebalancing',()=>{
  const list=rows([0,1,2,3,4,5,null,null])
  for(const lock of list){
    lock.locked='draft'
    for(let from=0;from<list.length;from++)for(let to=0;to<list.length;to++){
      const result=moveRank(list,from,to)
      if(list[from]===lock) assert.equal(result,null)
      if(result) assert.ok(result.includes(lock))
    }
    lock.locked=''
  }
})
