import { execSync } from 'node:child_process'
import fs from 'node:fs'
import { loadContent } from '/home/user/arbanis-combat-simulator/src/run/content.js'
const R='/home/user/arbanis-combat-simulator'
const cov=JSON.parse(fs.readFileSync('handover/p31/cov0.json'))
const {catalog}=await loadContent(R)
const M=catalog.monsters
const out=[]
const done=new Set()
const slug=(s)=>s
const S=['traits','actions','bonus_actions','reactions']
const find=(id,name,sec)=>{const m=M[id];if(!m)throw Error(id);for(const s of sec?[sec]:S){const i=m[s].findIndex(a=>a.name===name||a.name.replace(/ \(.*\)$/,'')===name);if(i>=0)return{m,s,i,a:m[s][i],path:`${s}.${i}`}}throw Error(id+' '+name)}
const set=(id,name,field,value,sec)=>{const f=find(id,name,sec);out.push({target:'monsters/'+id,op:'set',path:`${f.path}.${field}`,value});done.add(id+'|'+f.s+'|'+f.a.name)}
const has=(f)=>done.add(f)
const D=(s,type)=>{ // "2d6+3"
 const m=/^(\d+d\d+)?([+-]?\d+)?$/.exec(s.replace(/\s/g,''));const dice=m[1]??null;const bonus=m[2]?+m[2]:0
 const [n,d]=dice?dice.split('d').map(Number):[0,0];const average=Math.floor(n*(d+1)/2)+bonus
 return {average,dice,bonus:dice?bonus:0,type}}
const norm=(t)=>t.replaceAll('−','-').replaceAll('\n',' ')
const SIZE='(Tiny|Small|Medium|Large|Huge|Gargantuan)'
const OF={one:1,two:2,three:3,four:4,six:6,ten:10,eight:8,both:1,all:1}

