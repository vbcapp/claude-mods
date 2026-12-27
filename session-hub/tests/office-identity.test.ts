import {test,expect} from 'claude-code/testing'
import {assignIdentity} from '../hooks/office-image'
import type {SceneChar} from '../hooks/office'
const char = (id:string):SceneChar => ({id,name:id,pose:'work',look:{body:'',hair:'',outfit:'',acc:null},ago:'',progress:null,say:'',tip:''})
test('卡片重排與暫時收起後，保留人物身份及現有桌位',async()=>{
 const chars=Array.from({length:20},(_,i)=>char('win'+i))
 const first=assignIdentity(chars,{avatars:{},seats:[]})
 expect(new Set(Object.values(first.avatars)).size).toBe(20)
 const rearranged=assignIdentity([...chars.slice(0,9)].reverse().concat(chars.slice(9)),first)
 expect(rearranged.avatars).toEqual(first.avatars)
 // 卡片重排後，還坐在桌前的人不換位子（擠下去的人空出的位子才給新上桌的人）
 for(const id of rearranged.seats.filter(id=>first.seats.includes(id))) expect(rearranged.seats.indexOf(id)).toBe(first.seats.indexOf(id))
 const hidden=assignIdentity(chars.slice(1),first)
 const restored=assignIdentity(chars,hidden)
 expect(restored.avatars).toEqual(first.avatars)
 for(const id of hidden.seats.filter(id=>restored.seats.includes(id))) expect(restored.seats.indexOf(id)).toBe(hidden.seats.indexOf(id))
})
