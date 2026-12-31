import type {ReactNode} from 'react'
import {DndContext,closestCenter,PointerSensor,KeyboardSensor,useSensor,useSensors} from '@dnd-kit/core'
import {SortableContext,verticalListSortingStrategy,useSortable,sortableKeyboardCoordinates} from '@dnd-kit/sortable'
import {DotsSixVertical} from '@phosphor-icons/react'
import {Rank} from './RankControl'
import styles from './products.css?inline'

type Props = {
  selected: string[], disabled: boolean, label: (group: string) => string,
  detail: (group:string) => ReactNode, move: (from: number,to: number) => void, remove: (group: string) => void
}

function Item({group,index,selected,disabled,label,detail,move,remove}:Props & {group:string,index:number}) {
  const {attributes,listeners,setNodeRef,setActivatorNodeRef,transform,transition} = useSortable({id:group,disabled})
  const text = label(group)
  return <li data-cl-group={group} data-cl-label={text} ref={setNodeRef}
    style={{transform:transform?'translateY('+transform.y+'px)':undefined,transition}}>
    <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={disabled}
      className="grip" aria-label={'拖曳 '+text}><DotsSixVertical size={19}/></button>
    <Rank index={index} count={selected.length} disabled={disabled} jump={to=>move(index,to)}/>
    {detail(group)}
    <button type="button" disabled={disabled} aria-label={'移除第 '+(index+1)+' 項'} onClick={()=>remove(group)}>移除</button>
  </li>
}

export function Featured(props:Props) {
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:4}}),
    useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}))
  const {selected,move}=props
  return <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({active,over})=>{
    if (over && active.id!==over.id) move(selected.indexOf(String(active.id)),selected.indexOf(String(over.id)))
  }}>
    <style>{'@scope ([data-cl-picker="featured"]) {'+styles+'}'}</style>
    <SortableContext items={selected} strategy={verticalListSortingStrategy}>
      <ol className="product-table">{selected.map((group,index)=>
        <Item key={group} {...props} group={group} index={index}/>)}</ol>
    </SortableContext>
  </DndContext>
}