function until(t,id){
 const m=/until the (start|end) of (its|the [\w' -]+?'s) next turn/.exec(t)
 if(m) return `${m[1]}_of_${m[2]==='its'?'its':'mine'}`
 if(/until the end of its turn/.test(t)) return 'end_of_turn'
 return null}
const COND=['Blinded','Charmed','Deafened','Frightened','Grappled','Incapacitated','Paralyzed','Petrified','Poisoned','Prone','Restrained','Stunned','Unconscious']

// ---------- ordinary attacks, read from their text ----------
const HAND={} // id|name => [effects,extra]
export function readAttack(id,a){
 const t=norm(a.text); const more={}; const eff={}; const list=[]
 let dmg=structuredClone(a.attack.damage)
 const hit=t.split(/_Hit(?:_|:_)/)[1]?.replace(/^:?_?/,'')??t
 let m
 if((m=/with Advantage if the target is Grappled by/.exec(t))) more.advantage='grappled'
 if(/with Advantage if the target doesn't have all its Hit Points/.test(t)) more.advantage='damaged'
 if(/with Advantage during the first round/.test(t)) more.advantage='first_round'
 if((m=new RegExp(`[Ii]f (?:the )?target is (?:a )?${SIZE} or smaller`).exec(hit))) eff.max_size=m[1].toLowerCase()
 if((m=/moved (\d+)\+ feet straight toward/.exec(hit))){more.charge=+m[1];}
 if((m=/takes an extra \d+ \((\d+d\d+)\) (\w+) damage/.exec(hit))) dmg.push({...D(m[1],m[2].toLowerCase()),when:'charge'})
 // "or 6 (1d8 + 2) Piercing damage if …"
 const alt=/[,—]\s?or (\d+) \(([^)]+)\) (\w+) damage (if|when) (the target is Bloodied|the swarm is Bloodied|the \w+ had Advantage|the \w+ moved)/.exec(hit)
 if(alt){const [w,u]={'the target is Bloodied':['target_bloodied','unless_target_bloodied'],'the swarm is Bloodied':['bloodied','unless_bloodied']}[alt[5]]??(/moved/.test(alt[5])?['charge','unless_charge']:[null,null])
  const d=D(alt[2],alt[3].toLowerCase())
  if(w){dmg[0]={...dmg[0],when:u};dmg.splice(1,0,{...d,when:w})}
  else {dmg[0]={...dmg[0],when:'unless_advantage'};dmg.splice(1,0,{...d,when:'advantage'})}}
 const conds=[]
 if(/has the Grappled condition/.test(hit)){
  conds.push('grappled');eff.escape_dc=+/escape DC (\d+)/.exec(hit)[1]
  if((m=/from (one of (\w+)|both|all) /.exec(hit))) eff.holds=m[2]?OF[m[2]]:1
  if(/has the Restrained condition/.test(hit)) conds.push('restrained')
 }
 const u=until(hit,id)
 for(const c of COND) if(!conds.includes(c.toLowerCase())&&c!=='Restrained'&&new RegExp(`has the (?:\\w+ and )?${c}(?: and \\w+)? condition`).test(hit)) conds.push(c.toLowerCase())
 if((m=/pulls the target (?:up to )?(\d+) feet straight/.exec(hit))) eff.pull=+m[1]
 if((m=/push(?:es the target|ed) up to (\d+) feet straight/.exec(hit))) eff.push=+m[1]
 const mods=[]
 if((m=/Speed decreases by (\d+) feet/.exec(hit))) mods.push({speed:-m[1]})
 if(/has Disadvantage on the next attack roll/.test(hit)) mods.push({rolls:['attack'],mode:'disadvantage',once:true})
 if(/can't take Reactions until/.test(hit)) mods.push({no_reactions:true})
 if(mods.length) eff.modifiers=mods
 if(conds.length) eff.conditions=conds
 if(more.charge&&(conds.length)) eff.charge=more.charge
 if(u&&(conds.length||mods.length)&&!conds.includes('prone')&&!conds.includes('grappled')) eff.until=u
 if(/target can't regain Hit Points/.test(hit)&&conds.includes('poisoned')) eff.marks=['no_healing']
 if((m=/Hit Point maximum decreases by an amount equal to the (\w+) (?:damage )?taken/.exec(hit))) eff.drains=m[1]==='damage'?'all':m[1].toLowerCase()
 if(/starts burning/.test(hit)) Object.assign(eff,BURN)
 if(Object.keys(eff).some(k=>!['max_size'].includes(k))) list.push(eff)
 return {more,list,dmg}
}
const BURN={conditions:['burning'],turn_damage:{damage:[D('1d4','fire')]},undo:{by:'target',prone:true}}
const save=(ability,dc)=>({ability,dc})

const attackIds=[]
for(const [key,e] of Object.entries(cov)){
 if(e.mark!=='missing'||e.piece!=='P31') continue
 const [id,sec]=key.split(':'); const s=sec.replace('-','_'); const a=M[id]?.[s]?.find(x=>x.name===e.name)
 if(a?.attack) attackIds.push([id,s,a])
}
const bite=(size,dc,holds)=>({})
const lycan=(dc,id)=>[{types:['humanoid'],save:save('con',dc),immune:true,conditions:['cursed'],becomes:id}]
// what the words don't give away by themselves
const ODD={
 'allosaurus|Claws':[{max_size:'large',charge:30,conditions:['prone'],grants:'Bite'}],
 'animated-rug-of-smothering|Smother':[{instead:true,max_size:'medium',holds:1,conditions:['grappled','blinded','restrained'],escape_dc:13,turn_damage:{damage:[D('2d6+3','bludgeoning')]},shares_damage:true}],
 'bearded-devil|Infernal Glaive':[{save:save('con',12),conditions:['infernal-wound'],until:'minute',ends_on:['healing'],turn_damage:{damage:[D('1d10','necrotic')],loses:true},undo:{by:'anyone',skill:'medicine',dc:12}}],
 'black-pudding|Dissolving Pseudopod':[{corrodes:'armor'}],
 'gray-ooze|Pseudopod':[{corrodes:'armor'}],
 'cloaker|Attach':[{max_size:'large',conditions:['attached','blinded'],place:'attached',shares_damage:true,undo:{by:'anyone',skill:'athletics',dc:14}}],
 'cockatrice|Petrifying Bite':[{save:save('con',11),conditions:['restrained'],second:{conditions:['petrified'],until:'day'}}],
 'darkmantle|Crush':[{conditions:['attached'],place:'attached',clings:true,undo:{by:'target',skill:'athletics',dc:13}},{advantage:true,max_size:'medium',conditions:['attached','blinded'],place:'attached',clings:true,undo:{by:'target',skill:'athletics',dc:13}}],
 'death-dog|Bite':[{save:save('con',12),conditions:['poisoned'],again_drains:'1d10'}],
 'ghast|Claw':[{not_types:['undead'],save:save('con',10),conditions:['paralyzed'],until:'end_of_its'}],
 'ghoul|Claw':[{not_types:['undead','elf'],save:save('con',10),conditions:['paralyzed'],until:'end_of_its'}],
 'gibbering-mouther|Bite':[{drops:true,kills:'dead'},{max_size:'medium',conditions:['prone']}],
 'homunculus|Bite':[{save:save('con',12),conditions:['poisoned'],until:'end_of_mine'},{save:save('con',12),fails_by:5,conditions:['poisoned'],until:'minute'},{save:save('con',12),fails_by:5,conditions:['unconscious'],until:'minute',ends_on:['damage']}],
 'ice-devil|Ice Spear':[{modifiers:[{no_bonus:true,no_reactions:true,speed:-10,move_or_action:true}],until:'end_of_its'}],
 'incubus|Restless Touch':[{conditions:['cursed'],until:'day',ends_on:['source_down']}],
 'mummy|Rotting Fist':[{drops:true,kills:'dead'},{conditions:['cursed'],marks:['no_healing']}],
 'mummy-lord|Rotting Fist':[{drops:true,kills:'dead'},{conditions:['cursed'],marks:['no_healing']}],
 'otyugh|Bite':[{conditions:['poisoned']}],
 'phase-spider|Bite':[{drops:true,kills:'stable',conditions:['poisoned','paralyzed'],until:'hour'}],
 'vampire-familiar|Umbral Dagger':[{drops:true,kills:'stable',conditions:['poisoned','paralyzed'],until:'hour'}],
 'pirate-captain|Rapier':[{own:[{rolls:['attack'],mode:'advantage',once:true}],until:'end_of_turn'}],
 'pit-fiend|Bite':[{save:save('con',21),conditions:['poisoned'],until:'minute',repeats:'turn',marks:['no_healing'],turn_damage:{damage:[D('6d6','poison')]}}],
 'rakshasa|Cursed Touch':[{conditions:['cursed']}],
 'roper|Tentacle':[{conditions:['grappled','poisoned'],escape_dc:14,holds:6,object:{ac:20,hp:10,immune:['poison','psychic'],regrows:true}}],
 'shadow|Draining Swipe':[{weakens:{ability:'str',dice:'1d4'}}],
 'stirge|Proboscis':[{conditions:['attached'],place:'attached',turn_damage:{damage:[D('2d4','necrotic')],of:'monster'},undo:{by:'anyone'}}],
 'tarrasque|Bite':[{conditions:['grappled','restrained','held-fast'],escape_dc:20}],
 'werebear|Bite':lycan(14,'werebear'),'wereboar|Gore':lycan(12,'wereboar'),'wererat|Bite':lycan(11,'wererat'),'weretiger|Bite':lycan(13,'weretiger'),'werewolf|Bite':lycan(12,'werewolf'),
 'worg|Bite':[{marks:['advantage_against'],until:'start_of_mine'}],
}
const EXTRA={
 'cloaker|Attach':{busy:{label:'Attach',others:true}},
 'stirge|Proboscis':{busy:{label:'Proboscis'}},
 'animated-rug-of-smothering|Smother':{busy:{label:'Smother'}},
 'giant-frog|Bite':{busy:{label:'Swallow'}},'giant-toad|Bite':{busy:{label:'Swallow'}},
 'giant-crocodile|Tail':{spares_held:true},'tyrannosaurus-rex|Tail':{spares_held:true},
}
const DMG={
 'mimic|Bite':[{...D('1d8+3','piercing'),when:'unless_grappled'},{...D('2d8+3','piercing'),when:'grappled'},D('1d8','acid')],
 'half-dragon|Claw':[D('1d4+4','slashing'),D('2d6','fire')],
}
for(const [id,s,a] of attackIds){
 const short=a.name.replace(/ \(.*\)$/,''); const k=id+'|'+short
 const {more,list,dmg}=readAttack(id,a)
 const eff=ODD[k]??list
 Object.assign(more,EXTRA[k]??{})
 if(id==='mimic'&&short==='Pseudopod') eff[0].slippery=true
 const value={...a.attack,damage:DMG[k]??dmg,...more,...(eff.length?{on_hit:eff}:{})}
 if(JSON.stringify(value)===JSON.stringify(a.attack)&&k!=='dragon-turtle|Bite') console.error('NOTHING',k)
 set(id,a.name,'attack',value,s)
}

// ---------- saving throw effects ----------
const sv=(id,name,change)=>{const f=find(id,name);const told=/_(\w{3})\w* Saving Throw:_ DC (\d+)(?:.*? (\d+)-foot (Cone))?/s.exec(f.a.text);const base=f.a.save??{ability:told?.[1].toLowerCase(),dc:+told?.[2],damage:[],on_success:'none',conditions:[],area:told?.[4]?{shape:'cone',size:+told[3]}:null,range:null}
 const v={...structuredClone(base),...change}; set(id,f.a.name,'save',v,f.s)}
const each=(ids,name,change)=>ids.forEach(id=>sv(id,name,typeof change==='function'?change(id):change))
const dragons=(c)=>['adult-','ancient-','young-'].map(a=>a+c+'-dragon').concat(c+'-dragon-wyrmling')
const mine=(size,...conditions)=>({targets:{...(size?{max_size:size}:{}),conditions,mine:true}})
const sees=(size)=>({targets:{...(size?{max_size:size}:{}),seen:true}})
const minute={until:'minute',repeats:'turn'}
sv('aboleth','Consume Memories',mine(null,'charmed','grappled'))
sv('aboleth','Dominate Mind',{...sees(),effects:[{conditions:['charmed'],controls:true,ends_on:['source_down'],repeats:'damage'}]})
each(dragons('brass'),'Sleep Breath',id=>({effects:[{conditions:['incapacitated'],second:{conditions:['unconscious'],until:/adult|ancient/.test(id)?'ten_minutes':'minute',ends_on:['damage'],wakes:true}}]}))
each(dragons('bronze'),'Repulsion Breath',id=>({effects:[{push:+/pushed up to (\d+) feet/.exec(find(id,'Repulsion Breath').a.text)[1],conditions:['prone']}]}))
each(dragons('copper'),'Slowing Breath',{effects:[{modifiers:[{no_reactions:true,speed_times:0.5,action_or_bonus:true}],until:'end_of_its'}]})
each(dragons('gold'),'Weakening Breath',id=>({targets:{unaffected:true},effects:[{conditions:['weakened'],...minute,modifiers:[{rolls:['attack','check','save'],abilities:['str'],mode:'disadvantage'},{weaker:/\((\d+d\d+)\) from its/.exec(find(id,'Weakening Breath').a.text)[1]}]}]}))
each(dragons('silver'),'Paralyzing Breath',{effects:[{conditions:['incapacitated'],second:{conditions:['paralyzed'],until:'minute',repeats:true}}]})
sv('air-elemental','Whirlwind',{range:0,targets:{max_size:'medium'},effects:[{push:20,conditions:['prone']}]})
each(['basilisk','medusa'],'Petrifying Gaze',{effects:[{conditions:['restrained'],second:{conditions:['petrified']}}]})
sv('gorgon','Petrifying Breath',{effects:[{conditions:['restrained'],second:{conditions:['petrified']}}]})
const hold=(id,name,size,dc,more=['restrained'],x={})=>sv(id,name,{...sees(size),effects:[{conditions:['grappled',...more],escape_dc:dc,...x}]})
hold('behir','Constrict','large',16)
hold('constrictor-snake','Constrict','medium',12,[])
hold('giant-constrictor-snake','Constrict','large',14,[])
for(const id of ['couatl','marilith']){const t=find(id,'Constrict').a.text; hold(id,'Constrict',/one (\w+) or smaller/.exec(t)[1].toLowerCase(),+/escape DC (\d+)/.exec(t)[1])}
hold('salamander','Constrict','large',14)
hold('bugbear-stalker','Quick Grapple','medium',13,[])
const gulp=(id,ability,dc,{size='large',count,conditions=['blinded','restrained'],damage,of='monster',spits,base={},name='Swallow',held=[]})=>
 sv(id,name,{ability,dc,range:null,...base,targets:{max_size:size,conditions:['grappled'],mine:true},effects:[{max_size:size,holds:count,conditions:['swallowed',...conditions,...held],place:'inside',turn_damage:{damage,of},spits}]})
gulp('behir','dex',18,{count:1,damage:[D('6d6','acid')],spits:{damage:30,dc:14,within:10}})
gulp('purple-worm','str',19,{count:3,damage:[D('5d6','acid')],spits:{damage:30,dc:21,within:5}})
gulp('remorhaz','str',19,{count:2,damage:[D('3d6','acid'),D('3d6','fire')],spits:{damage:30,dc:15,within:5}})
gulp('tarrasque','str',27,{count:6,held:['held-fast'],damage:[D('16d6','acid')],spits:{damage:60,dc:20,within:10}})
{const v={targets:{conditions:['grappled'],mine:true},effects:[{max_size:'large',holds:4,conditions:['swallowed','restrained'],place:'inside',turn_damage:{damage:[D('7d6','acid')]},spits:{damage:50,dc:25,within:10}}]};sv('kraken','Swallow',v)}
sv('kraken','Fling',{range:null,targets:{max_size:'large',conditions:['grappled'],mine:true},on_success:'half',effects:[{conditions:['prone']}],always:[{frees:true,push:60}]})
sv('bulette','Deadly Leap',{pushes:5,sweeps:{max_size:'large',leap:15,costs:5},effects:[{conditions:['prone']}]})
sv('centaur-trooper','Trampling Charge',{sweeps:{max_size:'medium',stops:true},effects:[{conditions:['prone']}]})
sv('chain-devil','Conjure Infernal Chain',{targets:{seen:true},effects:[{conditions:['restrained'],until:'end_of_mine'},{max_size:'large',pull:30}]})
sv('chain-devil','Unnerving Gaze',{ability:'wis',dc:15,range:30,effects:[{conditions:['frightened'],until:'end_of_turn',immune:true}]})
set('chain-devil','Unnerving Gaze','reacts',{to:'turn_start',within:30})
sv('chuul','Paralyzing Tentacles',{...mine(null,'grappled'),effects:[{conditions:['poisoned','paralyzed'],...minute}]})
sv('cloaker','Moan',{effects:[{conditions:['frightened'],until:'end_of_mine',immune:true}]})
sv('djinni','Create Whirlwind',{range:120,area:{shape:'cylinder',size:20,height:60},effects:[{conditions:['restrained'],concentrates:true,repeats:'turn',turn_damage:{damage:[D('6d6','thunder')]}}]})
sv('doppelganger','Unsettling Visage',{targets:{sees:true},effects:[{conditions:['frightened'],...minute}]})
sv('dretch','Fetid Cloud',{effects:[{conditions:['poisoned'],until:'end_of_its',modifiers:[{action_or_bonus:true,no_reactions:true}]}]})
sv('dust-mephit','Blinding Breath',{effects:[{conditions:['blinded'],until:'end_of_mine'}]})
each(['elephant','gorgon','mammoth'],'Trample',{targets:{conditions:['prone']}})
sv('erinyes','Entangling Rope',{targets:{seen:true},effects:[{conditions:['restrained'],only_one:true,ends_on:['source_down'],object:{ac:20,hp:90,immune:['poison','psychic']}}]})
has('erinyes|traits|Magic Rope')
sv('ettercap','Web Strand',{...sees('large'),effects:[{conditions:['restrained'],object:{ac:10,hp:5,vulnerable:['fire'],immune:['bludgeoning','poison','psychic']}}]})
set('ettercap','Reel','deed',{do:'reel',feet:25,range:30,label:'Web Strand'})
sv('giant-spider','Web',{targets:{seen:true},effects:[{conditions:['restrained'],object:{ac:10,hp:5,vulnerable:['fire'],immune:['poison','psychic']}}]})
{const f=find('fire-elemental','Fire Aura');set('fire-elemental','Fire Aura','aura',{...f.a.aura,effects:[BURN]})}
set('frost-giant','War Cry','deed',{do:'bolster',temp_hp:{dice:'2d10',bonus:5},modifiers:[{rolls:['attack'],mode:'advantage'}]})
sv('gelatinous-cube','Engulf',{on_success:'half',aside:true,sweeps:{max_size:'large'},effects:[{conditions:['engulfed','restrained'],place:'engulfed',turn_damage:{damage:[D('3d6','acid')],of:'monster'},undo:{by:'target',skill:'athletics',dc:12}}]})
const area=(size)=>({area:{shape:'emanation',size}})
const aura=(id,name,ability,dc,size,effects,targets)=>{sv(id,name,{ability,dc,...area(size),effects,...(targets?{targets}:{})});set(id,name,'trigger','turn_start')}
aura('ghast','Stench','con',10,5,[{conditions:['poisoned'],until:'start_of_its',immune:true}])
aura('hezrou','Stench','con',16,10,[{conditions:['poisoned'],until:'start_of_its'}])
aura('pit-fiend','Fear Aura','wis',21,20,[{conditions:['frightened'],until:'start_of_its',immune:true}],{enemies:true})
aura('sea-hag','Vile Appearance','wis',11,30,[{conditions:['frightened'],until:'start_of_its',immune:true}],{types:['beast','humanoid'],sees:true})
aura('gibbering-mouther','Gibbering','wis',10,20,[{conditions:['babbling'],until:'end_of_turn',babbles:true}])
sv('ghost','Horrific Visage',{targets:{sees:true,not_types:['undead']},effects:[{conditions:['frightened'],until:'start_of_mine',immune:true}]})
sv('ghost','Possession',{targets:{types:['humanoid'],seen:true},effects:[{immune:true,conditions:['possessed','incapacitated'],place:'possessing',ends_on:['target_down','source_down']}]})
sv('giant-ape','Boulder Toss',{range:90,effects:[{max_size:'large',conditions:['prone']}]})
const frog=(id,size,dice,turn)=>set(id,'Swallow','deed',{do:'swallow',max_size:size,count:1,effect:{conditions:['swallowed','blinded','restrained'],place:'inside',turn_damage:{damage:[D(dice,'acid')],at:'end',of:'monster'},...turn}})
frog('giant-frog','small','2d4',{lets_out:true});frog('giant-toad','medium','3d6',{})
sv('gibbering-mouther','Blinding Spittle',{effects:[{conditions:['blinded'],until:'end_of_mine'}]})
sv('glabrezu','Pummel',mine(null,'grappled'))
sv('gladiator','Shield Bash',{targets:{seen:true},effects:[{max_size:'medium',conditions:['prone']}]})
sv('guardian-naga','Poisonous Spittle',{targets:{seen:true},effects:[{conditions:['blinded'],until:'start_of_mine'}]})
sv('half-dragon',"Dragon's Breath",{ability:'dex',dc:14,damage:[D('8d6','fire')],on_success:'half',area:{shape:'cone',size:30}})
sv('harpy','Luring Song',{targets:{types:['humanoid','giant']},effects:[{conditions:['charmed','incapacitated'],concentrates:true,immune:true,repeats:'turn_and_damage',lures:true}]})
sv('horned-devil','Infernal Tail',{targets:{seen:true},effects:[{conditions:['infernal-wound'],until:'minute',ends_on:['healing'],turn_damage:{damage:[D('3d6','necrotic')],loses:true},undo:{by:'anyone',skill:'medicine',dc:17}}]})
sv('incubus','Nightmare',{ability:'wis',dc:15,range:60,damage:[D('4d8','psychic')],targets:{seen:true},effects:[{hp_at_most:20,conditions:['unconscious'],until:'hour',ends_on:['damage'],wakes:true}]})
sv('invisible-stalker','Vortex',{range:0,targets:{max_size:'large'},effects:[{conditions:['grappled','voiceless'],escape_dc:13,turn_damage:{damage:[D('2d6','thunder')],of:'monster'}}]})
sv('lamia','Corrupting Touch',{targets:{seen:true},effects:[{conditions:['cursed','charmed','poisoned'],until:'hour'}]})
sv('lion','Roar',{effects:[{conditions:['frightened'],until:'start_of_mine'}]})
sv('mummy','Dreadful Glare',{targets:{seen:true},effects:[{conditions:['frightened'],until:'end_of_mine',immune:true}]})
sv('mummy-lord','Dreadful Glare',{targets:{seen:true},effects:[{conditions:['paralyzed'],until:'end_of_mine'}]})
sv('nalfeshnee','Horror Nimbus',{effects:[{conditions:['frightened'],until:'minute',ends_on:['damage','out_of_sight'],immune:true}]})
sv('otyugh','Tentacle Slam',{range:null,targets:{conditions:['grappled'],mine:true,each:true},effects:[{conditions:['stunned'],until:'start_of_mine'}]})
sv('pirate','Enthralling Panache',{targets:{seen:true},effects:[{conditions:['charmed'],until:'start_of_mine'}]})
sv('pirate-captain',"Captain's Charm",{targets:{seen:true},effects:[{conditions:['charmed'],until:'start_of_mine'}]})
sv('planetar','Holy Burst',{targets:{enemies:true}})
sv('pseudodragon','Sting',{targets:{seen:true},effects:[{conditions:['poisoned'],until:'hour'},{fails_by:5,conditions:['unconscious'],until:'hour',ends_on:['damage'],wakes:true}]})
sv('quasit','Scare',{effects:[{conditions:['frightened'],...minute}]})
sv('rakshasa','Baleful Command',{targets:{enemies:true},effects:[{conditions:['frightened','incapacitated'],until:'start_of_mine'}]})
sv('rust-monster','Antennae',{ability:'dex',dc:11,range:5,effects:[{corrodes:'any'}]})
sv('sea-hag','Death Glare',{ability:'wis',dc:11,range:30,damage:[D('3d8','psychic')],targets:{conditions:['frightened'],seen:true},effects:[{hp_at_most:20,kills:'zero'}]})
sv('shambling-mound','Engulf',{targets:{max_size:'medium'},effects:[{holds:1,conditions:['grappled','blinded','restrained'],escape_dc:14,place:'engulfed',turn_damage:{damage:[D('3d6','lightning')]}}]})
sv('solar','Slaying Bow',{ability:'dex',dc:21,range:600,damage:[D('4d8+6','piercing'),D('8d8','radiant')],targets:{seen:true},effects:[{hp_at_most:100,kills:'dead'}]})
sv('sphinx-of-lore','Mind-Rending Roar',{targets:{enemies:true},effects:[{conditions:['incapacitated'],until:'start_of_mine'}]})
const roar=(n,name,x)=>{sv('sphinx-of-valor',name,{targets:{enemies:true},...x});set('sphinx-of-valor',name,'sequence',{of:'Roar (3/Day)',n})}
roar(1,'First Roar',{effects:[{conditions:['frightened'],until:'minute'}]})
roar(2,'Second Roar',{effects:[{conditions:['paralyzed'],...minute}]})
roar(3,'Third Roar',{effects:[{conditions:['prone']}]})
has('sphinx-of-valor|actions|Roar (3/Day)')
sv('steam-mephit','Steam Breath',{effects:[{modifiers:[{speed:-10}],until:'end_of_mine'}]})
sv('succubus','Draining Kiss',{range:5,...mine(null,'charmed'),always:[{drains:'all'}]})
sv('swarm-of-ravens','Cacophony',{range:0,effects:[{conditions:['deafened'],until:'start_of_mine',modifiers:[{rolls:['attack','check'],mode:'disadvantage'}]}]})
sv('tarrasque','Thunderous Bellow',{effects:[{conditions:['deafened','frightened'],until:'end_of_its'}]})
each(['vampire','vampire-spawn'],'Bite',{targets:{conditions:['grappled','incapacitated','restrained']},effects:[{drains:'necrotic',heals:true}]})
sv('vrock','Spores',{effects:[{conditions:['poisoned'],repeats:'turn',turn_damage:{damage:[D('1d10','poison')]}}]})
sv('vrock','Stunning Screech',{targets:{safe:['demon']},effects:[{conditions:['stunned'],until:'end_of_mine'}]})
sv('water-elemental','Whelm',{range:0,targets:{each:true},effects:[{max_size:'large',conditions:['grappled','restrained'],escape_dc:14,place:'engulfed',holds:2,turn_damage:{damage:[D('2d8','bludgeoning')],of:'monster'},undo:{by:'others',skill:'athletics',dc:14}}]})
sv('wight','Life Drain',{effects:[{drains:'all'}]})
sv('will-o-wisp','Consume Life',{ability:'con',dc:10,range:5,targets:{seen:true,down:true,not_types:['construct','undead']},effects:[{regains:'3d6',kills:'dead'}]})

// ---------- the rest ----------
const deed=(id,name,v)=>set(id,name,'deed',v)
deed('balor','Teleport',{do:'teleport',feet:60,or_ally:'demon'})
deed('blink-dog','Teleport',{do:'teleport',feet:40})
deed('marilith','Teleport',{do:'teleport',feet:120})
deed('nalfeshnee','Teleport',{do:'teleport',feet:120})
set('nalfeshnee','Pursuit','reacts',{to:'moved',within:120,uses:'Teleport',beside:10})
for(const id of ['bulette','half-dragon','hezrou','lamia','giant-ape']) {const m=/jumps up to (\d+) feet by spending (\d+)/.exec(find(id,'Leap').a.text);deed(id,'Leap',{do:'move',feet:+m[1],costs:+m[2]})}
deed('clay-golem','Hasten',{do:'actions',actions:['dash','disengage']})
deed('darkmantle','Darkness Aura',{do:'darkness',size:15})
deed('giant-hyena','Rampage',{do:'move',share:.5,after_bloodied:true,followed_by:'Bite'})
deed('gnoll-warrior','Rampage',{do:'move',share:.5,after_bloodied:true,followed_by:'Rend'})
deed('roc','Swoop',{do:'move',share:.5,flies:true,safe:true,carrying:true,followed_by:'drop'})
deed('roper','Reel',{do:'reel',feet:30,label:'Tentacle',all:true})
deed('shadow','Shadow Stealth',{do:'actions',actions:['hide'],dark:true})
deed('troll','Charge',{do:'move',share:.5,toward:true})
deed('xorn','Charge',{do:'move',share:1,toward:true})
deed('weretiger','Prowl',{do:'move',share:1,safe:true,followed_by:'Hide'})
deed('phase-spider','Ethereal Jaunt',{do:'ethereal'})
deed('will-o-wisp','Vanish',{do:'vanish',ends_with:['Consume Life']})
for(const id of ['black-pudding','ochre-jelly']) set(id,'Split','reacts',{to:'split',types:['lightning','slashing'],min_hp:10,sizes:['large','medium']})
set('hydra','Multiple Heads','heads',{count:5,damage:25,grows:2,heals:20,stopped_by:['fire']})
set('hydra','Reactive Heads','head_reactions',true)
set('troll','Loathsome Limbs','limbs',{count:4,damage:15,type:'slashing',monster:'troll-limb'})
set('mummy-lord','Whirlwind of Sand','reacts',{to:'hit',ac:2,teleports:60,blinds:5})
set('pirate-captain','Riposte','reacts',{to:'hit',ac:3,melee:true,strikes:'Rapier'})
set('rust-monster','Reflexive Antennae','reacts',{to:'struck',uses:'Antennae'})
set('shield-guardian','Protection','reacts',{to:'ward_hit',ac:5,within:5})
set('stone-giant','Deflect Missile','reacts',{to:'missile',dice:'1d10',bonus:6,types:['bludgeoning','piercing','slashing']})
set('sphinx-of-wonder','Burst of Ingenuity','reacts',{to:'roll',bonus:2,within:30})
set('tarrasque','Reflective Carapace','reflects_spells',true)

const NONE=['aboleth|traits|Mucus Cloud','dryad|bonus_actions|Tree Stride','giant-octopus|reactions|Ink Cloud (1/Day)','octopus|reactions|Ink Cloud (1/Day)','giant-seahorse|bonus_actions|Bubble Dash','seahorse|actions|Bubble Dash','sahuagin-warrior|bonus_actions|Aquatic Charge','shrieker-fungus|reactions|Shriek']
const left=[]
for(const [key,e] of Object.entries(cov)) if(e.mark==='missing'&&e.piece==='P31'){const [id,sec]=key.split(':');const k=`${id}|${sec.replace('-','_')}|${e.name}`;if(!done.has(k)&&!NONE.includes(k)&&!e.name.startsWith('Multiattack'))left.push(k)}
console.error('LEFT',left)
const base=fs.readFileSync('handover/p31/patches0.json','utf8').trimEnd().replace(/\]$/,'').trimEnd()
for(const x of out) if(x.target==='monsters/medusa'&&x.path==='actions.4.save') x.path='bonus_actions.0.save'
fs.writeFileSync(R+'/content/srd/patches.json',base+',\n'+out.map(x=>'  '+JSON.stringify(x)).join(',\n')+'\n]\n')
console.error(out.length)
if(process.argv[2]) for(const x of out) console.log(JSON.stringify(x))
